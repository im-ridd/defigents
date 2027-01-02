import {
  amount as amountOf,
  assetId,
  compareDecimals,
  decimal,
  formatUnits,
  lacksOwnSwapGas,
  OWN_SWAP_SOLANA,
  multiplyDecimals,
  ownSwapCoin,
  ownSwapGas,
  parseAssetId,
  walletAddress,
  type AssetId,
  type ChainId,
  type DecimalString,
  type DepositSwapCoin,
  type LiveHoldingsReader,
  type OwnSwapGas,
  type OwnSwapGasReads,
  type PriceProvider,
  type SwapRequest,
  type TokenAccountProvider,
  type TransferProvider,
  type UnsignedTransfer,
} from '@defigents/core';
import {
  prepareOwnStepData,
  readHoldingsData,
  type PrepareOwnStepData,
  type PrepareOwnStepResult,
  type PrepareTransferResult,
  type ReadHoldingsResult,
} from '@defigents/jobs';
import { errorText, log } from '../log.ts';
import { firstAnswer, fromAny } from './chain-answer.ts';
import { nextOfSwap, type RouteDeps } from './swap-jobs.ts';

/**
 * The chain's side of a swap through an address of ours (ADR 0063): what the address holds, and the next transaction
 * for the signer to sign. An address that holds only a token is sent gas first; a deposit in the network's own coin
 * pays for itself, so a little less than all of it is swapped.
 */
export interface OwnSwapJobDeps {
  readonly readers: readonly LiveHoldingsReader[];
  readonly transfers: readonly TransferProvider[];
  /** Where tokens live in accounts of their own (Solana). */
  readonly accounts: readonly TokenAccountProvider[];
  readonly routes: RouteDeps;
  /** What a unit of gas costs now, tip included. */
  readonly gasPrice: (chain: ChainId) => Promise<bigint>;
  readonly prices: Pick<PriceProvider, 'getPrices'>;
  readonly coin: (asset: AssetId) => DepositSwapCoin | undefined;
  /** The gas wallet is running out on a network, or has too little for the swap that asks. */
  readonly onLowGas: (chain: ChainId, empty: boolean) => void;
}

type Refused = Extract<PrepareOwnStepResult, { status: 'refused' }>;

/** How far the price may move while the transaction is on its way: 1%, as asked to the services. */
const SLIPPAGE_BPS = 100;
/** The gas that is left goes back when it is at least this many times what sending it costs. */
const SWEEP_WORTH_TIMES = 3n;
/** Fewer swaps than this left in the gas wallet, and the operator hears of it. */
const LOW_AFTER_SWAPS = 10n;
/** How Solana says that an account could not be opened, or would hold too little to exist. */
const TOO_FEW_LAMPORTS = /insufficient lamports|minimum balance/iu;

const refused = (reason: Refused['reason'], message: string): Refused => ({ status: 'refused', reason, message });

const asset = (id: string): AssetId => {
  const { chainId, assetNamespace, assetReference } = parseAssetId(id);
  return assetId(chainId, assetNamespace, assetReference);
};

function nativeOf(chain: ChainId): AssetId {
  const native = ownSwapCoin(chain);
  if (native === undefined) throw new TypeError(`no address of ours on ${chain}`);
  return native;
}

export async function readHoldings(deps: Pick<OwnSwapJobDeps, 'readers'>, data: unknown): Promise<ReadHoldingsResult> {
  const { address, ...asked } = readHoldingsData.parse(data);
  const chain = asked.chain as ChainId;
  const native = nativeOf(chain);
  const assets = asked.assets.map(asset);
  const wallet = walletAddress(chain.startsWith('solana:') ? 'solana' : 'eip155', address);
  let outage: unknown = new Error(`no reader of ${chain}`);
  for (const reader of deps.readers.filter((r) => r.supportsChain(chain))) {
    try {
      const look = { wallet, chain, tokens: assets.filter((a) => a !== native) };
      const { holdings: held, emptyAccounts: accounts } = (await reader.holdingsAndAccounts?.(look)) ?? {
        holdings: await reader.liveHoldings(look),
        emptyAccounts: 0,
      };
      const unitsOf = (id: AssetId): string => {
        const units = held.get(id);
        // Taken for nothing, a coin that was not read would look like a deposit that is gone.
        if (units === undefined) throw new Error(`${id} was not read`);
        return units.toString();
      };
      return { native: unitsOf(native), held: assets.map(unitsOf), accounts };
    } catch (error) {
      outage = error;
    }
  }
  throw outage;
}

/** From the first node that answers. */
export const rentsOf =
  (providers: readonly TokenAccountProvider[]): OwnSwapGasReads['rents'] =>
  (chain) =>
    fromAny(providers, chain, (provider) => provider.rents(chain));

interface Asked extends Omit<PrepareOwnStepData, 'chain' | 'sell' | 'buy'> {
  readonly chain: ChainId;
  readonly sell: AssetId;
  readonly buy: AssetId;
  readonly native: AssetId;
  readonly gas: OwnSwapGas;
}

const readyOf = ({ transaction, ...ready }: UnsignedTransfer): PrepareTransferResult => {
  const [amount, fee, maxFee] = [ready.amount, ready.fee, ready.maxFee].map(String) as [string, string, string];
  return { status: 'ready', amount, fee, maxFee, transaction };
};

const transferOf = (
  deps: OwnSwapJobDeps,
  asked: Asked,
  sent: { readonly asset: AssetId; readonly from: string; readonly to: string; readonly amount: bigint | 'max' },
): Promise<PrepareTransferResult> =>
  firstAnswer(deps.transfers, asked.chain, async (provider) =>
    readyOf(await provider.prepare({ chain: asked.chain, ...sent })),
  );

/** The last transaction of an address: its coin, and on Solana the rent of its empty accounts with it. */
const emptyingOf = (
  deps: OwnSwapJobDeps,
  asked: Asked,
  sent: { readonly to: string; readonly amount: bigint | 'max' },
): Promise<PrepareTransferResult> =>
  asked.chain === OWN_SWAP_SOLANA
    ? firstAnswer(deps.accounts, asked.chain, async (provider) =>
        readyOf(await provider.prepareEmptying({ chain: asked.chain, from: asked.address, ...sent })),
      )
    : transferOf(deps, asked, { asset: asked.native, from: asked.address, ...sent });

const nativeHeld = async (deps: OwnSwapJobDeps, chain: ChainId, address: string): Promise<bigint> =>
  BigInt((await readHoldings(deps, { chain, address, assets: [] })).native);

/** The deposit itself, when what is sold are tokens of the gas wallet: that wallet pays for sending them. */
async function prepareFund(deps: OwnSwapJobDeps, asked: Asked): Promise<PrepareOwnStepResult> {
  const { chain, address, gasWallet, sell } = asked;
  if (asked.amount === 'max') throw new TypeError('a deposit needs its amount');
  const amount = BigInt(asked.amount);
  const { held } = await readHoldings(deps, { chain, address: gasWallet, assets: [sell] });
  if (BigInt(held[0] ?? '0') < amount) return refused('insufficient-funds', 'The gas wallet does not hold that much');
  const prepared = await transferOf(deps, asked, { asset: sell, from: gasWallet, to: address, amount });
  if (prepared.status === 'ready') return { ...prepared, purpose: 'fund', provider: null };
  if (!lacksGas(prepared)) return prepared;
  deps.onLowGas(chain, true);
  return refused('no-gas', 'The gas wallet has too little for this swap');
}

/** The token account of the deposit, before anything is sent there: its rent is ours, and comes back at the end. */
async function prepareAccount(deps: OwnSwapJobDeps, asked: Asked): Promise<PrepareOwnStepResult> {
  const { chain, sell, address, gasWallet } = asked;
  const prepared = await firstAnswer(deps.accounts, chain, async (provider) =>
    readyOf(await provider.prepareOpening({ chain, asset: sell, owner: address, payer: gasWallet })),
  );
  if (prepared.status === 'ready') return { ...prepared, purpose: 'account', provider: null };
  if (!lacksGas(prepared)) return prepared;
  deps.onLowGas(chain, true);
  return refused('no-gas', 'The gas wallet has too little for this swap');
}

/** Gas from our wallet to the address: `units` of the network's coin. */
async function sendGas(deps: OwnSwapJobDeps, asked: Asked, units: bigint): Promise<PrepareOwnStepResult> {
  const { chain, address, gasWallet, native, gas } = asked;
  const sent = { asset: native, from: gasWallet, to: address, amount: units };
  const prepared = await transferOf(deps, asked, sent);
  if (prepared.status === 'refused') {
    if (prepared.reason !== 'insufficient-funds') return prepared;
    deps.onLowGas(chain, true);
    return refused('no-gas', 'The gas wallet has too little for this swap');
  }
  const left = (await nativeHeld(deps, chain, gasWallet)) - units;
  if (left < LOW_AFTER_SWAPS * gas.swap) deps.onLowGas(chain, false);
  return { ...prepared, purpose: 'gas', provider: null };
}

async function prepareSwapStep(deps: OwnSwapJobDeps, asked: Asked, held: bigint): Promise<PrepareOwnStepResult> {
  const { chain, sell, buy, address, to, gas } = asked;
  if (asked.amount === 'max') throw new TypeError('a swap needs its amount');
  let amount = BigInt(asked.amount);
  if (sell === asked.native) {
    const spare = held - gas.reserve - BigInt(asked.keep);
    if (spare <= 0n) return refused('insufficient-funds', 'The network would take the whole deposit');
    if (spare < amount) amount = spare;
  }
  const request: SwapRequest = {
    chain,
    sell,
    buy,
    amount,
    wallet: address,
    recipient: to,
    slippageBps: SLIPPAGE_BPS,
  };
  const next = await nextOfSwap(deps.routes, request, BigInt(asked.minimum));
  if (next.status === 'refused') return next;
  const { transaction, fee, maxFee } = next;
  return next.status === 'approve'
    ? { status: 'ready', purpose: 'approve', provider: null, amount: next.amount, transaction, fee, maxFee }
    : {
        status: 'ready',
        purpose: 'swap',
        provider: next.provider,
        amount: amount.toString(),
        transaction,
        fee,
        maxFee,
      };
}

/** Dollars of some units of a coin; undefined when its price or its decimals are not known. */
function worth(
  deps: OwnSwapJobDeps,
  prices: ReadonlyMap<AssetId, DecimalString>,
  id: AssetId,
  units: bigint,
): DecimalString | undefined {
  const [price, coin] = [prices.get(id), deps.coin(id)];
  if (price === undefined || coin === undefined) return undefined;
  return multiplyDecimals(decimal(formatUnits(amountOf(units, coin.decimals))), price);
}

/** Whether sending a token back is worth its gas. Without a price it is: nobody's coins are kept by mistake. */
async function isWorthSending(deps: OwnSwapJobDeps, asked: Asked): Promise<boolean> {
  const { chain, address, sell, native, gas } = asked;
  const { held } = await readHoldings(deps, { chain, address, assets: [sell] });
  const units = asked.amount === 'max' ? BigInt(held[0] ?? '0') : BigInt(asked.amount);
  try {
    const { prices } = await deps.prices.getPrices({ assets: [sell, native] });
    const usd = new Map(prices.map((p) => [p.assetId, p.usd]));
    const [value, cost] = [worth(deps, usd, sell, units), worth(deps, usd, native, gas.send)];
    return value === undefined || cost === undefined || compareDecimals(value, cost) > 0;
  } catch (error) {
    log.warn('a refund could not be valued', { error: errorText(error) });
    return true;
  }
}

/** `held`: of the network's own coin. Our part never takes what its transaction needs. */
async function prepareSend(
  deps: OwnSwapJobDeps,
  asked: Asked,
  purpose: 'deliver' | 'fee' | 'repay' | 'refund',
  held: bigint,
): Promise<PrepareOwnStepResult> {
  const { step, address, to, gas } = asked;
  let amount = asked.amount === 'max' ? ('max' as const) : BigInt(asked.amount);
  if (step === 'fee' && asked.sell === asked.native && amount !== 'max') {
    const spare = held - gas.send;
    if (spare <= 0n) return refused('not-worth', 'The network would take all of it');
    if (spare < amount) amount = spare;
  }
  const sent = { asset: step === 'deliver' ? asked.buy : asked.sell, from: address, to, amount };
  // A deposit in the network's own coin paid for the accounts too: their rent goes back with the rest.
  const empties = purpose === 'refund' && asked.sell === asked.native;
  const prepared = await (empties ? emptyingOf(deps, asked, { to, amount }) : transferOf(deps, asked, sent));
  return prepared.status === 'refused' ? prepared : { ...prepared, purpose, provider: null };
}

/** What was left, back to the gas wallet: only when most of it gets there. */
async function prepareSweep(deps: OwnSwapJobDeps, asked: Asked): Promise<PrepareOwnStepResult> {
  const { chain, address, gas } = asked;
  const amount = asked.amount === 'max' ? ('max' as const) : BigInt(asked.amount);
  const prepared = await emptyingOf(deps, asked, { to: asked.gasWallet, amount });
  const notWorth = refused('not-worth', 'Too little gas is left to send it back');
  if (prepared.status === 'refused') {
    if (!lacksGas(prepared)) return prepared;
    const { native, accounts } = await readHoldings(deps, { chain, address, assets: [] });
    // An account holds many times what closing it costs: what is sent for it comes back too.
    const missing = gas.send - BigInt(native);
    return accounts > 0 && missing > 0n ? sendGas(deps, asked, missing) : notWorth;
  }
  if (BigInt(prepared.amount) < SWEEP_WORTH_TIMES * BigInt(prepared.fee)) return notWorth;
  return { ...prepared, purpose: 'sweep', provider: null };
}

const lacksGas = ({ reason, message }: Refused): boolean =>
  reason === 'insufficient-funds' || (reason === 'rejected' && TOO_FEW_LAMPORTS.test(message));

/** The signer writes EVM addresses with a checksum; the chain's adapters compare them in lowercase. */
const written = (chain: ChainId, address: string): string =>
  chain.startsWith('eip155:') ? address.toLowerCase() : address;

/** The next transaction towards what is asked: gas for the address or the router's approval may come first. */
export async function prepareOwnStep(deps: OwnSwapJobDeps, data: unknown): Promise<PrepareOwnStepResult> {
  const parsed = prepareOwnStepData.parse(data);
  const chain = parsed.chain as ChainId;
  const [native, gas] = [
    nativeOf(chain),
    await ownSwapGas(chain, { gasPrice: deps.gasPrice, rents: rentsOf(deps.accounts) }),
  ];
  const asked: Asked = {
    ...parsed,
    chain,
    address: written(chain, parsed.address),
    gasWallet: written(chain, parsed.gasWallet),
    to: written(chain, parsed.to),
    sell: asset(parsed.sell),
    buy: asset(parsed.buy),
    native,
    gas,
  };
  if (asked.step === 'fund') return prepareFund(deps, asked);
  if (asked.step === 'account') return prepareAccount(deps, asked);
  // Before the gas is counted: sending some only to take the rest back would make no sense.
  if (asked.step === 'sweep') return prepareSweep(deps, asked);
  const paysForItself = asked.sell === native;
  if (asked.step === 'refund' && !paysForItself && !(await isWorthSending(deps, asked))) {
    return refused('not-worth', 'Sending it costs more than it is worth');
  }
  const held = await nativeHeld(deps, chain, asked.address);
  const needed = asked.step === 'swap' ? gas.swap : gas.send;
  if (!paysForItself && lacksOwnSwapGas(chain, held, needed)) return sendGas(deps, asked, needed - held);
  const { step } = asked;
  const prepared = await (step === 'swap' ? prepareSwapStep(deps, asked, held) : prepareSend(deps, asked, step, held));
  if (prepared.status === 'ready' || !lacksGas(prepared)) return prepared;
  if (!paysForItself) return sendGas(deps, asked, gas.more);
  // All that is left of the network's own coin would go to the network.
  return asked.step === 'refund' ? refused('not-worth', 'Sending it costs more than it is worth') : prepared;
}

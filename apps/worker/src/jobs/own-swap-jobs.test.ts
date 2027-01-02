import {
  decimal,
  DEPOSIT_SWAP_COINS,
  depositSwapCoin,
  OWN_SWAP_SOLANA,
  ownSwapGas,
  SwapRefusedError,
  TransferRefusedError,
  type AssetId,
  type ChainId,
  type LiveHoldingsReader,
  type SwapQuote,
  type SwapRequest,
  type SwapRouteProvider,
  type TransferDraft,
  type TokenAccountProvider,
  type TransferProvider,
  type UnsignedTransfer,
} from '@defigents/core';
import { prepareOwnStepResult, readHoldingsResult } from '@defigents/jobs';
import { describe, expect, it } from 'vitest';
import { prepareOwnStep, readHoldings, rentsOf, type OwnSwapJobDeps } from './own-swap-jobs.ts';

const NOW = new Date(Date.UTC(2026, 11, 30, 12));
const ARBITRUM = 'eip155:42161' as ChainId;
const USDC_TOKEN = '0xaf88d065e77c8cc2239327c5edb3a432268e5831';
const USDC = `${ARBITRUM}/erc20:${USDC_TOKEN}` as AssetId;
const ETH = `${ARBITRUM}/slip44:60` as AssetId;
const DEPOSIT = '0x1111111111111111111111111111111111111111';
const GAS_WALLET = '0x2222222222222222222222222222222222222222';
const OPERATOR = '0x4444444444444444444444444444444444444444';
const USER = '0x3333333333333333333333333333333333333333';
const ROUTER = '0x6131b5fae19ea4f9d964eac0408e4408b66337b5';
const GWEI = 10n ** 9n;
const { swap: SWAP_GAS, send: SEND_GAS } = await ownSwapGas(ARBITRUM, {
  gasPrice: () => Promise.resolve(GWEI),
  rents: () => Promise.reject(new Error('not asked')),
});
const RICH = 10n ** 18n;

const ASK = {
  step: 'swap',
  chain: ARBITRUM,
  address: DEPOSIT,
  gasWallet: GAS_WALLET,
  sell: USDC,
  buy: ETH,
  amount: '100000000',
  minimum: '900',
  keep: '0',
  to: USER,
};

interface Scene {
  /** What each address holds, by address and asset. */
  held: Record<string, Partial<Record<AssetId, bigint>>>;
  allowance?: bigint;
  /** What the chain answers to a transfer, instead of making it. */
  refuse?: TransferRefusedError;
  expected?: bigint;
  route?: Error;
  /** Dollars of one coin; none when prices are down. */
  prices?: Partial<Record<AssetId, string>>;
}

function scene(input: Scene) {
  const transfers: TransferDraft[] = [];
  const requests: SwapRequest[] = [];
  const low: [ChainId, boolean][] = [];
  const reader: LiveHoldingsReader = {
    id: 'rpc',
    supportsChain: (chain) => chain === ARBITRUM,
    liveHoldings: ({ wallet, tokens }) => {
      const held = input.held[wallet.address] ?? {};
      return Promise.resolve(new Map([ETH, ...tokens].map((asset) => [asset, held[asset] ?? 0n] as const)));
    },
  };
  const provider = {
    id: 'rpc',
    supportsChain: (chain: ChainId) => chain === ARBITRUM,
    prepare: (draft: TransferDraft) => {
      transfers.push(draft);
      if (input.refuse) return Promise.reject(input.refuse);
      const amount = draft.amount === 'max' ? (input.held[draft.from]?.[draft.asset] ?? 0n) : draft.amount;
      return Promise.resolve({ ...draft, amount, fee: 3n, maxFee: 5n, transaction: '0x02' });
    },
  } as unknown as TransferProvider;
  const expected = input.expected ?? 1000n;
  const route: SwapRouteProvider = {
    id: 'kyberswap',
    supportsChain: () => true,
    quote: (request) => {
      requests.push(request);
      if (input.route) return Promise.reject(input.route);
      const quote: SwapQuote = {
        provider: 'kyberswap',
        chain: request.chain,
        sell: request.sell,
        buy: request.buy,
        sellAmount: request.amount,
        expectedBuy: expected,
        minBuy: expected - (expected * BigInt(request.slippageBps)) / 10_000n,
        networkFeeInBuy: null,
        router: ROUTER,
        expiresAt: new Date(NOW.getTime() + 30_000),
        raw: null,
      };
      return Promise.resolve(quote);
    },
    build: (request, quote) =>
      Promise.resolve({
        provider: 'kyberswap',
        chain: request.chain,
        router: ROUTER,
        sellAmount: request.amount,
        minBuy: quote.minBuy,
        approval: request.sell === ETH ? null : { token: USDC_TOKEN, spender: ROUTER, amount: request.amount },
        call: { family: 'eip155', to: ROUTER, data: '0xaa', value: 0n },
        expiresAt: quote.expiresAt,
      }),
  };
  const deps: OwnSwapJobDeps = {
    readers: [reader],
    transfers: [provider],
    accounts: [],
    routes: {
      routes: [route],
      calls: [
        {
          id: 'rpc',
          supportsChain: () => true,
          prepareCall: ({ chain }) => Promise.resolve({ chain, fee: 7n, maxFee: 9n, transaction: '0x02ff' }),
          // As the real one: anything but lowercase is an error.
          allowance: (_chain, token, owner, spender) =>
            [token, owner, spender].every((a) => /^0x[0-9a-f]{40}$/u.test(a))
              ? Promise.resolve(input.allowance ?? 0n)
              : Promise.reject(new TypeError('addresses must be lowercase')),
        },
      ],
      now: () => NOW,
    },
    gasPrice: () => Promise.resolve(GWEI),
    prices: {
      getPrices: ({ assets }) =>
        input.prices === undefined
          ? Promise.reject(new Error('down'))
          : Promise.resolve({
              prices: assets.flatMap((assetId) => {
                const usd = input.prices?.[assetId];
                const provenance = { source: 'test', fetchedAt: NOW };
                return usd === undefined ? [] : [{ assetId, usd: decimal(usd), provenance }];
              }),
              assets: [],
            }),
    },
    coin: depositSwapCoin,
    onLowGas: (chain, empty) => low.push([chain, empty]),
  };
  const step = async (change: Partial<typeof ASK> = {}) =>
    prepareOwnStepResult.parse(await prepareOwnStep(deps, { ...ASK, ...change }));
  return { deps, step, transfers, requests, low };
}

const withGas = (change: Partial<Scene> = {}): Scene => ({
  held: { [DEPOSIT]: { [USDC]: 100_000_000n, [ETH]: SWAP_GAS } },
  ...change,
});

describe('what a deposit address holds', () => {
  const { deps } = scene({ held: { [DEPOSIT]: { [USDC]: 5n, [ETH]: 7n } } });
  const ask = { chain: ARBITRUM, address: DEPOSIT, assets: [USDC, ETH] };

  it('reads the coins asked and the one that pays the network', async () => {
    expect(readHoldingsResult.parse(await readHoldings(deps, ask))).toEqual({
      native: '7',
      held: ['5', '7'],
      accounts: 0,
    });
  });

  it('counts the empty token accounts where the chain has them', async () => {
    const holdingsAndAccounts = () => Promise.resolve({ holdings: new Map([[ETH, 7n]]), emptyAccounts: 2 });
    const readers = [{ ...deps.readers[0]!, holdingsAndAccounts }];
    expect(await readHoldings({ readers }, { ...ask, assets: [] })).toEqual({ native: '7', held: [], accounts: 2 });
  });

  it('asks the next node when one is down, and never takes a coin it could not read for nothing', async () => {
    const down = { ...deps.readers[0]!, liveHoldings: () => Promise.reject(new Error('502')) };
    const silent = { ...deps.readers[0]!, liveHoldings: () => Promise.resolve(new Map([[ETH, 7n]])) };
    const readers = [down, silent, ...deps.readers];
    expect(await readHoldings({ readers }, ask)).toEqual({ native: '7', held: ['5', '7'], accounts: 0 });
    await expect(readHoldings({ readers: [silent] }, ask)).rejects.toThrow('was not read');
    await expect(readHoldings(deps, { ...ask, chain: 'eip155:1' })).rejects.toThrow('no reader');
  });
});

describe('the next transaction of a swap of ours', () => {
  it('sends gas first to an address that holds only a token', async () => {
    const { step, transfers, low } = scene({
      held: { [DEPOSIT]: { [USDC]: 100_000_000n, [ETH]: 5n }, [GAS_WALLET]: { [ETH]: RICH } },
    });
    expect(await step()).toMatchObject({ status: 'ready', purpose: 'gas', amount: String(SWAP_GAS - 5n) });
    expect(transfers).toEqual([{ chain: ARBITRUM, asset: ETH, from: GAS_WALLET, to: DEPOSIT, amount: SWAP_GAS - 5n }]);
    expect(low).toEqual([]);
  });

  it('does not send gas again for what an approval spent, or for a price that moved a little', async () => {
    const holding = (gas: bigint) =>
      scene({
        held: { [DEPOSIT]: { [USDC]: 100_000_000n, [ETH]: gas }, [GAS_WALLET]: { [ETH]: RICH } },
        allowance: 100_000_000n,
      });
    const enough = holding(SWAP_GAS / 2n);
    expect(await enough.step()).toMatchObject({ purpose: 'swap' });
    expect(enough.transfers).toEqual([]);
    const short = SWAP_GAS / 2n - 1n;
    expect(await holding(short).step()).toMatchObject({ purpose: 'gas', amount: String(SWAP_GAS - short) });
  });

  it('tells the operator when the gas wallet runs low, or has too little', async () => {
    const poor = scene({
      held: { [DEPOSIT]: { [USDC]: 100_000_000n }, [GAS_WALLET]: { [ETH]: 3n * SWAP_GAS } },
    });
    expect(await poor.step()).toMatchObject({ status: 'ready', purpose: 'gas' });
    expect(poor.low).toEqual([[ARBITRUM, false]]);
    const empty = scene({
      held: { [DEPOSIT]: { [USDC]: 100_000_000n } },
      refuse: new TransferRefusedError('insufficient-funds', 'not enough'),
    });
    expect(await empty.step()).toMatchObject({ status: 'refused', reason: 'no-gas' });
    expect(empty.low).toEqual([[ARBITRUM, true]]);
  });

  it('approves the router, then swaps straight to who receives', async () => {
    expect(await scene(withGas()).step()).toMatchObject({ purpose: 'approve', amount: '100000000', provider: null });
    const { step, requests } = scene(withGas({ allowance: 100_000_000n }));
    expect(await step()).toMatchObject({ purpose: 'swap', amount: '100000000', provider: 'kyberswap' });
    expect(requests[0]).toMatchObject({ wallet: DEPOSIT, recipient: USER, amount: 100_000_000n });
  });

  it('takes the addresses as the signer writes them, with a checksum', async () => {
    const lower = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045';
    const address = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
    const held = { [lower]: { [USDC]: 100_000_000n, [ETH]: SWAP_GAS } };
    expect(await scene({ held }).step({ address })).toMatchObject({ purpose: 'approve' });
    const { step, requests } = scene({ held, allowance: 100_000_000n });
    expect(await step({ address, to: address })).toMatchObject({ purpose: 'swap' });
    expect(requests[0]).toMatchObject({ wallet: lower, recipient: lower });
  });

  it('swaps a deposit in the coin of the network without what pays for it', async () => {
    const amount = 10n ** 17n;
    const { step, requests, transfers } = scene({ held: { [DEPOSIT]: { [ETH]: amount } } });
    const eth = { sell: ETH, buy: USDC, amount: String(amount) };
    expect(await step(eth)).toMatchObject({ purpose: 'swap', amount: String(amount - SWAP_GAS) });
    expect(requests[0]?.amount).toBe(amount - SWAP_GAS);
    expect(transfers).toEqual([]);
    const dust = scene({ held: { [DEPOSIT]: { [ETH]: SWAP_GAS } } });
    expect(await dust.step(eth)).toMatchObject({ status: 'refused', reason: 'insufficient-funds' });
  });

  it('leaves our part of a deposit in the coin of the network out of the swap', async () => {
    const [deposit, keep] = [10n ** 17n, 10n ** 15n];
    const { step, requests } = scene({ held: { [DEPOSIT]: { [ETH]: deposit } } });
    const eth = { sell: ETH, buy: USDC, amount: String(deposit - keep), keep: String(keep) };
    expect(await step(eth)).toMatchObject({ purpose: 'swap', amount: String(deposit - keep - SWAP_GAS) });
    expect(requests[0]?.amount).toBe(deposit - keep - SWAP_GAS);
  });

  it('never swaps more than agreed when more was sent', async () => {
    const amount = 10n ** 17n;
    const { step } = scene({ held: { [DEPOSIT]: { [ETH]: 2n * amount } } });
    expect(await step({ sell: ETH, buy: USDC, amount: String(amount) })).toMatchObject({ amount: String(amount) });
  });

  it('says when no route gives the least agreed, or there is none', async () => {
    const less = scene(withGas({ allowance: 100_000_000n, expected: 899n }));
    expect(await less.step()).toMatchObject({ status: 'refused', reason: 'price-moved' });
    const none = scene(withGas({ route: new SwapRefusedError('no-route', 'none') }));
    expect(await none.step()).toMatchObject({ status: 'refused', reason: 'no-route' });
    const down = scene(withGas({ route: new Error('502') }));
    await expect(down.step()).rejects.toThrow('502');
  });
});

describe('a deposit from the gas wallet', () => {
  const fund = { step: 'fund', amount: '6000000', minimum: '0', to: DEPOSIT };
  const held = { [GAS_WALLET]: { [USDC]: 6_000_000n, [ETH]: RICH } };

  it('is sent from there to the address, before any gas', async () => {
    const { step, transfers } = scene({ held });
    expect(await step(fund)).toMatchObject({ status: 'ready', purpose: 'fund', amount: '6000000' });
    expect(transfers).toEqual([{ chain: ARBITRUM, asset: USDC, from: GAS_WALLET, to: DEPOSIT, amount: 6_000_000n }]);
  });

  it('is refused when the wallet holds less, and tells the operator when it cannot pay for it', async () => {
    const less = scene({ held });
    expect(await less.step({ ...fund, amount: '6000001' })).toMatchObject({ reason: 'insufficient-funds' });
    expect([less.transfers, less.low]).toEqual([[], []]);
    const dry = scene({ held, refuse: new TransferRefusedError('insufficient-funds', 'gas') });
    expect(await dry.step(fund)).toMatchObject({ status: 'refused', reason: 'no-gas' });
    expect(dry.low).toEqual([[ARBITRUM, true]]);
  });
});

describe('sending what stays with us', () => {
  const fee = { step: 'fee', amount: '300000', minimum: '0', to: OPERATOR };

  it.each([
    ['fee', OPERATOR],
    ['repay', GAS_WALLET],
  ])('sends exactly that, with gas first when the address has none: %s', async (purpose, to) => {
    const sending = { ...fee, step: purpose, to };
    const { step, transfers } = scene({ held: { [DEPOSIT]: { [USDC]: 300_000n, [ETH]: SEND_GAS } } });
    expect(await step(sending)).toMatchObject({ purpose, amount: '300000' });
    expect(transfers).toEqual([{ chain: ARBITRUM, asset: USDC, from: DEPOSIT, to, amount: 300_000n }]);
    const dry = scene({ held: { [DEPOSIT]: { [USDC]: 300_000n }, [GAS_WALLET]: { [ETH]: RICH } } });
    expect(await dry.step(sending)).toMatchObject({ purpose: 'gas', amount: String(SEND_GAS) });
  });

  it('pays its own gas in the coin of the network, and is given up when nothing would be left', async () => {
    const eth = { ...fee, sell: ETH, buy: USDC, amount: String(3n * SEND_GAS) };
    const { step } = scene({ held: { [DEPOSIT]: { [ETH]: 3n * SEND_GAS } } });
    expect(await step(eth)).toMatchObject({ purpose: 'fee', amount: String(2n * SEND_GAS) });
    const dust = scene({ held: { [DEPOSIT]: { [ETH]: SEND_GAS } } });
    expect(await dust.step(eth)).toMatchObject({ status: 'refused', reason: 'not-worth' });
  });
});

describe('sending back a deposit', () => {
  const back = { step: 'refund', amount: 'max', minimum: '0' };
  const prices = { [USDC]: '1', [ETH]: '3000' };

  it('sends all there is to the refund address', async () => {
    const { step, transfers } = scene({ held: { [DEPOSIT]: { [USDC]: 90n * 10n ** 6n, [ETH]: SEND_GAS } }, prices });
    expect(await step(back)).toMatchObject({ purpose: 'refund', amount: '90000000' });
    expect(transfers).toEqual([{ chain: ARBITRUM, asset: USDC, from: DEPOSIT, to: USER, amount: 'max' }]);
  });

  it('leaves there what is worth less than its gas, and never keeps what it cannot value', async () => {
    const held = { [DEPOSIT]: { [USDC]: 10_000n }, [GAS_WALLET]: { [ETH]: RICH } };
    expect(await scene({ held, prices }).step(back)).toMatchObject({ status: 'refused', reason: 'not-worth' });
    expect(await scene({ held }).step(back)).toMatchObject({ status: 'ready', purpose: 'gas' });
  });

  it('sends more gas when the network asks for more, and stops when a coin cannot pay for itself', async () => {
    const refuse = new TransferRefusedError('insufficient-funds', 'gas');
    const { deps, transfers } = scene({
      held: { [DEPOSIT]: { [USDC]: 90n * 10n ** 6n, [ETH]: SEND_GAS }, [GAS_WALLET]: { [ETH]: RICH } },
      prices,
    });
    const [provider] = deps.transfers as [TransferProvider];
    const short: TransferProvider = {
      ...provider,
      prepare: (draft) => (draft.from === DEPOSIT ? Promise.reject(refuse) : provider.prepare(draft)),
    };
    const more = await prepareOwnStep({ ...deps, transfers: [short] }, { ...ASK, ...back });
    expect(more).toMatchObject({ status: 'ready', purpose: 'gas', amount: String(SWAP_GAS) });
    expect(transfers.map((t) => t.to)).toEqual([DEPOSIT]);
    const coin = scene({ held: { [DEPOSIT]: { [ETH]: 5n } }, refuse });
    expect(await coin.step({ ...back, sell: ETH, buy: USDC })).toMatchObject({ reason: 'not-worth' });
  });
});

describe('the gas that is left', () => {
  const sweep = { step: 'sweep', amount: 'max', minimum: '0', to: GAS_WALLET };

  it('goes back to the gas wallet, all or as much as is ours, without sending any first', async () => {
    const { step, transfers } = scene({ held: { [DEPOSIT]: { [ETH]: 50n } } });
    expect(await step(sweep)).toMatchObject({ status: 'ready', purpose: 'sweep', amount: '50', provider: null });
    expect(await step({ ...sweep, amount: '20' })).toMatchObject({ purpose: 'sweep', amount: '20' });
    const sent = { chain: ARBITRUM, asset: ETH, from: DEPOSIT, to: GAS_WALLET };
    expect(transfers).toEqual([
      { ...sent, amount: 'max' },
      { ...sent, amount: 20n },
    ]);
  });

  it('stays there when it is worth less than three times what sending it costs', async () => {
    const few = scene({ held: { [DEPOSIT]: { [ETH]: 8n } } });
    expect(await few.step(sweep)).toMatchObject({ status: 'refused', reason: 'not-worth' });
    const none = scene({ held: {}, refuse: new TransferRefusedError('insufficient-funds', 'fee') });
    expect(await none.step(sweep)).toMatchObject({ status: 'refused', reason: 'not-worth' });
    const odd = scene({ held: {}, refuse: new TransferRefusedError('rejected', 'the network says no') });
    expect(await odd.step(sweep)).toMatchObject({ status: 'refused', reason: 'rejected' });
  });
});

describe('the token accounts of an address on Solana', () => {
  const SOLANA = OWN_SWAP_SOLANA as ChainId;
  /** Public programs, good as addresses. */
  const AT = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
  const OURS = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
  const SOL = DEPOSIT_SWAP_COINS.sol.asset;
  const TOKEN = DEPOSIT_SWAP_COINS.usdcSolana.asset;
  const RENTS = { least: 329_600n, token: 767_350n };
  const SEND = RENTS.least + 600_000n;
  const on = { chain: SOLANA, address: AT, gasWallet: OURS, sell: TOKEN, buy: SOL, to: 'user' };
  const sweep = { ...on, step: 'sweep', amount: 'max', minimum: '0', to: OURS };

  interface Chain {
    native?: bigint;
    empty?: number;
    refuse?: Error;
    /** The address cannot pay for the account of who receives. */
    noRent?: boolean;
  }

  function solana({ native = 0n, empty = 0, refuse, noRent = false }: Chain) {
    const base = scene({ held: {} });
    const [provider] = base.deps.transfers as [TransferProvider];
    const sent: unknown[] = [];
    const low: boolean[] = [];
    const answer = (draft: { chain: ChainId; amount?: bigint | 'max' }): Promise<UnsignedTransfer> => {
      sent.push(draft);
      if (refuse) return Promise.reject(refuse);
      return Promise.resolve({
        chain: draft.chain,
        asset: SOL,
        amount: 754_475n,
        fee: 5n,
        maxFee: 5n,
        transaction: 'AQ==',
      });
    };
    const accounts: TokenAccountProvider = {
      id: 'rpc',
      supportsChain: (chain) => chain === SOLANA,
      rents: () => Promise.resolve(RENTS),
      openingCost: () => Promise.resolve(0n),
      prepareOpening: answer,
      prepareEmptying: answer,
    };
    const holdingsAndAccounts = ({ wallet, tokens }: Parameters<LiveHoldingsReader['liveHoldings']>[0]) =>
      Promise.resolve({
        holdings: new Map([
          [SOL, wallet.address === AT ? native : RICH] as const,
          ...tokens.map((token) => [token, 5n] as const),
        ]),
        emptyAccounts: empty,
      });
    const deps: OwnSwapJobDeps = {
      ...base.deps,
      readers: [{ ...base.deps.readers[0]!, supportsChain: () => true, holdingsAndAccounts }],
      transfers: [
        {
          ...provider,
          supportsChain: () => true,
          prepare: (draft) =>
            noRent && draft.from === AT
              ? Promise.reject(new TransferRefusedError('insufficient-funds', 'Not enough SOL'))
              : provider.prepare(draft),
        },
      ],
      accounts: [accounts],
      onLowGas: (_chain, isEmpty) => low.push(isEmpty),
    };
    const step = async (asked: object) =>
      prepareOwnStepResult.parse(await prepareOwnStep(deps, { ...ASK, ...on, ...asked }));
    return { step, sent, low, transfers: base.transfers };
  }

  it('opens the one of the deposit from the gas wallet', async () => {
    const { step, sent } = solana({});
    const opening = { step: 'account', amount: '0', minimum: '0', to: AT };
    expect(await step(opening)).toMatchObject({ status: 'ready', purpose: 'account', amount: '754475' });
    expect(sent).toEqual([{ chain: SOLANA, asset: TOKEN, owner: AT, payer: OURS }]);
    const poor = solana({ refuse: new TransferRefusedError('insufficient-funds', 'Not enough SOL') });
    expect(await poor.step(opening)).toMatchObject({ status: 'refused', reason: 'no-gas' });
    expect(poor.low).toEqual([true]);
  });

  it('sends the gas to open the account of the operator, the first time our fee is in that token', async () => {
    const fee = { step: 'fee', amount: '3', minimum: '0', to: 'operator' };
    const ready = solana({ native: SEND });
    expect(await ready.step(fee)).toMatchObject({ purpose: 'fee', amount: '3' });
    const short = solana({ native: SEND, noRent: true });
    expect(await short.step(fee)).toMatchObject({ purpose: 'gas', amount: String(RENTS.token + 600_000n) });
  });

  it('empties the address with its last transaction, of our gas or of a deposit in SOL', async () => {
    const { step, sent, transfers } = solana({ native: 100_000n, empty: 1 });
    expect(await step(sweep)).toMatchObject({ status: 'ready', purpose: 'sweep', amount: '754475' });
    expect(await step({ ...sweep, amount: '20' })).toMatchObject({ purpose: 'sweep' });
    const back = { step: 'refund', sell: SOL, buy: TOKEN, amount: 'max', minimum: '0' };
    expect(await step(back)).toMatchObject({ status: 'ready', purpose: 'refund' });
    const from = { chain: SOLANA, from: AT };
    expect(sent).toEqual([
      { ...from, to: OURS, amount: 'max' },
      { ...from, to: OURS, amount: 20n },
      { ...from, to: 'user', amount: 'max' },
    ]);
    expect(transfers).toEqual([]);
  });

  it('sends the gas to close an account where there is none, and nothing where there is no account', async () => {
    const refuse = new TransferRefusedError('insufficient-funds', 'Not enough SOL');
    const closing = solana({ native: 9n, empty: 1, refuse });
    expect(await closing.step(sweep)).toMatchObject({ status: 'ready', purpose: 'gas', amount: String(SEND - 9n) });
    expect(closing.transfers).toMatchObject([{ asset: SOL, from: OURS, to: AT }]);
    const bare = solana({ native: 9n, refuse });
    expect(await bare.step(sweep)).toMatchObject({ status: 'refused', reason: 'not-worth' });
  });

  it('reads the rents from the next node when one is down', async () => {
    const down = { supportsChain: () => true, rents: () => Promise.reject(new Error('502')) } as never;
    const up = { supportsChain: () => true, rents: () => Promise.resolve(RENTS) } as never;
    expect(await rentsOf([down, up])(SOLANA)).toEqual(RENTS);
    await expect(rentsOf([down])(SOLANA)).rejects.toThrow('502');
    await expect(rentsOf([])(SOLANA)).rejects.toThrow('nobody reads');
  });
});

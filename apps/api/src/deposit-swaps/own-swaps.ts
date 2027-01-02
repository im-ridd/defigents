import type {
  ConfirmOwnSwapPhraseBody,
  OwnSwapCostsResponse,
  OwnSwapCostView,
  OwnSwapPhraseResponse,
  OwnSwapsResponse,
} from '@defigents/api-contract';
import {
  addDecimals,
  compareDecimals,
  decimal,
  depositSwapCoin,
  OWN_SWAP_LIFE_MS,
  OWN_SWAP_CHAINS,
  OWN_SWAP_SHOWN_MS,
  OWN_SWAP_WATCHED_MS,
  ownSwapCoin,
  ownSwapSpent,
  parseAssetId,
  sumOwnSwapSpent,
  type AssetId,
  type ChainId,
  type DecimalString,
  type OwnSwapSpent,
  type SwapCoin,
} from '@defigents/core';
import type { AuditEvent, OwnSwapLedgerLine } from '@defigents/db';
import { requireRecentReauth, type SessionContext } from '../auth/session.ts';
import type { SessionPolicy } from '../config.ts';
import { NotFoundError, PlatformLimitError, SignerRefusedError, SwapRefusedError } from '../errors.ts';
import type { DepositSwapRepository } from './deposit-swap-repository.ts';
import type { OwnSwapGasReader } from './own-swap-gas.ts';
import type { DepositSwapSigner, OwnDepositsStatus, SwapTicketTerms } from './own-swap-signer.ts';

/**
 * The swaps through deposit addresses of ours (ADR 0063) as the API sees them: whether one can be opened now, its
 * address, and the operator's panel. The API never signs, and never sees a key but the phrase on its one way out.
 */

export interface OwnSwapsDeps {
  readonly signer: DepositSwapSigner;
  readonly gas: OwnSwapGasReader;
  readonly repository: Pick<DepositSwapRepository, 'coins' | 'kept' | 'ledger'>;
  /** The workspaces of the platform's own account; undefined for anybody else. */
  readonly operatorWorkspaces: (userId: string) => Promise<readonly string[] | undefined>;
  readonly audit: (userId: string, tenantIds: readonly string[], event: AuditEvent) => Promise<void>;
  readonly policy: SessionPolicy;
  readonly now?: () => Date;
}

/** An address just made, and until when it is good. */
export interface OpenedTicket {
  readonly depositAddress: string;
  readonly depositBefore: Date;
  readonly expiresAt: Date;
  readonly watchUntil: Date;
}

/** A quote is asked again every few seconds, and nothing of this changes that fast. */
const STATUS_MS = 10_000;

type GasWallet = NonNullable<OwnDepositsStatus['gasWallet']>;

const addressOn = (chain: ChainId, { evm, solana }: GasWallet): string => (chain.startsWith('solana:') ? solana : evm);

const stateOf = ({ phrase, paused, gasWallet }: OwnDepositsStatus): OwnSwapsResponse['state'] => {
  if (phrase !== 'confirmed') return phrase;
  if (gasWallet === null) return 'locked';
  return paused ? 'paused' : 'ready';
};

/** One swap with its transactions, as the operator reads it. */
function costView(
  line: OwnSwapLedgerLine,
  spent: OwnSwapSpent,
  coins: ReadonlyMap<AssetId, SwapCoin>,
): OwnSwapCostView {
  const coin = (asset: AssetId): OwnSwapCostView['sell'] => {
    const known = coins.get(asset);
    return known === undefined ? null : { symbol: known.symbol, network: known.network, decimals: known.decimals };
  };
  return {
    id: line.swapId,
    createdAt: line.createdAt.toISOString(),
    seenAt: line.seenAt?.toISOString() ?? null,
    stage: line.stage,
    chain: parseAssetId(line.sellAsset).chainId,
    sell: coin(line.sellAsset),
    buy: coin(line.buyAsset),
    sellAmount: line.sellAmount,
    fromGasWallet: line.fromGasWallet,
    feeApart: line.feeApart,
    spent,
    transactions: [...line.transactions],
    hitches: [...line.hitches],
  };
}

export class OwnSwapsService {
  readonly #deps: OwnSwapsDeps;
  readonly #now: () => Date;
  #known: { readonly at: number; readonly status: OwnDepositsStatus | undefined } | undefined;

  constructor(deps: OwnSwapsDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  /** Undefined when the signer does not answer. */
  async #status(): Promise<OwnDepositsStatus | undefined> {
    const now = this.#now().getTime();
    if (this.#known === undefined || now - this.#known.at >= STATUS_MS) {
      const status = await this.#deps.signer.depositsStatus().catch(() => undefined);
      this.#known = { at: now, status };
    }
    return this.#known.status;
  }

  /** Whether the deposits of a new swap can come to an address of ours now. */
  async ready(): Promise<boolean> {
    const status = await this.#status();
    return status !== undefined && stateOf(status) === 'ready';
  }

  /** Whether a swap worth `value` dollars could be opened now; one that nobody can value cannot. */
  async takes(value: DecimalString | undefined): Promise<boolean> {
    if (value === undefined) return false;
    const status = await this.#status();
    if (status === undefined || stateOf(status) !== 'ready') return false;
    const { perSwap, perDay, swappedToday } = status.limits;
    return (
      compareDecimals(value, decimal(perSwap)) <= 0 &&
      compareDecimals(addDecimals(decimal(swappedToday), value), decimal(perDay)) <= 0
    );
  }

  /** The wallet that pays the gas on a network; undefined while the signer does not tell it. */
  async gasWallet(chain: ChainId): Promise<string | undefined> {
    const wallet = (await this.#status())?.gasWallet ?? null;
    return wallet === null ? undefined : addressOn(chain, wallet);
  }

  /**
   * What a token of the gas wallet can be turned into, and where that wallet is: refused when it is not a token, or
   * when the wallet does not hold that much of it. What it may turn into gas in a day is for the signer to hold.
   */
  async refillOf(sell: AssetId, amount: bigint): Promise<{ readonly buy: AssetId; readonly wallet: string }> {
    const { chainId } = parseAssetId(sell);
    const buy = ownSwapCoin(chainId);
    if (buy === undefined || buy === sell) throw new SwapRefusedError('This coin cannot be turned into gas');
    const wallet = await this.gasWallet(chainId);
    if (wallet === undefined) throw new SwapRefusedError('The signer is locked, or does not answer: try again later');
    const held = await this.#deps.gas.token(chainId, wallet, sell);
    if (held === null) throw new SwapRefusedError('The gas wallet could not be read: try again in a minute');
    if (BigInt(held) < amount) throw new SwapRefusedError('The gas wallet holds less than this');
    return { buy, wallet };
  }

  /** A new address for this swap alone. The signer holds the terms against its own limits and prices. */
  async open(terms: Omit<SwapTicketTerms, 'expiresAt'>): Promise<OpenedTicket> {
    const now = this.#now().getTime();
    const expiresAt = new Date(now + OWN_SWAP_LIFE_MS);
    try {
      const depositAddress = await this.#deps.signer.openTicket({ ...terms, expiresAt });
      return {
        depositAddress,
        depositBefore: new Date(now + OWN_SWAP_SHOWN_MS),
        expiresAt,
        watchUntil: new Date(now + OWN_SWAP_WATCHED_MS),
      };
    } catch (error) {
      if (error instanceof PlatformLimitError) {
        throw new SwapRefusedError(
          'This route is over its limit, or cannot value these coins right now: try a smaller amount, or again later',
        );
      }
      if (error instanceof SignerRefusedError) {
        throw new SwapRefusedError('This route cannot pay one of these addresses: use an address of your own wallet');
      }
      throw error;
    }
  }

  async #operator(session: SessionContext, reauth: boolean): Promise<readonly string[]> {
    const workspaces = await this.#deps.operatorWorkspaces(session.userId);
    if (workspaces === undefined) throw new NotFoundError('Not found');
    if (reauth) requireRecentReauth(session, this.#deps.policy, this.#now());
    return workspaces;
  }

  async panel(session: SessionContext): Promise<OwnSwapsResponse> {
    await this.#operator(session, false);
    this.#known = undefined;
    const status = await this.#status();
    const kept = await this.#kept(session.userId);
    if (status === undefined) return { state: 'unreachable', gas: [], limits: null, kept };
    const { gasWallet, limits } = status;
    const gas = gasWallet === null ? [] : await Promise.all(OWN_SWAP_CHAINS.map((c) => this.#gasOn(c, gasWallet)));
    return { state: stateOf(status), gas: gas.flat(), limits, kept };
  }

  /** What the last swaps cost, transaction by transaction, and what held them up. */
  async costs(session: SessionContext): Promise<OwnSwapCostsResponse> {
    await this.#operator(session, false);
    const { repository } = this.#deps;
    const [lines, coins] = await Promise.all([repository.ledger(session.userId), repository.coins()]);
    const byAsset = new Map(coins.map((coin) => [coin.asset, coin]));
    const read = lines.map((line) => ({
      line,
      spent: ownSwapSpent(line.transactions, {
        gas: BigInt(line.gasKept),
        fee: BigInt(line.feeKept),
        feeApart: line.feeApart,
      }),
    }));
    return {
      totals: sumOwnSwapSpent(read.map(({ spent }) => spent)),
      swaps: read.map(({ line, spent }) => costView(line, spent, byAsset)),
    };
  }

  async #kept(userId: string): Promise<OwnSwapsResponse['kept']> {
    const { repository } = this.#deps;
    const [totals, coins] = await Promise.all([repository.kept(userId), repository.coins()]);
    const lines = await Promise.all(
      totals.map(async (total) => {
        const coin = coins.find(({ asset }) => asset === total.asset);
        if (coin === undefined) return [];
        const { asset, network, symbol, decimals } = coin;
        return [{ ...total, network, symbol, decimals, held: await this.#held(asset) }];
      }),
    );
    return lines.flat();
  }

  async #held(asset: AssetId): Promise<string | null> {
    const { chainId } = parseAssetId(asset);
    const wallet = await this.gasWallet(chainId);
    if (wallet === undefined) return null;
    const { gas } = this.#deps;
    return asset === ownSwapCoin(chainId) ? gas.balance(chainId, wallet) : gas.token(chainId, wallet, asset);
  }

  async #gasOn(chain: ChainId, wallet: GasWallet): Promise<OwnSwapsResponse['gas']> {
    const native = ownSwapCoin(chain);
    const coin = native && depositSwapCoin(native);
    if (coin === undefined) return [];
    const address = addressOn(chain, wallet);
    const { asset, network, symbol, decimals } = coin;
    const balance = await this.#deps.gas.balance(chain, address);
    return [{ asset, chain, network, symbol, decimals, address, balance }];
  }

  /** Shown once: nobody, not even the operator, can ask for it again once it is confirmed. */
  async createPhrase(session: SessionContext): Promise<OwnSwapPhraseResponse> {
    const workspaces = await this.#operator(session, true);
    const created = await this.#deps.signer.createDepositPhrase();
    await this.#deps.audit(session.userId, workspaces, { action: 'deposit_swap.phrase_created' });
    return created;
  }

  async confirmPhrase(session: SessionContext, body: ConfirmOwnSwapPhraseBody): Promise<OwnSwapsResponse> {
    const workspaces = await this.#operator(session, true);
    if (!(await this.#deps.signer.confirmDepositPhrase(body.answers))) {
      throw new SwapRefusedError('One of the words is wrong: check your copy of the phrase');
    }
    await this.#deps.audit(session.userId, workspaces, { action: 'deposit_swap.phrase_confirmed' });
    return this.panel(session);
  }

  async setPaused(session: SessionContext, paused: boolean): Promise<OwnSwapsResponse> {
    const workspaces = await this.#operator(session, !paused);
    await (paused ? this.#deps.signer.pauseDeposits() : this.#deps.signer.resumeDeposits());
    const action = paused ? 'deposit_swap.own_paused' : 'deposit_swap.own_resumed';
    await this.#deps.audit(session.userId, workspaces, { action });
    return this.panel(session);
  }
}

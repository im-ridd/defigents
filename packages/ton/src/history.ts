import {
  classifyTransaction,
  netMovements,
  normalizeTonAddress,
  tonFriendlyAddress,
  type AssetId,
  type AssetInfo,
  type ChainId,
  type HistoryProvider,
  type HistoryRequest,
  type HistoryStep,
  type LedgerMovement,
  type LedgerTransaction,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { jettonToken, TON, TON_DECIMALS, TON_LOGO, TON_MAINNET, TONAPI_URL, tonRawAddress } from './chain.ts';

/** Events per query (TonAPI allows up to 100). */
const PAGE_SIZE = 50;

/** Nanotons and logical times arrive as JSON numbers: bigint beyond 2^53 with `preciseIntegers`. */
const Int = z.union([z.number().int(), z.bigint()]);
const Account = z.object({ address: z.string() });
const Jetton = z.object({
  address: z.string(),
  name: z.string().nullish(),
  symbol: z.string().nullish(),
  decimals: z.number().int().min(0).max(255),
  image: z.string().nullish(),
  verification: z.string().nullish(),
});
type JettonPreview = z.infer<typeof Jetton>;
const Units = z.string().regex(/^\d+$/);

/** The actions that move value, as TonAPI describes them; the others move nothing we own. */
const ACTIONS = {
  TonTransfer: z.object({ sender: Account, recipient: Account, amount: Int }),
  JettonTransfer: z.object({
    sender: Account.nullish(),
    recipient: Account.nullish(),
    amount: Units,
    jetton: Jetton,
  }),
  JettonMint: z.object({ recipient: Account, amount: Units, jetton: Jetton }),
  JettonBurn: z.object({ sender: Account, amount: Units, jetton: Jetton }),
  JettonSwap: z.object({
    user_wallet: Account,
    amount_in: z.string(),
    amount_out: z.string(),
    ton_in: Int.nullish(),
    ton_out: Int.nullish(),
    jetton_master_in: Jetton.nullish(),
    jetton_master_out: Jetton.nullish(),
  }),
  SmartContractExec: z.object({ executor: Account, contract: Account, ton_attached: Int }),
  DepositStake: z.object({ staker: Account, pool: Account, amount: Int, implementation: z.string().nullish() }),
  WithdrawStake: z.object({ staker: Account, pool: Account, amount: Int, implementation: z.string().nullish() }),
} as const;
/** Liquid staking implementations: the TON leave the wallet for the pool's jetton. */
const LIQUID_STAKING: ReadonlySet<string> = new Set(['liquidTF']);
const STAKE_ACTIONS: ReadonlySet<string> = new Set(['DepositStake', 'WithdrawStake', 'WithdrawStakeRequest']);
/** Actions known to move no coin or token (NFTs are not tracked, as in the balances). */
const NO_VALUE = new Set(['NftItemTransfer', 'ContractDeploy', 'WithdrawStakeRequest', 'DomainRenew']);
/** Fields naming the account that started an action: when it is the wallet, the wallet pays the fee. */
const INITIATORS = ['sender', 'executor', 'user_wallet', 'staker'] as const;

const ActionSchema = z.looseObject({ type: z.string(), status: z.string() });
const EventSchema = z.object({
  event_id: z.string(),
  timestamp: z.number().int(),
  lt: Int,
  in_progress: z.boolean(),
  /** Fee (negative) or refund (positive) of the event for the account, in nanotons. */
  extra: Int,
  actions: z.array(ActionSchema),
});
export type TonEvent = z.infer<typeof EventSchema>;
const PageSchema = z.object({ events: z.array(EventSchema), next_from: Int.nullish() });

const StateSchema = z.object({
  v: z.literal(1),
  /** Logical time of the newest finished event read: catching up stops there. */
  newest: z.string().nullable(),
  /** `before_lt` of the next older page. */
  oldest: z.string().nullable(),
  done: z.boolean(),
});
type SyncState = z.infer<typeof StateSchema>;

function parseState(raw: string | undefined): SyncState {
  const initial: SyncState = { v: 1, newest: null, oldest: null, done: false };
  if (raw === undefined) return initial;
  try {
    const parsed = StateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : initial;
  } catch {
    return initial;
  }
}

interface Flow {
  readonly from: string | undefined;
  readonly to: string | undefined;
  readonly assetId: AssetId;
  readonly value: bigint;
}

const same = (account: { address: string } | null | undefined): string | undefined =>
  account ? normalizeTonAddress(account.address) : undefined;

function jettonId(jetton: JettonPreview | null | undefined): AssetId | undefined {
  return jetton ? jettonToken(jetton.address) : undefined;
}

/** Value flows of one action; undefined when the action may move value but cannot be read. */
function flowsOf(action: z.infer<typeof ActionSchema>, owner: string): Flow[] | undefined {
  const payload: unknown = action[action.type];
  const flow = (from: string | undefined, to: string | undefined, assetId: AssetId | undefined, value: bigint) =>
    assetId === undefined ? [] : [{ from, to, assetId, value }];
  switch (action.type) {
    case 'TonTransfer': {
      const a = ACTIONS.TonTransfer.safeParse(payload).data;
      return a && flow(same(a.sender), same(a.recipient), TON, BigInt(a.amount));
    }
    case 'JettonTransfer': {
      const a = ACTIONS.JettonTransfer.safeParse(payload).data;
      return a && flow(same(a.sender), same(a.recipient), jettonId(a.jetton), BigInt(a.amount));
    }
    case 'JettonMint': {
      const a = ACTIONS.JettonMint.safeParse(payload).data;
      return a && flow(undefined, same(a.recipient), jettonId(a.jetton), BigInt(a.amount));
    }
    case 'JettonBurn': {
      const a = ACTIONS.JettonBurn.safeParse(payload).data;
      return a && flow(same(a.sender), undefined, jettonId(a.jetton), BigInt(a.amount));
    }
    case 'JettonSwap':
      return swapFlows(ACTIONS.JettonSwap.safeParse(payload).data, owner);
    case 'SmartContractExec': {
      const a = ACTIONS.SmartContractExec.safeParse(payload).data;
      return a && flow(same(a.executor), same(a.contract), TON, BigInt(a.ton_attached));
    }
    case 'DepositStake':
    case 'WithdrawStake': {
      const a = ACTIONS.DepositStake.safeParse(payload).data;
      if (!a) return undefined;
      // TON in a nominator pool stay the wallet's (ADR 0026); liquid staking gives a jetton instead.
      if (!LIQUID_STAKING.has(a.implementation ?? '')) return [];
      const [from, to] =
        action.type === 'DepositStake' ? [same(a.staker), same(a.pool)] : [same(a.pool), same(a.staker)];
      return flow(from, to, TON, BigInt(a.amount));
    }
    default:
      return NO_VALUE.has(action.type) ? [] : undefined;
  }
}

/** A swap gives `in` (TON or a jetton) and takes `out` back, for the user's wallet. */
function swapFlows(swap: z.infer<typeof ACTIONS.JettonSwap> | undefined, owner: string): Flow[] | undefined {
  if (!swap) return undefined;
  const user = same(swap.user_wallet);
  if (user !== owner) return [];
  const leg = (jetton: JettonPreview | null | undefined, units: string, ton: bigint | number | null | undefined) =>
    jetton ? { assetId: jettonId(jetton), value: BigInt(units) } : { assetId: TON, value: BigInt(ton ?? 0) };
  const given = leg(swap.jetton_master_in, swap.amount_in, swap.ton_in);
  const taken = leg(swap.jetton_master_out, swap.amount_out, swap.ton_out);
  const out: Flow[] = [];
  if (given.assetId) out.push({ from: owner, to: undefined, assetId: given.assetId, value: given.value });
  if (taken.assetId) out.push({ from: undefined, to: owner, assetId: taken.assetId, value: taken.value });
  return out;
}

function initiatedBy(event: TonEvent, owner: string): boolean {
  return event.actions.some((action) => {
    const payload: unknown = action[action.type];
    if (typeof payload !== 'object' || payload === null) return false;
    return INITIATORS.some((key) => {
      const parsed = Account.safeParse((payload as Record<string, unknown>)[key]);
      return parsed.success && same(parsed.data) === owner;
    });
  });
}

/**
 * What a TON event (a trace started by one message) did to a wallet, from TonAPI's actions
 * (ADR 0017). Amounts are the exact ones of the messages. When the wallet started the event, the
 * fee is TonAPI's `extra` for the account; when someone else did, the gas the wallet spent to
 * receive (a few millionths of TON) is left out, so the movement stays a clean receive.
 */
export function tonMovements(owner: string, event: TonEvent, source: string): LedgerTransaction {
  const { deltas, parties, complete } = ownerFlows(event, owner);
  const initiated = initiatedBy(event, owner);
  const extra = BigInt(event.extra);
  // A refund larger than the fees (excess gas sent back) is TON received.
  if (initiated && extra > 0n) deltas.push({ assetId: TON, delta: extra });
  const movements = netMovements(deltas);
  const failed = event.actions.length > 0 && event.actions.every((a) => a.status !== 'ok');
  const status = failed ? 'failed' : 'success';
  const [counterparty] = parties;
  let fee: bigint | null = null;
  if (initiated) fee = extra < 0n ? -extra : 0n;
  return {
    chainId: TON_MAINNET,
    hash: event.event_id,
    blockNumber: BigInt(event.lt),
    timestamp: new Date(event.timestamp * 1000),
    status,
    movements,
    fee,
    feeAsset: TON,
    counterparty: counterparty === undefined ? null : tonFriendlyAddress(counterparty),
    kind: stakeOnly(event, movements) ? 'stake' : classifyTransaction(status, movements),
    complete,
    source,
  };
}

/** Staking with a nominator pool, nothing else: the TON stay the wallet's. */
function stakeOnly(event: TonEvent, movements: readonly LedgerMovement[]): boolean {
  return movements.length === 0 && event.actions.length > 0 && event.actions.every((a) => STAKE_ACTIONS.has(a.type));
}

/** The wallet's side of the successful actions, the other parties, and whether every action was read. */
function ownerFlows(
  event: TonEvent,
  owner: string,
): { deltas: LedgerMovement[]; parties: string[]; complete: boolean } {
  const deltas: LedgerMovement[] = [];
  const parties: string[] = [];
  let complete = true;
  for (const action of event.actions.filter((a) => a.status === 'ok')) {
    const flows = flowsOf(action, owner);
    if (flows === undefined) complete = false;
    for (const f of (flows ?? []).filter((x) => x.from === owner || x.to === owner)) {
      const sent = f.from === owner;
      deltas.push({ assetId: f.assetId, delta: sent ? -f.value : f.value });
      const other = sent ? f.to : f.from;
      if (other !== undefined && other !== owner) parties.push(other);
    }
  }
  return { deltas, parties, complete };
}

/** Jetton previews inside an action (one for transfers, two for swaps). */
function jettonsOf(action: z.infer<typeof ActionSchema>): JettonPreview[] {
  const payload: unknown = action[action.type];
  if (typeof payload !== 'object' || payload === null) return [];
  const fields = payload as Record<string, unknown>;
  return ['jetton', 'jetton_master_in', 'jetton_master_out'].flatMap((key) => {
    const parsed = Jetton.safeParse(fields[key]);
    return parsed.success ? [parsed.data] : [];
  });
}

/** Descriptive data of the jettons an event moved, from TonAPI's previews. */
function jettonAssets(events: readonly TonEvent[], fetchedAt: Date, source: string): AssetInfo[] {
  const out = new Map<AssetId, AssetInfo>();
  for (const jetton of events.flatMap((e) => e.actions.flatMap(jettonsOf))) {
    const assetId = jettonId(jetton);
    if (!assetId) continue;
    out.set(assetId, {
      assetId,
      decimals: jetton.decimals,
      symbol: jetton.symbol ?? undefined,
      name: jetton.name ?? undefined,
      logoUrl: jetton.image ?? undefined,
      spam: jetton.verification === 'blacklist' ? true : undefined,
      provenance: { source, fetchedAt },
    });
  }
  return [...out.values()];
}

export interface TonApiHistoryOptions {
  readonly apiKey?: string | undefined;
  /** Must be created with `preciseIntegers: true`. */
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
  /** Smaller in fixtures. */
  readonly pageSize?: number | undefined;
}

/**
 * TON history from TonAPI's account events (ADR 0017), newest first: each step catches up with
 * new events, then reads one older page. Events still in progress are left for the next step.
 */
export class TonApiHistory implements HistoryProvider {
  readonly id = 'tonapi-history';
  readonly #options: TonApiHistoryOptions;
  readonly #clock: Clock;

  constructor(options: TonApiHistoryOptions) {
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === TON_MAINNET;
  }

  async syncStep(request: HistoryRequest): Promise<HistoryStep> {
    const owner = request.wallet.namespace === 'ton' ? normalizeTonAddress(request.wallet.address) : undefined;
    if (request.chain !== TON_MAINNET || owner === undefined) {
      throw new ProviderError(this.#options.http.service, 'rejected', `${this.id}: chain or wallet not supported`);
    }
    const state = parseState(request.state);
    const events: TonEvent[] = [];
    if (state.newest !== null) events.push(...(await this.#catchUp(owner, state)));
    if (!state.done) {
      const page = await this.#page(owner, state.oldest ?? undefined);
      const finished = page.events.filter((e) => !e.in_progress);
      events.push(...finished);
      state.newest ??= finished[0] === undefined ? null : String(finished[0].lt);
      state.oldest = page.next_from ? String(page.next_from) : state.oldest;
      state.done = !page.next_from || page.events.length === 0;
    }
    const unique = [...new Map(events.map((e) => [e.event_id, e])).values()];
    const known = await request.known(unique.map((e) => e.event_id));
    const fresh = unique.filter((e) => !known.has(e.event_id));
    const transactions = fresh.map((e) => tonMovements(owner, e, this.id));
    const fetchedAt = new Date(this.#clock.now());
    const assets = jettonAssets(fresh, fetchedAt, this.id);
    if (transactions.length > 0) {
      assets.push({
        assetId: TON,
        decimals: TON_DECIMALS,
        logoUrl: TON_LOGO,
        provenance: { source: this.id, fetchedAt },
      });
    }
    return { transactions, assets, state: JSON.stringify(state), complete: state.done };
  }

  /** Finished events newer than the newest read, page after page. */
  async #catchUp(owner: string, state: SyncState): Promise<TonEvent[]> {
    const newest = BigInt(state.newest ?? '0');
    const out: TonEvent[] = [];
    let before: string | undefined;
    for (;;) {
      const page = await this.#page(owner, before);
      const newer = page.events.filter((e) => BigInt(e.lt) > newest);
      out.push(...newer);
      if (!page.next_from || newer.length < page.events.length || page.events.length === 0) break;
      before = String(page.next_from);
    }
    // An event still in progress is read again next time: the newest kept is older than all of them.
    let floor: bigint | undefined;
    for (const e of out.filter((x) => x.in_progress)) {
      if (floor === undefined || BigInt(e.lt) < floor) floor = BigInt(e.lt);
    }
    const finished = out.filter((e) => !e.in_progress && (floor === undefined || BigInt(e.lt) < floor));
    const top = finished[0];
    if (top) state.newest = String(top.lt);
    return finished;
  }

  async #page(owner: string, before: string | undefined): Promise<z.infer<typeof PageSchema>> {
    const params = new URLSearchParams({ limit: String(this.#options.pageSize ?? PAGE_SIZE) });
    if (before !== undefined) params.set('before_lt', before);
    const headers: Record<string, string> = this.#options.apiKey
      ? { authorization: `Bearer ${this.#options.apiKey}` }
      : {};
    const raw = await this.#options.http.json({
      url: `${TONAPI_URL}/v2/accounts/${encodeURIComponent(tonRawAddress(owner))}/events?${params.toString()}`,
      headers,
    });
    const parsed = PageSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.#options.http.service, 'invalid-response', 'account events');
    return parsed.data;
  }
}

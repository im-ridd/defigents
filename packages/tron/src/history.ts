import {
  classifyTransaction,
  netMovements,
  type AssetInfo,
  type ChainId,
  type HistoryProvider,
  type HistoryRequest,
  type HistoryStep,
  type LedgerKind,
  type LedgerStatus,
  type LedgerMovement,
  type LedgerTransaction,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { sha256 } from '@noble/hashes/sha2';
import { createBase58check, hex } from '@scure/base';
import { z } from 'zod';
import { TRON_MAINNET, TRONGRID_API, trc20Token, TRX, TRX_DECIMALS, TRX_LOGO } from './chain.ts';
import type { InternalCall, TronInternalIndex } from './tronscan.ts';
import { Sun } from './trongrid.ts';

/** Transactions listed per query. */
const PAGE_SIZE = 50;
/** Transactions rebuilt per step: two calls each. */
const TRANSACTIONS_PER_STEP = 20;
/** `Transfer(address,address,uint256)`: the event of every TRC-20 movement. */
const TRANSFER_TOPIC = 'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

const base58check = createBase58check(sha256);

/** A Tron address from its hex form, with or without the 0x41 prefix (or 32-byte padded, as in logs). */
export function tronAddressFromHex(text: string): string {
  return base58check.encode(hex.decode(`41${text.slice(-40)}`));
}

const ListSchema = z.object({
  data: z.array(
    z.object({
      txID: z.string().nullish(),
      transaction_id: z.string().nullish(),
      block_timestamp: z.number().int(),
      token_info: z
        .object({ address: z.string(), symbol: z.string(), name: z.string(), decimals: z.number().int() })
        .nullish(),
    }),
  ),
  meta: z.object({ fingerprint: z.string().nullish() }).nullish(),
});
type ListItem = z.infer<typeof ListSchema>['data'][number];

const TxSchema = z.object({
  txID: z.string(),
  raw_data: z.object({
    contract: z.array(
      z.object({
        type: z.string(),
        parameter: z.object({
          value: z.looseObject({
            owner_address: z.string().nullish(),
            to_address: z.string().nullish(),
            contract_address: z.string().nullish(),
            amount: Sun.nullish(),
            call_value: Sun.nullish(),
          }),
        }),
      }),
    ),
  }),
  ret: z.array(z.object({ contractRet: z.string().nullish() })).nullish(),
});
export type TronTransaction = z.infer<typeof TxSchema>;

const InfoSchema = z.object({
  id: z.string(),
  fee: Sun.nullish(),
  blockNumber: z.number().int(),
  blockTimeStamp: z.number().int(),
  withdraw_amount: Sun.nullish(),
  log: z
    .array(z.object({ address: z.string(), topics: z.array(z.string()).nullish(), data: z.string().nullish() }))
    .nullish(),
  internal_transactions: z
    .array(
      z.object({
        caller_address: z.string(),
        transferTo_address: z.string(),
        callValueInfo: z.array(z.object({ callValue: Sun.nullish(), tokenId: z.string().nullish() })).nullish(),
        rejected: z.boolean().nullish(),
      }),
    )
    .nullish(),
});
export type TronTransactionInfo = z.infer<typeof InfoSchema>;

const StreamSchema = z.object({
  /** Time of the newest transaction listed (ms): catching up starts there. */
  newest: z.number().nullable(),
  /** TronGrid cursor of the next older page. */
  fingerprint: z.string().nullable(),
  done: z.boolean(),
});
type StreamState = z.infer<typeof StreamSchema>;
type StreamPath = 'transactions' | 'transactions/trc20';

const InternalStreamSchema = z.object({
  /** Time of the newest internal call listed (ms): catching up starts there. */
  newest: z.number().nullable(),
  /** The older pages go on from this time (inclusive), skipping `offset` calls at it. */
  until: z.number().nullable(),
  offset: z.number().int().nonnegative(),
  done: z.boolean(),
});
export type InternalStream = z.infer<typeof InternalStreamSchema>;

const StateSchema = z.object({
  v: z.literal(1),
  /** TRX transactions (sent, received, contract calls) and TRC-20 transfers: listed separately. */
  streams: z.tuple([StreamSchema, StreamSchema]),
  /** Transactions of others that moved TRX through a contract, listed by an indexer (when there is one). */
  internal: InternalStreamSchema.optional(),
  /** Listed but not rebuilt yet. */
  pending: z.array(z.string()),
});
type SyncState = z.infer<typeof StateSchema>;

function parseState(raw: string | undefined): SyncState {
  const stream = (): StreamState => ({ newest: null, fingerprint: null, done: false });
  const initial: SyncState = { v: 1, streams: [stream(), stream()], pending: [] };
  if (raw === undefined) return initial;
  try {
    const parsed = StateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : initial;
  } catch {
    return initial;
  }
}

/** The internal calls since the newest one listed, then one older page while the list is not finished. */
async function discoverInternal(
  index: TronInternalIndex,
  owner: string,
  stream: InternalStream,
  hashes: Set<string>,
): Promise<void> {
  const collect = (calls: readonly InternalCall[]): void => {
    for (const call of calls) {
      hashes.add(call.hash);
      stream.newest = Math.max(stream.newest ?? 0, call.timestamp);
    }
  };
  if (stream.newest !== null) {
    const from = stream.newest;
    let offset = 0;
    let last = false;
    while (!last) {
      const page = await index.page(owner, { from, offset });
      collect(page.calls);
      offset += page.calls.length;
      last = page.last;
    }
  }
  if (stream.done) return;
  const page = await index.page(owner, { until: stream.until ?? undefined, offset: stream.offset });
  collect(page.calls);
  olderPageRead(stream, page.calls, page.last);
}

/**
 * Moves the cursor of the older pages past the calls just read: to the oldest time among them,
 * skipping the calls at that time already read (one transaction can hold many).
 */
export function olderPageRead(stream: InternalStream, calls: readonly InternalCall[], last: boolean): void {
  if (last || calls.length === 0) {
    stream.done = true;
    return;
  }
  const oldest = Math.min(...calls.map((c) => c.timestamp));
  const atOldest = calls.filter((c) => c.timestamp === oldest).length;
  if (oldest === stream.until) {
    stream.offset += atOldest;
  } else {
    stream.until = oldest;
    stream.offset = atOldest;
  }
}

/** Stake 2.0 and voting operations: TRX stay the account's (ADR 0026). */
const STAKING_CONTRACTS: ReadonlySet<string> = new Set([
  'FreezeBalanceV2Contract',
  'UnfreezeBalanceV2Contract',
  'WithdrawExpireUnfreezeContract',
  'CancelAllUnfreezeV2Contract',
  'DelegateResourceContract',
  'UnDelegateResourceContract',
  'VoteWitnessContract',
  'FreezeBalanceContract',
  'UnfreezeBalanceContract',
]);

function kindOf(type: string | undefined, status: LedgerStatus, movements: readonly LedgerMovement[]): LedgerKind {
  if (status === 'success' && type === 'WithdrawBalanceContract' && movements.length > 0) return 'reward';
  if (status === 'success' && type !== undefined && STAKING_CONTRACTS.has(type) && movements.length === 0) {
    return 'stake';
  }
  return classifyTransaction(status, movements);
}

interface Flow {
  readonly from: string;
  readonly to: string;
  readonly delta: LedgerMovement;
}

/** TRX moved by the transaction itself and by the contracts it called. */
function trxFlows(tx: TronTransaction, info: TronTransactionInfo, owner: string): Flow[] {
  const flows: Flow[] = [];
  const add = (from: string | null | undefined, to: string | null | undefined, value: bigint): void => {
    if (from && to && value > 0n) flows.push({ from, to, delta: { assetId: TRX, delta: value } });
  };
  const contract = tx.raw_data.contract[0];
  const value = contract?.parameter.value;
  if (contract?.type === 'TransferContract') add(value?.owner_address, value?.to_address, BigInt(value?.amount ?? 0));
  if (contract?.type === 'TriggerSmartContract') {
    add(value?.owner_address, value?.contract_address, BigInt(value?.call_value ?? 0));
  }
  // Voting rewards claimed: they come from the network, not from an account.
  if (contract?.type === 'WithdrawBalanceContract' && value?.owner_address === owner) {
    add('network', owner, BigInt(info.withdraw_amount ?? 0));
  }
  for (const internal of info.internal_transactions ?? []) {
    if (internal.rejected === true) continue;
    for (const call of internal.callValueInfo ?? []) {
      if (call.tokenId) continue;
      add(
        tronAddressFromHex(internal.caller_address),
        tronAddressFromHex(internal.transferTo_address),
        BigInt(call.callValue ?? 0),
      );
    }
  }
  return flows;
}

/** TRC-20 movements from the `Transfer` events (NFTs, with an indexed id, are left out). */
function tokenFlows(info: TronTransactionInfo): Flow[] {
  const flows: Flow[] = [];
  for (const log of info.log ?? []) {
    const [topic, from, to] = log.topics ?? [];
    if (topic !== TRANSFER_TOPIC || log.topics?.length !== 3 || !from || !to || !log.data) continue;
    flows.push({
      from: tronAddressFromHex(from),
      to: tronAddressFromHex(to),
      delta: { assetId: trc20Token(tronAddressFromHex(log.address)), delta: BigInt(`0x${log.data.slice(0, 64)}`) },
    });
  }
  return flows;
}

/**
 * What a Tron transaction did to a wallet, exactly (ADR 0017): TRX of the transaction and of the
 * internal calls, TRC-20 from the `Transfer` events. Staking moves no TRX for us (staked TRX is
 * still owned, as in the balances); TRC-10 tokens are not tracked, as in the balances. The fee is
 * paid by the account that signed.
 */
export function tronMovements(
  owner: string,
  tx: TronTransaction,
  info: TronTransactionInfo,
  source: string,
): LedgerTransaction {
  const result = tx.ret?.[0]?.contractRet;
  const status = result === undefined || result === null || result === 'SUCCESS' ? 'success' : 'failed';
  const signer = tx.raw_data.contract[0]?.parameter.value.owner_address ?? null;
  const flows = status === 'success' ? [...tokenFlows(info), ...trxFlows(tx, info, owner)] : [];
  const mine = flows.filter((f) => f.from === owner || f.to === owner);
  const movements = netMovements(
    mine.map((f) => ({ assetId: f.delta.assetId, delta: f.from === owner ? -f.delta.delta : f.delta.delta })),
  );
  const other = mine.map((f) => (f.from === owner ? f.to : f.from)).find((a) => a !== owner && a !== 'network');
  return {
    chainId: TRON_MAINNET,
    hash: tx.txID,
    blockNumber: BigInt(info.blockNumber),
    timestamp: new Date(info.blockTimeStamp),
    status,
    movements,
    fee: signer === owner ? BigInt(info.fee ?? 0) : null,
    feeAsset: TRX,
    counterparty: other ?? (signer === owner ? null : signer),
    kind: kindOf(tx.raw_data.contract[0]?.type, status, movements),
    complete: true,
    source,
  };
}

export interface TronGridHistoryOptions {
  readonly apiKey?: string | undefined;
  /** Must be created with `preciseIntegers: true`. */
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
  /** Smaller in fixtures. */
  readonly pageSize?: number | undefined;
  readonly transactionsPerStep?: number | undefined;
  /** Finds the transactions of others that moved TRX through a contract: without it they are missed. */
  readonly internal?: TronInternalIndex | undefined;
}

/**
 * Tron history from TronGrid (ADR 0017): its lists of TRX transactions and TRC-20 transfers find
 * the hashes, newest first; each transaction is then rebuilt from the confirmed chain data
 * (transaction + receipt), so one that moved TRX and tokens is complete whichever list found it.
 * TRX paid to the wallet by contracts in transactions signed by others are not in those lists: an
 * index of internal calls (Tronscan) finds them, when configured.
 */
export class TronGridHistory implements HistoryProvider {
  readonly id = 'trongrid-history';
  readonly #options: TronGridHistoryOptions;
  readonly #clock: Clock;

  constructor(options: TronGridHistoryOptions) {
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === TRON_MAINNET;
  }

  async syncStep(request: HistoryRequest): Promise<HistoryStep> {
    if (request.chain !== TRON_MAINNET || request.wallet.namespace !== 'tron') {
      throw new ProviderError(this.#options.http.service, 'rejected', `${this.id}: chain or wallet not supported`);
    }
    const owner = request.wallet.address;
    const state = parseState(request.state);
    const index = this.#options.internal;
    if (index) state.internal ??= { newest: null, until: null, offset: 0, done: false };
    const tokens = new Map<string, AssetInfo>();
    if (state.pending.length === 0) {
      const hashes = new Set<string>();
      const [native, trc20] = state.streams;
      await this.#discover(owner, 'transactions', native, hashes, tokens);
      await this.#discover(owner, 'transactions/trc20', trc20, hashes, tokens);
      if (index && state.internal) await discoverInternal(index, owner, state.internal, hashes);
      const known = await request.known([...hashes]);
      state.pending = [...hashes].filter((h) => !known.has(h));
    }
    const batch = state.pending.splice(0, this.#options.transactionsPerStep ?? TRANSACTIONS_PER_STEP);
    const transactions: LedgerTransaction[] = [];
    for (const hash of batch) transactions.push(await this.#rebuild(owner, hash));
    if (transactions.length > 0)
      tokens.set(TRX, this.#asset({ assetId: TRX, decimals: TRX_DECIMALS, logoUrl: TRX_LOGO }));
    const listed = state.streams.every((s) => s.done) && (!index || state.internal?.done === true);
    const complete = listed && state.pending.length === 0;
    return { transactions, assets: [...tokens.values()], state: JSON.stringify(state), complete };
  }

  /** New transactions since the newest listed, then one older page while the list is not finished. */
  async #discover(
    owner: string,
    path: StreamPath,
    stream: StreamState,
    hashes: Set<string>,
    tokens: Map<string, AssetInfo>,
  ): Promise<void> {
    const collect = (items: readonly ListItem[]): void => {
      for (const item of items) {
        const hash = item.txID ?? item.transaction_id;
        if (hash) hashes.add(hash);
        const token = item.token_info;
        if (token) {
          const { symbol, name, decimals } = token;
          const assetId = trc20Token(token.address);
          tokens.set(assetId, this.#asset({ assetId, symbol, name, decimals }));
        }
        stream.newest = Math.max(stream.newest ?? 0, item.block_timestamp);
      }
    };
    if (stream.newest !== null || stream.done) {
      const since = stream.newest ?? 0;
      let fingerprint: string | undefined;
      do {
        const page = await this.#list(owner, path, { min_timestamp: String(since), fingerprint });
        collect(page.data);
        fingerprint = page.meta?.fingerprint ?? undefined;
      } while (fingerprint !== undefined);
    }
    if (!stream.done) {
      const page = await this.#list(owner, path, { fingerprint: stream.fingerprint ?? undefined });
      collect(page.data);
      stream.fingerprint = page.meta?.fingerprint ?? null;
      stream.done = stream.fingerprint === null;
    }
  }

  async #list(
    owner: string,
    path: StreamPath,
    query: Record<string, string | undefined>,
  ): Promise<z.infer<typeof ListSchema>> {
    const params = new URLSearchParams({
      limit: String(this.#options.pageSize ?? PAGE_SIZE),
      only_confirmed: 'true',
    });
    for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, value);
    const raw = await this.#options.http.json({
      url: `${TRONGRID_API}/v1/accounts/${encodeURIComponent(owner)}/${path}?${params.toString()}`,
      headers: this.#headers(),
    });
    const parsed = ListSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.#options.http.service, 'invalid-response', 'transaction list');
    return parsed.data;
  }

  async #rebuild(owner: string, hash: string): Promise<LedgerTransaction> {
    const tx = TxSchema.safeParse(await this.#post('gettransactionbyid', { value: hash, visible: true }));
    const info = InfoSchema.safeParse(await this.#post('gettransactioninfobyid', { value: hash }));
    if (!tx.success || !info.success) {
      throw new ProviderError(this.#options.http.service, 'invalid-response', `transaction ${hash}`);
    }
    return tronMovements(owner, tx.data, info.data, this.id);
  }

  #post(method: string, body: Record<string, unknown>): Promise<unknown> {
    return this.#options.http.json({
      url: `${TRONGRID_API}/walletsolidity/${method}`,
      method: 'POST',
      headers: this.#headers(),
      body,
    });
  }

  #headers(): Record<string, string> {
    return this.#options.apiKey ? { 'TRON-PRO-API-KEY': this.#options.apiKey } : {};
  }

  #asset(info: Omit<AssetInfo, 'provenance'>): AssetInfo {
    return { ...info, provenance: { source: this.id, fetchedAt: new Date(this.#clock.now()) } };
  }
}

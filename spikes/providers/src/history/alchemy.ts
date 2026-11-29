import { z } from 'zod';
import { normalizeEvmToken, type EvmChain } from '../chains.ts';
import { errorText, jsonRpc } from '../http.ts';
import { endpoints } from '../truth/evm.ts';
import { NATIVE } from '../types.ts';
import { toBigInt } from '../util.ts';
import { applyCutoff, newHistoryRun, upsertItem, type Direction, type HistoryRun, type HistoryTransfer } from './types.ts';

const BASE_CATEGORIES = ['external', 'erc20', 'erc721', 'erc1155'];
/** "internal" (native value moved by contracts) is only available on some networks. */
const ALL_CATEGORIES = [...BASE_CATEGORIES, 'internal'];
const PAGE_SIZE = 1000;
const MAX_PAGES = 3;

const TransferSchema = z.object({
  hash: z.string(),
  from: z.string().nullish(),
  to: z.string().nullish(),
  category: z.string(),
  asset: z.string().nullish(),
  rawContract: z.object({ value: z.string().nullish(), address: z.string().nullish() }),
  metadata: z.object({ blockTimestamp: z.string().nullish() }).nullish(),
});

const ResultSchema = z.object({ transfers: z.array(TransferSchema), pageKey: z.string().nullish() });

type AlchemyTransfer = z.infer<typeof TransferSchema>;

interface Query {
  owner: string;
  chain: EvmChain;
  side: 'fromAddress' | 'toAddress';
}

/** Alchemy Transfers API: one query for outgoing and one for incoming transfers, per chain. */
export async function alchemyHistory(owner: string, chains: readonly EvmChain[]): Promise<HistoryRun> {
  const run = newHistoryRun('alchemy-transfers');
  for (const chain of chains) {
    const endpoint = endpoints(chain).find((e) => e.provider === 'alchemy-rpc');
    if (!endpoint) {
      run.notes.push('saltato: ALCHEMY_API_KEY mancante');
      return run;
    }
    await readChain(run, endpoint.url, chain, owner);
  }
  return run;
}

async function readChain(run: HistoryRun, url: string, chain: EvmChain, owner: string): Promise<void> {
  try {
    for (const side of ['fromAddress', 'toAddress'] as const) await readSide(run, url, { owner, chain, side });
    run.chainsOk.add(chain.id);
  } catch (error) {
    run.errors.push(`${chain.id}: ${errorText(error)}`);
  }
}

async function readSide(run: HistoryRun, url: string, query: Query): Promise<void> {
  try {
    await readPages(run, url, query, ALL_CATEGORIES);
  } catch (error) {
    if (!/internal|categor/i.test(errorText(error))) throw error;
    if (query.side === 'fromAddress') run.notes.push(`${query.chain.id}: categoria "internal" non supportata`);
    await readPages(run, url, query, BASE_CATEGORIES);
  }
}

async function readPages(run: HistoryRun, url: string, query: Query, category: string[]): Promise<void> {
  let pageKey: string | undefined;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const params = {
      fromBlock: '0x0',
      toBlock: 'latest',
      [query.side]: query.owner,
      category,
      withMetadata: true,
      excludeZeroValue: false,
      maxCount: `0x${PAGE_SIZE.toString(16)}`,
      order: 'desc',
      ...(pageKey ? { pageKey } : {}),
    };
    const result = ResultSchema.parse(await jsonRpc('alchemy-rpc', url, 'alchemy_getAssetTransfers', [params]));
    for (const transfer of result.transfers) addTransfer(run, query, transfer);
    pageKey = result.pageKey ?? undefined;
    if (!pageKey) return;
  }
  const oldest = run.items.size > 0 ? oldestTimestamp(run, query.chain.id) : undefined;
  applyCutoff(run, oldest);
  run.notes.push(`${query.chain.id} ${query.side}: fermato dopo ${MAX_PAGES} pagine`);
}

function oldestTimestamp(run: HistoryRun, chain: string): number | undefined {
  let oldest: number | undefined;
  for (const item of run.items.values()) {
    if (item.chain !== chain || item.timestamp === undefined) continue;
    oldest = oldest === undefined ? item.timestamp : Math.min(oldest, item.timestamp);
  }
  return oldest;
}

function addTransfer(run: HistoryRun, query: Query, transfer: AlchemyTransfer): void {
  const timestamp = transfer.metadata?.blockTimestamp ? Date.parse(transfer.metadata.blockTimestamp) : undefined;
  upsertItem(run, {
    chain: query.chain.id,
    hash: transfer.hash,
    timestamp,
    kinds: [transfer.category],
    application: undefined,
    spam: undefined,
    transfers: toFungible(query, transfer),
  });
}

function toFungible(query: Query, transfer: AlchemyTransfer): HistoryTransfer[] {
  const isNative = transfer.category === 'external' || transfer.category === 'internal';
  if (!isNative && transfer.category !== 'erc20') return [];
  const raw = toBigInt(transfer.rawContract.value);
  if (raw === undefined || raw === 0n) return [];
  const direction: Direction = query.side === 'fromAddress' ? 'out' : 'in';
  const token = isNative ? NATIVE : normalizeEvmToken(query.chain, transfer.rawContract.address);
  return [{ token, symbol: transfer.asset ?? undefined, direction, raw }];
}

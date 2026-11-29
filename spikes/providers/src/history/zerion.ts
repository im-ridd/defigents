import { z } from 'zod';
import { chainById, EVM_CHAINS, normalizeEvmToken } from '../chains.ts';
import { env } from '../env.ts';
import { errorText, fetchJson } from '../http.ts';
import { ZERION_BASE_URL, zerionChainMap, zerionHeaders } from '../providers/zerion.ts';
import { toBigInt } from '../util.ts';
import { applyCutoff, newHistoryRun, upsertItem, type HistoryRun, type HistoryTransfer } from './types.ts';

const PAGE_SIZE = 100;
/** Each page costs one call out of the ~300/day of the free tier. */
const MAX_PAGES = 4;

const TransferSchema = z.object({
  direction: z.string(),
  quantity: z.object({ int: z.string() }),
  fungible_info: z
    .object({
      symbol: z.string().nullish(),
      implementations: z.array(z.object({ chain_id: z.string(), address: z.string().nullable() })).nullish(),
    })
    .nullish(),
});

const TxSchema = z.object({
  attributes: z.object({
    operation_type: z.string(),
    hash: z.string(),
    mined_at: z.string().nullish(),
    flags: z.object({ is_trash: z.boolean().nullish() }).nullish(),
    application_metadata: z.object({ name: z.string().nullish() }).nullish(),
    transfers: z.array(TransferSchema).nullish(),
  }),
  relationships: z.object({ chain: z.object({ data: z.object({ id: z.string() }) }) }),
});

const PageSchema = z.object({
  data: z.array(TxSchema),
  links: z.object({ next: z.string().nullish() }).nullish(),
});

type ZerionTx = z.infer<typeof TxSchema>;

/** Zerion transactions: already interpreted (trade, deposit, borrow, claim...) across every chain in one feed. */
export async function zerionHistory(owner: string): Promise<HistoryRun> {
  const run = newHistoryRun('zerion-transactions');
  const key = env('ZERION_API_KEY');
  if (!key) {
    run.notes.push('saltato: ZERION_API_KEY mancante');
    return run;
  }
  try {
    const map = await zerionChainMap(key);
    await readPages(run, key, owner, map);
    const known = new Set(map.values());
    for (const c of EVM_CHAINS) if (known.has(c.id)) run.chainsOk.add(c.id);
  } catch (error) {
    run.errors.push(errorText(error));
  }
  return run;
}

async function readPages(run: HistoryRun, key: string, owner: string, map: Map<string, string>): Promise<void> {
  const query = new URLSearchParams({ currency: 'usd', 'page[size]': String(PAGE_SIZE), 'filter[trash]': 'no_filter' });
  let url: string | undefined = `${ZERION_BASE_URL}/wallets/${owner}/transactions/?${query.toString()}`;
  for (let page = 1; page <= MAX_PAGES && url; page++) {
    const result = PageSchema.parse(await fetchJson('zerion', url, { headers: zerionHeaders(key) }));
    for (const tx of result.data) addTx(run, tx, map);
    url = result.links?.next ?? undefined;
  }
  if (!url) return;
  const timestamps = [...run.items.values()].flatMap((i) => (i.timestamp === undefined ? [] : [i.timestamp]));
  applyCutoff(run, timestamps.length > 0 ? Math.min(...timestamps) : undefined);
  run.notes.push(`fermato dopo ${MAX_PAGES} pagine (${MAX_PAGES * PAGE_SIZE} transazioni)`);
}

function addTx(run: HistoryRun, tx: ZerionTx, map: Map<string, string>): void {
  const zerionChain = tx.relationships.chain.data.id;
  const chain = map.get(zerionChain) ?? `zerion:${zerionChain}`;
  const attributes = tx.attributes;
  upsertItem(run, {
    chain,
    hash: attributes.hash,
    timestamp: attributes.mined_at ? Date.parse(attributes.mined_at) : undefined,
    kinds: [attributes.operation_type],
    application: attributes.application_metadata?.name ?? undefined,
    spam: attributes.flags?.is_trash ?? undefined,
    transfers: (attributes.transfers ?? []).flatMap((t) => toTransfer(t, zerionChain, chain)),
  });
}

function toTransfer(transfer: z.infer<typeof TransferSchema>, zerionChain: string, chain: string): HistoryTransfer[] {
  if (transfer.direction !== 'in' && transfer.direction !== 'out') return [];
  const info = transfer.fungible_info;
  const raw = toBigInt(transfer.quantity.int);
  if (!info || raw === undefined || raw === 0n) return [];
  const address = info.implementations?.find((i) => i.chain_id === zerionChain)?.address ?? null;
  return [{ token: normalizeEvmToken(chainById(chain), address), symbol: info.symbol ?? undefined, direction: transfer.direction, raw }];
}

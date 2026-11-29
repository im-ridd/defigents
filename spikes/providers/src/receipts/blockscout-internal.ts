import { z } from 'zod';
import { chainById } from '../chains.ts';
import { env } from '../env.ts';
import { fetchJson } from '../http.ts';
import { toBigInt } from '../util.ts';
import type { InternalTransfer, InternalTransferSource } from './ports.ts';

const MAX_PAGES = 5;

const PageSchema = z.object({
  items: z.array(
    z.object({
      from: z.object({ hash: z.string() }).nullish(),
      to: z.object({ hash: z.string() }).nullish(),
      value: z.string().nullish(),
      success: z.boolean().nullish(),
    }),
  ),
  next_page_params: z.record(z.string(), z.union([z.string(), z.number()])).nullish(),
});

/** Internal native transfers of one tx from Blockscout PRO API (free on the chains its plan includes). */
export const blockscoutInternalSource: InternalTransferSource = {
  id: 'blockscout-internal',
  async getInternalTransfers(chain: string, hash: string): Promise<InternalTransfer[]> {
    const key = env('BLOCKSCOUT_API_KEY');
    const config = chainById(chain);
    if (!key || !config) throw new Error('BLOCKSCOUT_API_KEY mancante o chain non in registro');
    const out: InternalTransfer[] = [];
    let params: Record<string, string> = { apikey: key };
    for (let page = 1; page <= MAX_PAGES; page++) {
      const url = `https://api.blockscout.com/${config.chainId}/api/v2/transactions/${hash}/internal-transactions?${new URLSearchParams(params).toString()}`;
      const result = PageSchema.parse(await fetchJson('blockscout', url));
      for (const item of result.items) {
        const value = toBigInt(item.value) ?? 0n;
        if (item.success === false || value === 0n || !item.from || !item.to) continue;
        out.push({ from: item.from.hash.toLowerCase(), to: item.to.hash.toLowerCase(), value });
      }
      if (!result.next_page_params) return out;
      params = { apikey: key, ...Object.fromEntries(Object.entries(result.next_page_params).map(([k, v]) => [k, String(v)])) };
    }
    return out;
  },
};

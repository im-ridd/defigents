import { z } from 'zod';
import { chainById } from '../chains.ts';
import { env } from '../env.ts';
import { etherscanCall } from '../providers/etherscan.ts';
import { toBigInt } from '../util.ts';
import type { InternalTransfer, InternalTransferSource } from './ports.ts';

const RowSchema = z.object({ from: z.string(), to: z.string(), value: z.string(), isError: z.string().nullish() });

/** Internal native transfers of one tx from Etherscan v2 (only on chains included in the free tier). */
export const etherscanInternalSource: InternalTransferSource = {
  id: 'etherscan-internal',
  async getInternalTransfers(chain: string, hash: string): Promise<InternalTransfer[]> {
    const key = env('ETHERSCAN_API_KEY');
    const config = chainById(chain);
    if (!key || !config) throw new Error('ETHERSCAN_API_KEY mancante o chain non in registro');
    const rows = z.array(RowSchema).parse(
      await etherscanCall(key, { chainid: String(config.chainId), module: 'account', action: 'txlistinternal', txhash: hash }),
    );
    return rows
      .filter((r) => r.isError !== '1')
      .map((r) => ({ from: r.from.toLowerCase(), to: r.to.toLowerCase(), value: toBigInt(r.value) ?? 0n }))
      .filter((t) => t.value > 0n);
  },
};

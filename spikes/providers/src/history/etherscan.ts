import { z } from 'zod';
import { normalizeEvmToken, type EvmChain } from '../chains.ts';
import { env } from '../env.ts';
import { errorText } from '../http.ts';
import { etherscanCall } from '../providers/etherscan.ts';
import { NATIVE } from '../types.ts';
import { toBigInt } from '../util.ts';
import { applyCutoff, newHistoryRun, upsertItem, type HistoryRun, type HistoryTransfer } from './types.ts';

const PAGE_SIZE = 1000;

const RowSchema = z.object({
  hash: z.string(),
  timeStamp: z.string(),
  from: z.string(),
  to: z.string().nullish(),
  value: z.string().nullish(),
  contractAddress: z.string().nullish(),
  tokenSymbol: z.string().nullish(),
  isError: z.string().nullish(),
});

type Row = z.infer<typeof RowSchema>;

const LISTS = [
  { action: 'txlist', kind: 'normal', token: false },
  { action: 'txlistinternal', kind: 'internal', token: false },
  { action: 'tokentx', kind: 'erc20', token: true },
] as const;

/** Etherscan v2 (free tier): normal, internal and ERC-20 lists, first 1,000 rows each. */
export async function etherscanHistory(owner: string, chains: readonly EvmChain[]): Promise<HistoryRun> {
  const run = newHistoryRun('etherscan');
  const key = env('ETHERSCAN_API_KEY');
  if (!key) {
    run.notes.push('saltato: ETHERSCAN_API_KEY mancante');
    return run;
  }
  for (const chain of chains) await readChain(run, key, owner, chain);
  return run;
}

async function readChain(run: HistoryRun, key: string, owner: string, chain: EvmChain): Promise<void> {
  try {
    for (const list of LISTS) {
      const rows = z.array(RowSchema).parse(
        await etherscanCall(key, {
          chainid: String(chain.chainId),
          module: 'account',
          action: list.action,
          address: owner,
          page: '1',
          offset: String(PAGE_SIZE),
          sort: 'desc',
        }),
      );
      for (const row of rows) addRow(run, chain, owner, row, list);
      if (rows.length >= PAGE_SIZE) {
        applyCutoff(run, Number(rows.at(-1)?.timeStamp) * 1000);
        run.notes.push(`${chain.id} ${list.action}: troncato a ${PAGE_SIZE} righe`);
      }
    }
    run.chainsOk.add(chain.id);
  } catch (error) {
    run.errors.push(`${chain.id}: ${errorText(error)}`);
  }
}

function addRow(run: HistoryRun, chain: EvmChain, owner: string, row: Row, list: (typeof LISTS)[number]): void {
  upsertItem(run, {
    chain: chain.id,
    hash: row.hash,
    timestamp: Number(row.timeStamp) * 1000,
    kinds: [row.isError === '1' ? `${list.kind}-fallita` : list.kind],
    application: undefined,
    spam: undefined,
    transfers: row.isError === '1' ? [] : toTransfers(chain, owner, row, list.token),
  });
}

function toTransfers(chain: EvmChain, owner: string, row: Row, isToken: boolean): HistoryTransfer[] {
  const raw = toBigInt(row.value);
  if (raw === undefined || raw === 0n) return [];
  const from = row.from.toLowerCase();
  const to = row.to?.toLowerCase();
  if (from === to) return [];
  const direction = from === owner ? 'out' : 'in';
  if (direction === 'in' && to !== owner) return [];
  const token = isToken ? normalizeEvmToken(chain, row.contractAddress) : NATIVE;
  return [{ token, symbol: row.tokenSymbol ?? undefined, direction, raw }];
}

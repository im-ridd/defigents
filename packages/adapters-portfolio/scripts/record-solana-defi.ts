/**
 * Records the Solana DeFi fixtures (ADR 0046), no key needed. The wallets are given on the command
 * line and are not in the repository: in the fixtures they, their loans and their positions get
 * made-up addresses. Run manually:
 * `node scripts/record-solana-defi.ts <loans wallet> <vaults wallet> <jupiter earn wallet> <jupiter loans wallet>`.
 */
import { walletAddress } from '@defigents/core';
import { recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { SOLANA_MAINNET } from '@defigents/solana';
import { JupiterLendPositions, KaminoPositions } from '../src/index.ts';
import { client, pick, save, SHOWN, type Json } from './recording.ts';

const [loans, vaults, earn, borrow] = process.argv.slice(2);
if (!loans || !vaults || !earn || !borrow) throw new Error('four wallets wanted, see the header');

/** The addresses that tell whose wallet it is, replaced everywhere. */
function anonymous(exchanges: readonly RecordedExchange[], wallet: string): RecordedExchange[] {
  let text = JSON.stringify(exchanges).replaceAll(wallet, SHOWN);
  const personal = new Set([...text.matchAll(/"(?:obligation|ticket)":"(\w+)"/g)].map((m) => m[1] ?? ''));
  for (const [i, address] of [...personal].entries()) text = text.replaceAll(address, `Personal${String(i + 1)}`);
  return JSON.parse(text) as RecordedExchange[];
}

for (const [file, address] of [
  ['kamino-loans.json', loans],
  ['kamino-vaults.json', vaults],
] as const) {
  const recorder = recordingFetch([]);
  const report = await new KaminoPositions({ http: client('kamino', recorder.fetch, 500) }).getPositions({
    wallet: walletAddress('solana', address),
    chains: [SOLANA_MAINNET],
  });
  console.warn(`${file}: ${report.positions.map((p) => p.label).join(', ')} ${JSON.stringify(report.failed)}`);
  save(file, anonymous(recorder.exchanges, address));
}

const TOKEN = ['address', 'uiSymbol', 'name', 'decimals', 'logoUrl', 'price'];
/** Only the fields the adapter reads of a Jupiter answer. */
function trim(item: Json): Json {
  if (item.token) {
    const token = item.token as Json;
    return {
      token: { ...pick(token, ['totalRate']), asset: pick(token.asset as Json, TOKEN) },
      underlyingAssets: item.underlyingAssets,
    };
  }
  const vault = item.vault as Json;
  return {
    ...pick(item, ['id', 'vaultId', 'supply', 'borrow']),
    vault: {
      ...pick(vault, ['supplyRate', 'borrowRate', 'liquidationThreshold']),
      supplyToken: pick(vault.supplyToken as Json, TOKEN),
      borrowToken: pick(vault.borrowToken as Json, TOKEN),
    },
  };
}

// Deposits of one wallet and loans of another, shown as the same one.
const lend: RecordedExchange[] = [];
for (const [address, part] of [
  [earn, '/earn/'],
  [borrow, '/borrow/'],
] as const) {
  const recorder = recordingFetch([]);
  await new JupiterLendPositions({ http: client('jupiter', recorder.fetch, 2100) }).getPositions({
    wallet: walletAddress('solana', address),
    chains: [SOLANA_MAINNET],
  });
  const kept = recorder.exchanges.filter((e) => e.request.url.includes(part));
  for (const e of anonymous(kept, address)) {
    lend.push({ ...e, response: { ...e.response, body: (e.response.body as Json[]).map(trim) } });
  }
}
save('jupiter-lend.json', lend);

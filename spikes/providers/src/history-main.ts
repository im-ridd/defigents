import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { selectChains } from './chains.ts';
import { loadWallets, type Wallet } from './config.ts';
import { loadEnv, redact, SPIKE_ROOT } from './env.ts';
import { allMetrics, errorText } from './http.ts';
import { alchemyHistory } from './history/alchemy.ts';
import { compareHistory, verifySample } from './history/compare.ts';
import { etherscanHistory } from './history/etherscan.ts';
import { renderHistoryReport, type WalletHistory } from './history/report.ts';
import { zerionHistory } from './history/zerion.ts';
import { percent } from './util.ts';

async function analyze(wallet: Wallet): Promise<WalletHistory> {
  const { chains } = selectChains(wallet.chains);
  const runs = await Promise.all([
    zerionHistory(wallet.address),
    alchemyHistory(wallet.address, chains),
    etherscanHistory(wallet.address, chains),
  ]);
  const { onlyOne, ...comparison } = compareHistory(runs);
  const verifications = await verifySample(onlyOne);
  return { wallet, runs, comparison: { ...comparison, verifications } };
}

function jsonReplacer(_key: string, value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Map) return Object.fromEntries(value);
  if (value instanceof Set) return [...value];
  return value;
}

function printSummary(results: readonly WalletHistory[]): void {
  for (const h of results) {
    const total = h.comparison.chains.reduce((s, c) => s + c.union, 0);
    console.log(`\n${h.wallet.label}: ${total} transazioni (unione) su ${h.comparison.chains.length} chain`);
    for (const run of h.runs) {
      const found = h.comparison.chains.reduce((s, c) => s + (c.coverage.find((p) => p.provider === run.provider)?.found ?? 0), 0);
      console.log(`  ${run.provider.padEnd(20)} ${String(found).padStart(5)} (${percent(found, total)})  errori ${run.errors.length}`);
    }
    const missing = h.comparison.verifications.filter((v) => v.exists === false).length;
    console.log(`  verificate on-chain ${h.comparison.verifications.length}, inesistenti ${missing}`);
    const a = h.comparison.agreement;
    console.log(`  importi Zerion = Alchemy: ${a.agree}/${a.compared}`);
  }
}

async function main(): Promise<void> {
  loadEnv();
  const wallets = loadWallets().wallets.filter((w) => w.family === 'evm');
  console.log(`Storico per ${wallets.length} wallet EVM`);
  const results = await Promise.all(wallets.map(analyze));

  const generatedAt = new Date();
  const stamp = generatedAt.toISOString().replace(/[:.]/g, '-');
  const outputDir = resolve(SPIKE_ROOT, 'output');
  mkdirSync(outputDir, { recursive: true });
  const reportPath = resolve(outputDir, `history-${stamp}.md`);
  writeFileSync(reportPath, redact(renderHistoryReport(generatedAt, results, allMetrics())));
  writeFileSync(resolve(outputDir, `history-raw-${stamp}.json`), redact(JSON.stringify(results, jsonReplacer, 2)));
  printSummary(results);
  console.log(`\nReport: ${reportPath}`);
}

main().catch((error: unknown) => {
  console.error(`Errore: ${errorText(error)}`);
  process.exitCode = 1;
});

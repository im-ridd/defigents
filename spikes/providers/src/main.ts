import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { analyzeEvmWallet, analyzeSolanaWallet, type WalletAnalysis } from './analyze.ts';
import { loadWallets, type Wallet } from './config.ts';
import { filledKeys, loadEnv, redact, SPIKE_ROOT } from './env.ts';
import { allMetrics, errorText } from './http.ts';
import { readGraphene, type GrapheneReport } from './providers/graphene.ts';
import { renderReport } from './report.ts';
import { readHyperliquid, type HyperliquidReport } from './venues/hyperliquid.ts';
import { percent, usd } from './util.ts';

function analyzeWallet(wallet: Wallet): Promise<WalletAnalysis> | undefined {
  if (wallet.family === 'evm') return analyzeEvmWallet(wallet);
  if (wallet.family === 'solana') return analyzeSolanaWallet(wallet);
  return undefined;
}

function grapheneTasks(wallets: readonly Wallet[]): Promise<GrapheneReport>[] {
  return wallets.flatMap((w) => (w.family === 'steem' || w.family === 'hive' ? [readGraphene(w.family, w.address)] : []));
}

/** Serialises Maps, Sets and bigints so the raw dump can be inspected later. */
function jsonReplacer(_key: string, value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Map) return Object.fromEntries(value);
  if (value instanceof Set) return [...value];
  return value;
}

function printDefi(analysis: WalletAnalysis): void {
  for (const a of analysis.aave?.accounts ?? []) {
    const hf = a.healthFactor === undefined ? '∞' : a.healthFactor.toFixed(3);
    console.log(`  Aave v3 ${a.chain}: collaterale ${usd(a.collateralUsd)}, debito ${usd(a.debtUsd)}, HF ${hf}`);
    for (const r of a.reserves) {
      const value = r.suppliedUsd === undefined ? '?' : usd(r.suppliedUsd);
      console.log(`    ${r.symbol ?? r.asset}: depositato ${value}, collaterale ${r.usedAsCollateral ? 'sì' : 'no'}`);
    }
  }
  for (const p of analysis.defi) console.log(`  Zerion DeFi: ${p.protocol} ${p.type} ${p.symbol} su ${p.chain} = ${usd(p.usd)}`);
}

function printSummary(
  wallets: readonly WalletAnalysis[],
  graphene: readonly GrapheneReport[],
  hyperliquid: readonly HyperliquidReport[],
): void {
  for (const analysis of wallets) {
    console.log(`\n${analysis.wallet.label} (${analysis.wallet.family}) — valore on-chain ${usd(analysis.truthUsd)}`);
    for (const total of analysis.totals) {
      const coverage = total.available ? percent(total.coveredUsd, total.truthUsd) : 'n/d';
      const errors = analysis.runs.find((r) => r.provider === total.provider)?.errors.length ?? 0;
      console.log(`  ${total.provider.padEnd(18)} copertura ${coverage.padStart(6)}  errori ${errors}`);
    }
    printDefi(analysis);
  }
  for (const hl of hyperliquid) {
    const accounts = hl.accounts.map((a) => `${a.dex} ${usd(a.accountValue)}`).join(', ');
    const spot = hl.spot.filter((b) => b.total !== 0).map((b) => `${b.coin} ${b.total}`).join(', ') || 'nessuno';
    console.log(`\nHyperliquid ${hl.address.slice(0, 6)}…: conti [${accounts}], spot [${spot}], posizioni ${hl.positions.length}, errori ${hl.errors.length}`);
  }
  for (const report of graphene) {
    const ok = report.nodes.filter((n) => n.balances).length;
    console.log(`\n${report.family} @${report.account}: ${ok}/${report.nodes.length} nodi ok, concordi: ${report.consistent ? 'sì' : 'no'}`);
  }
}

async function main(): Promise<void> {
  loadEnv();
  const { wallets, venues, skipped } = loadWallets();
  console.log(`Wallet: ${wallets.length} da analizzare, ${skipped.length} esclusi. Chiavi: ${filledKeys().join(', ')}`);
  const unsupported = venues.filter((v) => v.venue !== 'hyperliquid').map((v) => v.venue);
  if (unsupported.length > 0) console.log(`Venue non ancora implementate nello spike: ${[...new Set(unsupported)].join(', ')}`);

  const [analyses, graphene, hyperliquid] = await Promise.all([
    Promise.all(wallets.flatMap((w) => analyzeWallet(w) ?? [])),
    Promise.all(grapheneTasks(wallets)),
    Promise.all(venues.filter((v) => v.venue === 'hyperliquid').map((v) => readHyperliquid(v.address))),
  ]);

  const generatedAt = new Date();
  const stamp = generatedAt.toISOString().replace(/[:.]/g, '-');
  const outputDir = resolve(SPIKE_ROOT, 'output');
  mkdirSync(outputDir, { recursive: true });
  const report = renderReport({
    generatedAt,
    filledKeys: filledKeys(),
    skippedWallets: skipped,
    wallets: analyses,
    graphene,
    hyperliquid,
    metrics: allMetrics(),
  });
  const reportPath = resolve(outputDir, `report-${stamp}.md`);
  writeFileSync(reportPath, redact(report));
  writeFileSync(
    resolve(outputDir, `raw-${stamp}.json`),
    redact(JSON.stringify({ analyses, graphene, hyperliquid, metrics: allMetrics() }, jsonReplacer, 2)),
  );

  printSummary(analyses, graphene, hyperliquid);
  console.log(`\nReport: ${reportPath}`);
}

main().catch((error: unknown) => {
  console.error(`Errore: ${errorText(error)}`);
  process.exitCode = 1;
});

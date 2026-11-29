import type { WalletAnalysis, ChainAnalysis } from './analyze.ts';
import type { Score } from './compare.ts';
import type { ProviderMetrics } from './http.ts';
import type { GrapheneReport } from './providers/graphene.ts';
import type { HyperliquidReport } from './venues/hyperliquid.ts';
import { percent, shortAddress, toUnits, usd } from './util.ts';

const MAX_MESSAGES_PER_PROVIDER = 12;

export interface ReportInput {
  generatedAt: Date;
  filledKeys: string[];
  skippedWallets: string[];
  wallets: WalletAnalysis[];
  graphene: GrapheneReport[];
  hyperliquid: HyperliquidReport[];
  metrics: ReadonlyMap<string, ProviderMetrics>;
}

function table(header: string[], rows: string[][]): string {
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n');
}

function scoreCells(score: Score): string[] {
  if (!score.available) return ['n/d', '—', '—', '—', '—', '—'];
  return [
    percent(score.coveredUsd, score.truthUsd),
    String(score.exact),
    String(score.approx),
    String(score.mismatch),
    `${score.missing} (${score.missingPriced})`,
    String(score.phantom),
  ];
}

function walletSummary(analysis: WalletAnalysis): string {
  const header = ['Provider', 'Copertura valore', 'Esatti', '≈', 'Diversi', 'Mancanti (con prezzo)', 'Fantasma', 'Chain n/d'];
  const rows = analysis.totals.map((total) => {
    const unavailable = analysis.chains.filter((c) => c.scores.some((s) => s.provider === total.provider && !s.available));
    return [total.provider, ...scoreCells(total), String(unavailable.length)];
  });
  return table(header, rows);
}

function chainRow(chain: ChainAnalysis): string[] {
  const value = chain.entries.reduce((sum, e) => sum + (e.usd ?? 0), 0);
  const priced = chain.entries.filter((e) => e.usd !== undefined).length;
  const coverage = chain.scores.map((s) => (s.available ? percent(s.coveredUsd, s.truthUsd) : 'n/d'));
  return [chain.chain, chain.rpc ?? '❌', usd(value), `${chain.entries.length} (${priced})`, ...coverage];
}

function chainDetail(analysis: WalletAnalysis): string {
  const providers = analysis.runs.map((r) => r.provider);
  const header = ['Chain', 'RPC verità', 'Valore on-chain', 'Token (con prezzo)', ...providers];
  const chains = [...analysis.chains].sort((a, b) => sumUsd(b) - sumUsd(a));
  return table(header, chains.map(chainRow));
}

function sumUsd(chain: ChainAnalysis): number {
  return chain.entries.reduce((sum, e) => sum + (e.usd ?? 0), 0);
}

function topHoldings(analysis: WalletAnalysis): string {
  const rows = analysis.chains
    .flatMap((c) => c.entries.filter((e) => (e.usd ?? 0) >= 1).map((e) => ({ chain: c.chain, entry: e })))
    .sort((a, b) => (b.entry.usd ?? 0) - (a.entry.usd ?? 0))
    .slice(0, 15)
    .map(({ chain, entry }) => [chain, entry.symbol ?? shortAddress(entry.token), usd(entry.usd ?? 0)]);
  return rows.length > 0 ? table(['Chain', 'Asset', 'Valore'], rows) : '_Nessun asset sopra $1._';
}

function missingList(analysis: WalletAnalysis): string {
  const lines = analysis.totals
    .filter((t) => t.missingTop.length > 0)
    .map((t) => `- **${t.provider}** non vede: ${t.missingTop.slice(0, 8).join(', ')}`);
  return lines.length > 0 ? lines.join('\n') : '_Nessun provider ha perso asset sopra $1._';
}

function defiSection(analysis: WalletAnalysis): string {
  if (analysis.defi.length === 0) return '_Zerion non riporta posizioni DeFi (o la chiamata è fallita)._';
  const rows = [...analysis.defi]
    .sort((a, b) => Math.abs(b.usd) - Math.abs(a.usd))
    .map((p) => [p.chain, p.protocol, p.type, p.symbol, usd(p.usd)]);
  return table(['Chain', 'Protocollo', 'Tipo', 'Asset', 'Valore'], rows);
}

function healthText(healthFactor: number | undefined): string {
  return healthFactor === undefined ? '∞ (nessun debito)' : healthFactor.toFixed(3);
}

function aaveSection(analysis: WalletAnalysis): string {
  const aave = analysis.aave;
  if (!aave) return '';
  const rows = aave.accounts.map((a) => [
    a.chain,
    usd(a.collateralUsd),
    usd(a.debtUsd),
    usd(a.availableBorrowUsd),
    `${a.ltvPercent}% / ${a.liquidationThresholdPercent}%`,
    healthText(a.healthFactor),
    a.rpc,
  ]);
  const body = rows.length > 0
    ? table(['Chain', 'Collaterale', 'Debito', 'Prestito disponibile', 'LTV / soglia liq.', 'Health factor', 'RPC'], rows)
    : '_Nessuna posizione Aave v3 sulle chain controllate._';
  const reserveRows = aave.accounts.flatMap((a) =>
    a.reserves.map((r) => [
      a.chain,
      r.symbol ?? shortAddress(r.asset),
      r.decimals === undefined ? String(r.supplied) : String(toUnits(r.supplied, r.decimals)),
      optionalNumber(r.suppliedUsd, usd),
      optionalNumber(r.debtUsd, usd),
      r.usedAsCollateral ? 'sì' : 'no',
    ]),
  );
  const reserves = reserveRows.length > 0
    ? table(['Chain', 'Asset', 'Depositato', 'Valore', 'Debito', 'Usato come collaterale'], reserveRows)
    : '';
  const zerionAave = analysis.defi.filter((p) => p.protocol.toLowerCase().includes('aave'));
  // Zerion reports loans with a positive value: they reduce the net position.
  const zerionTotal = zerionAave.reduce((sum, p) => sum + (p.type === 'loan' ? -p.usd : p.usd), 0);
  const chainTotal = aave.accounts.reduce(
    (sum, a) => sum + a.reserves.reduce((s, r) => s + (r.suppliedUsd ?? 0) - (r.debtUsd ?? 0), 0),
    0,
  );
  const comparison = `Confronto netto Aave: on-chain **${usd(chainTotal)}**, Zerion **${usd(zerionTotal)}** (${zerionAave.length} posizioni).`;
  const errors = aave.errors.map((e) => `- ❌ ${e}`).join('\n');
  return ['### Aave v3 letto dal contratto (verità)', body, reserves, comparison, errors].filter((p) => p.length > 0).join('\n\n');
}

function outsideRegistrySection(analysis: WalletAnalysis): string {
  if (analysis.outsideRegistry.length === 0) return '_Nessuna._';
  const byChain = new Map<string, number>();
  for (const h of analysis.outsideRegistry) byChain.set(h.chain, (byChain.get(h.chain) ?? 0) + (h.usd ?? 0));
  const rows = [...byChain].sort((a, b) => b[1] - a[1]).map(([chain, value]) => [chain.replace('zerion:', ''), usd(value)]);
  return table(['Chain (id Zerion)', 'Valore secondo Zerion'], rows);
}

function messages(analysis: WalletAnalysis): string {
  const lines: string[] = [...analysis.notes.map((n) => `- ${n}`)];
  for (const chain of analysis.chains) for (const e of chain.truthErrors) lines.push(`- verità ${chain.chain}: ${e}`);
  for (const run of analysis.runs) {
    const all = [...run.errors.map((e) => `❌ ${e}`), ...run.notes.map((n) => `ℹ️ ${n}`)];
    const shown = all.slice(0, MAX_MESSAGES_PER_PROVIDER).map((m) => `- **${run.provider}** ${m}`);
    if (all.length > shown.length) shown.push(`- **${run.provider}** … altri ${all.length - shown.length} messaggi nel file JSON`);
    lines.push(...shown);
  }
  for (const e of analysis.priceErrors) lines.push(`- prezzi DefiLlama: ${e}`);
  return lines.length > 0 ? lines.join('\n') : '_Nessun errore._';
}

function walletSection(analysis: WalletAnalysis): string {
  const w = analysis.wallet;
  return [
    `## ${w.label} — ${w.family.toUpperCase()} ${shortAddress(w.address)}`,
    `Valore on-chain verificato: **${usd(analysis.truthUsd)}** (solo token con prezzo DefiLlama).`,
    '### Riepilogo provider',
    walletSummary(analysis),
    '### Per chain (copertura del valore)',
    chainDetail(analysis),
    '### Asset principali (verità on-chain)',
    topHoldings(analysis),
    '### Asset con valore che i provider non vedono',
    missingList(analysis),
    '### Posizioni DeFi (Zerion)',
    defiSection(analysis),
    aaveSection(analysis),
    '### Chain fuori registro trovate da Zerion',
    outsideRegistrySection(analysis),
    '### Errori e note',
    messages(analysis),
  ]
    .filter((part) => part.length > 0)
    .join('\n\n');
}

function optionalNumber(value: number | undefined, format: (v: number) => string): string {
  return value === undefined ? '—' : format(value);
}

function hyperliquidBlock(report: HyperliquidReport): string {
  const summary = [
    `**${shortAddress(report.address)}** — ruolo: ${report.role ?? '?'}, volume 14 giorni: ${optionalNumber(report.volume14dUsd, usd)},`,
    `fee taker/maker: ${optionalNumber(report.takerFeeRate, (v) => `${(v * 100).toFixed(4)}%`)} / ${optionalNumber(report.makerFeeRate, (v) => `${(v * 100).toFixed(4)}%`)},`,
    `dex HIP-3 controllati: ${report.hip3DexesChecked}.`,
  ].join(' ');
  const accounts = table(
    ['Dex', 'Valore conto', 'Prelevabile', 'Margine usato'],
    report.accounts.map((a) => [a.dex, usd(a.accountValue), usd(a.withdrawable), usd(a.marginUsed)]),
  );
  const spotRows = report.spot.filter((b) => b.total !== 0).map((b) => [b.coin, String(b.total), String(b.hold)]);
  const spot = spotRows.length > 0 ? table(['Spot', 'Totale', 'Bloccato'], spotRows) : '_Nessun saldo spot._';
  const positions = report.positions.length > 0
    ? table(
        ['Dex', 'Mercato', 'Size', 'Entrata', 'Valore', 'PnL non realizzato', 'Prezzo liq.', 'Leva'],
        report.positions.map((p) => [
          p.dex,
          p.coin,
          String(p.size),
          optionalNumber(p.entryPrice, String),
          usd(p.valueUsd),
          usd(p.unrealizedPnl),
          optionalNumber(p.liquidationPrice, String),
          p.leverage ?? '—',
        ]),
      )
    : '_Nessuna posizione perp aperta._';
  const errors = report.errors.map((e) => `- ❌ ${e}`).join('\n');
  return [summary, accounts, spot, positions, errors].filter((p) => p.length > 0).join('\n\n');
}

function venuesSection(reports: readonly HyperliquidReport[]): string {
  if (reports.length === 0) return '';
  return ['## Perp DEX — Hyperliquid', ...reports.map(hyperliquidBlock)].join('\n\n');
}

function grapheneSection(reports: readonly GrapheneReport[]): string {
  if (reports.length === 0) return '';
  const rows = reports.flatMap((r) =>
    r.nodes.map((n) => [
      `${r.family} @${r.account}`,
      n.node,
      `${Math.round(n.ms)} ms`,
      n.balances ? `${n.balances.liquid} / ${n.balances.dollars} / ${n.balances.savings}` : `❌ ${n.error ?? ''}`,
      n.balances ? n.balances.power.toFixed(3) : '—',
      r.consistent ? '✅' : '⚠️',
    ]),
  );
  return [
    '## Steem / Hive',
    table(['Account', 'Nodo', 'Latenza', 'Liquido / SBD-HBD / Risparmi', 'Power', 'Nodi concordi'], rows),
  ].join('\n\n');
}

function metricsSection(metrics: ReadonlyMap<string, ProviderMetrics>): string {
  const rows = [...metrics].map(([provider, m]) => [
    provider,
    String(m.calls),
    String(m.retries),
    String(m.errors),
    m.calls > 0 ? `${Math.round(m.totalMs / m.calls)} ms` : '—',
    `${Math.round(m.maxMs)} ms`,
    Object.entries(m.quota)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ') || '—',
  ]);
  return table(['Provider', 'Chiamate', 'Ritentativi', 'Errori', 'Latenza media', 'Max', 'Quota residua (header)'], rows);
}

const LEGEND = [
  '**Come leggere le tabelle**',
  '- *Copertura valore*: quota del valore on-chain che il provider vede. È la metrica che conta.',
  '- *Esatti / ≈ / Diversi*: saldo identico, entro lo 0,1% (token che si rivalutano), o diverso.',
  '- *Mancanti (con prezzo)*: token con saldo on-chain che il provider non riporta; tra parentesi quelli con un prezzo (gli altri sono quasi sempre spam).',
  '- *Fantasma*: il provider riporta un saldo, la chain dice zero.',
  '- *n/d*: il provider ha fallito o non supporta la chain.',
  '- Etherscan non dà saldi dei token nel piano gratuito: "esatto" significa solo che ha *scoperto* il token.',
  '',
  '**Limite**: la verità on-chain è letta solo per i token trovati da almeno un provider. Un token che nessuno vede non compare.',
].join('\n');

export function renderReport(input: ReportInput): string {
  return [
    `# Spike provider — ${input.generatedAt.toISOString()}`,
    `Chiavi presenti: ${input.filledKeys.join(', ') || 'nessuna'}`,
    input.skippedWallets.length > 0 ? `Wallet esclusi: ${input.skippedWallets.join('; ')}` : '',
    LEGEND,
    ...input.wallets.map(walletSection),
    venuesSection(input.hyperliquid),
    grapheneSection(input.graphene),
    '## Prestazioni e quote dei provider',
    metricsSection(input.metrics),
  ]
    .filter((part) => part.length > 0)
    .join('\n\n');
}

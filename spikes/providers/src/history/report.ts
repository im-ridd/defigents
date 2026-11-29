import type { Wallet } from '../config.ts';
import type { ProviderMetrics } from '../http.ts';
import { percent, shortAddress } from '../util.ts';
import type { HistoryComparison } from './compare.ts';
import type { HistoryItem, HistoryRun } from './types.ts';

const RECENT_ROWS = 20;
const MAX_MESSAGES = 10;

export interface WalletHistory {
  wallet: Wallet;
  runs: HistoryRun[];
  comparison: HistoryComparison;
}

function table(header: string[], rows: string[][]): string {
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n');
}

function day(timestamp: number | undefined): string {
  return timestamp === undefined ? '?' : new Date(timestamp).toISOString().slice(0, 16).replace('T', ' ');
}

function coverageTable(h: WalletHistory): string {
  const providers = h.runs.map((r) => r.provider);
  const rows = h.comparison.chains.map((c) => [
    c.chain,
    String(c.union),
    ...c.coverage.map((p) => (p.available ? `${p.found} (${percent(p.found, c.union)})` : 'n/d')),
  ]);
  const totals = ['**totale**', String(h.comparison.chains.reduce((s, c) => s + c.union, 0))];
  for (const provider of providers) {
    const found = h.comparison.chains.reduce((s, c) => s + (c.coverage.find((p) => p.provider === provider)?.found ?? 0), 0);
    totals.push(String(found));
  }
  return table(['Chain', 'Tx totali (unione)', ...providers], [...rows, totals]);
}

function verificationSection(h: WalletHistory): string {
  if (h.comparison.verifications.length === 0) return '_Nessuna transazione vista da un solo provider._';
  const rows = h.comparison.verifications.map((v) => [
    v.chain,
    `${v.hash.slice(0, 12)}…`,
    v.foundBy,
    v.exists === undefined ? `❓ ${v.error ?? ''}` : v.exists ? '✅ esiste' : '❌ non esiste',
  ]);
  return table(['Chain', 'Hash', 'Trovata solo da', 'Verifica on-chain'], rows);
}

function agreementSection(h: WalletHistory): string {
  const a = h.comparison.agreement;
  const head = `Transazioni viste sia da Zerion sia da Alchemy: **${a.compared}**, con movimenti identici: **${a.agree}** (${percent(a.agree, a.compared)}).`;
  const sample = a.disagreements.map((d) => `- ${d}`).join('\n');
  return sample ? `${head}\n\nEsempi di differenze (importi in unità base):\n\n${sample}` : head;
}

function transferSummary(item: HistoryItem | undefined): string {
  if (!item || item.transfers.length === 0) return '—';
  return item.transfers
    .slice(0, 3)
    .map((t) => `${t.direction === 'in' ? '+' : '−'}${t.symbol ?? t.token.slice(0, 8)}`)
    .join(' ');
}

function recentSection(h: WalletHistory): string {
  const zerion = h.runs.find((r) => r.provider === 'zerion-transactions');
  const all = new Map<string, HistoryItem[]>();
  for (const run of h.runs) for (const [key, item] of run.items) all.set(key, [...(all.get(key) ?? []), item]);
  const rows = [...all]
    .map(([key, items]) => ({ key, items, ts: Math.max(...items.map((i) => i.timestamp ?? 0)) }))
    .sort((a, b) => b.ts - a.ts)
    .slice(0, RECENT_ROWS)
    .map(({ key, items, ts }) => {
      const z = zerion?.items.get(key);
      const others = h.runs
        .filter((r) => r.provider !== 'zerion-transactions' && r.items.has(key))
        .map((r) => `${r.provider.split('-')[0]}: ${r.items.get(key)?.kinds.join('+') ?? ''}`);
      return [
        day(ts),
        items[0]?.chain ?? '?',
        z ? `${z.kinds.join(',')}${z.spam ? ' (spam)' : ''}` : '—',
        z?.application ?? '—',
        transferSummary(z ?? items[0]),
        others.join('; ') || '—',
      ];
    });
  return table(['Data (UTC)', 'Chain', 'Tipo Zerion', 'App', 'Movimenti', 'Altri provider'], rows);
}

function spamLine(h: WalletHistory): string {
  const zerion = h.runs.find((r) => r.provider === 'zerion-transactions');
  if (!zerion || zerion.items.size === 0) return '';
  const spam = [...zerion.items.values()].filter((i) => i.spam).length;
  return `Zerion segna come spam ${spam} transazioni su ${zerion.items.size} (${percent(spam, zerion.items.size)}).`;
}

function messages(h: WalletHistory): string {
  const lines = h.runs.flatMap((run) => {
    const all = [...run.errors.map((e) => `❌ ${e}`), ...run.notes.map((n) => `ℹ️ ${n}`)];
    const shown = all.slice(0, MAX_MESSAGES).map((m) => `- **${run.provider}** ${m}`);
    if (all.length > shown.length) shown.push(`- **${run.provider}** … altri ${all.length - shown.length} messaggi`);
    return shown;
  });
  return lines.join('\n') || '_Nessun errore._';
}

function walletSection(h: WalletHistory): string {
  const windowText = h.comparison.windowStart === undefined
    ? 'tutto lo storico (nessun provider ha raggiunto il limite di pagine)'
    : `dal ${day(h.comparison.windowStart)} (prima di questa data almeno un provider era troncato)`;
  const undated = Object.entries(h.comparison.undated).map(([chain, n]) => `${chain} ${n}`).join(', ');
  const undatedText = undated ? `Escluse perché senza data (Alchemy non la fornisce su queste chain): ${undated}.` : '';
  return [
    `## ${h.wallet.label} — ${shortAddress(h.wallet.address)}`,
    `Periodo confrontato: ${windowText}.`,
    undatedText,
    '### Copertura per chain',
    coverageTable(h),
    '### Transazioni viste da un solo provider (verificate sulla chain)',
    verificationSection(h),
    '### Accordo sugli importi',
    agreementSection(h),
    '### Ultime transazioni e interpretazione',
    recentSection(h),
    spamLine(h),
    '### Errori e note',
    messages(h),
  ]
    .filter((p) => p.length > 0)
    .join('\n\n');
}

function metricsTable(metrics: ReadonlyMap<string, ProviderMetrics>): string {
  const rows = [...metrics].map(([provider, m]) => [
    provider,
    String(m.calls),
    String(m.retries),
    String(m.errors),
    m.calls > 0 ? `${Math.round(m.totalMs / m.calls)} ms` : '—',
    Object.entries(m.quota).map(([k, v]) => `${k}=${v}`).join(', ') || '—',
  ]);
  return table(['Provider', 'Chiamate', 'Ritentativi', 'Errori', 'Latenza media', 'Quota residua'], rows);
}

export function renderHistoryReport(generatedAt: Date, wallets: readonly WalletHistory[], metrics: ReadonlyMap<string, ProviderMetrics>): string {
  return [
    `# Spike storico transazioni — ${generatedAt.toISOString()}`,
    [
      '**Come leggere**',
      '- *Copertura*: transazioni trovate da ciascun provider sull\'unione di tutte quelle trovate, nello stesso periodo.',
      '- *Verifica on-chain*: per le tx viste da un solo provider controlliamo con `eth_getTransactionByHash` che esistano davvero.',
      '- *Accordo sugli importi*: per ogni tx vista da Zerion e Alchemy confrontiamo il saldo netto per token (entrate − uscite).',
      '- Lo storico non ha una "verità" unica come i saldi: l\'unione dei provider più la verifica on-chain è il riferimento migliore possibile senza un indexer proprio.',
    ].join('\n'),
    ...wallets.map(walletSection),
    '## Chiamate e quote',
    metricsTable(metrics),
  ].join('\n\n');
}

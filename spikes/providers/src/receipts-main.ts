import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Hex } from 'viem';
import { chainById } from './chains.ts';
import { loadEnv, redact, SPIKE_ROOT } from './env.ts';
import { allMetrics, errorText } from './http.ts';
import type { HistoryItem } from './history/types.ts';
import { netMovements, rebuildMovements, sameNet } from './receipts/movements.ts';
import type { DecodeContext, Movement, TxBundle } from './receipts/ports.ts';
import { genericLabel } from './receipts/protocols.ts';
import { loadBundle, PROTOCOL_DECODERS } from './receipts/registry.ts';
import { decodeDecimals, decodeSymbol, endpoints, erc20Calls } from './truth/evm.ts';
import { aggregate3 } from './truth/multicall.ts';
import { NATIVE, type TokenKey } from './types.ts';
import { shortAddress, toUnits } from './util.ts';

const RECENT_WINDOW_MS = 48 * 3600 * 1000;
const MAX_DISAGREEMENTS = 4;
const MAX_MISSED = 3;
const MISSED_CHAINS = new Set(['arbitrum', 'ethereum', 'base', 'optimism']);

interface RawRun {
  provider: string;
  items: Record<string, HistoryItem>;
}

interface RawWallet {
  wallet: { label: string; address: string };
  runs: RawRun[];
}

interface Candidate {
  wallet: string;
  owner: string;
  key: string;
  chain: string;
  hash: string;
  reason: string;
  zerion: HistoryItem | undefined;
  alchemy: HistoryItem | undefined;
}

interface Decoded {
  candidate: Candidate;
  bundle: TxBundle;
  movements: Movement[];
  feeWei: bigint | undefined;
  labels: string[];
  matchesZerion: boolean | undefined;
  matchesAlchemy: boolean | undefined;
}

interface TokenMeta {
  symbol: string;
  decimals: number | undefined;
}

// ---------------------------------------------------------------- selection

function loadLatestHistory(): RawWallet[] {
  const dir = resolve(SPIKE_ROOT, 'output');
  const file = readdirSync(dir).filter((f) => f.startsWith('history-raw-')).sort().pop();
  if (!file) throw new Error('Nessun output dello storico: esegui prima `npm run history`');
  const reviver = (key: string, value: unknown): unknown => (key === 'raw' && typeof value === 'string' ? BigInt(value) : value);
  return JSON.parse(readFileSync(resolve(dir, file), 'utf8'), reviver) as RawWallet[];
}

function itemsOf(wallet: RawWallet, provider: string): Record<string, HistoryItem> {
  return wallet.runs.find((r) => r.provider === provider)?.items ?? {};
}

function candidate(wallet: RawWallet, key: string, reason: string): Candidate {
  const separator = key.lastIndexOf(':');
  return {
    wallet: wallet.wallet.label,
    owner: wallet.wallet.address,
    key,
    chain: key.slice(0, separator),
    hash: key.slice(separator + 1),
    reason,
    zerion: itemsOf(wallet, 'zerion-transactions')[key],
    alchemy: itemsOf(wallet, 'alchemy-transfers')[key],
  };
}

function recentKeys(wallet: RawWallet): string[] {
  const all = wallet.runs.flatMap((r) => Object.entries(r.items));
  const newest = Math.max(...all.map(([, i]) => i.timestamp ?? 0));
  return [...new Set(all.filter(([, i]) => (i.timestamp ?? 0) >= newest - RECENT_WINDOW_MS).map(([k]) => k))];
}

function disagreementKeys(wallet: RawWallet): string[] {
  const zerion = itemsOf(wallet, 'zerion-transactions');
  const alchemy = itemsOf(wallet, 'alchemy-transfers');
  return Object.keys(zerion)
    .filter((k) => alchemy[k] && !sameNet(netMovements(zerion[k]!.transfers), netMovements(alchemy[k]!.transfers)))
    .slice(0, MAX_DISAGREEMENTS);
}

function missedByZerionKeys(wallet: RawWallet): string[] {
  const zerion = itemsOf(wallet, 'zerion-transactions');
  return Object.entries(itemsOf(wallet, 'alchemy-transfers'))
    .filter(([k, i]) => !zerion[k] && MISSED_CHAINS.has(i.chain) && i.kinds.includes('erc20') && i.transfers.some((t) => t.direction === 'in'))
    .sort((a, b) => (b[1].timestamp ?? 0) - (a[1].timestamp ?? 0))
    .slice(0, MAX_MISSED)
    .map(([k]) => k);
}

function selectCandidates(wallets: readonly RawWallet[]): Candidate[] {
  const picked = new Map<string, Candidate>();
  for (const wallet of wallets) {
    const groups: [string, string[]][] = [
      ['recente', recentKeys(wallet)],
      ['Zerion ≠ Alchemy', disagreementKeys(wallet)],
      ['mancata da Zerion', missedByZerionKeys(wallet)],
    ];
    for (const [reason, keys] of groups) {
      for (const key of keys) if (!picked.has(key) && chainById(key.slice(0, key.lastIndexOf(':')))) picked.set(key, candidate(wallet, key, reason));
    }
  }
  return [...picked.values()];
}

// ---------------------------------------------------------------- decoding

async function decode(c: Candidate): Promise<Decoded> {
  const bundle = await loadBundle(c.chain, c.hash, c.owner);
  const result: Decoded = { candidate: c, bundle, movements: [], feeWei: undefined, labels: [], matchesZerion: undefined, matchesAlchemy: undefined };
  if (!bundle.tx || !bundle.receipt) return result;
  const rebuilt = rebuildMovements(c.chain, c.owner, bundle.tx, bundle.receipt, bundle.internal);
  result.movements = rebuilt.movements;
  result.feeWei = rebuilt.feeWei;
  const ctx: DecodeContext = { chain: c.chain, owner: c.owner, tx: bundle.tx, receipt: bundle.receipt, movements: rebuilt.movements };
  const labels = PROTOCOL_DECODERS.flatMap((d) => d.classify(ctx));
  result.labels = labels.length > 0 ? [...new Set(labels)] : [genericLabel(ctx)];
  const ours = netMovements(rebuilt.movements);
  if (c.zerion) result.matchesZerion = sameNet(ours, netMovements(c.zerion.transfers));
  if (c.alchemy) result.matchesAlchemy = sameNet(ours, netMovements(c.alchemy.transfers));
  return result;
}

async function loadTokenMeta(decoded: readonly Decoded[]): Promise<Map<string, TokenMeta>> {
  const meta = new Map<string, TokenMeta>();
  const byChain = new Map<string, Set<TokenKey>>();
  for (const d of decoded) {
    for (const m of d.movements) if (m.token !== NATIVE) byChain.set(d.candidate.chain, (byChain.get(d.candidate.chain) ?? new Set()).add(m.token));
  }
  for (const [chainId, tokens] of byChain) {
    const chain = chainById(chainId);
    const endpoint = chain ? endpoints(chain)[0] : undefined;
    if (!chain || !endpoint) continue;
    const list = [...tokens];
    try {
      const results = await aggregate3(endpoint, chain.multicall, list.flatMap((t) => erc20Calls(t as Hex, t as Hex)));
      list.forEach((t, i) => meta.set(`${chainId}:${t}`, { symbol: decodeSymbol(results[3 * i + 2]) ?? shortAddress(t), decimals: decodeDecimals(results[3 * i + 1]) }));
    } catch (error) {
      console.warn(`metadati token ${chainId}: ${errorText(error)}`);
    }
  }
  return meta;
}

// ---------------------------------------------------------------- report

function formatAmount(chain: string, token: TokenKey, raw: bigint, meta: ReadonlyMap<string, TokenMeta>): string {
  if (token === NATIVE) return `${toUnits(raw, 18)} native`;
  const m = meta.get(`${chain}:${token}`);
  return m?.decimals === undefined ? `${raw} ${m?.symbol ?? shortAddress(token)}` : `${toUnits(raw, m.decimals)} ${m.symbol}`;
}

function netText(d: Decoded, meta: ReadonlyMap<string, TokenMeta>): string {
  const net = netMovements(d.movements);
  if (net.size === 0) return 'nessun movimento';
  return [...net].map(([token, raw]) => `${raw > 0n ? '+' : ''}${formatAmount(d.candidate.chain, token, raw, meta)}`).join('<br>');
}

function mark(value: boolean | undefined): string {
  if (value === undefined) return '—';
  return value ? '✅' : '❌';
}

function summaryRow(d: Decoded, meta: ReadonlyMap<string, TokenMeta>): string[] {
  const sender = d.bundle.tx ? (d.bundle.tx.from === d.candidate.owner ? 'tu' : shortAddress(d.bundle.tx.from)) : '?';
  return [
    d.candidate.reason,
    d.candidate.chain,
    `${d.candidate.hash.slice(0, 12)}…`,
    sender,
    d.candidate.zerion?.kinds.join(',') ?? '—',
    d.labels.join('<br>'),
    netText(d, meta),
    d.feeWei === undefined ? '—' : `${toUnits(d.feeWei, 18).toFixed(8)}`,
    mark(d.matchesZerion),
    mark(d.matchesAlchemy),
  ];
}

function detailBlock(d: Decoded, meta: ReadonlyMap<string, TokenMeta>): string {
  const moves = d.movements.map(
    (m) => `  - ${m.direction === 'in' ? 'entra' : 'esce'} ${formatAmount(d.candidate.chain, m.token, m.raw, meta)} ↔ ${shortAddress(m.counterparty)} (${m.origin})`,
  );
  const status = d.bundle.receipt ? (d.bundle.receipt.success ? 'ok' : 'FALLITA') : 'receipt mancante';
  const internal = d.bundle.internal === undefined ? 'non disponibili' : `${d.bundle.internal.length} trovati`;
  return [
    `- **${d.candidate.chain} ${d.candidate.hash}** (${d.candidate.wallet}) — stato ${status}, verso ${shortAddress(d.bundle.tx?.to ?? '?')}, trasferimenti interni ${internal}`,
    `  - fonti: ${d.bundle.sources.join(', ') || 'nessuna'}`,
    ...moves,
    ...d.bundle.errors.map((e) => `  - ⚠️ ${e}`),
  ].join('\n');
}

function renderReport(decoded: readonly Decoded[], meta: ReadonlyMap<string, TokenMeta>): string {
  const header = ['Motivo', 'Chain', 'Hash', 'Inviata da', 'Tipo Zerion', 'Nostra lettura', 'Movimenti netti (ricostruiti)', 'Fee (nativo)', '= Zerion', '= Alchemy'];
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`;
  const table = [line(header), line(header.map(() => '---')), ...decoded.map((d) => line(summaryRow(d, meta)))].join('\n');
  const metrics = [...allMetrics()].map(([p, m]) => `- ${p}: ${m.calls} chiamate, ${m.errors} errori`).join('\n');
  return [
    `# Spike ricostruzione dalle receipt — ${new Date().toISOString()}`,
    'Gli importi sono ricostruiti da tx + receipt + trasferimenti interni letti via RPC. "= Zerion / = Alchemy" confronta il netto per token (fee esclusa).',
    table,
    '## Dettaglio movimenti',
    decoded.map((d) => detailBlock(d, meta)).join('\n\n'),
    '## Chiamate',
    metrics,
  ].join('\n\n');
}

async function main(): Promise<void> {
  loadEnv();
  const candidates = selectCandidates(loadLatestHistory());
  console.log(`Transazioni da ricostruire: ${candidates.length}`);
  const decoded: Decoded[] = [];
  for (const c of candidates) decoded.push(await decode(c));
  const meta = await loadTokenMeta(decoded);

  const outputDir = resolve(SPIKE_ROOT, 'output');
  mkdirSync(outputDir, { recursive: true });
  const path = resolve(outputDir, `receipts-${new Date().toISOString().replace(/[:.]/g, '-')}.md`);
  writeFileSync(path, redact(renderReport(decoded, meta)));
  for (const d of decoded) {
    console.log(`${d.candidate.reason.padEnd(18)} ${d.candidate.chain.padEnd(9)} ${d.labels.join(',').padEnd(34)} Z:${mark(d.matchesZerion)} A:${mark(d.matchesAlchemy)} ${d.bundle.errors.length > 0 ? `(${d.bundle.errors.length} avvisi)` : ''}`);
  }
  console.log(`\nReport: ${path}`);
}

main().catch((error: unknown) => {
  console.error(`Errore: ${errorText(error)}`);
  process.exitCode = 1;
});

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { env, loadEnv, SPIKE_ROOT } from './env.ts';
import { allMetrics, errorText } from './http.ts';
import { simulateCopy, SLIPPAGE, TAKER_FEE, type CopyResult } from './smart-money/copy-sim.ts';
import {
  fetchCandles,
  fetchFills,
  fetchLeaderboard,
  fetchOpenPositions,
  fetchPortfolio,
  fetchRole,
  hlWeightUsed,
  type Candle,
  type Fill,
  type LeaderboardRow,
} from './smart-money/hl.ts';
import { curveMetrics, flagsOf, isPerp, NOT_COPIABLE, pnlSince, traderMetrics, type CurveMetrics, type Flag, type TraderMetrics } from './smart-money/metrics.ts';
import { plannedCalls, runNansen, type NansenResult } from './smart-money/nansen.ts';

const DAY = 86_400_000;
const WINDOW_DAYS = 14;
const DELAYS_MIN = [0, 5, 15, 60];
const CANDIDATES = Number(process.argv.find((a) => a.startsWith('--candidates='))?.split('=')[1] ?? 40);
const FORCE_NANSEN = process.argv.includes('--force-nansen');
const MAX_ACCOUNT = Number(process.argv.find((a) => a.startsWith('--max-account='))?.split('=')[1] ?? Number.POSITIVE_INFINITY);
const TAG = process.argv.find((a) => a.startsWith('--tag='))?.split('=')[1] ?? '';

interface Funnel {
  stage: string;
  count: number;
}

interface Candidate {
  row: LeaderboardRow;
  role: string;
  metrics: TraderMetrics;
  month: CurveMetrics | undefined;
  allTime: CurveMetrics | undefined;
  /** PnL over the window from the account's own curve, to check the simulation. */
  windowPnl: number | undefined;
  truncated: boolean;
  flags: Flag[];
  copiable: boolean;
  copies: CopyResult[];
  error: string | undefined;
}

function prefilter(rows: readonly LeaderboardRow[]): { candidates: LeaderboardRow[]; funnel: Funnel[] } {
  const funnel: Funnel[] = [{ stage: 'all ranked traders', count: rows.length }];
  const step = (stage: string, list: LeaderboardRow[], keep: (r: LeaderboardRow) => boolean): LeaderboardRow[] => {
    const out = list.filter(keep);
    funnel.push({ stage, count: out.length });
    return out;
  };
  const ceiling = Number.isFinite(MAX_ACCOUNT) ? ` and <= ${usd(MAX_ACCOUNT)}` : '';
  let list = step(`account value >= $25k${ceiling}`, [...rows], (r) => r.accountValue >= 25_000 && r.accountValue <= MAX_ACCOUNT);
  list = step('PnL > 0 on week, month and all time', list, (r) => r.windows.week.pnl > 0 && r.windows.month.pnl > 0 && r.windows.allTime.pnl > 0);
  list = step('all-time PnL >= $25k', list, (r) => r.windows.allTime.pnl >= 25_000);
  list = step('month ROI 5%..1000%', list, (r) => r.windows.month.roi >= 0.05 && r.windows.month.roi <= 10);
  list = step('month volume <= 300x account value', list, (r) => r.windows.month.vlm <= 300 * r.accountValue);
  const rank = (key: (r: LeaderboardRow) => number): Map<string, number> =>
    new Map([...list].sort((a, b) => key(b) - key(a)).map((r, i) => [r.address, i]));
  const byMonthRoi = rank((r) => r.windows.month.roi);
  const byAllTimePnl = rank((r) => r.windows.allTime.pnl);
  const score = (r: LeaderboardRow): number => (byMonthRoi.get(r.address) ?? 0) + (byAllTimePnl.get(r.address) ?? 0);
  const candidates = [...list].sort((a, b) => score(a) - score(b)).slice(0, CANDIDATES);
  funnel.push({ stage: `best ${CANDIDATES} by month ROI rank + all-time PnL rank`, count: candidates.length });
  return { candidates, funnel };
}

async function analyse(row: LeaderboardRow, since: number): Promise<Candidate> {
  const base = { row, role: '?', month: undefined, allTime: undefined, windowPnl: undefined, truncated: false, flags: [], copiable: false, copies: [] };
  try {
    const role = await fetchRole(row.address);
    const portfolio = await fetchPortfolio(row.address);
    const { fills, truncated } = await fetchFills(row.address, since);
    const open = await fetchOpenPositions(row.address);
    heldByAddress.set(row.address, new Map(open.assetPositions.map((p) => [p.position.coin, p.position.szi])));
    const metrics = traderMetrics(fills, WINDOW_DAYS);
    const flags = flagsOf(metrics, truncated, role);
    const copiable = !flags.some((f) => NOT_COPIABLE.includes(f));
    fillsByAddress.set(row.address, fills);
    return {
      ...base,
      role,
      metrics,
      month: curveMetrics(portfolio.get('perpMonth')),
      allTime: curveMetrics(portfolio.get('perpAllTime')),
      windowPnl: pnlSince(portfolio.get('perpMonth'), since),
      truncated,
      flags,
      copiable,
      error: undefined,
    };
  } catch (error) {
    return { ...base, metrics: traderMetrics([], WINDOW_DAYS), error: errorText(error) };
  }
}

const fillsByAddress = new Map<string, Fill[]>();
const heldByAddress = new Map<string, Map<string, number>>();

async function loadCandles(coins: Iterable<string>, since: number, now: number): Promise<Map<string, Candle[]>> {
  const prices = new Map<string, Candle[]>();
  for (const coin of coins) {
    try {
      prices.set(coin, await fetchCandles(coin, since - DAY, now));
    } catch (error) {
      console.log(`  candles ${coin}: ${errorText(error)}`);
    }
  }
  return prices;
}

const usd = (v: number | undefined): string => (v === undefined ? '—' : `${v < 0 ? '-' : ''}$${Math.round(Math.abs(v)).toLocaleString('en-US')}`);
const pct = (v: number | undefined, digits = 0): string => (v === undefined ? '—' : `${(v * 100).toFixed(digits)}%`);
const short = (a: string): string => `${a.slice(0, 6)}…${a.slice(-4)}`;
const efficiency = (c: CopyResult | undefined): string =>
  c === undefined || c.targetPnl <= 0 ? '—' : `${Math.round((c.copyPnl / c.targetPnl) * 100)}%`;

function median(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2;
}

function candidateRow(c: Candidate): string {
  const m = c.metrics;
  const hold = m.medianHoldHours === undefined ? '—' : m.medianHoldHours < 1 ? `${Math.round(m.medianHoldHours * 60)}m` : `${m.medianHoldHours.toFixed(1)}h`;
  return [
    short(c.row.address),
    usd(c.row.accountValue),
    `${usd(c.row.windows.month.pnl)} / ${pct(c.row.windows.month.roi)}`,
    m.fillsPerDay.toFixed(0),
    String(m.closes),
    pct(m.closeWinRate),
    m.closeProfitFactor === undefined ? '—' : m.closeProfitFactor.toFixed(1),
    `${m.trips} / ${pct(m.winRate)}`,
    hold,
    pct(m.makerShare),
    pct(c.month?.maxDrawdown),
    usd(c.windowPnl),
    usd(c.copies[0]?.targetPnl),
    ...DELAYS_MIN.map((_, i) => efficiency(c.copies[i])),
    c.error ? `error: ${c.error.slice(0, 60)}` : c.flags.join(', ') || 'ok',
  ].join(' | ');
}

function renderReport(funnel: Funnel[], candidates: Candidate[], nansen: NansenResult[], extra: string[]): string {
  const lines: string[] = [
    `# Smart money spike — ${new Date().toISOString().slice(0, 16)}Z`,
    '',
    `Window: last ${WINDOW_DAYS} days of fills. Copy: same size, taker fee ${pct(TAKER_FEE, 3)}, slippage ${pct(SLIPPAGE, 2)}, funding ignored.`,
    'Follower opens the target positions at the window start and mirrors every perp fill late. Copy = follower PnL / target PnL (sim), both marked to market, funding excluded.',
    '',
    '## Leaderboard funnel',
    '',
    '| Stage | Traders |',
    '|---|---:|',
    ...funnel.map((f) => `| ${f.stage} | ${f.count} |`),
    '',
    '## Candidates',
    '',
    `| Address | Account | Month PnL / ROI | Fills/day | Closes | Win | PF | Trips / win | Hold | Maker | DD month | PnL 14d (account) | PnL 14d (sim) | ${DELAYS_MIN.map((d) => `Copy ${d}m`).join(' | ')} | Flags |`,
    `|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|${DELAYS_MIN.map(() => '---:').join('|')}|---|`,
    ...candidates.map((c) => `| ${candidateRow(c)} |`),
    '',
    '## Summary',
    '',
  ];
  const copiable = candidates.filter((c) => c.copiable);
  const flagCounts = new Map<string, number>();
  for (const c of candidates) for (const f of c.flags) flagCounts.set(f, (flagCounts.get(f) ?? 0) + 1);
  lines.push(`- Analysed: ${candidates.length}; copiable (no ${NOT_COPIABLE.join('/')} flag): ${copiable.length}.`);
  lines.push(`- Flags: ${[...flagCounts].map(([f, n]) => `${f} ${n}`).join(', ') || 'none'}.`);
  const profitable = copiable.filter((c) => (c.copies[0]?.targetPnl ?? 0) > 0);
  lines.push(`- Copiable with positive PnL on the copied fills: ${profitable.length}.`);
  DELAYS_MIN.forEach((d, i) => {
    const ratios = profitable.map((c) => (c.copies[i]?.copyPnl ?? 0) / (c.copies[i]?.targetPnl ?? 1));
    const positive = profitable.filter((c) => (c.copies[i]?.copyPnl ?? 0) > 0).length;
    lines.push(`- Delay ${d} min: median efficiency ${pct(median(ratios))}, follower still in profit for ${positive}/${profitable.length}.`);
  });
  lines.push(...extra, '');
  if (nansen.length > 0) {
    lines.push('## Nansen', '', '| Call | OK | Credits used | Left | Rows |', '|---|---|---:|---:|---:|');
    for (const r of nansen) {
      const data = (r.response as { data?: unknown } | undefined)?.data;
      const rows = Array.isArray(data) ? data.length : data ? 1 : 0;
      lines.push(`| ${r.name} | ${r.ok ? 'yes' : `no: ${r.error?.slice(0, 80)}`} | ${r.creditsUsed ?? '—'} | ${r.creditsRemaining ?? '—'} | ${rows} |`);
    }
    lines.push('');
  }
  lines.push('## Calls', '', '| Provider | Calls | Retries | Errors | Avg ms |', '|---|---:|---:|---:|---:|');
  for (const [p, m] of allMetrics()) lines.push(`| ${p} | ${m.calls} | ${m.retries} | ${m.errors} | ${Math.round(m.totalMs / Math.max(1, m.calls))} |`);
  lines.push('', `Hyperliquid weight used: ${hlWeightUsed()}.`);
  return lines.join('\n');
}

function nansenCrossCheck(nansen: NansenResult[], candidates: Candidate[]): string[] {
  const out: string[] = [];
  const ours = new Set(candidates.map((c) => c.row.address));
  const board = nansen.find((r) => r.path === 'perp-leaderboard' && r.ok);
  const rows = (board?.response as { data?: { trader_address?: string }[] } | undefined)?.data ?? [];
  if (board) {
    const overlap = rows.filter((r) => r.trader_address && ours.has(r.trader_address.toLowerCase())).length;
    out.push(`- Nansen "Smart HL Perps Trader" leaderboard: ${rows.length} rows, ${overlap} also among our ${ours.size} candidates.`);
  }
  for (const r of nansen.filter((n) => n.path === 'profiler/perp-pnl-summary' && n.ok)) {
    const address = (r.body as { address: string }).address;
    const ourMetrics = candidates.find((c) => c.row.address === address)?.metrics;
    const theirs = (r.response as { data?: { win_rate?: number; realized_pnl_usd?: number; closed_trade_count?: number } } | undefined)?.data;
    out.push(
      `- ${short(address)}: Nansen win rate ${theirs?.win_rate ?? '?'}, realized ${usd(theirs?.realized_pnl_usd)}, closed trades ${theirs?.closed_trade_count ?? '?'}; ours win ${pct(ourMetrics?.winRate)}, realized ${usd(ourMetrics?.realizedPnl)}, trips ${ourMetrics?.trips ?? '?'}.`,
    );
  }
  return out;
}

async function main(): Promise<void> {
  loadEnv();
  const now = Date.now();
  const since = now - WINDOW_DAYS * DAY;
  const outDir = resolve(SPIKE_ROOT, 'output');
  mkdirSync(outDir, { recursive: true });
  const day = new Date(now).toISOString().slice(0, 10);
  const stamp = TAG ? `${day}-${TAG}` : day;

  console.log('Downloading the Hyperliquid leaderboard…');
  const rows = await fetchLeaderboard();
  const { candidates: picked, funnel } = prefilter(rows);
  for (const f of funnel) console.log(`  ${f.stage}: ${f.count}`);

  const candidates: Candidate[] = [];
  for (const [i, row] of picked.entries()) {
    const c = await analyse(row, since);
    candidates.push(c);
    console.log(`  ${i + 1}/${picked.length} ${short(row.address)} fills/day ${c.metrics.fillsPerDay.toFixed(0)} trips ${c.metrics.trips} ${c.error ?? (c.flags.join(',') || 'ok')}`);
  }

  const coins = new Set<string>();
  for (const c of candidates.filter((x) => x.copiable)) {
    for (const f of fillsByAddress.get(c.row.address) ?? []) if (isPerp(f)) coins.add(f.coin);
    for (const coin of heldByAddress.get(c.row.address)?.keys() ?? []) coins.add(coin);
  }
  console.log(`Loading 5m candles for ${coins.size} coins…`);
  const prices = await loadCandles(coins, since, now);
  for (const c of candidates.filter((x) => x.copiable)) {
    const fills = fillsByAddress.get(c.row.address) ?? [];
    const held = heldByAddress.get(c.row.address) ?? new Map<string, number>();
    c.copies = DELAYS_MIN.map((d) => simulateCopy(fills, held, prices, since, d * 60_000));
  }

  const nansenFile = resolve(outDir, `nansen-${day}.json`);
  let nansen: NansenResult[] = [];
  if (existsSync(nansenFile) && !FORCE_NANSEN) {
    nansen = JSON.parse(readFileSync(nansenFile, 'utf8')) as NansenResult[];
    console.log(`Nansen: reusing ${nansenFile} (pass --force-nansen to spend credits again)`);
  } else if (env('NANSEN_API_KEY')) {
    const top = candidates.filter((c) => c.copiable && (c.copies[0]?.targetPnl ?? 0) > 0).map((c) => c.row.address);
    nansen = await runNansen(plannedCalls(top, now));
    writeFileSync(nansenFile, JSON.stringify(nansen, null, 2));
  } else {
    console.log('Nansen: NANSEN_API_KEY not set, skipped');
  }

  const report = renderReport(funnel, candidates, nansen, nansenCrossCheck(nansen, candidates));
  writeFileSync(resolve(outDir, `smart-money-${stamp}.md`), report);
  writeFileSync(
    resolve(outDir, `smart-money-${stamp}.json`),
    JSON.stringify({ funnel, candidates: candidates.map(({ row, ...rest }) => ({ ...row, ...rest })) }, null, 2),
  );
  console.log(`\nReport: output/smart-money-${stamp}.md`);
}

await main();

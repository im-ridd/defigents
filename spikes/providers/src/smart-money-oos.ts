import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnv, SPIKE_ROOT } from './env.ts';
import { errorText } from './http.ts';
import { simulateCopy } from './smart-money/copy-sim.ts';
import { fetchCandles, fetchFills, fetchLeaderboard, fetchOpenPositions, fetchPortfolio, hlWeightUsed, type Candle, type PortfolioWindow } from './smart-money/hl.ts';
import { isPerp } from './smart-money/metrics.ts';

/**
 * Out-of-sample test: pick traders on what they did BEFORE the window (30 days up to 14 days ago),
 * then look at what they did in the window (last 14 days). If past results predict nothing,
 * a leaderboard is not a reason to copy anyone.
 */
const DAY = 86_400_000;
const WINDOW_DAYS = 14;
const LOOKBACK_DAYS = 30;
const POOL = Number(process.argv.find((a) => a.startsWith('--pool='))?.split('=')[1] ?? 300);
const SELECT = process.argv.includes('--skip-copy') ? 0 : 30;
/** Use the Nansen "Smart HL Perps Trader" leaderboard saved by smart-money-main as the pool. */
const NANSEN_POOL = process.argv.includes('--nansen-pool');

function nansenAddresses(file: string): string[] {
  const results = JSON.parse(readFileSync(file, 'utf8')) as { path: string; response?: { data?: { trader_address?: string }[] } }[];
  const board = results.find((r) => r.path === 'perp-leaderboard');
  return (board?.response?.data ?? []).flatMap((r) => (r.trader_address ? [r.trader_address.toLowerCase()] : []));
}
const DELAYS_MIN = [0, 5, 15, 60];
/** Earlier windows, tested on the account curves only (no fills needed). */
const PAST_OFFSETS_DAYS = [14, 28, 42, 56];

/** Step lookup: last point at or before `time`. */
function valueAt(history: readonly [number, number][], time: number): number | undefined {
  let value: number | undefined;
  for (const [t, v] of history) {
    if (t > time) break;
    value = v;
  }
  return value;
}

interface Trader {
  address: string;
  preRoi: number;
  windowReturn: number;
  avStart: number;
}

function evaluate(address: string, portfolio: Map<string, PortfolioWindow>, t0: number, end: number): Trader | undefined {
  const all = portfolio.get('perpAllTime');
  if (!all) return undefined;
  const pnlPreStart = valueAt(all.pnlHistory, t0 - LOOKBACK_DAYS * DAY);
  const pnlT0 = valueAt(all.pnlHistory, t0);
  const pnlNow = valueAt(all.pnlHistory, end);
  const avPreStart = valueAt(all.accountValueHistory, t0 - LOOKBACK_DAYS * DAY);
  const avStart = valueAt(all.accountValueHistory, t0);
  if (pnlPreStart === undefined || pnlT0 === undefined || pnlNow === undefined || !avPreStart || !avStart) return undefined;
  if (avStart < 25_000) return undefined;
  return {
    address,
    preRoi: (pnlT0 - pnlPreStart) / Math.max(avPreStart, avStart),
    windowReturn: (pnlNow - pnlT0) / avStart,
    avStart,
  };
}

/** Deterministic shuffle so a rerun on the same leaderboard draws the same pool. */
function hash(s: string): number {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length === 0 ? Number.NaN : s.length % 2 ? (s[m] ?? 0) : ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2;
}

const pct = (v: number): string => (Number.isNaN(v) ? '—' : `${(v * 100).toFixed(1)}%`);
const share = (list: Trader[], keep: (t: Trader) => boolean): string => `${list.filter(keep).length}/${list.length}`;

async function main(): Promise<void> {
  loadEnv();
  const now = Date.now();
  const t0 = now - WINDOW_DAYS * DAY;
  const day = new Date(now).toISOString().slice(0, 10);
  const rows = await fetchLeaderboard();
  const active = rows.filter((r) => r.windows.month.vlm >= 500_000 && r.accountValue >= 10_000);
  const nansen = NANSEN_POOL ? new Set(nansenAddresses(resolve(SPIKE_ROOT, 'output', `nansen-${day}.json`))) : undefined;
  const pool = nansen
    ? [...nansen].map((address) => ({ address }))
    : active.sort((a, b) => hash(a.address) - hash(b.address)).slice(0, POOL);
  console.log(`Pool: ${pool.length} ${nansen ? 'Nansen smart money traders' : `of ${active.length} active traders`}`);

  const outDir = resolve(SPIKE_ROOT, 'output');
  mkdirSync(outDir, { recursive: true });
  const stamp = NANSEN_POOL ? `${day}-nansen` : day;
  const cacheFile = resolve(outDir, `hl-portfolios-${stamp}.json`);
  const cache = new Map<string, [string, PortfolioWindow][]>(
    existsSync(cacheFile) ? (JSON.parse(readFileSync(cacheFile, 'utf8')) as [string, [string, PortfolioWindow][]][]) : [],
  );
  for (const [i, row] of pool.entries()) {
    if (cache.has(row.address)) continue;
    try {
      cache.set(row.address, [...(await fetchPortfolio(row.address))]);
    } catch (error) {
      console.log(`  ${row.address.slice(0, 10)}: ${errorText(error)}`);
    }
    if ((i + 1) % 50 === 0) console.log(`  ${i + 1}/${pool.length}`);
  }
  writeFileSync(cacheFile, JSON.stringify([...cache]));
  const portfolios = pool.flatMap((r) => {
    const p = cache.get(r.address);
    return p ? [[r.address, new Map(p)] as const] : [];
  });
  const tradersAt = (start: number, end: number): Trader[] =>
    portfolios.flatMap(([address, p]) => evaluate(address, p, start, end) ?? []);
  const traders = tradersAt(t0, now);

  const sorted = [...traders].sort((a, b) => b.preRoi - a.preRoi);
  const fifth = Math.ceil(sorted.length / 5);
  const lines = [
    `# Smart money out-of-sample — ${new Date(now).toISOString().slice(0, 16)}Z`,
    '',
    `Pool: ${pool.length} ${NANSEN_POOL ? 'Nansen "Smart HL Perps Trader" addresses' : `random active traders (month volume >= $500k, account >= $10k) out of ${active.length}`}; ${traders.length} with history and >= $25k at the window start.`,
    `Selection on the ${LOOKBACK_DAYS} days before the window; outcome = perp PnL in the last ${WINDOW_DAYS} days / account value at the window start (funding included, from the account's own curve).`,
    '',
    '| Group by ROI before the window | Traders | Median ROI before | Median return in window | In profit in window |',
    '|---|---:|---:|---:|---:|',
  ];
  for (let q = 0; q < 5; q++) {
    const group = sorted.slice(q * fifth, (q + 1) * fifth);
    lines.push(
      `| Quintile ${q + 1}${q === 0 ? ' (best)' : q === 4 ? ' (worst)' : ''} | ${group.length} | ${pct(median(group.map((t) => t.preRoi)))} | ${pct(median(group.map((t) => t.windowReturn)))} | ${share(group, (t) => t.windowReturn > 0)} |`,
    );
  }
  lines.push(`| All | ${traders.length} | ${pct(median(traders.map((t) => t.preRoi)))} | ${pct(median(traders.map((t) => t.windowReturn)))} | ${share(traders, (t) => t.windowReturn > 0)} |`);
  lines.push('', '## Same test on earlier windows (account curves only)', '', '| Window | Traders | Best quintile: median return | in profit | Worst quintile: median return | in profit | All: median return |', '|---|---:|---:|---:|---:|---:|---:|');
  for (const offset of PAST_OFFSETS_DAYS) {
    const start = now - (offset + WINDOW_DAYS) * DAY;
    const end = now - offset * DAY;
    const list = tradersAt(start, end).sort((a, b) => b.preRoi - a.preRoi);
    const q = Math.ceil(list.length / 5);
    const best = list.slice(0, q);
    const worst = list.slice(-q);
    const label = `${new Date(start).toISOString().slice(5, 10)} → ${new Date(end).toISOString().slice(5, 10)}`;
    lines.push(`| ${label} | ${list.length} | ${pct(median(best.map((t) => t.windowReturn)))} | ${share(best, (t) => t.windowReturn > 0)} | ${pct(median(worst.map((t) => t.windowReturn)))} | ${share(worst, (t) => t.windowReturn > 0)} | ${pct(median(list.map((t) => t.windowReturn)))} |`);
  }
  lines.push('');

  const selected = sorted.filter((t) => t.preRoi > 0).slice(0, SELECT);
  const prices = new Map<string, Candle[]>();
  const copyRows: string[] = [];
  const returns: number[][] = DELAYS_MIN.map(() => []);
  for (const t of selected) {
    try {
      const { fills, truncated } = await fetchFills(t.address, t0);
      if (truncated) {
        copyRows.push(`| ${t.address.slice(0, 6)}…${t.address.slice(-4)} | ${pct(t.preRoi)} | ${pct(t.windowReturn)} | too many fills | | | |`);
        continue;
      }
      const open = await fetchOpenPositions(t.address);
      const held = new Map(open.assetPositions.map((p) => [p.position.coin, p.position.szi]));
      const coins = new Set([...fills.filter(isPerp).map((f) => f.coin), ...held.keys()]);
      for (const coin of coins) if (!prices.has(coin)) prices.set(coin, await fetchCandles(coin, t0 - DAY, now).catch(() => []));
      const sims = DELAYS_MIN.map((d) => simulateCopy(fills, held, prices, t0, d * 60_000));
      sims.forEach((s, i) => returns[i]?.push(s.copyPnl / t.avStart));
      copyRows.push(
        `| ${t.address.slice(0, 6)}…${t.address.slice(-4)} | ${pct(t.preRoi)} | ${pct(t.windowReturn)} | ${sims.map((s) => pct(s.copyPnl / t.avStart)).join(' | ')} |`,
      );
    } catch (error) {
      copyRows.push(`| ${t.address.slice(0, 10)} | ${pct(t.preRoi)} | ${pct(t.windowReturn)} | error: ${errorText(error).slice(0, 60)} | | | |`);
    }
  }
  lines.push(
    `## Copying the best ${selected.length} of the pool (chosen before the window)`,
    '',
    `| Trader | ROI before | Own return in window | ${DELAYS_MIN.map((d) => `Copy ${d}m`).join(' | ')} |`,
    `|---|---:|---:|${DELAYS_MIN.map(() => '---:').join('|')}|`,
    ...copyRows,
    `| **Median** | | ${pct(median(selected.map((t) => t.windowReturn)))} | ${returns.map((r) => pct(median(r))).join(' | ')} |`,
    `| **Mean** | | ${pct(selected.reduce((s, t) => s + t.windowReturn, 0) / Math.max(1, selected.length))} | ${returns.map((r) => pct(r.reduce((s, x) => s + x, 0) / Math.max(1, r.length))).join(' | ')} |`,
    '',
    `Copy return = follower PnL / target account value at the window start (a follower with the same capital), funding excluded. Hyperliquid weight used: ${hlWeightUsed()}.`,
  );

  writeFileSync(resolve(outDir, `smart-money-oos-${stamp}.md`), lines.join('\n'));
  writeFileSync(resolve(outDir, `smart-money-oos-${stamp}.json`), JSON.stringify({ traders, selected }, null, 2));
  console.log(`Report: output/smart-money-oos-${stamp}.md`);
}

await main();

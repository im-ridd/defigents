import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnv, SPIKE_ROOT } from './env.ts';
import { errorText } from './http.ts';
import { fetchPortfolio, type PortfolioWindow } from './smart-money/hl.ts';

/**
 * Forward test, the only one without look-ahead: `--save` freezes today's groups of traders
 * (from the portfolio caches written by smart-money-oos), a later run measures each group from that day.
 *   npm run smart-money-forward -- --save     (once, the day of the caches)
 *   npm run smart-money-forward               (any later day)
 */
const DAY = 86_400_000;
const COHORT_FILE = resolve(SPIKE_ROOT, 'output', 'smart-money-cohorts.json');

interface Member {
  address: string;
  pnl: number;
  accountValue: number;
}

interface Cohorts {
  savedAt: number;
  groups: Record<string, Member[]>;
}

type Portfolio = Map<string, PortfolioWindow>;

function last(history: readonly [number, number][]): number | undefined {
  return history.at(-1)?.[1];
}

function valueAt(history: readonly [number, number][], time: number): number | undefined {
  let value: number | undefined;
  for (const [t, v] of history) {
    if (t > time) break;
    value = v;
  }
  return value;
}

function loadCache(name: string): [string, Portfolio][] {
  const file = resolve(SPIKE_ROOT, 'output', name);
  if (!existsSync(file)) return [];
  const raw = JSON.parse(readFileSync(file, 'utf8')) as [string, [string, PortfolioWindow][]][];
  return raw.map(([a, p]) => [a, new Map(p)]);
}

function member(address: string, p: Portfolio): Member | undefined {
  const all = p.get('perpAllTime');
  const pnl = all && last(all.pnlHistory);
  const accountValue = all && last(all.accountValueHistory);
  return pnl === undefined || !accountValue || accountValue < 25_000 ? undefined : { address, pnl, accountValue };
}

/** ROI of the last 30 days and whether each of the last three fortnights was positive. */
function history(p: Portfolio, now: number): { roi30: number; steady: boolean } | undefined {
  const all = p.get('perpAllTime');
  if (!all) return undefined;
  const pts = [42, 28, 14, 0].map((d) => valueAt(all.pnlHistory, now - d * DAY));
  const av30 = valueAt(all.accountValueHistory, now - 30 * DAY);
  const pnl30 = valueAt(all.pnlHistory, now - 30 * DAY);
  const [a, b, c, d] = pts;
  if (a === undefined || b === undefined || c === undefined || d === undefined || pnl30 === undefined || !av30) return undefined;
  return { roi30: (d - pnl30) / av30, steady: b > a && c > b && d > c };
}

function save(): void {
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  const random = loadCache(`hl-portfolios-${day}.json`);
  const nansen = loadCache(`hl-portfolios-${day}-nansen.json`);
  if (random.length === 0) throw new Error(`Run smart-money-oos today first: hl-portfolios-${day}.json is missing`);
  const members = (list: [string, Portfolio][]): Member[] => list.flatMap(([a, p]) => member(a, p) ?? []);
  const scored = random.flatMap(([a, p]) => {
    const h = history(p, now);
    const m = member(a, p);
    return h && m ? [{ ...h, m }] : [];
  });
  const byRoi = [...scored].sort((x, y) => y.roi30 - x.roi30);
  const groups: Record<string, Member[]> = {
    'random active traders': members(random),
    'best fifth by 30-day ROI': byRoi.slice(0, Math.ceil(byRoi.length / 5)).map((s) => s.m),
    'positive in each of the last 3 fortnights': scored.filter((s) => s.steady).map((s) => s.m),
    'Nansen Smart HL Perps Traders': members(nansen),
  };
  writeFileSync(COHORT_FILE, JSON.stringify({ savedAt: now, groups } satisfies Cohorts, null, 2));
  for (const [name, list] of Object.entries(groups)) console.log(`${name}: ${list.length}`);
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length === 0 ? Number.NaN : s.length % 2 ? (s[m] ?? 0) : ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2;
}

async function measure(): Promise<void> {
  const cohorts = JSON.parse(readFileSync(COHORT_FILE, 'utf8')) as Cohorts;
  const days = ((Date.now() - cohorts.savedAt) / DAY).toFixed(1);
  const latest = new Map<string, number>();
  const addresses = new Set(Object.values(cohorts.groups).flatMap((g) => g.map((m) => m.address)));
  for (const address of addresses) {
    try {
      const pnl = last((await fetchPortfolio(address)).get('perpAllTime')?.pnlHistory ?? []);
      if (pnl !== undefined) latest.set(address, pnl);
    } catch (error) {
      console.log(`  ${address.slice(0, 10)}: ${errorText(error)}`);
    }
  }
  const lines = [
    `# Smart money forward test — ${days} days after ${new Date(cohorts.savedAt).toISOString().slice(0, 10)}`,
    '',
    '| Group | Traders | Median return | In profit |',
    '|---|---:|---:|---:|',
  ];
  for (const [name, list] of Object.entries(cohorts.groups)) {
    const returns = list.flatMap((m) => {
      const now = latest.get(m.address);
      return now === undefined ? [] : [(now - m.pnl) / m.accountValue];
    });
    lines.push(`| ${name} | ${returns.length} | ${(median(returns) * 100).toFixed(1)}% | ${returns.filter((r) => r > 0).length}/${returns.length} |`);
  }
  const out = resolve(SPIKE_ROOT, 'output', `smart-money-forward-${new Date().toISOString().slice(0, 10)}.md`);
  writeFileSync(out, lines.join('\n'));
  console.log(lines.join('\n'));
}

loadEnv();
if (process.argv.includes('--save')) save();
else await measure();

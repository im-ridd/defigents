import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { archive, archiveRows, bytes, json, pool } from './net.ts';

/**
 * Public history of what is not a price: open interest, ETF flows, stablecoins, MVRV, implied volatility, token unlocks.
 * `node src/fetch-context.ts [interest|small|unlocks]`; a file that exists is kept.
 */
const OUT = new URL('../output/context/', import.meta.url);
const END = Date.UTC(2026, 11, 23);
const has = (name: string) => existsSync(new URL(name, OUT));
const write = (name: string, value: unknown) => writeFileSync(new URL(name, OUT), JSON.stringify(value));

/** Open interest of a perp in coins and the ratio of taker buys to sells, every 5 minutes: [t, interest, ratio]. */
async function interest(coin: string): Promise<void> {
  if (has(`${coin}-interest.f64`)) return;
  const files = (await archive(`data/futures/um/daily/metrics/${coin}USDT/`, 'files')).filter((f) => f.endsWith('.zip'));
  const days = await pool(files, 10, async (key) => {
    const rows = await archiveRows(key);
    return rows.map((r) => [Date.parse(`${r[0]!.replace(' ', 'T')}Z`), Number(r[2]), Number(r[7])]);
  });
  const rows = days.flat().filter((r) => r[0]! < END).sort((a, b) => a[0]! - b[0]!);
  writeFileSync(new URL(`${coin}-interest.f64`, OUT), Buffer.from(Float64Array.from(rows.flat()).buffer));
  console.log(coin, files.length, 'days', rows.length, 'rows from', new Date(rows[0]![0]!).toISOString());
}

async function small(): Promise<void> {
  if (!has('stablecoins.json')) {
    const all = await json('https://stablecoins.llama.fi/stablecoincharts/all');
    write('stablecoins.json', all.map((d: any) => [Number(d.date) * 1000, d.totalCirculatingUSD.peggedUSD]));
  }
  if (!has('mvrv.json')) {
    const { data } = await json(
      'https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics=CapMVRVCur&frequency=1d&start_time=2014-01-01&page_size=10000',
    );
    write('mvrv.json', data.map((d: any) => [Date.parse(d.time.slice(0, 10)), Number(d.CapMVRVCur)]));
  }
  if (!has('etf-flows.json')) write('etf-flows.json', await json('https://www.tftc.io/bitcoin-etf-flows/data.json'));
  if (!has('dvol.json')) {
    const csv = (await bytes('https://raw.githubusercontent.com/allprojam/vrp_audit/HEAD/data/btc_dvol_1d.csv'))!.toString('utf8');
    write('dvol.json', csv.trim().split('\n').slice(1).map((l) => l.split(',')).map((r) => [Date.parse(r[0]!), Number(r[4])]));
  }
  if (!has('dvol-long.json')) {
    // The same index from its first day in 2021, for a check decided after the results: date, symbol, open, high, low, close.
    const csv = (await bytes('https://www.cryptodatadownload.com/cdd/DeriBit_volatility_OHLC_BTC.csv'))!.toString('utf8');
    const rows = csv.trim().split('\n').slice(2).map((l) => l.trim().split(','));
    write('dvol-long.json', rows.map((r) => [Date.parse(r[0]!), Number(r[5])]).filter((r) => r[0]! < END).sort((a, b) => a[0]! - b[0]!));
  }
}

/** Unlocks at a single date, with the tokens already unlocked the day before: [t, tokens, circulating before, category]. */
async function unlocks(): Promise<void> {
  if (has('unlocks.json')) return;
  const names: string[] = await json('https://defillama-datasets.llama.fi/emissionsProtocolsList');
  const symbols = new Map<string, string>((await json('https://api.llama.fi/protocols')).map((p: any) => [String(p.id), p.symbol]));
  const parents = new Map<string, string>((await json('https://api.llama.fi/protocols')).filter((p: any) => p.parentProtocol).map((p: any) => [p.parentProtocol, p.symbol]));
  const out = await pool(names, 6, async (name) => {
    const s = await json(`https://defillama-datasets.llama.fi/emissions/${encodeURIComponent(name)}`).catch(() => null);
    if (!s?.metadata?.events) return null;
    const sets: { data: { timestamp: number; unlocked: number }[] }[] = s.documentedData?.data ?? [];
    const before = (t: number) => sets.reduce((sum, set) => sum + (set.data.findLast((d) => d.timestamp < t - 86_400)?.unlocked ?? 0), 0);
    const ids: string[] = s.metadata.protocolIds ?? [];
    const events = s.metadata.events
      .filter((e: any) => e.unlockType === 'cliff')
      .map((e: any) => [e.timestamp * 1000, e.noOfTokens[0], before(e.timestamp), e.category]);
    return { name, gecko: s.gecko_id, symbols: [...new Set(ids.map((id) => symbols.get(id) ?? parents.get(id)).filter(Boolean))], total: s.metadata.total, events };
  });
  write('unlocks.json', out.filter(Boolean));
  console.log(out.filter(Boolean).length, 'schedules,', out.reduce((n, s) => n + (s?.events.length ?? 0), 0), 'unlocks at a single date');
}

mkdirSync(OUT, { recursive: true });
const what = process.argv[2];
if (!what || what === 'small') await small();
if (!what || what === 'unlocks') await unlocks();
if (!what || what === 'interest') for (const coin of ['BTC', 'ETH', 'SOL']) await interest(coin);
console.log('finished', what ?? 'all');

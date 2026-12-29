/**
 * Records the fixtures ONCE: two pages of the channel's public preview, cut to a few posts, one
 * answer of Gemini to a post written here (not the channel's), and DefiLlama's public facts about a
 * few projects, and Pacifica's answers about a public account. Run manually:
 * `pnpm --filter @defigents/adapters-airdrops record-fixtures` (reads GOOGLE_AI_API_KEY from the root
 * .env), or `… record-fixtures facts` for DefiLlama only, `… record-fixtures venue` for Pacifica only
 * `… record-fixtures rewards` for Merkl only (no key), `… record-fixtures points` for Imperial only (no key)
 * and `… record-fixtures gemini` for Gemini's reading of an airdrop post only, `… record-fixtures news` for its
 * reading of a news post (both need the key).
 * The key travels in a header and is never saved; check the files anyway.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { parsePreciseJson, preciseJson, recordingFetch } from '@defigents/providers/testing';
import { GeminiAirdropExtractor, GeminiNewsReader } from '../src/index.ts';
import {
  FACTS_KNOWN,
  FACTS_UNKNOWN,
  FIXTURE_CHANNEL,
  POINTS_ACCOUNT,
  POINTS_UNKNOWN,
  QUOTE_IDS,
  REWARDS_ACCOUNT,
  REWARDS_CHAINS,
  REWARDS_UNKNOWN,
  SAMPLE_NEWS,
  SAMPLE_POST,
  VENUE_ACCOUNT,
  VENUE_UNKNOWN,
} from '../src/fixture-inputs.ts';
import { DEFILLAMA_COINS_URL, DEFILLAMA_PROTOCOL_URL } from '../src/defillama-facts.ts';
import { IMPERIAL_POINTS_API } from '../src/imperial-points.ts';
import { MERKL_USERS_URL } from '../src/merkl-rewards.ts';
import { PACIFICA_API, PACIFICA_PAGE } from '../src/pacifica-venue.ts';

const POSTS_KEPT = 6;
const POST_START = '<div class="tgme_widget_message_wrap';
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });

/** The page's head and its newest posts only. */
function trimmed(html: string): string {
  const [head = '', ...posts] = html.split(POST_START);
  return [head, ...posts.slice(-POSTS_KEPT)].join(POST_START);
}

async function page(before?: number): Promise<string> {
  const query = before === undefined ? '' : `?before=${String(before)}`;
  const response = await fetch(`https://t.me/s/${FIXTURE_CHANNEL}${query}`, { headers: { accept: 'text/html' } });
  if (!response.ok) throw new Error(`channel page: HTTP ${String(response.status)}`);
  return trimmed(await response.text());
}

/** Fields of DefiLlama's protocol answer the adapter reads; the TVL series cut to its ends. */
const PROTOCOL_FIELDS = ['name', 'gecko_id', 'mcap', 'raises', 'hacks'];
const TVL_HEAD = 3;
const TVL_TAIL = 40;

function trimmedProtocol(body: unknown): unknown {
  if (typeof body !== 'object' || body === null) return body;
  const record = body as Record<string, unknown>;
  const kept = Object.fromEntries(PROTOCOL_FIELDS.map((key) => [key, record[key] ?? null]));
  const tvl = Array.isArray(record.tvl) ? (record.tvl as unknown[]) : [];
  const ends = tvl.length > TVL_HEAD + TVL_TAIL ? [...tvl.slice(0, TVL_HEAD), ...tvl.slice(-TVL_TAIL)] : tvl;
  return { ...kept, tvl: ends };
}

/** One public GET, the body kept as JSON or, for DefiLlama's "Protocol not found", as text. */
async function exchange(url: string, trim: (body: unknown) => unknown = (b) => b) {
  const response = await fetch(url, { headers: { accept: 'application/json' } });
  const text = await response.text();
  let body: unknown = text;
  try {
    body = parsePreciseJson(text);
  } catch {
    // not JSON: kept as text
  }
  return { request: { method: 'GET', url }, response: { status: response.status, body: trim(body) } };
}

async function recordFacts(): Promise<void> {
  const exchanges = [];
  for (const slug of [...FACTS_KNOWN, FACTS_UNKNOWN]) {
    exchanges.push(await exchange(`${DEFILLAMA_PROTOCOL_URL}/${slug}`, trimmedProtocol));
  }
  const coins = QUOTE_IDS.map((id) => 'coingecko:' + id).join(',');
  exchanges.push(await exchange(`${DEFILLAMA_COINS_URL}/${coins}`));
  writeFileSync(resolve(dir, 'defillama-facts.json'), `${preciseJson({ exchanges }, 2)}\n`);
  console.warn(`defillama facts saved (${String(exchanges.length)} answers)`);
}

/** Fills kept per page and points of the equity curve kept: enough for the tests. */
const FILLS_KEPT = 20;
const POINTS_KEPT = 3;
/** Pacifica gives each IP 100 credits a minute and a call costs about ten. */
const PACIFICA_PAUSE_MS = 8000;

function trimmedData(keep: (data: unknown[]) => unknown[]) {
  return (body: unknown): unknown => {
    if (typeof body !== 'object' || body === null) return body;
    const record = body as Record<string, unknown>;
    return Array.isArray(record.data) ? { ...record, data: keep(record.data as unknown[]) } : body;
  };
}

async function pacifica(path: string, trim?: (body: unknown) => unknown) {
  await new Promise((done) => setTimeout(done, PACIFICA_PAUSE_MS));
  return exchange(`${PACIFICA_API}/${path}`, trim);
}

/** Two pages of fills of the public account (the second before the first), its equity, an unknown address. */
async function recordVenue(): Promise<void> {
  const fills = trimmedData((data) => data.slice(0, FILLS_KEPT));
  const trades = (account: string) => `trades/history?account=${account}&limit=${String(PACIFICA_PAGE)}`;
  const first = await pacifica(trades(VENUE_ACCOUNT), fills);
  const page = (first.response.body as { data: { created_at: number }[] }).data;
  const oldest = Math.min(...page.map((f) => f.created_at));
  const exchanges = [
    first,
    await pacifica(`${trades(VENUE_ACCOUNT)}&end_time=${String(oldest + 1)}`, fills),
    await pacifica(
      `portfolio?account=${VENUE_ACCOUNT}&time_range=1d`,
      trimmedData((data) => data.slice(-POINTS_KEPT)),
    ),
    await pacifica(`portfolio?account=${VENUE_UNKNOWN}&time_range=1d`),
    await pacifica(trades(VENUE_UNKNOWN)),
  ];
  writeFileSync(resolve(dir, 'pacifica-venue.json'), `${preciseJson({ exchanges }, 2)}\n`);
  console.warn(`pacifica saved (${String(exchanges.length)} answers, second page through ${String(oldest)})`);
}

/** Merkl's rewards of the public address and of an address with none, on the same networks. */
async function recordRewards(): Promise<void> {
  const chains = REWARDS_CHAINS.join(',');
  const exchanges = [];
  for (const address of [REWARDS_ACCOUNT, REWARDS_UNKNOWN]) {
    exchanges.push(await exchange(`${MERKL_USERS_URL}/${address}/rewards?chainId=${chains}`));
  }
  writeFileSync(resolve(dir, 'merkl-rewards.json'), `${preciseJson({ exchanges }, 2)}\n`);
  console.warn(`merkl rewards saved (${String(exchanges.length)} answers)`);
}

/** The fields of a leaderboard row the adapter reads: the rest (name, PnL, volume) is not kept. */
function pointsOnly(body: unknown): unknown {
  if (typeof body !== 'object' || body === null) return body;
  const record = body as { entries?: unknown };
  if (!Array.isArray(record.entries)) return body;
  const entries = (record.entries as Record<string, unknown>[]).map((e) => ({
    rank: e.rank,
    wallet: e.wallet,
    pointsMicros: e.pointsMicros,
  }));
  return { ...record, entries };
}

/** Imperial's season leaderboard searched for the public wallet and for an address with no points. */
async function recordPoints(): Promise<void> {
  const exchanges = [];
  for (const address of [POINTS_ACCOUNT, POINTS_UNKNOWN]) {
    const query = new URLSearchParams({
      period: 'season',
      sort_by: 'points',
      sort_direction: 'desc',
      limit: '10',
      offset: '0',
      search: address,
    });
    exchanges.push(await exchange(`${IMPERIAL_POINTS_API}/leaderboard?${query.toString()}`, pointsOnly));
  }
  writeFileSync(
    resolve(dir, 'imperial-points.json'),
    `${preciseJson({ exchanges }, 2)}
`,
  );
  console.warn(`imperial points saved (${String(exchanges.length)} answers)`);
}

/** Gemini's answer to the sample post (the key from GOOGLE_AI_API_KEY, never saved). */
async function recordGemini(): Promise<void> {
  const apiKey = process.env.GOOGLE_AI_API_KEY?.trim() ?? '';
  if (apiKey.length === 0) throw new Error('GOOGLE_AI_API_KEY is missing');
  const recorder = recordingFetch([apiKey]);
  const gate = new ProviderGate('gemini', { ...DEFAULT_GATE_POLICY, maxAttempts: 1 });
  const extraction = await new GeminiAirdropExtractor({
    apiKey,
    http: new HttpClient(gate, { fetch: recorder.fetch, timeoutMs: 90_000 }),
  }).extract(SAMPLE_POST);
  console.warn(`gemini: ${extraction.kind}, ${String(extraction.projects.length)} projects`);
  writeFileSync(resolve(dir, 'gemini-extract.json'), `${preciseJson({ exchanges: recorder.exchanges }, 2)}\n`);
}

/** Gemini's answer to the sample news post (ADR 0066). */
async function recordNews(): Promise<void> {
  const apiKey = process.env.GOOGLE_AI_API_KEY?.trim() ?? '';
  if (apiKey.length === 0) throw new Error('GOOGLE_AI_API_KEY is missing');
  const recorder = recordingFetch([apiKey]);
  const gate = new ProviderGate('gemini', { ...DEFAULT_GATE_POLICY, maxAttempts: 1 });
  const reading = await new GeminiNewsReader({
    apiKey,
    http: new HttpClient(gate, { fetch: recorder.fetch, timeoutMs: 90_000 }),
  }).read(SAMPLE_NEWS);
  console.warn(`gemini news: ${reading.verdict}, ${reading.title}`);
  writeFileSync(resolve(dir, 'gemini-news.json'), `${preciseJson({ exchanges: recorder.exchanges }, 2)}\n`);
}

const only = process.argv[2];
if (only === 'news') {
  await recordNews();
  console.warn('saved: check that no key is in it');
  process.exit(0);
}
if (only === 'gemini') {
  await recordGemini();
  console.warn('saved: check that no key is in it');
  process.exit(0);
}
if (only === 'rewards') {
  await recordRewards();
  process.exit(0);
}
if (only === 'points') {
  await recordPoints();
  process.exit(0);
}
if (only === 'venue') {
  await recordVenue();
  process.exit(0);
}
await recordFacts();
if (only === 'facts') process.exit(0);

const first = await page();
writeFileSync(resolve(dir, 'telegram-page.html'), first);
const oldest = Math.min(...[...first.matchAll(/data-post="[^"/]+\/(\d+)"/g)].map((m) => Number(m[1])));
writeFileSync(resolve(dir, 'telegram-page-before.html'), await page(oldest));
writeFileSync(resolve(dir, 'telegram-before.txt'), `${String(oldest)}\n`);
console.warn(`channel pages saved (before=${String(oldest)})`);

await recordGemini();
await recordNews();
console.warn('saved fixtures: check that no key is in them');

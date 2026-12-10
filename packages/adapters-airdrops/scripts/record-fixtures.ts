/**
 * Records the fixtures ONCE: two pages of the channel's public preview, cut to a few posts, one
 * answer of Gemini to a post written here (not the channel's), and DefiLlama's public facts about a
 * few projects. Run manually: `pnpm --filter @defigents/adapters-airdrops record-fixtures` (reads
 * GOOGLE_AI_API_KEY from the root .env), or `… record-fixtures facts` for DefiLlama only (no key).
 * The key travels in a header and is never saved; check the files anyway.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { parsePreciseJson, preciseJson, recordingFetch } from '@defigents/providers/testing';
import { GeminiAirdropExtractor } from '../src/index.ts';
import { FACTS_KNOWN, FACTS_UNKNOWN, FIXTURE_CHANNEL, QUOTE_IDS, SAMPLE_POST } from '../src/fixture-inputs.ts';
import { DEFILLAMA_COINS_URL, DEFILLAMA_PROTOCOL_URL } from '../src/defillama-facts.ts';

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
  writeFileSync(
    resolve(dir, 'defillama-facts.json'),
    `${preciseJson({ exchanges }, 2)}
`,
  );
  console.warn(`defillama facts saved (${String(exchanges.length)} answers)`);
}

await recordFacts();
if (process.argv[2] === 'facts') process.exit(0);

const first = await page();
writeFileSync(resolve(dir, 'telegram-page.html'), first);
const oldest = Math.min(...[...first.matchAll(/data-post="[^"/]+\/(\d+)"/g)].map((m) => Number(m[1])));
writeFileSync(resolve(dir, 'telegram-page-before.html'), await page(oldest));
writeFileSync(resolve(dir, 'telegram-before.txt'), `${String(oldest)}\n`);
console.warn(`channel pages saved (before=${String(oldest)})`);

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
console.warn('saved fixtures: check that no key is in them');

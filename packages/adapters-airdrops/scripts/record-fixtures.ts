/**
 * Records the fixtures ONCE: two pages of the channel's public preview, cut to a few posts, and one
 * answer of Gemini to a post written here (not the channel's). Run manually:
 * `pnpm --filter @defigents/adapters-airdrops record-fixtures` (reads GOOGLE_AI_API_KEY from the
 * root .env). The key travels in a header and is never saved; check the files anyway.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch } from '@defigents/providers/testing';
import { GeminiAirdropExtractor } from '../src/index.ts';
import { FIXTURE_CHANNEL, SAMPLE_POST } from '../src/fixture-inputs.ts';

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

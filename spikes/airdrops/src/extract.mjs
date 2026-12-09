// Classifies channel posts and extracts airdrop fields with a Gemini/Gemma model, oldest first,
// passing the project names found so far (as the catalogue would).
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

process.loadEnvFile(resolve(import.meta.dirname, '../../../.env'));
const key = process.env.GOOGLE_AI_API_KEY.trim();
const model = process.argv[2] ?? 'gemini-3.5-flash-lite';
const count = Number(process.argv[3] ?? 40);
const gapMs = Number(process.argv[4] ?? 6500);
const dir = resolve(import.meta.dirname, '../output');
const posts = JSON.parse(readFileSync(resolve(dir, 'posts.json'), 'utf8')).filter((p) => p.text && p.id >= Number(process.env.FROM_ID ?? 0)).slice(0, process.env.FROM_ID ? count : undefined).slice(-count);
const out = process.argv[5] ?? model;

const schema = {
  type: 'object',
  properties: {
    kind: {
      type: 'string',
      enum: ['new_airdrop', 'airdrop_update', 'claim_or_tge', 'market_or_trading', 'other'],
      description: 'What the post is mainly about.',
    },
    projects: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Project name as commonly written, e.g. "Variational". Reuse the exact name from the known list when it is the same project.' },
          known: { type: 'boolean', description: 'True when the project is in the known list.' },
          ticker: { type: ['string', 'null'] },
          category: { type: 'string', enum: ['perp_dex', 'dex_or_defi', 'testnet', 'quests', 'points_program', 'node', 'nft', 'wallet_or_app', 'other'] },
          chains: { type: 'array', items: { type: 'string' } },
          status: { type: 'string', enum: ['farming', 'snapshot_announced', 'claim_open', 'tge_done', 'ended', 'unknown'] },
          raised_usd: { type: ['number', 'null'], description: 'Funding raised in USD, only if the post says it.' },
          backers: { type: 'array', items: { type: 'string' } },
          cost: { type: 'string', enum: ['free', 'low', 'medium', 'high', 'unknown'] },
          tasks: { type: 'array', items: { type: 'string' }, description: 'Concrete actions to do, short, in Italian.' },
          deadlines: {
            type: 'array',
            items: { type: 'object', properties: { what: { type: 'string' }, date: { type: 'string', description: 'ISO date YYYY-MM-DD, or a rough period if no day is given' } }, required: ['what', 'date'] },
          },
          links: { type: 'array', items: { type: 'string' }, description: 'Project links in the post (app, referral, docs), never invented.' },
          why: { type: 'string', description: 'Why the author finds it interesting, one sentence in Italian.' },
        },
        required: ['name', 'known', 'category', 'chains', 'status', 'backers', 'cost', 'tasks', 'deadlines', 'links', 'why'],
      },
    },
    summary: { type: 'string', description: 'One sentence in Italian.' },
  },
  required: ['kind', 'projects', 'summary'],
};

const instructions = `You read posts of an Italian Telegram channel that curates crypto airdrops.
For each post: say what it is about and, for every airdrop project it talks about, extract the facts.
Only use what the post says; never invent numbers, dates or links. Market opinions, token buys and
trading calls are "market_or_trading" with no projects unless they also give airdrop news.
Today's date is the post date given.`;

const known = new Set();
const results = [];
const projectsOf = new Map();
let failures = 0;
for (const post of posts) {
  const prompt = `${instructions}\n\nKnown projects: ${[...known].join(', ') || 'none'}\n\nPost date: ${post.date.slice(0, 10)}\nPost:\n${post.text}`;
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema, temperature: 0 },
  };
  const started = Date.now();
  let answer;
  for (let attempt = 0; attempt < 3 && answer === undefined; attempt++) {
    let r;
    try {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90_000),
      });
    } catch (error) {
      console.warn(`post ${post.id}: ${error.cause?.code ?? error.name}`);
      continue;
    }
    const j = await r.json();
    if (r.status === 429 || r.status >= 500) {
      console.warn(`post ${post.id}: ${r.status} ${j.error?.message?.slice(0, 120) ?? ''}`);
      await new Promise((res) => setTimeout(res, 30_000));
      continue;
    }
    if (!r.ok) { console.warn(`post ${post.id}: ${r.status} ${j.error?.message?.slice(0, 200)}`); break; }
    const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    try { answer = { parsed: JSON.parse(text), usage: j.usageMetadata }; } catch { answer = { raw: text, usage: j.usageMetadata }; }
  }
  if (!answer) { failures++; results.push({ id: post.id, error: true }); continue; }
  for (const p of answer.parsed?.projects ?? []) known.add(p.name);
  projectsOf.set(post.id, (answer.parsed?.projects ?? []).map((p) => p.name));
  results.push({ id: post.id, date: post.date.slice(0, 10), url: post.url, ms: Date.now() - started, tokens: answer.usage?.totalTokenCount, ...answer.parsed, raw: answer.raw });
  console.warn(`${post.id} ${answer.parsed?.kind ?? 'RAW'} ${(answer.parsed?.projects ?? []).map((p) => `${p.name}/${p.status}`).join(', ')}`);
  await new Promise((res) => setTimeout(res, gapMs));
}
writeFileSync(resolve(dir, `extract-${out}.json`), JSON.stringify(results, null, 2));
console.warn(`done: ${results.length} posts, ${failures} failed, projects: ${[...known].join(', ')}`);

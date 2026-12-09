// Reads the public preview of the channel backwards and saves the posts (text, date, link).
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const CHANNEL = 'tavernacacciatori';
const months = Number(process.argv[2] ?? 6);
const since = Date.now() - months * 30 * 86_400_000;

const decode = (html) =>
  html
    .replace(/<br\s*\/?>/g, '\n')
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, (_, href, text) => (text.startsWith('http') ? href : `${text} (${href})`))
    .replace(/<[^>]+>/g, '')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#036;/g, '$')
    .replace(/&#33;/g, '!')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&nbsp;/g, ' ');

function parse(html) {
  const out = [];
  for (const block of html.split('<div class="tgme_widget_message_wrap').slice(1)) {
    const id = block.match(/data-post="[^/]+\/(\d+)"/)?.[1];
    const time = block.match(/<time datetime="([^"]+)"/)?.[1];
    // The post's own text: a reply also quotes the post it answers (js-message_reply_text).
    const text = block.match(/<div class="tgme_widget_message_text js-message_text"[^>]*>([\s\S]*?)<\/div>/)?.[1];
    const replyTo = block.match(/class="tgme_widget_message_reply[^"]*" href="https:\/\/t\.me\/[^/]+\/(\d+)"/)?.[1];
    if (id && time) {
      out.push({
        id: Number(id),
        date: time,
        replyTo: replyTo ? Number(replyTo) : null,
        text: text ? decode(text).trim() : '',
        url: `https://t.me/${CHANNEL}/${id}`,
      });
    }
  }
  return out;
}

const posts = new Map();
let before;
for (let page = 0; page < 200; page++) {
  const url = `https://t.me/s/${CHANNEL}${before ? `?before=${before}` : ''}`;
  const html = await (await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' } })).text();
  const found = parse(html);
  if (found.length === 0) break;
  for (const p of found) posts.set(p.id, p);
  const oldest = Math.min(...found.map((p) => p.id));
  const oldestDate = Date.parse(found.find((p) => p.id === oldest).date);
  console.warn(`page ${page}: ${found.length} posts, oldest ${oldest} ${new Date(oldestDate).toISOString().slice(0, 10)}`);
  if (oldestDate < since || oldest === before) break;
  before = oldest;
  await new Promise((r) => setTimeout(r, 1500));
}
const list = [...posts.values()].filter((p) => Date.parse(p.date) >= since).sort((a, b) => a.id - b.id);
const dir = resolve(import.meta.dirname, '../output');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'posts.json'), JSON.stringify(list, null, 2));
console.warn(`saved ${list.length} posts (${list.filter((p) => p.text).length} with text)`);

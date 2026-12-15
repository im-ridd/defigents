// Websocket probe: what each stream sends and how often, ping/pong, a post request through the socket,
// and a reconnect. Usage: node src/hl/stream.mjs [seconds] [mainnet]
import { readFileSync } from 'node:fs';
import { addressOf, l1Digest, sign } from './sign.mjs';

const seconds = Number(process.argv[2] ?? 30);
const mainnet = process.argv[3] === 'mainnet';
const URL_WS = mainnet ? 'wss://api.hyperliquid.xyz/ws' : 'wss://api.hyperliquid-testnet.xyz/ws';
const { privateKey } = JSON.parse(readFileSync(new URL('../../output/testnet-key.json', import.meta.url), 'utf8'));
const user = addressOf(privateKey);
// A busy public account to see user streams with traffic (Hyperliquid's own HLP vault on mainnet).
const busy = mainnet ? '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303' : user;

const subscriptions = [
  { type: 'allMids' },
  { type: 'l2Book', coin: 'BTC' },
  { type: 'bbo', coin: 'BTC' },
  { type: 'trades', coin: 'BTC' },
  { type: 'activeAssetCtx', coin: 'BTC' },
  { type: 'orderUpdates', user: busy },
  { type: 'userFills', user: busy },
  { type: 'userEvents', user: busy },
  { type: 'clearinghouseState', user: busy },
  { type: 'openOrders', user: busy },
];

function open() {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const ws = new WebSocket(URL_WS);
    ws.onopen = () => resolve({ ws, ms: Math.round(performance.now() - started) });
    ws.onerror = (e) => reject(new Error(String(e.message ?? e.type)));
  });
}

const stats = new Map();
const firstAt = new Map();
let subscribedAt = 0;
const { ws, ms } = await open();
console.log(`${URL_WS}: open in ${ms} ms; user streams follow ${busy}`);

let pingSent = 0;
const posts = new Map();
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  const key = msg.channel === 'subscriptionResponse' ? 'subscriptionResponse' : msg.channel;
  if (msg.channel === 'pong') console.log(`pong after ${Math.round(performance.now() - pingSent)} ms`);
  if (msg.channel === 'post') {
    const sent = posts.get(msg.data.id);
    console.log(`post ${msg.data.id} answered in ${Math.round(performance.now() - sent)} ms → ${JSON.stringify(msg.data.response).slice(0, 200)}`);
  }
  const s = stats.get(key) ?? { n: 0, bytes: 0, snapshot: 0 };
  s.n++;
  s.bytes += event.data.length;
  if (msg.data?.isSnapshot) s.snapshot++;
  stats.set(key, s);
  if (!firstAt.has(key)) firstAt.set(key, Math.round(performance.now() - subscribedAt));
};

subscribedAt = performance.now();
for (const subscription of subscriptions) ws.send(JSON.stringify({ method: 'subscribe', subscription }));

setTimeout(() => {
  pingSent = performance.now();
  ws.send(JSON.stringify({ method: 'ping' }));
  // An info and a signed action through the socket (the action fails: the throwaway account has no funds).
  posts.set(1, performance.now());
  ws.send(JSON.stringify({ method: 'post', id: 1, request: { type: 'info', payload: { type: 'clearinghouseState', user } } }));
  const action = { type: 'scheduleCancel', time: Date.now() + 60_000 };
  const nonce = Date.now();
  posts.set(2, performance.now());
  ws.send(JSON.stringify({ method: 'post', id: 2, request: { type: 'action', payload: { action, nonce, signature: sign(l1Digest(action, { nonce, mainnet }), privateKey) } } }));
}, 2000);

setTimeout(async () => {
  console.log(`\nover ${seconds} s:`);
  for (const [k, s] of [...stats].sort()) {
    console.log(`  ${k.padEnd(22)} ${String(s.n).padStart(5)} msgs  ${(s.n / seconds).toFixed(1).padStart(6)}/s  ${Math.round(s.bytes / 1024)} KiB  first after ${firstAt.get(k)} ms${s.snapshot ? `  (${s.snapshot} snapshot)` : ''}`);
  }
  ws.close();
  // Reconnect: how long until the book streams again.
  const again = await open();
  const t0 = performance.now();
  again.ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.channel === 'l2Book') {
      console.log(`reconnect: open in ${again.ms} ms, first book ${Math.round(performance.now() - t0)} ms after subscribing`);
      again.ws.close();
    }
  };
  again.ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'l2Book', coin: 'BTC' } }));
}, seconds * 1000);

// Agents 8-1, check without money: may the server trade on Pacifica (mainnet), or does it answer 403 "restricted region"?
// The throwaway keys live only in this process: requests are signed here and the server just forwards them with curl.
// The account is empty and the only order is an IOC bid 50% below the market, so nothing can ever fill.
// Usage: VPS_SSH=<user@address> node src/perp/pacifica-preflight.mjs
import { API, curl, newKey, said, signed } from './pacifica-client.mjs';

const WS = 'https://ws.pacifica.fi/ws';
if (!process.env.VPS_SSH) throw new Error('VPS_SSH is missing');

const prices = JSON.parse((await curl('pc', `${API}/info/prices`)).text).data;
const bid = Math.round(Number(prices.find((m) => m.symbol === 'BTC').mark) / 2);
const order = () => ({
  symbol: 'BTC',
  price: String(bid),
  amount: (Math.ceil((12 / bid) * 1e5) / 1e5).toFixed(5),
  side: 'bid',
  tif: 'IOC',
  reduce_only: false,
  client_order_id: crypto.randomUUID(),
});
const upgrade = [
  '-m 3 -o /dev/null --http1.1',
  "-H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13'",
  `-H 'Sec-WebSocket-Key: ${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64')}'`,
].join(' ');

const check = async (from) => {
  const main = newKey();
  const agent = newKey();
  const lines = [];
  const note = (name, r, text = said(r)) => lines.push(`${from.padEnd(3)} | ${name.padEnd(28)} | ${String(r.ms).padStart(4)} ms | ${text}`);
  const post = async (name, path, body) => note(name, await curl(from, `${API}${path}`, { body }));
  const read = await curl(from, `${API}/info/prices`);
  note('read prices', read, `${read.status}, ${read.text.length} characters`);
  const socket = await curl(from, WS, { extra: upgrade });
  note('open the stream (101 = ok)', socket, socket.status);
  await post('order, empty account', '/orders/create', signed('create_order', order(), { account: main }));
  await post('same, wrong signature', '/orders/create', signed('create_order', order(), { account: main, tamper: ' ' }));
  await post('link a trading key', '/agent/bind', signed('bind_agent_wallet', { agent_wallet: agent.address }, { account: main }));
  await post('order, linked key', '/orders/create', signed('create_order', order(), { account: main, signer: agent }));
  return lines.join('\n');
};
console.log((await Promise.all([check('pc'), check('vps')])).join('\n'));

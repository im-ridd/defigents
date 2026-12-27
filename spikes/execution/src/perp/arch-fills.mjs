// Agents 9-6b, without money: how a trade is tied to its order, and what isolated positions and exits look like.
// Read from public accounts on Arch's mainnet; accounts and keys are never printed. Nothing is sent.
// Run from the repository root: node spikes/execution/src/perp/arch-fills.mjs [accounts, default 60]
import { MAINNET, bytes, engine, pool, request, RPC } from './arch-client.mjs';

const limit = Number(process.argv[2] ?? 60);
const { json } = await request(RPC.mainnet, { jsonrpc: '2.0', id: 1, method: 'get_program_accounts', params: [[...bytes(MAINNET.program)], null] });
const owners = json.result.map((a) => Buffer.from(a.account.data)).filter((d) => d.length === 176 && d.readBigUInt64LE(104) > 10_000_000n)
  .map((d) => d.subarray(40, 72).toString('hex'));
const every = Math.max(1, Math.floor(owners.length / limit));
const chosen = owners.filter((_, i) => i % every === 0);
const read = await pool(chosen, async (account) => ({
  account,
  state: (await engine(`/account?account=${account}`)).json,
  fills: (await engine(`/fills?account=${account}`)).json,
  history: (await engine(`/orders/history?account=${account}`)).json,
}), 6);
const names = new Map(owners.map((o, i) => [o, `account ${i}`]));
const show = (x) => JSON.stringify(x, (k, v) => (k === 'account' || k === 'key' ? (v ? (names.get(v) ?? 'a key') : v) : v));
const fills = read.flatMap((r) => (Array.isArray(r.fills) ? r.fills.map((f) => ({ r, f })) : []));
const count = (list, name) => { const t = {}; for (const x of list) { const k = name(x); t[k] = (t[k] ?? 0) + 1; } return t; };
console.log('fills', count(fills, ({ f }) => `${f.kind}, order id ${f.order_id === null ? 'null' : 'there'}, isolated ${f.isolated_margin > 0}, outcome ${f.outcome ? Object.keys(f.outcome).join('+') : 'none'}, keys ${Object.keys(f).join('+')}`));
const orders = read.flatMap((r) => (Array.isArray(r.history) ? r.history.map((o) => ({ r, o })) : []));
console.log('orders', count(orders, ({ o }) => `${o.kind.type} id ${o.id === null ? 'null' : 'there'} nonce ${'nonce' in o} ${o.state} ${Object.keys(o).filter((k) => !['seq', 'id', 'nonce', 'key', 'account', 'market', 'side', 'kind', 'lots', 'limit_price', 'reduce_only', 'placed_at_ms', 'closed_at_ms', 'filled', 'value', 'state'].includes(k)).join('+')}`));

// An order that filled as it arrived has no id: is its trade told by the time and the lots?
const instant = orders.filter(({ o }) => o.id === null && o.state === 'filled');
const gaps = [];
let one = 0, none = 0, many = 0;
for (const { r, o } of instant) {
  const near = r.fills.filter((f) => f.order_id === null && f.market === o.market && Math.sign(f.lots) === (o.side === 'buy' ? 1 : -1) && Math.abs(f.time_ms - o.placed_at_ms) <= 50);
  const same = near.filter((f) => Math.abs(f.lots) === o.filled);
  if (same.length === 1) { one += 1; gaps.push(same[0].time_ms - o.placed_at_ms); } else if (near.length === 0) none += 1; else many += 1;
}
console.log(`orders filled as they arrived: ${instant.length}; one trade that fits ${one}, none ${none}, several ${many}; time apart`, count(gaps, (g) => g));
console.log('nothing in the trades at all:', instant.filter(({ r, o }) => !r.fills.some((f) => f.time_ms <= o.placed_at_ms)).length);
const positions = read.flatMap((r) => r.state?.positions ?? []);
console.log('isolated', show(positions.filter((p) => p.isolated)[0]));
const resting = read.flatMap((r) => r.state?.orders ?? []);
console.log('resting with exits', show(resting.find((o) => o.exits)));
console.log('exit placed', show(resting.find((o) => o.bracket)));
console.log('stop', show(resting.find((o) => o.order?.kind?.type === 'trigger')));
console.log('exit in history', show(orders.find(({ o }) => o.bracket)?.o), show(orders.find(({ o }) => !('nonce' in o))?.o));
console.log('fill of resting', show(fills.find(({ f }) => f.order_id !== null)?.f));
console.log('fill isolated', show(fills.find(({ f }) => f.isolated_margin > 0)?.f));
console.log('order of isolated', show(orders.find(({ o }) => o.id === null)?.o));

// Agents 9-5, without money: is an order found again by its number, how long is it remembered, and what becomes of stops
// and take profits? Read from public accounts on Arch's mainnet, only totals are printed. Nothing is sent.
// Run from the repository root: node spikes/execution/src/perp/arch-orders.mjs [accounts, default 120]
import { MAINNET, bytes, engine, pool, request, RPC } from './arch-client.mjs';

const limit = Number(process.argv[2] ?? 120);
const { json } = await request(RPC.mainnet, { jsonrpc: '2.0', id: 1, method: 'get_program_accounts', params: [[...bytes(MAINNET.program)], null] });
const accounts = json.result.map((a) => Buffer.from(a.account.data)).filter((d) => d.length === 176 && d.readBigUInt64LE(104) > 10_000_000n);
const owners = accounts.map((d) => d.subarray(40, 72).toString('hex'));
const every = Math.max(1, Math.floor(owners.length / limit));
const chosen = owners.filter((_, i) => i % every === 0);
const histories = await pool(chosen, async (account) => (await engine(`/orders/history?account=${account}`)).json, 6);
const orders = histories.filter(Array.isArray).flat();
const hours = (ms) => `${(ms / 3_600_000).toFixed(1)} h`;
const now = Date.now();
console.log(`${chosen.length} of ${owners.length} accounts above 10 aUSD, ${orders.length} orders`);

const tally = {};
for (const o of orders) {
  const kind = `${o.kind.type}${o.reduce_only ? ', closing' : ''}${o.nonce === undefined ? ', placed by the exchange' : ''}`;
  (tally[kind] ??= {})[o.state] = (tally[kind][o.state] ?? 0) + 1;
}
console.table(tally);

const closed = orders.filter((o) => o.closed_at_ms).map((o) => o.closed_at_ms).sort((a, b) => a - b);
console.log(`oldest finished order still remembered: ${hours(now - closed[0])} ago; median ${hours(now - closed[Math.floor(closed.length / 2)])}`);
const waiting = orders.filter((o) => o.state === 'triggered');
console.log(`stops fired and still waiting to fill: ${waiting.length}`);

// By its number: a few of every kind and state.
const wanted = {};
for (const o of orders.filter((x) => x.nonce !== undefined)) (wanted[`${o.kind.type} ${o.state}`] ??= []).push(o);
const asked = Object.entries(wanted).flatMap(([name, list]) => list.slice(0, 6).map((o) => ({ name, o })));
const found = {};
await pool(asked, async ({ name, o }) => {
  const { status, json: got, ms } = await engine(`/orders/by-nonce?account=${o.account}&nonce=${o.nonce}${o.key ? `&key=${o.key}` : ''}`);
  const row = (found[name] ??= { asked: 0, 'same order': 0, other: '', 'slowest ms': 0 });
  row.asked += 1;
  row['slowest ms'] = Math.max(row['slowest ms'], ms);
  const same = status === 200 && ['seq', 'market', 'side', 'lots', 'limit_price'].every((k) => got[k] === o[k]);
  if (same) row['same order'] += 1;
  else row.other = `${status} ${JSON.stringify(got).slice(0, 80)}`;
});
console.table(found);
const missing = await engine(`/orders/by-nonce?account=${chosen[0]}&nonce=1`);
console.log(`a number never used: ${missing.status} ${JSON.stringify(missing.json)}`);

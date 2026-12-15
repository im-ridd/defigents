// Funded run on the throwaway account (output/testnet-key.json: the same key works on both networks).
// Checks agent approval, what an agent may and may not do, cloid, native TP/SL, trailing stop,
// scheduleCancel, expiresAfter; saves every /exchange request and answer to output/<network>-run.json
// (the throwaway key's signatures only) for the adapter's fixtures.
// Usage:
//   HL_NETWORK=mainnet node src/hl/funded.mjs              the run (default network: testnet)
//   HL_NETWORK=mainnet node src/hl/funded.mjs return 0x…   cancels what is open, closes positions and sends
//                                                         the USDC left to that address
import { readFileSync, writeFileSync } from 'node:fs';
import { addressOf, l1Digest, sign, userSignedDigest, wireDecimal } from './sign.mjs';

const MAINNET = process.env.HL_NETWORK === 'mainnet';
const NETWORK = MAINNET ? 'mainnet' : 'testnet';
const API = MAINNET ? 'https://api.hyperliquid.xyz' : 'https://api.hyperliquid-testnet.xyz';
const CHAIN = MAINNET ? { signatureChainId: '0xa4b1', hyperliquidChain: 'Mainnet' } : { signatureChainId: '0x66eee', hyperliquidChain: 'Testnet' };
const { privateKey, agentKey } = JSON.parse(readFileSync(new URL('../../output/testnet-key.json', import.meta.url), 'utf8'));
const user = addressOf(privateKey);
const agent = addressOf(agentKey);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const recorded = [];

async function post(path, body) {
  const t = performance.now();
  const res = await fetch(`${API}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { json, status: res.status, ms: Math.round(performance.now() - t) };
}
const info = async (body) => (await post('/info', body)).json;
let lastNonce = 0;
const nextNonce = () => (lastNonce = Math.max(Date.now(), lastNonce + 1));

async function exchange(label, body) {
  const r = await post('/exchange', body);
  recorded.push({ label, request: body, status: r.status, response: r.json, ms: r.ms });
  console.log(`${label} (${r.ms} ms): ${JSON.stringify(r.json)}`);
  return r.json;
}
async function l1(label, action, key, extra = {}) {
  const nonce = nextNonce();
  const signature = sign(l1Digest(action, { nonce, mainnet: MAINNET, expiresAfter: extra.expiresAfter ?? null }), key);
  return exchange(label, { action, nonce, signature, ...extra });
}
async function userSigned(label, fields, key) {
  const action = { ...fields, ...CHAIN };
  return exchange(label, { action, nonce: action.nonce ?? action.time, signature: sign(userSignedDigest(action), key) });
}
function save() {
  const file = new URL(`../../output/${NETWORK}-run.json`, import.meta.url);
  writeFileSync(file, `${JSON.stringify({ network: NETWORK, user, agent, at: new Date().toISOString(), recorded }, null, 2)}\n`);
  console.log(`\nsaved ${recorded.length} exchange calls to output/${NETWORK}-run.json`);
}

const meta = await info({ type: 'meta' });
const asset = meta.universe.findIndex((u) => u.name === 'BTC');
const { szDecimals } = meta.universe[asset];
const mid = Number((await info({ type: 'allMids' })).BTC);
// Perp prices: at most 5 significant figures and 6 - szDecimals decimals.
const pricing = (decimals) => (x) => wireDecimal(Number(x.toPrecision(5)).toFixed(Math.max(0, 6 - decimals - 1)));
const price = pricing(szDecimals);

async function cleanUp() {
  for (const o of await info({ type: 'frontendOpenOrders', user })) {
    const a = meta.universe.findIndex((u) => u.name === o.coin);
    await l1(`cancel ${o.orderType} ${o.oid}`, { type: 'cancel', cancels: [{ a, o: o.oid }] }, privateKey);
  }
  const state = await info({ type: 'clearinghouseState', user });
  for (const { position } of state.assetPositions) {
    const a = meta.universe.findIndex((u) => u.name === position.coin);
    const long = Number(position.szi) > 0;
    const px = Number((await info({ type: 'allMids' }))[position.coin]);
    const p = pricing(meta.universe[a].szDecimals)(px * (long ? 0.97 : 1.03));
    const order = { a, b: !long, p, s: wireDecimal(position.szi.replace('-', '')), r: true, t: { limit: { tif: 'Ioc' } } };
    await l1(`close ${position.coin} ${position.szi}`, { type: 'order', orders: [order], grouping: 'na' }, privateKey);
  }
}

if (process.argv[2] === 'return') {
  const destination = process.argv[3];
  if (!/^0x[0-9a-fA-F]{40}$/.test(destination ?? '')) throw new Error('usage: funded.mjs return 0x<address>');
  await cleanUp();
  await sleep(1500);
  const { withdrawable } = await info({ type: 'clearinghouseState', user });
  // Floor to cents: an amount with more decimals than the venue takes is refused.
  const amount = wireDecimal((Math.floor(Number(withdrawable) * 100) / 100).toFixed(2));
  console.log(`withdrawable ${withdrawable}: sending ${amount} USDC back`);
  await userSigned('usdSend back', { type: 'usdSend', destination: destination.toLowerCase(), amount, time: nextNonce() }, privateKey);
  process.exit(0);
}

// A plain send arrives on the spot balance: move it to the perps first (master key).
const spotUsdc = Number((await info({ type: 'spotClearinghouseState', user })).balances.find((b) => b.coin === 'USDC')?.total ?? 0);
if (spotUsdc >= 15) {
  const amount = wireDecimal((Math.floor(spotUsdc * 100) / 100).toFixed(2));
  await userSigned('usdClassTransfer spot -> perp (master)', { type: 'usdClassTransfer', amount, toPerp: true, nonce: nextNonce() }, privateKey);
  await sleep(1500);
}
const state = await info({ type: 'clearinghouseState', user });
console.log(`${NETWORK} account ${user}: value ${state.marginSummary.accountValue}, withdrawable ${state.withdrawable}`);
if (Number(state.withdrawable) < 15) {
  console.log(`Needs at least 15 USDC on ${user} (${NETWORK}).`);
  process.exit(0);
}
const size = wireDecimal((15 / mid).toFixed(szDecimals));
console.log(`BTC asset ${asset}, mid ${mid}, size ${size} (~15 USDC)\n`);

// 1. Approve the agent for one day, named; only the master key can do it.
const validUntil = Date.now() + 86_400_000;
await userSigned('approveAgent (master)', { type: 'approveAgent', agentAddress: agent, agentName: `defigents valid_until ${validUntil}`, nonce: nextNonce() }, privateKey);
console.log(`extraAgents: ${JSON.stringify(await info({ type: 'extraAgents', user }))}`);

// 2. What the agent may not do: move money out.
await userSigned('withdraw3 signed by the agent', { type: 'withdraw3', destination: agent, amount: '2', time: nextNonce() }, agentKey);
await userSigned('usdSend signed by the agent', { type: 'usdSend', destination: agent, amount: '1', time: nextNonce() }, agentKey);
console.log(`after the agent's attempts: withdrawable ${(await info({ type: 'clearinghouseState', user })).withdrawable}`);

// 3. Leverage and a resting order with a client id, twice with the same id.
await l1('updateLeverage isolated 3x (agent)', { type: 'updateLeverage', asset, isCross: false, leverage: 3 }, agentKey);
const cloid = `0x${Date.now().toString(16).padStart(32, '0')}`;
const resting = { type: 'order', orders: [{ a: asset, b: true, p: price(mid * 0.8), s: size, r: false, t: { limit: { tif: 'Gtc' } }, c: cloid }], grouping: 'na' };
await l1('GTC buy at -20% with cloid (agent)', resting, agentKey);
await l1('same cloid again', resting, agentKey);
console.log(`orderStatus by cloid: ${JSON.stringify(await info({ type: 'orderStatus', user, oid: cloid }))}`);
console.log(`orderStatus by unknown cloid: ${JSON.stringify(await info({ type: 'orderStatus', user, oid: `0x${'ab'.repeat(16)}` }))}`);
await l1('cancelByCloid', { type: 'cancelByCloid', cancels: [{ asset, cloid }] }, agentKey);
console.log(`orderStatus after cancel: ${JSON.stringify(await info({ type: 'orderStatus', user, oid: cloid }))}`);

// 4. Open with native TP and SL attached (normalTpsl), each with a cloid, then a trailing stop.
const cloids = [1, 2, 3].map((n) => `0x${(Date.now() + n).toString(16).padStart(32, '0')}`);
const open = {
  type: 'order',
  orders: [
    { a: asset, b: true, p: price(mid * 1.02), s: size, r: false, t: { limit: { tif: 'Ioc' } }, c: cloids[0] },
    { a: asset, b: false, p: price(mid * 1.1), s: size, r: true, t: { trigger: { isMarket: true, triggerPx: price(mid * 1.1), tpsl: 'tp' } }, c: cloids[1] },
    { a: asset, b: false, p: price(mid * 0.9), s: size, r: true, t: { trigger: { isMarket: true, triggerPx: price(mid * 0.9), tpsl: 'sl' } }, c: cloids[2] },
  ],
  grouping: 'normalTpsl',
};
await l1('IOC buy with TP +10% and SL -10% (normalTpsl)', open, agentKey);
await l1('trailingStop 1% reduce-only', { type: 'trailingStop', asset, isBuy: false, sz: size, reduceOnly: true, retracement: { pct: '1%' }, activationPx: null }, agentKey);
await sleep(1500);
const orders = await info({ type: 'frontendOpenOrders', user });
console.log(`open orders: ${orders.map((o) => `${o.orderType} ${o.side} ${o.sz}@${o.triggerPx ?? o.limitPx}${o.reduceOnly ? ' RO' : ''} cloid ${o.cloid ?? '-'}`).join(' | ')}`);
const pos = (await info({ type: 'clearinghouseState', user })).assetPositions.map((p) => `${p.position.coin} ${p.position.szi} entry ${p.position.entryPx} liq ${p.position.liquidationPx}`);
console.log(`positions: ${pos.join(' | ')}`);
console.log(`orderStatus of the TP by cloid: ${JSON.stringify(await info({ type: 'orderStatus', user, oid: cloids[1] }))}`);

// 5. expiresAfter in the past is refused.
await l1('order with expiresAfter in the past', resting, agentKey, { expiresAfter: Date.now() - 1000 });

// 6. Dead man's switch: cancels every open order (also TP/SL?) after 6 s.
await l1('scheduleCancel in 6 s', { type: 'scheduleCancel', time: Date.now() + 6000 }, agentKey);
await sleep(9000);
const after = await info({ type: 'frontendOpenOrders', user });
console.log(`open orders after scheduleCancel: ${after.length} (${after.map((o) => o.orderType).join(', ')})`);

// 7. Close the position, cancel what is left and look at the fills.
await l1('close: IOC sell reduce-only', { type: 'order', orders: [{ a: asset, b: false, p: price(mid * 0.98), s: size, r: true, t: { limit: { tif: 'Ioc' } } }], grouping: 'na' }, agentKey);
await cleanUp();
const fills = await info({ type: 'userFills', user });
console.log(`fills: ${fills.slice(0, 4).map((f) => `${f.dir} ${f.sz}@${f.px} fee ${f.fee} ${f.feeToken} cloid ${f.cloid ?? '-'} tid ${f.tid}`).join(' | ')}`);
console.log(`rate limit: ${JSON.stringify(await info({ type: 'userRateLimit', user }))}`);
save();

// Funded testnet run: needs mock USDC on the throwaway account (output/testnet-key.json), sent from an
// account that used the faucet. Checks agent approval, what an agent may and may not do, cloid, native
// TP/SL, trailing stop, scheduleCancel, expiresAfter. Usage: node src/hl/funded.mjs
import { readFileSync } from 'node:fs';
import { addressOf, l1Digest, sign, userSignedDigest, wireDecimal } from './sign.mjs';

const API = 'https://api.hyperliquid-testnet.xyz';
const { privateKey, agentKey } = JSON.parse(readFileSync(new URL('../../output/testnet-key.json', import.meta.url), 'utf8'));
const user = addressOf(privateKey);
const agent = addressOf(agentKey);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(path, body) {
  const t = performance.now();
  const res = await fetch(`${API}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  return { json, ms: Math.round(performance.now() - t) };
}
const info = async (body) => (await post('/info', body)).json;
let lastNonce = 0;
const nextNonce = () => (lastNonce = Math.max(Date.now(), lastNonce + 1));

async function l1(label, action, key, extra = {}) {
  const nonce = nextNonce();
  const r = await post('/exchange', { action, nonce, signature: sign(l1Digest(action, { nonce, mainnet: false, expiresAfter: extra.expiresAfter ?? null }), key), ...extra });
  console.log(`${label} (${r.ms} ms): ${JSON.stringify(r.json)}`);
  return r.json;
}
async function userSigned(label, action, key) {
  const r = await post('/exchange', { action, nonce: action.nonce ?? action.time, signature: sign(userSignedDigest(action), key) });
  console.log(`${label} (${r.ms} ms): ${JSON.stringify(r.json)}`);
  return r.json;
}

const state = await info({ type: 'clearinghouseState', user });
console.log(`account ${user}: value ${state.marginSummary.accountValue}, withdrawable ${state.withdrawable}`);
if (Number(state.withdrawable) < 20) {
  console.log('Needs at least 20 mock USDC: send them from an account that used the faucet (app.hyperliquid-testnet.xyz/drip).');
  process.exit(0);
}

const meta = await info({ type: 'meta' });
const asset = meta.universe.findIndex((u) => u.name === 'BTC');
const { szDecimals } = meta.universe[asset];
const mid = Number((await info({ type: 'allMids' })).BTC);
// Perp prices: at most 5 significant figures and 6 - szDecimals decimals.
const price = (x) => wireDecimal(Number(x.toPrecision(5)).toFixed(Math.max(0, 6 - szDecimals - 1)));
const size = wireDecimal((15 / mid).toFixed(szDecimals));
console.log(`BTC asset ${asset}, mid ${mid}, size ${size} (~15 USDC)\n`);

// 1. Approve the agent for one day, named; only the master key can do it.
const validUntil = Date.now() + 86_400_000;
await userSigned('approveAgent (master)', { type: 'approveAgent', signatureChainId: '0x66eee', hyperliquidChain: 'Testnet', agentAddress: agent, agentName: `defigents valid_until ${validUntil}`, nonce: nextNonce() }, privateKey);
console.log(`extraAgents: ${JSON.stringify(await info({ type: 'extraAgents', user }))}`);

// 2. What the agent may not do: move money out.
await userSigned('withdraw3 signed by the agent', { type: 'withdraw3', signatureChainId: '0x66eee', hyperliquidChain: 'Testnet', destination: agent, amount: '2', time: nextNonce() }, agentKey);
await userSigned('usdSend signed by the agent', { type: 'usdSend', signatureChainId: '0x66eee', hyperliquidChain: 'Testnet', destination: agent, amount: '1', time: nextNonce() }, agentKey);

// 3. Leverage and a resting order with a client id, twice with the same id.
await l1('updateLeverage isolated 3x (agent)', { type: 'updateLeverage', asset, isCross: false, leverage: 3 }, agentKey);
const cloid = `0x${Date.now().toString(16).padStart(32, '0')}`;
const resting = { type: 'order', orders: [{ a: asset, b: true, p: price(mid * 0.8), s: size, r: false, t: { limit: { tif: 'Gtc' } }, c: cloid }], grouping: 'na' };
await l1('GTC buy at -20% with cloid (agent)', resting, agentKey);
await l1('same cloid again', resting, agentKey);
console.log(`orderStatus by cloid: ${JSON.stringify(await info({ type: 'orderStatus', user, oid: cloid }))}`);
await l1('cancelByCloid', { type: 'cancelByCloid', cancels: [{ asset, cloid }] }, agentKey);

// 4. Open with native TP and SL attached (normalTpsl), then a trailing stop on the position.
const open = {
  type: 'order',
  orders: [
    { a: asset, b: true, p: price(mid * 1.02), s: size, r: false, t: { limit: { tif: 'Ioc' } } },
    { a: asset, b: false, p: price(mid * 1.1), s: size, r: true, t: { trigger: { isMarket: true, triggerPx: price(mid * 1.1), tpsl: 'tp' } } },
    { a: asset, b: false, p: price(mid * 0.9), s: size, r: true, t: { trigger: { isMarket: true, triggerPx: price(mid * 0.9), tpsl: 'sl' } } },
  ],
  grouping: 'normalTpsl',
};
await l1('IOC buy with TP +10% and SL -10% (normalTpsl)', open, agentKey);
await l1('trailingStop 1% reduce-only', { type: 'trailingStop', asset, isBuy: false, sz: size, reduceOnly: true, retracement: { pct: '1%' }, activationPx: null }, agentKey);
await sleep(1500);
const orders = await info({ type: 'frontendOpenOrders', user });
console.log(`open orders: ${orders.map((o) => `${o.orderType} ${o.side} ${o.sz}@${o.triggerPx ?? o.limitPx}${o.reduceOnly ? ' RO' : ''}`).join(' | ')}`);
const pos = (await info({ type: 'clearinghouseState', user })).assetPositions.map((p) => `${p.position.coin} ${p.position.szi} entry ${p.position.entryPx} liq ${p.position.liquidationPx}`);
console.log(`positions: ${pos.join(' | ')}`);

// 5. expiresAfter in the past is refused.
await l1('order with expiresAfter in the past', resting, agentKey, { expiresAfter: Date.now() - 1000 });

// 6. Dead man's switch: cancels every open order (also TP/SL and trailing?) after 6 s.
await l1('scheduleCancel in 6 s', { type: 'scheduleCancel', time: Date.now() + 6000 }, agentKey);
await sleep(9000);
const after = await info({ type: 'frontendOpenOrders', user });
console.log(`open orders after scheduleCancel: ${after.length} (${after.map((o) => o.orderType).join(', ')})`);

// 7. Close the position and look at the fills.
await l1('close: IOC sell reduce-only', { type: 'order', orders: [{ a: asset, b: false, p: price(mid * 0.98), s: size, r: true, t: { limit: { tif: 'Ioc' } } }], grouping: 'na' }, agentKey);
const fills = await info({ type: 'userFills', user });
console.log(`fills: ${fills.slice(0, 4).map((f) => `${f.dir} ${f.sz}@${f.px} fee ${f.fee} ${f.feeToken} cloid ${f.cloid ?? '-'}`).join(' | ')}`);
console.log(`rate limit: ${JSON.stringify(await info({ type: 'userRateLimit', user }))}`);

// Testnet probe: info reads, and signed actions from a throwaway key with no funds. Hyperliquid answers
// an unknown signer with the address it recovered from the signature: if it is ours, signing is right.
// Usage: node src/hl/probe.mjs            (creates output/testnet-key.json on first run)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { addressOf, l1Digest, randomKey, sign, userSignedDigest } from './sign.mjs';

const API = process.env.HL_API ?? 'https://api.hyperliquid-testnet.xyz';
const MAINNET = API === 'https://api.hyperliquid.xyz';
const KEY_FILE = new URL('../../output/testnet-key.json', import.meta.url);

function throwawayKey() {
  if (existsSync(KEY_FILE)) return JSON.parse(readFileSync(KEY_FILE, 'utf8'));
  mkdirSync(new URL('../../output/', import.meta.url), { recursive: true });
  const key = { privateKey: randomKey(), agentKey: randomKey() };
  writeFileSync(KEY_FILE, JSON.stringify(key, null, 2));
  return key;
}

async function post(path, body) {
  const started = performance.now();
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, ms: Math.round(performance.now() - started), body: text, short: text.slice(0, 300) };
}

const info = (body) => post('/info', body);

async function exchange(action, key, { userSigned = false, expiresAfter = null } = {}) {
  const nonce = action.nonce ?? action.time ?? Date.now();
  const digest = userSigned ? userSignedDigest(action) : l1Digest(action, { nonce, expiresAfter, mainnet: MAINNET });
  return post('/exchange', { action, nonce, signature: sign(digest, key), ...(expiresAfter ? { expiresAfter } : {}) });
}

const { privateKey, agentKey } = throwawayKey();
const me = addressOf(privateKey);
console.log(`API ${API}\nthrowaway account ${me}\nagent ${addressOf(agentKey)}\n`);

const meta = JSON.parse((await info({ type: 'meta' })).body);
const btc = meta.universe.findIndex((u) => u.name === 'BTC');
console.log(`meta: ${meta.universe.length} perps; BTC index ${btc}, szDecimals ${meta.universe[btc]?.szDecimals}, maxLeverage ${meta.universe[btc]?.maxLeverage}`);
const mids = JSON.parse((await info({ type: 'allMids' })).body);
const mid = Number(mids.BTC);
console.log(`BTC mid ${mid}`);

for (const body of [{ type: 'userRateLimit', user: me }, { type: 'clearinghouseState', user: me }, { type: 'extraAgents', user: me }, { type: 'userRole', user: me }, { type: 'maxBuilderFee', user: me, builder: me }]) {
  const r = await info(body);
  console.log(`info ${body.type}: ${r.status} in ${r.ms} ms → ${r.short}`);
}

// Prices must have at most 5 significant figures and (6 - szDecimals) decimals for perps.
const px = String(Math.round(mid * 0.5));
const now = Date.now();
const cases = [
  ['order (limit GTC, far from the book, with cloid)', { type: 'order', orders: [{ a: btc, b: true, p: px, s: '0.001', r: false, t: { limit: { tif: 'Gtc' } }, c: '0x0000000000000000000000000000abcd' }], grouping: 'na' }],
  ['order with expiresAfter', { type: 'order', orders: [{ a: btc, b: true, p: px, s: '0.001', r: false, t: { limit: { tif: 'Alo' } } }], grouping: 'na' }, { expiresAfter: now + 60_000 }],
  ['order with position TP/SL', { type: 'order', orders: [{ a: btc, b: false, p: px, s: '0.001', r: true, t: { trigger: { isMarket: true, triggerPx: px, tpsl: 'sl' } } }], grouping: 'positionTpsl' }],
  ['trailingStop', { type: 'trailingStop', asset: btc, isBuy: false, sz: '0.001', reduceOnly: true, retracement: { pct: '1%' }, activationPx: null }],
  ['twapOrder', { type: 'twapOrder', twap: { a: btc, b: true, s: '0.002', r: false, m: 5, t: false } }],
  ['scheduleCancel', { type: 'scheduleCancel', time: now + 30_000 }],
  ['cancelByCloid', { type: 'cancelByCloid', cancels: [{ asset: btc, cloid: '0x0000000000000000000000000000abcd' }] }],
  ['updateLeverage', { type: 'updateLeverage', asset: btc, isCross: false, leverage: 3 }],
];
for (const [label, action, opts] of cases) {
  const r = await exchange(action, privateKey, opts);
  const recovered = /0x[0-9a-fA-F]{40}/.exec(r.body)?.[0]?.toLowerCase();
  const verdict = recovered === undefined ? '' : recovered === me ? ' [signature OK: recovered our address]' : ` [recovered ${recovered}: signature WRONG]`;
  console.log(`exchange ${label}: ${r.status} in ${r.ms} ms → ${r.short}${verdict}`);
}

// A user-signed action: approve the agent (needs funds; the error still tells who signed).
const approve = { type: 'approveAgent', signatureChainId: '0x66eee', hyperliquidChain: MAINNET ? 'Mainnet' : 'Testnet', agentAddress: addressOf(agentKey), agentName: 'defigents', nonce: Date.now() };
const r = await exchange(approve, privateKey, { userSigned: true });
console.log(`exchange approveAgent: ${r.status} in ${r.ms} ms → ${r.short}`);
// The same order signed by the (unapproved) agent.
const byAgent = await exchange(cases[0][1], agentKey);
console.log(`exchange order signed by the agent: ${byAgent.status} → ${byAgent.short}`);

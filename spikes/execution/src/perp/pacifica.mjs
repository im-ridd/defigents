// Pacifica (Solana perp DEX) testnet probe: market info, and a signed order from a throwaway ed25519 key.
// Signing (python-sdk common/utils.py): ed25519 over compact JSON with sorted keys of {type, timestamp, expiry_window, data}.
import { ed25519 } from '@noble/curves/ed25519';
import { base58 } from '@scure/base';

const API = process.env.PACIFICA_API ?? 'https://test-api.pacifica.fi/api/v1';
const sortKeys = (v) => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);

const t0 = performance.now();
const info = await fetch(`${API}/info`);
const markets = (await info.json()).data ?? [];
console.log(`GET /info ${info.status} in ${Math.round(performance.now() - t0)} ms: ${markets.length} markets; BTC ${JSON.stringify(markets.find((m) => m.symbol === 'BTC'))?.slice(0, 300)}`);

const secret = ed25519.utils.randomPrivateKey();
const account = base58.encode(ed25519.getPublicKey(secret));
const header = { type: 'create_market_order', timestamp: Date.now(), expiry_window: 5000 };
const payload = { symbol: 'BTC', reduce_only: false, amount: '0.001', side: 'bid', slippage_percent: '0.5', client_order_id: crypto.randomUUID() };
const message = JSON.stringify(sortKeys({ ...header, data: payload }));
const signature = base58.encode(ed25519.sign(new TextEncoder().encode(message), secret));
const t1 = performance.now();
const res = await fetch(`${API}/orders/create_market`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ account, signature, timestamp: header.timestamp, expiry_window: header.expiry_window, ...payload }) });
console.log(`POST /orders/create_market from ${account}: ${res.status} in ${Math.round(performance.now() - t1)} ms → ${(await res.text()).slice(0, 300)}`);
// The same body with a broken signature, to see whether the error differs (i.e. the signature was checked).
const bad = base58.encode(ed25519.sign(new TextEncoder().encode(message + ' '), secret));
const res2 = await fetch(`${API}/orders/create_market`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ account, signature: bad, timestamp: header.timestamp, expiry_window: header.expiry_window, ...payload }) });
console.log(`same order, wrong signature: ${res2.status} → ${(await res2.text()).slice(0, 300)}`);

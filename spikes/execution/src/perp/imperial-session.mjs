// Imperial (Agents 9-3): how long a sign-in lasts and how it ends. A throwaway key with no funds:
// nothing on chain, nothing placed. Run from the repository root: node spikes/execution/src/perp/imperial-session.mjs
import { ed25519 } from '@noble/curves/ed25519';
import { api, b58 } from './imperial-client.mjs';

const secret = ed25519.utils.randomPrivateKey(); const wallet = b58(ed25519.getPublicKey(secret));
const body = (nonce = Date.now()) => { const message = `imperial:mobile-connect:${wallet}:${nonce}`; return { wallet, message, signature: b58(ed25519.sign(new TextEncoder().encode(message), secret)) }; };
const exchange = async (request) => (await api('/mobile/exchange', { body: { code: (await api('/mobile/connect', { body: request })).json.code } })).json;
const works = async (jwt) => (await api('/mobile/balances', { token: jwt })).status;
/** A revoked code was still taken up to 0.3 s later (9 tries, 2026-12-26). */
const settle = () => new Promise((done) => setTimeout(done, 1500));

const request = body(); const a = await exchange(request);
console.log('hours of a wallet sign-in', ((a.expiresAt - Date.now() / 1000) / 3600).toFixed(1));
console.log('same signature again', (await api('/mobile/connect', { body: request })).json);
const price = (await api('/armada/markets')).json.find((m) => m.symbol === 'BTC').markPrice;
const order = { wallet, profileIndex: 0, underwriter: 7, action: 0, side: 0, symbol: 'BTC', orderType: 0, sizeUsd: 20_000_000, collateralAmount: 10_000_000, slippageBps: 50, marketPrice: Math.round(price * 1e6), priority: 0, triggerPrice: 0, triggerCondition: 0 };
console.log('order check without funds (places nothing)', (await api('/mobile/orders/preflight', { token: a.jwt, body: order })).json);
const b = await exchange(body());
await api('/mobile/revoke', { token: a.jwt, body: {} });
await settle();
console.log('after revoking the first: first', await works(a.jwt), 'second', await works(b.jwt));
const c = await exchange(body());
await api('/mobile/revoke-all', { token: b.jwt, body: {} });
await settle();
console.log('after revoking all: second', await works(b.jwt), 'third', await works(c.jwt));

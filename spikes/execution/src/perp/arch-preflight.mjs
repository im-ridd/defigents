// Agents 9-5, without money: what Arch's mainnet answers to signed requests of an account that does not exist. The keys
// live only in this process, the account is empty and the only order is a bid 50% below the market: nothing can fill.
// Run from the repository root, with VPS_SSH=<user@address> to ask from the server as well:
// node spikes/execution/src/perp/arch-preflight.mjs
import { API, digest, engine, hex, newKey, publicKey, signed, walletSign } from './arch-client.mjs';
import { curl } from './pacifica-client.mjs';

const { exchange } = (await engine('/info')).json;
const btc = (await engine('/markets')).json.find((m) => m.symbol === 'BTC-PERP');
const wallet = newKey();
const agent = newKey();
const account = publicKey(wallet);
const now = Date.now();
const order = {
  account, market: btc.market, side: 'buy', lots: Math.round(0.0003 * btc.lots_per_unit), kind: { type: 'limit' },
  limit_price: Math.floor(btc.mark_price / 2), reduce_only: false, expires_at_ms: now + 60_000, nonce: now * 1000, isolated_margin: 0,
};
const approval = { account, agent: publicKey(agent), valid_until_ms: now + 86_400_000, expires_at_ms: now + 300_000, nonce: 1 };
const APPROVE = 'arch-perps/api-key-approve/v1';
const text = hex(digest(exchange, APPROVE, approval));
const good = signed(exchange, 'arch-perps/order/v1', order, wallet);
const flip = (signature) => `${signature.slice(0, -2)}${signature.endsWith('00') ? '01' : '00'}`;
const requests = [
  ['read the exchange', '/v2/info'],
  ['order, account not on chain', '/v2/orders', good],
  ['same, wrong signature', '/v2/orders', { ...good, signature: flip(good.signature) }],
  ['trading key approved by the wallet', '/v2/api-keys/approve', { ...approval, signature: walletSign(wallet, text) }],
  ['same, wrong signature', '/v2/api-keys/approve', { ...approval, signature: flip(walletSign(wallet, text)) }],
];
for (const from of process.env.VPS_SSH ? ['pc', 'vps'] : ['pc']) {
  for (const [name, path, body] of requests) {
    const { status, ms, text: answer } = await curl(from, `${API}${path}`, body ? { body: JSON.stringify(body) } : {});
    console.log(`${from.padEnd(3)} | ${name.padEnd(34)} | ${status} | ${String(ms).padStart(4)} ms | ${answer.slice(0, 90)}`);
  }
}

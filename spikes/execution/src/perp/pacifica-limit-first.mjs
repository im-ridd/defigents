// Agents 8-3, without money: can the address limit be set before the trading key is linked? What does a second
// linking, a revocation of a key that is not linked and each read answer, and what does each read cost?
// Usage: node src/perp/pacifica-limit-first.mjs
import { API, curl, newKey, said, signed } from './pacifica-client.mjs';

const NOWHERE = '192.0.2.1'; // documentation range, nobody's address
const order = () => ({ symbol: 'BTC', price: '20000', amount: '0.00060', side: 'bid', tif: 'IOC', reduce_only: false, client_order_id: crypto.randomUUID() });
const post = async (path, body) => said(await curl('pc', `${API}${path}`, { body }));

const owner = newKey();
const key = newKey();
const own = (path, type, data) => post(path, signed(type, data, { account: owner }));
const asKey = (path, type, data) => post(path, signed(type, data, { account: owner, signer: key }));
const step = async (name, answer) => console.log(name.padEnd(34), await answer);

console.log('limit first, then link');
await step(' add address, key not linked', own('/agent/ip_whitelist/add', 'add_agent_whitelisted_ip', { agent_wallet: key.address, ip_address: NOWHERE }));
await step(' switch on, key not linked', own('/agent/ip_whitelist/toggle', 'set_agent_ip_whitelist_enabled', { agent_wallet: key.address, enabled: true }));
await step(' link', own('/agent/bind', 'bind_agent_wallet', { agent_wallet: key.address }));
await step(' order from here', asKey('/orders/create', 'create_order', order()));
await step(' list, signed by the account', own('/agent/ip_whitelist/list', 'list_agent_ip_whitelist', { api_agent_key: key.address }));
await step(' keys, signed by the account', own('/agent/list', 'list_agent_wallets', {}));
console.log('repeated');
await step(' add address again', own('/agent/ip_whitelist/add', 'add_agent_whitelisted_ip', { agent_wallet: key.address, ip_address: NOWHERE }));
await step(' switch on again', own('/agent/ip_whitelist/toggle', 'set_agent_ip_whitelist_enabled', { agent_wallet: key.address, enabled: true }));
await step(' link again', own('/agent/bind', 'bind_agent_wallet', { agent_wallet: key.address }));
await step(' revoke', own('/agent/revoke', 'revoke_agent_wallet', { agent_wallet: key.address }));
await step(' revoke again', own('/agent/revoke', 'revoke_agent_wallet', { agent_wallet: key.address }));
await step(' link after a revocation', own('/agent/bind', 'bind_agent_wallet', { agent_wallet: key.address }));
await step(' order from here (limit kept?)', asKey('/orders/create', 'create_order', order()));
await step(' withdraw, signed by the account', own('/account/withdraw', 'withdraw', { amount: '5' }));

console.log('reads and their cost');
const empty = owner.address;
for (const path of [`/account?account=${empty}`, `/positions?account=${empty}`, `/account/settings?account=${empty}`, `/orders?account=${empty}`, `/orders/history?account=${empty}&limit=20`, `/account/balance/history?account=${empty}&limit=20`, `/portfolio?account=${empty}&time_range=30d`, '/info', '/info/prices']) {
  const r = await fetch(API + path);
  const text = await r.text();
  console.log(` ${path.split('?')[0].padEnd(26)} ${r.status} ${r.headers.get('ratelimit') ?? ''} | ${text.slice(0, 260).replaceAll(empty, '<account>')}`);
}

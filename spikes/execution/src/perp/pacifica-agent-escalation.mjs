// Agents 8-1, still without money: can the linked trading key widen its own rights? Every "no" is checked against the account's "yes".
// Usage: node src/perp/pacifica-agent-escalation.mjs
import { API, curl, newKey, said, signed } from './pacifica-client.mjs';

const main = newKey();
const key = newKey();
// Where agent_wallet names the key to manage, the signer cannot be declared: in signed() the data keeps the last word.
const send = async (path, type, data, signer) => said(await curl('pc', `${API}${path}`, { body: signed(type, data, { account: main, signer }) }));
const both = async (name, path, type, data) => {
  const linked = await send(path, type, data, key);
  console.log(`${name}\n   linked key ${linked}\n   account    ${await send(path, type, data, main)}`);
};
const order = () => send('/orders/create', 'create_order', { symbol: 'BTC', price: '20000', amount: '0.00060', side: 'bid', tif: 'IOC', reduce_only: false, client_order_id: crypto.randomUUID() }, key);

console.log('link', await send('/agent/bind', 'bind_agent_wallet', { agent_wallet: key.address }, main));
await both('link a second key', '/agent/bind', 'bind_agent_wallet', { agent_wallet: newKey().address });
await both('allow an address', '/agent/ip_whitelist/add', 'add_agent_whitelisted_ip', { agent_wallet: key.address, ip_address: '192.0.2.1' });
await both('switch the list on', '/agent/ip_whitelist/toggle', 'set_agent_ip_whitelist_enabled', { agent_wallet: key.address, enabled: true });
console.log('order from an address not in the list\n   linked key', await order());
console.log('list keys / withdraw from an address not in the list');
console.log('   linked key', await send('/agent/list', 'list_agent_wallets', {}, key));
console.log('   linked key', await send('/account/withdraw', 'withdraw', { amount: '5' }, key));
console.log('switch the list off\n   linked key', await send('/agent/ip_whitelist/toggle', 'set_agent_ip_whitelist_enabled', { agent_wallet: key.address, enabled: false }, key));
console.log('   order after', await order());
await both('revoke all', '/agent/revoke_all', 'revoke_all_agent_wallets', {});
console.log('   order after', await order());

// Agents 8-1, still without money: what may the trading key ("API Agent Key") do on an empty, throwaway account?
// Each sensitive request is signed by the account, by its linked key and by a stranger; different errors show different rights.
// "Create vault" is left out on purpose: signed by the account it could really create a public object.
// Usage: VPS_SSH=<user@address> node src/perp/pacifica-agent-key.mjs
import { API, curl, newKey, said, signed } from './pacifica-client.mjs';

const VPS_IP = process.env.VPS_SSH.split('@').pop();
const NOWHERE = '192.0.2.1'; // documentation range, nobody's address
const post = async (from, path, body, extra) => said(await curl(from, `${API}${path}`, { body, extra }));
const order = () => ({ symbol: 'BTC', price: '20000', amount: '0.00060', side: 'bid', tif: 'IOC', reduce_only: false, client_order_id: crypto.randomUUID() });

const main = newKey();
const agent = newKey();
const stranger = newKey();
const other = newKey().address;
console.log('link:', await post('pc', '/agent/bind', signed('bind_agent_wallet', { agent_wallet: agent.address }, { account: main })));

const actions = [
  ['order', '/orders/create', 'create_order', order()],
  ['leverage', '/account/leverage', 'update_leverage', { symbol: 'BTC', leverage: 2 }],
  ['isolated margin', '/account/margin', 'update_margin_mode', { symbol: 'BTC', is_isolated: true }],
  ['withdraw USDC', '/account/withdraw', 'withdraw', { amount: '5' }],
  ['withdraw SOL', '/account/spot_asset/withdraw', 'withdraw_spot_asset', { symbol: 'SOL', amount: '0.1' }],
  ['send USDC to another account', '/account/subaccount/transfer', 'transfer_funds', { to_account: other, amount: '5' }],
  ['send SOL to another account', '/account/subaccount/spot_asset/transfer', 'subaccount_spot_transfer', { to_account: other, symbol: 'SOL', amount: '0.1' }],
  ['put USDC in a vault', '/lake/deposit', 'deposit_to_lake', { lake: other, amount: '10' }],
  ['list linked keys', '/agent/list', 'list_agent_wallets', {}],
  ['list read keys', '/account/api_keys', 'list_api_keys', {}],
  ['revoke all linked keys', '/agent/revoke_all', 'revoke_all_agent_wallets', {}],
];
const signers = { account: main, 'linked key': agent, stranger };
// The two that change something for the account itself run last and only with the linked key and the stranger.
const rows = await Promise.all(
  actions.map(async ([name, path, type, data]) => {
    const who = Object.entries(signers).filter(([w]) => !(w === 'account' && name.startsWith('revoke')));
    const answers = await Promise.all(who.map(async ([w, signer]) => `   ${w.padEnd(10)} ${await post('pc', path, signed(type, data, { account: main, signer }))}`));
    return [name, ...answers].join('\n');
  }),
);
console.log(rows.join('\n'));

// A second account for the address list, so the first part cannot disturb it.
const owner = newKey();
const key = newKey();
const own = (path, type, data) => post('pc', path, signed(type, data, { account: owner }));
const trade = (from, extra) => post(from, '/orders/create', signed('create_order', order(), { account: owner, signer: key }), extra);
console.log('\naddress list');
console.log(' link           ', await own('/agent/bind', 'bind_agent_wallet', { agent_wallet: key.address }));
console.log(' add nowhere    ', await own('/agent/ip_whitelist/add', 'add_agent_whitelisted_ip', { agent_wallet: key.address, ip_address: NOWHERE }));
console.log(' switch on      ', await own('/agent/ip_whitelist/toggle', 'set_agent_ip_whitelist_enabled', { agent_wallet: key.address, enabled: true }));
console.log(' order, pc      ', await trade('pc'));
console.log(' order, vps     ', await trade('vps'));
console.log(' add the vps    ', await own('/agent/ip_whitelist/add', 'add_agent_whitelisted_ip', { agent_wallet: key.address, ip_address: VPS_IP }));
const [pc, vps, vps4] = await Promise.all([trade('pc'), trade('vps'), trade('vps', '-4')]);
console.log(' order, pc      ', pc);
console.log(' order, vps     ', vps);
console.log(' order, vps IPv4', vps4);
console.log(' list           ', await own('/agent/ip_whitelist/list', 'list_agent_ip_whitelist', { api_agent_key: key.address }));
console.log(' revoke the key ', await own('/agent/revoke', 'revoke_agent_wallet', { agent_wallet: key.address }));
console.log(' order, vps     ', await trade('vps', '-4'));

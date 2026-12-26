// Agents 9-1: on TxFlow's testnet with fake USDC, an agent key and what our id is worth on a resting order: found again,
// sent twice, amended, cancelled, reused. Saved in output/txflow-testnet-orders.json.
// Run from the repository root: node spikes/execution/src/perp/txflow-orders.mjs
import { BTC, NETWORK_FIELDS, accountSigned, addressOf, agentSigned, id, keys, midOf, post, recorder, sleep, tick } from './txflow-client.mjs';

const { send, read, until, save } = recorder('orders');
const order = (body) => agentSigned({ type: 'order', grouping: 'na', orders: [body] });

const state = await read('account before', 'clearinghouseState');
if (!(Number(state?.marginSummary?.accountValue) > 0)) {
  const funded = await post('/request-fund', { address: user });
  console.log(`faucet [${funded.status}] ${JSON.stringify(funded.json)}`);
  await until('funds', 'clearinghouseState', {}, (s) => Number(s?.marginSummary?.accountValue) > 0 && s.marginSummary);
}
const agent = addressOf(keys.agent);
const agents = await read('agents before', 'approvedAgents');
if (!JSON.stringify(agents).toLowerCase().includes(agent)) {
  const fields = [...NETWORK_FIELDS, ['address', 'agentAddress', agent], ['string', 'agentName', 'defigents']];
  await send('approveAgent, no builder approved', accountSigned('approveAgent', 'ApproveAgent', fields));
  await sleep(1500);
  await read('agents after', 'approvedAgents');
}

const mid = await midOf(BTC);
console.log(`BTC mid ${mid}`);
await send('leverage 3x', agentSigned({ type: 'updateLeverage', asset: BTC, leverage: 3, marginMode: 'cross' }));

// 1. A resting order and our id.
const resting = id('rest');
const body = { a: BTC, b: true, p: tick(mid * 0.95), s: '0.0020', r: false, t: { limit: { tif: 'Gtc' } }, c: resting, m: 'cross' };
const first = order(body);
await send('resting limit', first);
const open = await until('resting by our id', 'frontendOpenOrders', {}, (l) => Array.isArray(l) && l.find((o) => o.cloid === resting));
await send('the same signed request again', first);
await send('a new request with the same id', order(body));
if (open) await send('amend price', agentSigned({ type: 'modify2', order: { o: open.oid, p: tick(mid * 0.94), s: '0.0020' } }));
await send('cancel by our id', agentSigned({ type: 'cancelByCloid', cancels: [{ asset: BTC, cloid: resting }] }));
await until('cancelled in history by our id', 'historicalOrders', { limit: 20 }, (h) => h?.data?.find((r) => r.order.cloid === resting), 40_000);
await send('cancel an order that is gone', agentSigned({ type: 'cancelByCloid', cancels: [{ asset: BTC, cloid: resting }] }));
await send('id reused after the cancel', order({ ...body, p: tick(mid * 0.95) }));
await send('cancel it', agentSigned({ type: 'cancelByCloid', cancels: [{ asset: BTC, cloid: resting }] }));

save();

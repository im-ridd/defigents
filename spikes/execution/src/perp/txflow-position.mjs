// Agents 9-1: on TxFlow's testnet with fake USDC, a position with its stop and take profit, the stop moved as a trailing
// stop would, a stop that fires, a withdrawal the agent key must not be able to sign. How late the history is, too.
// Saved in output/txflow-testnet-position.json. After txflow-orders.mjs, from the repository root:
// node spikes/execution/src/perp/txflow-position.mjs
import { BTC, accountSigned, agentSigned, id, keys, midOf, recorder, tick, user } from './txflow-client.mjs';

const { send, read, until, save } = recorder('position');
const SIZE = '0.0020';
const order = (orders, grouping = 'na') => agentSigned({ type: 'order', grouping, orders: [orders].flat() });
const market = (buy, mid, c, reduceOnly = false) => ({ a: BTC, b: buy, p: tick(mid * (buy ? 1.005 : 0.995)), s: SIZE, r: reduceOnly, t: { limit: { tif: 'Ioc' } }, c, m: 'cross' });
const leg = (tpsl, px, c) => ({ a: BTC, b: false, p: tick(px), s: SIZE, r: true, t: { trigger: { isMarket: true, triggerPx: tick(px), tpsl } }, c, m: 'cross' });
const PAIR = { asset: String(BTC), marginMode: 'cross', side: 'long' };
const first = (list) => Array.isArray(list) && list[0];
const inHistory = (c) => (h) => h?.data?.find((r) => r.order.cloid === c);
const late = [];

const mid = await midOf(BTC);
console.log(`BTC mid ${mid}`);
const parent = id('open');
const entry = order([market(true, mid, parent), leg('sl', mid * 0.97, `${parent}-sl`), leg('tp', mid * 1.03, `${parent}-tp`)], 'normalTpsl');
await send('open with stop and take profit', entry);
late.push(until('entry in history by our id', 'historicalOrders', { limit: 20 }, inHistory(parent), 45_000));
late.push(until('entry among the fills', 'userFills', { limit: 20 }, (f) => f?.data?.[0], 45_000));
await until('position', 'clearinghouseState', {}, (s) => first(s?.assetPositions));
await read('open orders with the legs', 'frontendOpenOrders');
const pair = await until('stop and take profit', 'positionTpslOrders', PAIR, first);
await send('the same signed entry again', entry);

const move = (o, tpsl, px) => ({ o: Number(o), p: '', s: '0', t: { trigger: { isMarket: true, triggerPx: tick(px), tpsl } } });
const moveStop = async (label, px) => {
  await send(label, agentSigned({ type: 'modifyTpsl', tpsl: [move(pair.slOid, 'sl', px), move(pair.tpOid, 'tp', mid * 1.03)] }));
  await until(`${label}: read back`, 'positionTpslOrders', PAIR, (l) => Number(first(l)?.slTriggerPrice) === Number(tick(px)) && l[0]);
};
if (pair) {
  await moveStop('stop to -2%', mid * 0.98);
  await moveStop('stop above the price (must be refused)', mid * 1.01);
}

const withdraw = (key, amount) =>
  accountSigned('withdraw3', 'Withdraw3', [['address', 'destination', user], ['string', 'signatureChainId', '66eee'], ['address', 'tokenAddress', '0xd04f0d19E8FbA49cfA541E272F9C60a2ad720464'], ['string', 'amount', amount]], { key });
await send('withdrawal signed by the agent', withdraw(keys.agent, '2'));
await send('withdrawal signed by the account', withdraw(keys.account, '2'));

// A stop right under the price, so that it fires; whatever is left is closed by hand.
if (pair) {
  await moveStop('stop just under the price', (await midOf(BTC)) - 0.5);
  const flat = (s) => Array.isArray(s?.assetPositions) && !s.assetPositions.length && { flat: true };
  if (!(await until('closed by the stop', 'clearinghouseState', {}, flat, 15_000))) {
    await send('close, reduce only', order(market(false, await midOf(BTC), id('close'), true)));
    await until('flat', 'clearinghouseState', {}, flat);
  }
}
await read('orders left', 'frontendOpenOrders');
await Promise.all(late);
await read('stops in history', 'historicalTpslOrders', { limit: 5 });
await read('fills', 'userFills', { limit: 5 });
await read('ledger', 'userNonFundingLedgerUpdates', { limit: 5 });
save();

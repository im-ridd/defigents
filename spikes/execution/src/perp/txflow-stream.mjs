// Agents 9-1: on TxFlow's testnet, how soon the stream tells an execution (the history over HTTP is about 30 s late), and what
// a stop that fires looks like. Saved in output/txflow-testnet-stream.json. After txflow-orders.mjs, from the repository root:
// node spikes/execution/src/perp/txflow-stream.mjs
import { BTC, agentSigned, id, info, midOf, recorder, sleep, tick, user } from './txflow-client.mjs';

const { send, read, until, save, recorded } = recorder('stream');
const SIZE = '0.0020';
const socket = new WebSocket('wss://rpc.txflow-testnet.xyz/ws');
let sentAt = Date.now();
socket.addEventListener('message', ({ data }) => {
  if (data.includes('PONG')) return;
  recorded.push({ label: 'stream', afterMs: Date.now() - sentAt, data });
  if (!data.includes('clearinghouseState')) console.log(`    ws +${Date.now() - sentAt} ms ${data.slice(0, 900)}`);
});
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve);
  socket.addEventListener('error', reject);
});
const ping = setInterval(() => socket.send('{"method":"ping"}'), 8_000);
for (const type of ['orderUpdates', 'userFills', 'clearinghouseState']) {
  socket.send(JSON.stringify({ method: 'subscribe', type, subscription: { type, user } }));
}
await sleep(1_000);

const order = (orders, grouping = 'na') => agentSigned({ type: 'order', grouping, orders: [orders].flat() });
const market = (buy, mid, c, reduceOnly = false) => ({ a: BTC, b: buy, p: tick(mid * (buy ? 1.005 : 0.995)), s: SIZE, r: reduceOnly, t: { limit: { tif: 'Ioc' } }, c, m: 'cross' });
const leg = (tpsl, px, c) => ({ a: BTC, b: false, p: tick(px), s: SIZE, r: true, t: { trigger: { isMarket: true, triggerPx: tick(px), tpsl } }, c, m: 'cross' });
const positions = async () => (await info('clearinghouseState', { user })).assetPositions;

const mid = await midOf(BTC);
const parent = id('live');
sentAt = Date.now();
await send('open with stop and take profit', order([market(true, mid, parent), leg('sl', mid * 0.98, `${parent}-sl`), leg('tp', mid * 1.03, `${parent}-tp`)], 'normalTpsl'));
await sleep(1_500);
const [pair] = await read('pair', 'positionTpslOrders', { asset: String(BTC), marginMode: 'cross', side: 'long' });
const mark = Number((await positions())[0].position.markPx);
const move = (o, tpsl, px) => ({ o: Number(o), p: '', s: '0', t: { trigger: { isMarket: true, triggerPx: tick(px), tpsl } } });
sentAt = Date.now();
// Both a breath away from the mark, so that one of the two fires whichever way the price goes.
await send(`stop and take profit around the mark ${mark}`, agentSigned({ type: 'modifyTpsl', tpsl: [move(pair.slOid, 'sl', mark - 6), move(pair.tpOid, 'tp', mark + 6)] }));
const flat = (s) => Array.isArray(s?.assetPositions) && !s.assetPositions.length && { flat: true };
if (!(await until('closed by one of the two', 'clearinghouseState', {}, flat, 25_000))) {
  await send('close, reduce only', order(market(false, await midOf(BTC), id('close'), true)));
}
await sleep(1_500);
await read('pair after', 'positionTpslOrders', { asset: String(BTC), marginMode: 'cross', side: 'long' });
clearInterval(ping);
socket.close();
await read('open orders at the end', 'frontendOpenOrders');
save();

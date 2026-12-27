// Agents 9-5: transactions written and signed by us, really sent to Arch's test chain with a throwaway key: fee money
// from the faucet, a perps account opened, an exit without Arch asked for and cancelled. TESTNET ONLY: the network is not a
// parameter. The perps server of the test network is off since 2026-12-13, so there are no orders here.
// Run from the repository root: node spikes/execution/src/perp/arch-testnet.mjs
import { TESTNET, bytes, challenge, hex, message, newKey, perps, publicKey, rpc, walletSign } from './arch-client.mjs';

const secret = newKey();
const owner = publicKey(secret);
const build = perps(TESTNET);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (value) => JSON.stringify(value)?.slice(0, 260);

const read = async (key) => {
  const { result } = await rpc('testnet', 'read_account_info', [...bytes(key)]);
  return result ? Buffer.from(result.data) : null;
};
const until = async (look, tries = 20) => {
  for (let i = 0; i < tries; i += 1) {
    const got = await look();
    if (got) return got;
    await sleep(500);
  }
  return null;
};
async function send(label, calls) {
  const { result: best } = await rpc('testnet', 'get_best_block_hash', []);
  const blockhash = typeof best === 'string' ? best : hex(best);
  const m = message(owner, calls, blockhash);
  const signature = walletSign(secret, challenge(m));
  const list = (text) => [...bytes(text)];
  const wire = { version: 0, signatures: [list(signature)], message: { ...m, account_keys: m.account_keys.map(list), recent_blockhash: list(blockhash), instructions: m.instructions.map((i) => ({ ...i, data: list(i.data) })) } };
  const started = Date.now();
  const sent = await rpc('testnet', 'send_transaction', wire);
  if (!sent.result) return console.log(`${label}: refused at once ${short(sent.error)}`);
  const done = await until(async () => {
    const { result } = await rpc('testnet', 'get_processed_transaction', sent.result);
    return result && result.status?.type !== 'processing' ? result : null;
  });
  console.log(`${label}: ${short(done?.status)} after ${Date.now() - started} ms ${done?.status?.type === 'processed' ? '' : short(done?.logs?.slice(-3))}`);
  return done;
}

const airdrop = await rpc('testnet', 'request_airdrop', [...bytes(owner)]);
console.log(`faucet: ${short(airdrop.result ?? airdrop.error)}`);
await until(async () => (await rpc('testnet', 'read_account_info', [...bytes(owner)])).result);

await send('open the perps account', [build.create(owner, owner)]);
const account = await until(() => read(build.accountOf(owner)));
console.log(`account on chain: ${account ? `${account.length} bytes, owner ${account.subarray(40, 72).toString('hex') === owner ? 'ours' : 'WRONG'}` : 'NOT FOUND'}`);
await send('open it again', [build.create(owner, owner)]);
// What the program keeps of an exit: the amount and when it may be taken, the exchange's delay after the request.
const exit = async () => {
  const data = await read(build.accountOf(owner));
  const ready = Number(data.readBigInt64LE(136));
  return `${Number(data.readBigUInt64LE(128)) / 1e6} USD, ${ready ? `ready in ${((ready - Date.now() / 1000) / 60).toFixed(0)} minutes` : 'no date'}`;
};
await send('exit without Arch asked for', [build.requestExit(owner, 1_000_000)]);
console.log(`  kept on chain: ${await exit()}`);
await send('exit cancelled', [build.cancelExit(owner)]);
console.log(`  kept on chain: ${await exit()}`);

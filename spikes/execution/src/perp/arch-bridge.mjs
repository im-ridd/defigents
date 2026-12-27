// Agents 9-6 (ADR 0060), without money: Arch's USDC bridge, used by its own app and not documented.
// 1. A throwaway wallet signs in and asks for its deposit addresses, credited straight to the trading account.
// 2. Real withdrawals to other networks, read from the chain, are rebuilt by our own code and compared.
// 3. A public first deposit: who opened the trading account and who paid for it.
// Nothing is paid and no transaction is sent.
// Run from the repository root, one part at a time (the explorer is slow):
// node spikes/execution/src/perp/arch-bridge.mjs <1 | 2 | 3> [part 2: pages of 100 transactions, default 2; part 3: the id of a public first deposit]
import { MAINNET, TOKEN_PROGRAM, bytes, explorer, hex, newKey, perps, pool, programAddress, publicKey, request, walletSign } from './arch-client.mjs';

const BASE = 'https://app.arch.network/api/ausd-bridge';
const BRIDGE = 'd14535a471647c7246c9ff0d79097ebef3f914b9dce2bf6cee428893b2b5c98b';
const ATA_PROGRAM = '8c97231184927b77b5f180118fcc683414b77c521e5a77081cf71d5f606a5384';
const MINT = 'b8586267326264db356ca4c92b61dee74b4510cb95488897191d18520b3b18a4';
const part = process.argv[2] ?? '1';
const extra = process.argv[3];
const pages = Number(extra ?? 2);

const post = async (path, body, token) => {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  return { status: res.status, json: text.startsWith('{') ? JSON.parse(text) : { text: text.slice(0, 120) } };
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const flip = (signature) => `${signature.slice(0, -2)}${signature.endsWith('00') ? '01' : '00'}`;

// ---- 1. Signing in and the deposit addresses
async function access() {
  const { json: config } = await request(`${BASE}/config`);
  const routes = config.routes.filter((r) => r.receipt_mint === MINT);
  console.log('pauses', JSON.stringify(config.pauses));
  async function signIn(secret, spoil = (s) => s) {
    const { status, json } = await post('/auth/challenges', { arch_pubkey: publicKey(secret) });
    if (status !== 200) return { status, json };
    return { message: json.message, ...(await post('/auth/sessions', { challenge_token: json.challenge_token, signature: spoil(walletSign(secret, json.message)) })) };
  }
  const [first, second] = [newKey(), newKey()];
  const wrong = await signIn(first, flip);
  console.log(`wrong signature: ${wrong.status} ${JSON.stringify(wrong.json).slice(0, 120)}`);
  const addresses = [];
  for (const secret of [first, first, second]) {
    const session = await signIn(secret);
    if (session.status !== 201) { console.log(`sign-in refused: ${session.status}`); break; }
    if (addresses.length === 0) console.log(`${session.message.replaceAll(publicKey(secret), '<wallet>')}\nsession lasts ${Math.round((Date.parse(session.json.expires_at) - Date.now()) / 60_000)} minutes`);
    const got = {};
    for (const route of routes) {
      const { status, json } = await post(`/deposit/${route.route_id}`, { destination: 'perps' }, session.json.access_token);
      got[route.source_network] = status < 300 ? json.address : `${status} ${JSON.stringify(json).slice(0, 80)}`;
    }
    addresses.push(got);
  }
  console.table(addresses.map((a) => Object.fromEntries(Object.entries(a).map(([k, v]) => [k.slice(0, 14), v.slice(0, 14)]))));
  if (addresses.length === 3) console.log(`same wallet, same addresses: ${same(addresses[0], addresses[1])}; another wallet, others: ${!same(addresses[0], addresses[2])}`);
}

// ---- 2. Withdrawals to other networks
async function withdrawals() {
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
  const withdrawal = ({ owner, routeId, mint, amount, destination, nonce }) => {
    const pda = programAddress(BRIDGE, 'withdrawal', bytes(owner), u64(nonce));
    const token = programAddress(ATA_PROGRAM, bytes(owner), bytes(TOKEN_PROGRAM), bytes(mint));
    const accounts = [owner, owner, programAddress(BRIDGE, 'config'), programAddress(BRIDGE, 'route', u32(routeId)), programAddress(BRIDGE, 'asset', bytes(mint)), pda, programAddress(BRIDGE, 'withdrawal-escrow', bytes(pda)), mint, token];
    return { accounts, data: hex(Buffer.concat([Buffer.from([19]), u64(amount), u32(routeId), Buffer.from([destination.length]), destination, Buffer.alloc(64 - destination.length), u64(nonce)])) };
  };
  const ids = [];
  for (let page = 0, cursor = ''; page < pages; page += 1) {
    const got = await explorer(`/mainnet/accounts/${BRIDGE}/transactions?limit=100${cursor}`);
    ids.push(...(got.transactions ?? []));
    if (!got.next_cursor) break;
    cursor = `&cursor=${got.next_cursor}`;
  }
  console.log(`${ids.length} bridge transactions, ${ids.at(-1)?.created_at} to ${ids[0]?.created_at}`);
  const transactions = (await pool(ids, ({ txid }) => explorer(`/mainnet/transactions/${txid}`), 5)).filter((t) => t?.data?.message);
  const count = { withdrawals: 0, 'same instruction': 0, different: 0 };
  const besides = new Set();
  const byTag = {};
  for (const { data: { message: m } } of transactions) {
    for (const call of m.instructions.filter((i) => i.program_id === BRIDGE)) {
      const data = Buffer.from(call.data, 'hex');
      const tag = `${data[0]} (${data.length} bytes)`;
      byTag[tag] = (byTag[tag] ?? 0) + 1;
      if (data[0] !== 19) continue;
      const keys = call.accounts.map((i) => m.account_keys[i]);
      const ours = withdrawal({ owner: keys[0], mint: keys[7], amount: data.readBigUInt64LE(1), routeId: data.readUInt32LE(9), destination: data.subarray(14, 14 + data[13]), nonce: data.readBigUInt64LE(78) });
      count.withdrawals += 1;
      count[ours.data === call.data && same(ours.accounts, keys.slice(0, 9)) ? 'same instruction' : 'different'] += 1;
      for (const i of m.instructions) if (i !== call) besides.add(`${i.program_id.slice(0, 8)} ${i.data.slice(0, 2)}`);
    }
  }
  console.log('instructions by tag', byTag);
  console.log(count, 'other instructions beside them:', [...besides]);
}

// ---- 3. A first deposit: who opens the trading account, and who pays the network?
async function firstDeposit() {
  const build = perps(MAINNET);
  const { message: m } = (await explorer(`/mainnet/transactions/${extra}`)).data;
  const owner = m.account_keys.find((key) => m.account_keys.includes(build.accountOf(key)));
  const { transactions: history, next_cursor: older } = await explorer(`/mainnet/accounts/${build.accountOf(owner)}/transactions?limit=100`);
  console.log(`a public first deposit: opened the account ${!older && history.at(-1).txid === extra}; paid by the bridge, not by the wallet ${m.account_keys[0] !== owner && m.header.num_required_signatures === 1}`);
}

await { 1: access, 2: withdrawals, 3: firstDeposit }[part]();

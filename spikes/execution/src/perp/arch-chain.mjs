// Agents 9-5, without money: real deposits, trading keys and withdrawals of public accounts on Arch's mainnet, rebuilt
// by our own code and compared, wallet signatures included. Read only: nothing is sent.
// Run from the repository root: node spikes/execution/src/perp/arch-chain.mjs [pages of 100 transactions, default 4]
import { MAINNET, TOKEN_PROGRAM, bytes, challenge, explorer, perps, pool, programAddress, rpc, walletVerify } from './arch-client.mjs';

const ATA_PROGRAM = '8c97231184927b77b5f180118fcc683414b77c521e5a77081cf71d5f606a5384';
const MINT = 'b8586267326264db356ca4c92b61dee74b4510cb95488897191d18520b3b18a4';
const pages = Number(process.argv[2] ?? 4);
const build = perps(MAINNET);
const tokenAccount = (owner) => programAddress(ATA_PROGRAM, bytes(owner), bytes(TOKEN_PROGRAM), bytes(MINT));
const u64At = (data, at) => Buffer.from(data, 'hex').readBigUInt64LE(at);

const ids = [];
for (let page = 0, cursor = ''; page < pages; page += 1) {
  const got = await explorer(`/mainnet/accounts/${MAINNET.program}/transactions?limit=100${cursor}`);
  ids.push(...got.transactions);
  cursor = `&cursor=${got.next_cursor}`;
}
console.log(`${ids.length} transactions, ${ids.at(-1).created_at} to ${ids[0].created_at}`);
const transactions = await pool(ids, ({ txid }) => explorer(`/mainnet/transactions/${txid}`), 5);

/** Our version of an instruction seen on the chain; undefined for the ones the app does not need. */
const rebuild = (tag, keys, data) => {
  if (tag === '02') return build.create(keys[0], data.slice(2));
  if (tag === '04') return build.deposit(keys[0], tokenAccount(keys[0]), u64At(data, 1));
  if (tag === '05') return build.withdraw(keys[0], keys[1], tokenAccount(keys[0]), u64At(data, 1), u64At(data, 9));
  return undefined;
};
const NAMES = { '02': 'open account', '03': 'trading key', '04': 'deposit', '05': 'withdrawal', '06': 'exit request', '07': 'exit cancelled', '08': 'exit without Arch', '09': 'settlement' };
const count = {};
const add = (name, field) => ((count[name] ??= { seen: 0, 'same instruction': 0, 'for another account': 0, DIFFERENT: 0, 'wallet signature ok': 0 })[field] += 1);
for (const t of transactions) {
  const m = t?.data?.message;
  if (!m) { add('unreadable', 'seen'); continue; }
  for (const call of m.instructions.filter((i) => i.program_id === MAINNET.program)) {
    const tag = call.data.slice(0, 2);
    const name = NAMES[tag] ?? tag;
    const keys = call.accounts.map((i) => m.account_keys[i]);
    add(name, 'seen');
    if (tag === '09') continue;
    if (walletVerify(m.account_keys[0], challenge(m), m.signatures[0])) add(name, 'wallet signature ok');
    const ours = rebuild(tag, keys, call.data);
    if (!ours) continue;
    const same = ours.data === call.data && JSON.stringify(ours.accounts.map(([k]) => k)) === JSON.stringify(keys);
    if (same) add(name, 'same instruction');
    // A deposit may credit, and a withdrawal may pay, somebody else: the program allows it, our signer must not.
    else add(name, ours.accounts.filter(([k], i) => k !== keys[i]).length === 1 ? 'for another account' : 'DIFFERENT');
  }
}
console.table(count);

const { result } = await rpc('mainnet', 'read_account_info', [...bytes(MAINNET.exchange)]);
const data = Buffer.from(result.data);
console.log(`vault ${(Number(data.readBigUInt64LE(144)) / 1e6).toFixed(0)} aUSD; delay of an exit without Arch as set: ${data.readBigUInt64LE(152)} seconds`);

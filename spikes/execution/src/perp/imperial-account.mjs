// Imperial (Agents 9-3): what a deposit, a withdrawal and a delegate registration contain, and how a
// resting order is found again. Public wallets of the points leaderboard; everything is unsigned,
// simulated and never sent. Run from the repository root: node spikes/execution/src/perp/imperial-account.mjs
import { api, ATA, b58, oneCall, orderAccount, PASSTHROUGH, profileAccount, readTransaction, readUser, rpc, simulate, SYSTEM, TOKEN, unb58, u64, USDC, usdcAccount, userAccount } from './imperial-client.mjs';

const same = (a, b) => (JSON.stringify(a) === JSON.stringify(b) ? 'as expected' : `DIFFERENT ${JSON.stringify(a)}`);
const board = await (await fetch('https://api.imperial.space/api/v1/points/leaderboard?period=season&sort_by=points&sort_direction=desc&limit=100&offset=0')).json();
const wallets = board.entries.map((e) => e.wallet).filter((w) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(w));
const balances = await rpc('getMultipleAccounts', [wallets.map(usdcAccount), { encoding: 'jsonParsed' }]);
const holders = wallets.filter((_, i) => Number(balances.value[i]?.data?.parsed?.info?.tokenAmount?.uiAmount ?? 0) >= 100);
const wallet = holders[0]; const profile = profileAccount(wallet);
const AMOUNT = 1_000_000;

const deposit = await api('/deposit/build-tx', { body: { wallet, profileIndex: 0, amount: AMOUNT, mode: 'deposit', feePayer: wallet } });
const depositTx = Buffer.from(deposit.json.transaction, 'base64');
console.log('deposit', same(readTransaction(depositTx), { signers: [wallet], calls: [
  { program: ATA, accounts: [wallet, usdcAccount(profile), profile, USDC, SYSTEM, TOKEN], data: '01' },
  { program: TOKEN, accounts: [usdcAccount(wallet), usdcAccount(profile), wallet], data: '03' + u64(AMOUNT).toString('hex') },
], complete: true }), (await simulate(depositTx)).error ?? 'simulated ok');

for (const candidate of holders) {
  const withdraw = await api('/deposit/build-tx', { body: { wallet: candidate, profileIndex: 0, amount: AMOUNT, mode: 'withdraw', feePayer: candidate } });
  if (withdraw.status !== 200) continue; // nothing free in that profile
  const own = profileAccount(candidate); const tx = Buffer.from(withdraw.json.transaction, 'base64');
  console.log('withdraw', same(readTransaction(tx), { signers: [candidate], calls: [
    { program: PASSTHROUGH, accounts: [own, userAccount(candidate), candidate, usdcAccount(own), usdcAccount(candidate), USDC, TOKEN], data: '0d' + u64(0).toString('hex') + u64(AMOUNT).toString('hex') },
  ], complete: true }), (await simulate(tx)).error ?? 'simulated ok');
  // Our own transaction, to another wallet's USDC account: the program must refuse it.
  const thief = oneCall(candidate, PASSTHROUGH, [[own, false, true], [userAccount(candidate), false, true], [candidate, true, true], [usdcAccount(own), false, true], [usdcAccount(wallets.find((w) => w !== candidate)), false, true], [USDC, false, false], [TOKEN, false, false]], Buffer.concat([Buffer.from([0x0d]), u64(0), u64(AMOUNT)]));
  const refused = await simulate(thief); console.log('withdraw to another wallet', JSON.stringify(refused.error), refused.logs);
  break;
}

// A delegate set and cleared by a transaction of ours, paid by the wallet itself.
const delegate = b58(crypto.getRandomValues(new Uint8Array(32)));
for (const [name, key] of [['set', unb58(delegate)], ['clear', Buffer.alloc(32)]]) {
  const tx = oneCall(wallet, PASSTHROUGH, [[userAccount(wallet), false, true], [wallet, true, true]], Buffer.concat([Buffer.from([0x22]), key]));
  const r = await simulate(tx, [userAccount(wallet)]);
  console.log('delegate', name, JSON.stringify(r.error), r.logs, r.accounts[0] && readUser(r.accounts[0]).delegate === (name === 'set' ? delegate : null) ? 'readable on chain' : 'NOT READ');
}

// Every resting order takes the next number of its wallet.
let seen = 0, matched = 0;
for (const w of holders.slice(0, 6)) {
  const { nextOrder } = readUser(Buffer.from((await rpc('getAccountInfo', [userAccount(w), { encoding: 'base64' }])).value.data[0], 'base64'));
  const { orders } = (await api(`/passthrough/users/${w}/orders?limit=20`)).json;
  for (const order of orders) {
    seen += 1;
    for (let n = nextOrder - 1n; n >= 0n && n > nextOrder - 60n; n--) if (orderAccount(order.profilePda, n) === order.orderPda) { matched += 1; break; }
  }
}
console.log('resting orders found by number', `${matched} of ${seen}`);

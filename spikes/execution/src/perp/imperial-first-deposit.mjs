// Imperial (Agents 9-4): how the first deposit of a wallet opens its account, on wallets seen in a recent
// block that hold USDC and have no account there. Read-only: transactions are built and simulated, never sent.
import { api, pda, PASSTHROUGH, readTransaction, rpc, simulate, unb58, USDC, userAccount } from './imperial-client.mjs';

const slot = await rpc('getSlot', [{ commitment: 'finalized' }]);
const block = await rpc('getBlock', [slot - 20, { transactionDetails: 'accounts', maxSupportedTransactionVersion: 1, rewards: false }]);
const payers = new Set(block.transactions.map((t) => t.transaction.accountKeys[0]?.pubkey));
const owners = new Set(block.transactions.flatMap((t) => (t.meta?.postTokenBalances ?? []).filter((b) => b.mint === USDC && Number(b.uiTokenAmount.uiAmount) >= 2 && payers.has(b.owner)).map((b) => b.owner)));
let shown = 0;
for (const wallet of owners) {
  if (shown >= 6) break;
  if ((await rpc('getAccountInfo', [userAccount(wallet), { encoding: 'base64' }])).value !== null) continue;
  const r = await api('/deposit/build-tx', { body: { wallet, profileIndex: 0, amount: 1_000_000, mode: 'deposit', feePayer: wallet } });
  if (r.status !== 200) { console.log(r.status, String(r.json?.errorCode)); continue; }
  const raw = Buffer.from(r.json.transaction, 'base64');
  const user = pda([Buffer.from('user'), unb58(wallet)], PASSTHROUGH);
  const own = readTransaction(raw).calls.filter((c) => c.program === PASSTHROUGH);
  const bump = Buffer.from([user.bump]).toString('hex');
  const s = await simulate(raw);
  console.log('user bump', bump, 'data', own.map((c) => c.data), 'accounts as expected', JSON.stringify(own[0]?.accounts) === JSON.stringify([user.address, wallet, wallet, '11111111111111111111111111111111']), JSON.stringify(s.error));
  shown += 1;
}

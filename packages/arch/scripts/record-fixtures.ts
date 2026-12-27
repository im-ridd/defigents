/**
 * Records what the app reads from Arch (ADR 0060): the exchange, the bridge's terms and the accounts of
 * its public market maker. A deposit of somebody is recorded without who made it: the wallet, the ids
 * and the logs are replaced, and it becomes one of the test wallet. Nothing is sent, and no key is used.
 * Run by hand, with the id of any such deposit (the explorer lists the bridge's transactions):
 * `pnpm --filter @defigents/arch record-fixtures <transaction id>`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { ARCH_EXPLORER_URL, tradingAccountOf } from '../src/network.ts';
import { NO_ACCOUNT, TRADING_ACCOUNT } from '../src/test-addresses.ts';
import { archOf } from '../src/testing.ts';

const CREDIT_TAG = '18';
const CREDIT_BYTES = { id: [5, 37], rest: 45 } as const;

interface Message {
  account_keys: string[];
  instructions: { program_id: string; accounts: number[]; data: string }[];
}
interface Transaction {
  created_at: string;
  status: unknown;
  data: { message: Message };
}

const recorder = recordingFetch([]);
const explorer = new HttpClient(new ProviderGate('explorer', DEFAULT_GATE_POLICY));

const depositId = process.argv[2];
if (!/^[0-9a-f]{64}$/.test(depositId ?? '')) throw new Error('give the id of a deposit into a trading account');

const placeholder = (index: number): string => (index + 1).toString(16).padStart(64, '0');

/** The same transaction, of the test wallet: only the programs, the shape and the amount are left. */
function anonymous({ created_at, status, data: { message } }: Transaction): { txid: string; body: Transaction } {
  const credit = message.instructions.find((i) => i.data.startsWith(CREDIT_TAG));
  if (!credit) throw new Error('not a deposit');
  const programs = new Set(message.instructions.map((i) => i.program_id));
  const owner = message.account_keys.find((key) => message.account_keys.includes(tradingAccountOf(key)));
  if (owner === undefined) throw new Error('no trading account in the deposit');
  const known = new Map([
    [owner, NO_ACCOUNT],
    [tradingAccountOf(owner), tradingAccountOf(NO_ACCOUNT)],
  ]);
  const bytes = Buffer.from(credit.data, 'hex');
  bytes.fill(0, ...CREDIT_BYTES.id).fill(0, CREDIT_BYTES.rest);
  return {
    txid: placeholder(999),
    body: {
      created_at,
      status,
      data: {
        message: {
          account_keys: message.account_keys.map(
            (key, i) => known.get(key) ?? (programs.has(key) ? key : placeholder(i)),
          ),
          instructions: message.instructions.map((i) => (i === credit ? { ...i, data: bytes.toString('hex') } : i)),
        },
      },
    },
  };
}

const arch = archOf(recorder.fetch);
const recordedAt = new Date();
await arch.money.maker();
await arch.money.bridge();
await arch.money.signingFacts();
const overview = await arch.accounts.overview(TRADING_ACCOUNT);
await arch.money.money(TRADING_ACCOUNT);
await arch.accounts.overview(NO_ACCOUNT);
await arch.money.money(NO_ACCOUNT);

const { txid, body } = anonymous(
  (await explorer.json({ url: `${ARCH_EXPLORER_URL}/transactions/${String(depositId)}` })) as Transaction,
);
const answer = (path: string, answered: unknown): RecordedExchange => ({
  request: { method: 'GET', url: `${ARCH_EXPLORER_URL}${path}` },
  response: { status: 200, body: answered },
});
const deposit = [
  answer(`/accounts/${tradingAccountOf(NO_ACCOUNT)}/transactions?limit=100`, {
    next_cursor: null,
    transactions: [{ txid, created_at: body.created_at }],
  }),
  answer(`/transactions/${txid}`, body),
];

/** The markets the account trades are enough; of the bridge, the terms of USDC. */
const kept = new Set(overview.positions.map((p) => `${p.market.split(':').at(-1) ?? ''}-PERP`));
function trimmed(exchange: RecordedExchange): RecordedExchange {
  const { url } = exchange.request;
  const answered = (content: unknown): RecordedExchange => ({
    ...exchange,
    response: { ...exchange.response, body: content },
  });
  if (url.endsWith('/markets')) {
    return answered((exchange.response.body as { symbol: string }[]).filter((m) => kept.has(m.symbol)));
  }
  if (!url.endsWith('/config')) return exchange;
  const { pauses, routes } = exchange.response.body as { pauses: unknown; routes: { source_asset: string }[] };
  return answered({ pauses, routes });
}
/** The last answer to each request. */
const answers = new Map(recorder.exchanges.map((e) => [JSON.stringify(e.request), trimmed(e)]));

const folder = resolve(import.meta.dirname, '../fixtures');
mkdirSync(folder, { recursive: true });
const saved = { recordedAt, depositAt: body.created_at, exchanges: [...answers.values(), ...deposit] };
writeFileSync(resolve(folder, 'arch.json'), `${preciseJson(saved, 2)}\n`);
console.warn(`saved fixtures/arch.json: ${String(overview.positions.length)} positions and a deposit`);

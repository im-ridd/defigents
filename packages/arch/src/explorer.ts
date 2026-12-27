import { ARCH_USD_DECIMALS, decimal, formatUnits, type VenueCredit } from '@defigents/core';
import type { HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { ARCH_EXPLORER_URL, BRIDGE_PROGRAM, fromHex, tradingAccountOf } from './network.ts';
import { checked } from './read.ts';

const Page = z.object({
  next_cursor: z.string().nullable(),
  transactions: z.array(z.object({ txid: z.string().regex(/^[0-9a-f]{64}$/), created_at: z.iso.datetime() })),
});
const Detail = z.object({
  status: z.unknown(),
  data: z.object({
    message: z.object({
      account_keys: z.array(z.string()),
      instructions: z.array(
        z.object({ program_id: z.string(), accounts: z.array(z.number().int()), data: z.string() }),
      ),
    }),
  }),
});
type Instruction = z.infer<typeof Detail>['data']['message']['instructions'][number];

/** The bridge's instruction that pays a deposit into a trading account: its tag, and where the amount is. */
const CREDIT_TAG = 0x18;
const AMOUNT_AT = 37;
const PAGE = 100;
/** The exchange writes to an account with open positions every minute: a few hours of them. */
const MAX_PAGES = 5;
const KEPT = 2000;

/** Arch's block explorer: the only place that tells when a deposit reached a trading account. */
export class ArchExplorer {
  readonly #http: HttpClient;
  /** What a transaction paid into the account asked about; it never changes. */
  readonly #paid = new Map<string, bigint>();

  constructor(http: HttpClient) {
    this.#http = http;
  }

  /** The deposits the bridge paid into the wallet's trading account from `since` on, oldest first. */
  async credits(owner: string, since: Date): Promise<readonly VenueCredit[]> {
    const account = tradingAccountOf(owner);
    const credits: VenueCredit[] = [];
    for (const { txid, at } of await this.#transactions(account, since)) {
      const raw = await this.#paidBy(txid, account);
      if (raw > 0n) credits.push({ at, amount: decimal(formatUnits({ raw, decimals: ARCH_USD_DECIMALS })) });
    }
    return credits.sort((a, b) => a.at.getTime() - b.at.getTime());
  }

  async #transactions(account: string, since: Date): Promise<readonly { txid: string; at: Date }[]> {
    const found: { txid: string; at: Date }[] = [];
    let cursor: string | null = '';
    for (let page = 0; page < MAX_PAGES && cursor !== null; page++) {
      const after = cursor === '' ? '' : `&cursor=${encodeURIComponent(cursor)}`;
      const url = `${ARCH_EXPLORER_URL}/accounts/${account}/transactions?limit=${String(PAGE)}${after}`;
      const read: z.infer<typeof Page> = checked(this.#http, Page, await this.#http.json({ url }), 'transactions');
      const rows = read.transactions.map((t) => ({ txid: t.txid, at: new Date(t.created_at) }));
      const recent = rows.filter((t) => t.at >= since);
      found.push(...recent);
      cursor = recent.length < rows.length ? null : read.next_cursor;
    }
    return found;
  }

  async #paidBy(txid: string, account: string): Promise<bigint> {
    const key = `${txid}:${account}`;
    const known = this.#paid.get(key);
    if (known !== undefined) return known;
    const url = `${ARCH_EXPLORER_URL}/transactions/${txid}`;
    const { status, data } = checked(this.#http, Detail, await this.#http.json({ url }), 'transaction');
    const index = data.message.account_keys.indexOf(account);
    const paid =
      status === 'Processed' ? data.message.instructions.reduce((sum, i) => sum + creditOf(i, index), 0n) : 0n;
    if (this.#paid.size >= KEPT) this.#paid.clear();
    this.#paid.set(key, paid);
    return paid;
  }
}

function creditOf({ program_id: program, accounts, data }: Instruction, account: number): bigint {
  if (program !== BRIDGE_PROGRAM || !accounts.includes(account)) return 0n;
  const bytes = fromHex(data);
  return bytes[0] === CREDIT_TAG && bytes.length >= AMOUNT_AT + 8 ? bytes.readBigUInt64LE(AMOUNT_AT) : 0n;
}

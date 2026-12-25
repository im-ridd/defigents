import type { RawAccount, RawPosition } from './api.ts';

/**
 * When an account's trades are worth reading again (Agents 8-4). They cost ten credits of the hundred
 * a minute, and nothing can have traded while the balance and the positions are as they were: a trade
 * pays a fee and moves a position. The venue may list a trade a little after it moved the balance, so
 * the last reading must have come well after the last change.
 */

const SETTLED_MS = 30_000;
/** Read again this often whatever the account says. */
const READ_AGAIN_MS = 10 * 60_000;

interface Seen {
  readonly account: string;
  /** When the account was first seen like this. */
  readonly since: number;
}

function printOf(account: RawAccount, positions: readonly RawPosition[]): string {
  const held = positions
    .map((p) => `${p.symbol}:${p.side}:${p.amount}:${p.entry_price}`)
    .sort((a, b) => (a < b ? -1 : 1));
  return [account.balance, ...held].join('|');
}

export class FillPacer {
  readonly #seen = new Map<string, Seen>();
  readonly #readAt = new Map<string, number>();

  /** The account as just read. */
  saw(address: string, account: RawAccount, positions: readonly RawPosition[], now: number): void {
    const print = printOf(account, positions);
    if (this.#seen.get(address)?.account !== print) this.#seen.set(address, { account: print, since: now });
  }

  /** The trades were read, starting at `now`. */
  read(address: string, now: number): void {
    this.#readAt.set(address, now);
  }

  isDue(address: string, now: number): boolean {
    const seen = this.#seen.get(address);
    const readAt = this.#readAt.get(address);
    if (seen === undefined || readAt === undefined || now - readAt >= READ_AGAIN_MS) return true;
    return readAt - seen.since < SETTLED_MS;
  }
}

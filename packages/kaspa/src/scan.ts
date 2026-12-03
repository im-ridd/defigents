import { ProviderError } from '@defigents/providers';
import type { KaspaApi } from './api.ts';
import { isKaspaExtendedKey, kaspaAccountKey } from './derivation.ts';

/** BIP44 standard: stop after this many consecutive unused addresses on a branch. */
export const GAP_LIMIT = 20;
/** Safety stop for very active keys. */
const MAX_ADDRESSES_PER_BRANCH = 1000;
/** Balances asked per call. */
const BALANCES_BATCH = 50;
/** Discovery asks activity and balances right after each other: the same scan is reused meanwhile. */
const SCAN_REUSE_MS = 60_000;

export interface UsedAddress {
  /** Payload, without `kaspa:`. */
  readonly payload: string;
  /** Time (ms) of its last transaction, when the API tells it. */
  readonly lastTx: number | null;
}

/**
 * The used addresses of a wallet (ADR 0025): the address itself, or for an extended key every
 * receive and change address up to GAP_LIMIT unused ones after the last used, asked 20 at a time.
 */
export class KaspaScan {
  readonly #api: KaspaApi;
  readonly #entries = new Map<string, { at: number; scan: Promise<UsedAddress[]> }>();

  constructor(api: KaspaApi) {
    this.#api = api;
  }

  used(wallet: string, now: number): Promise<UsedAddress[]> {
    const entry = this.#entries.get(wallet);
    if (entry && now - entry.at < SCAN_REUSE_MS) return entry.scan;
    for (const [k, v] of this.#entries) if (now - v.at >= SCAN_REUSE_MS) this.#entries.delete(k);
    const scan = this.#scan(wallet);
    this.#entries.set(wallet, { at: now, scan });
    scan.catch(() => this.#entries.delete(wallet));
    return scan;
  }

  /** Total balance of the used addresses. */
  async balance(used: readonly UsedAddress[]): Promise<bigint> {
    let total = 0n;
    for (let i = 0; i < used.length; i += BALANCES_BATCH) {
      const batch = used.slice(i, i + BALANCES_BATCH).map((u) => u.payload);
      for (const value of (await this.#api.balances(batch)).values()) total += value;
    }
    return total;
  }

  async #scan(wallet: string): Promise<UsedAddress[]> {
    if (!isKaspaExtendedKey(wallet)) {
      const count = await this.#api.transactionCount(wallet);
      return count > 0 ? [{ payload: wallet, lastTx: null }] : [];
    }
    const account = kaspaAccountKey(wallet);
    const receive = await this.#branch((i) => account.address(0, i));
    // No wallet makes change before receiving.
    if (receive.length === 0) return [];
    return [...receive, ...(await this.#branch((i) => account.address(1, i)))];
  }

  async #branch(address: (index: number) => string): Promise<UsedAddress[]> {
    const used: UsedAddress[] = [];
    let lastUsed = -1;
    for (let start = 0; start - (lastUsed + 1) < GAP_LIMIT; start += GAP_LIMIT) {
      if (start >= MAX_ADDRESSES_PER_BRANCH) {
        throw new ProviderError(this.#api.http.service, 'rejected', 'too many addresses to check');
      }
      const batch = Array.from({ length: GAP_LIMIT }, (_, i) => address(start + i));
      const active = await this.#api.active(batch);
      batch.forEach((payload, i) => {
        if (!active.has(payload)) return;
        used.push({ payload, lastTx: active.get(payload) ?? null });
        lastUsed = start + i;
      });
    }
    return used;
  }
}

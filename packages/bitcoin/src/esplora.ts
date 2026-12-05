import {
  amount,
  type ActivityReport,
  type ActivityRequest,
  type BalanceProvider,
  type BalanceReport,
  type BalanceRequest,
  type ChainActivityProvider,
  type ChainFailure,
  type ChainId,
} from '@defigents/core';
import { failureReason, ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { accountKeys, isExtendedKey, type AccountKey } from './derivation.ts';
import { BITCOIN, type UtxoNetwork } from './network.ts';

/** BIP44 standard: stop after this many consecutive unused addresses on a branch. */
export const GAP_LIMIT = 20;
/** Safety stop for very active wallets (each address is one call). */
const MAX_ADDRESSES_PER_BRANCH = 500;

const Stats = z.object({
  funded_txo_sum: z.number().int().nonnegative(),
  spent_txo_sum: z.number().int().nonnegative(),
  tx_count: z.number().int().nonnegative(),
});
const AddressSchema = z.object({ chain_stats: Stats });

export interface AddressUsage {
  /** Confirmed balance in satoshis (unconfirmed transactions are left out). */
  readonly sats: bigint;
  readonly used: boolean;
}

export interface WalletUsage {
  readonly sats: bigint;
  readonly used: boolean;
  /** Addresses queried: an extended key costs at least 2 × GAP_LIMIT calls. */
  readonly addressesChecked: number;
}

/**
 * Chain discovery asks activity and balances right after each other: within this window the same
 * scan is reused instead of querying every address twice.
 */
const SCAN_REUSE_MS = 60_000;

/** Scans shared by the balance and activity adapters of the same Esplora operator. */
export class ScanMemo {
  readonly #entries = new Map<string, { at: number; scan: Promise<WalletUsage> }>();

  get(key: string, now: number, run: () => Promise<WalletUsage>): Promise<WalletUsage> {
    const entry = this.#entries.get(key);
    if (entry && now - entry.at < SCAN_REUSE_MS) return entry.scan;
    for (const [k, v] of this.#entries) if (now - v.at >= SCAN_REUSE_MS) this.#entries.delete(k);
    const scan = run();
    this.#entries.set(key, { at: now, scan });
    scan.catch(() => this.#entries.delete(key));
    return scan;
  }
}

export interface EsploraOptions {
  /** Adapter id, e.g. `blockstream`. */
  readonly id: string;
  readonly http: HttpClient;
  /** API base URL, e.g. https://blockstream.info/api */
  readonly baseUrl: string;
  /** Share one memo between the balance and activity adapters of the same API. */
  readonly memo?: ScanMemo | undefined;
  readonly clock?: Clock | undefined;
  /** The chain the API serves: Bitcoin by default, Litecoin for litecoinspace.org. */
  readonly network?: UtxoNetwork | undefined;
}

/**
 * Bitcoin through an Esplora API (mempool.space, Blockstream). A single address is one call; an
 * extended public key is scanned per script type and branch until GAP_LIMIT consecutive unused
 * addresses (an unused script type costs GAP_LIMIT calls).
 */
abstract class EsploraAdapter {
  readonly id: string;
  protected readonly options: EsploraOptions;
  protected readonly clock: Clock;
  protected readonly network: UtxoNetwork;
  readonly #memo: ScanMemo;

  constructor(options: EsploraOptions) {
    this.id = options.id;
    this.options = options;
    this.clock = options.clock ?? systemClock;
    this.network = options.network ?? BITCOIN;
    this.#memo = options.memo ?? new ScanMemo();
  }

  supportsChain(chain: ChainId): boolean {
    return chain === this.network.chainId;
  }

  protected scope(request: { wallet: { namespace: string }; chains: readonly ChainId[] }): {
    read: boolean;
    failed: ChainFailure[];
  } {
    const failed = request.chains
      .filter((c) => c !== this.network.chainId || request.wallet.namespace !== 'bip122')
      .map((chainId) => ({ chainId, reason: `${this.id}: chain or wallet not supported` }));
    return { read: failed.length < request.chains.length, failed };
  }

  async #address(address: string): Promise<AddressUsage> {
    const raw = await this.options.http.json({ url: `${this.options.baseUrl}/address/${encodeURIComponent(address)}` });
    const parsed = AddressSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.options.http.service, 'invalid-response', 'invalid address data');
    const stats = parsed.data.chain_stats;
    return { sats: BigInt(stats.funded_txo_sum) - BigInt(stats.spent_txo_sum), used: stats.tx_count > 0 };
  }

  async #branch(account: AccountKey, branch: 0 | 1): Promise<WalletUsage> {
    let sats = 0n;
    let used = false;
    let gap = 0;
    let index = 0;
    while (gap < GAP_LIMIT) {
      if (index >= MAX_ADDRESSES_PER_BRANCH) {
        throw new ProviderError(this.options.http.service, 'rejected', 'too many addresses to check');
      }
      const usage = await this.#address(account.address(branch, index));
      sats += usage.sats;
      used ||= usage.used;
      gap = usage.used ? 0 : gap + 1;
      index += 1;
    }
    return { sats, used, addressesChecked: index };
  }

  /** Usage of a single address or of every address derived from an extended public key. */
  protected usage(wallet: string): Promise<WalletUsage> {
    return this.#memo.get(wallet, this.clock.now(), () => this.#scan(wallet));
  }

  async #scan(wallet: string): Promise<WalletUsage> {
    if (!isExtendedKey(wallet, this.network)) {
      const usage = await this.#address(wallet);
      return { ...usage, addressesChecked: 1 };
    }
    let total: WalletUsage = { sats: 0n, used: false, addressesChecked: 0 };
    for (const account of accountKeys(wallet, this.network)) {
      const usage = await this.#account(account);
      total = {
        sats: total.sats + usage.sats,
        used: total.used || usage.used,
        addressesChecked: total.addressesChecked + usage.addressesChecked,
      };
    }
    return total;
  }

  /** Both branches; change only when something was received (no wallet makes change first). */
  async #account(account: AccountKey): Promise<WalletUsage> {
    const receive = await this.#branch(account, 0);
    if (!receive.used) return receive;
    const change = await this.#branch(account, 1);
    return {
      sats: receive.sats + change.sats,
      used: true,
      addressesChecked: receive.addressesChecked + change.addressesChecked,
    };
  }
}

export class EsploraBalances extends EsploraAdapter implements BalanceProvider {
  async getBalances(request: BalanceRequest): Promise<BalanceReport> {
    const { read, failed } = this.scope(request);
    if (!read) return { balances: [], assets: [], covered: [], failed };
    try {
      const usage = await this.usage(request.wallet.address);
      const provenance = { source: this.id, fetchedAt: new Date(this.clock.now()) };
      const { chainId, native, decimals, symbol, name, logoUrl } = this.network;
      const balances =
        usage.sats > 0n ? [{ chainId, assetId: native, amount: amount(usage.sats, decimals), provenance }] : [];
      const assets = balances.length > 0 ? [{ assetId: native, decimals, symbol, name, logoUrl, provenance }] : [];
      return { balances, assets, covered: [chainId], failed };
    } catch (error) {
      return {
        balances: [],
        assets: [],
        covered: [],
        failed: [...failed, { chainId: this.network.chainId, reason: failureReason(error) }],
      };
    }
  }
}

/** A wallet is active on the chain when any of its addresses has a confirmed transaction. */
export class EsploraActivity extends EsploraAdapter implements ChainActivityProvider {
  async getActivity(request: ActivityRequest): Promise<ActivityReport> {
    const { read, failed } = this.scope(request);
    if (!read) return { active: [], checked: [], failed };
    try {
      const usage = await this.usage(request.wallet.address);
      const { chainId } = this.network;
      return { active: usage.used ? [chainId] : [], checked: [chainId], failed };
    } catch (error) {
      return {
        active: [],
        checked: [],
        failed: [...failed, { chainId: this.network.chainId, reason: failureReason(error) }],
      };
    }
  }
}

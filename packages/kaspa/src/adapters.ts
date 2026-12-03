import {
  amount,
  type ActivityReport,
  type ActivityRequest,
  type AssetInfo,
  type BalanceProvider,
  type BalanceReport,
  type BalanceRequest,
  type ChainActivityProvider,
  type ChainFailure,
  type ChainId,
  type WalletAddress,
} from '@defigents/core';
import { failureReason, systemClock, type Clock } from '@defigents/providers';
import type { KaspaApi } from './api.ts';
import { KAS, KAS_DECIMALS, KAS_LOGO, KASPA_MAINNET } from './chain.ts';
import { isKaspaExtendedKey } from './derivation.ts';
import { KaspaScan } from './scan.ts';

export interface KaspaOptions {
  /** Adapter id, e.g. `kaspa-api`. */
  readonly id: string;
  readonly api: KaspaApi;
  /** Share one between the balance and activity adapters: discovery asks both at once. */
  readonly scan?: KaspaScan | undefined;
  readonly clock?: Clock | undefined;
}

export function kasInfo(source: string, fetchedAt: Date): AssetInfo {
  return {
    assetId: KAS,
    decimals: KAS_DECIMALS,
    symbol: 'KAS',
    name: 'Kaspa',
    logoUrl: KAS_LOGO,
    provenance: { source, fetchedAt },
  };
}

abstract class KaspaAdapter {
  readonly id: string;
  protected readonly api: KaspaApi;
  protected readonly clock: Clock;
  protected readonly scan: KaspaScan;

  constructor(options: KaspaOptions) {
    this.id = options.id;
    this.api = options.api;
    this.clock = options.clock ?? systemClock;
    this.scan = options.scan ?? new KaspaScan(options.api);
  }

  supportsChain(chain: ChainId): boolean {
    return chain === KASPA_MAINNET;
  }

  protected scope(request: { wallet: WalletAddress; chains: readonly ChainId[] }): {
    read: boolean;
    failed: ChainFailure[];
  } {
    const failed = request.chains
      .filter((c) => c !== KASPA_MAINNET || request.wallet.namespace !== 'kaspa')
      .map((chainId) => ({ chainId, reason: `${this.id}: chain or wallet not supported` }));
    return { read: failed.length < request.chains.length, failed };
  }
}

/** KAS held by an address, or by every used address of an extended key (ADR 0025). */
export class KaspaBalances extends KaspaAdapter implements BalanceProvider {
  async getBalances(request: BalanceRequest): Promise<BalanceReport> {
    const { read, failed } = this.scope(request);
    if (!read) return { balances: [], assets: [], covered: [], failed };
    try {
      const wallet = request.wallet.address;
      const sompi = isKaspaExtendedKey(wallet)
        ? await this.scan.balance(await this.scan.used(wallet, this.clock.now()))
        : await this.api.balance(wallet);
      const fetchedAt = new Date(this.clock.now());
      const held = sompi > 0n;
      return {
        balances: held
          ? [
              {
                chainId: KASPA_MAINNET,
                assetId: KAS,
                amount: amount(sompi, KAS_DECIMALS),
                provenance: { source: this.id, fetchedAt },
              },
            ]
          : [],
        assets: held ? [kasInfo(this.id, fetchedAt)] : [],
        covered: [KASPA_MAINNET],
        failed,
      };
    } catch (error) {
      return {
        balances: [],
        assets: [],
        covered: [],
        failed: [...failed, { chainId: KASPA_MAINNET, reason: failureReason(error) }],
      };
    }
  }
}

/** A wallet is active once one of its addresses has a transaction. */
export class KaspaActivity extends KaspaAdapter implements ChainActivityProvider {
  async getActivity(request: ActivityRequest): Promise<ActivityReport> {
    const { read, failed } = this.scope(request);
    if (!read) return { active: [], checked: [], failed };
    try {
      const used = (await this.scan.used(request.wallet.address, this.clock.now())).length > 0;
      return { active: used ? [KASPA_MAINNET] : [], checked: [KASPA_MAINNET], failed };
    } catch (error) {
      return {
        active: [],
        checked: [],
        failed: [...failed, { chainId: KASPA_MAINNET, reason: failureReason(error) }],
      };
    }
  }
}

import { assetId, chainId, nativeAssetId, type AssetId, type ChainId } from '@defigents/core';

/**
 * Steem and Hive (ADR 0003): no official CAIP namespace, so the family name plus the first 32
 * characters of the chain id (read from `condenser_api.get_config` on 2026-11-30).
 *
 * Assets: the native coin uses SLIP-44 (STEEM 135, HIVE 3054); the dollar tokens and the power
 * (VESTS) use the chain's own asset identifier (NAI) without the `@@` prefix, which CAIP-19 does
 * not allow. Power is kept in VESTS, exact: its value in STEEM/HIVE grows by itself over time
 * (Fase 3, block 3a), so only VESTS add up with the history.
 */
export type GrapheneFamily = 'steem' | 'hive';

export interface GrapheneChain {
  readonly family: GrapheneFamily;
  readonly chainId: ChainId;
  readonly name: string;
  readonly native: AssetId;
  readonly nativeSymbol: string;
  readonly dollar: AssetId;
  readonly dollarSymbol: string;
  /** Steem/Hive Power, in VESTS. */
  readonly power: AssetId;
  readonly powerName: string;
  /** Field names that differ between the two chains. */
  readonly fields: {
    dollar: string;
    savingsDollar: string;
    vestingFund: string;
    /** Dollar tokens in existence (`current_sbd_supply`, `current_hbd_supply`). */
    dollarSupply: string;
    /** Rewards earned and not claimed yet: still the account's own (Fase 3, block 3a). */
    rewardNative: string;
    rewardDollar: string;
  };
  readonly publicNodes: readonly string[];
  readonly history: GrapheneHistoryApi;
  /**
   * Account whose dollar tokens the chain leaves out of the supply that inflation is paid on (the
   * Hive treasury; Steem still counts `steem.dao`). Checked 2026-12-02 against the growth of the
   * VESTS ratio over the previous month: Hive 3.0% measured, 3.08% with the treasury left out, 5.5%
   * with it; Steem 2.50% measured, 2.46% computed.
   */
  readonly treasury?: string;
  /** Logos of the native coin and of the dollar token (CoinGecko's CDN, read 2026-12-01). */
  readonly logos: { readonly native: string; readonly dollar: string };
}

/** How the nodes page an account's history (ADR 0017): the two chains differ since the fork. */
export interface GrapheneHistoryApi {
  /** Most operations per call the public nodes accept (Steem 100, Hive 1000; seen 2026-12-01). */
  readonly pageLimit: number;
  /** Steem reads `limit` as a span back from `start` (limit + 1 operations, limit <= start); Hive as a count. */
  readonly limitIsSpan: boolean;
  /** Hive's nodes filter by operation type; Steem's cannot, so its whole history is read. */
  readonly filtersOperations: boolean;
}

export const GRAPHENE_DECIMALS = 3;
export const VESTS_DECIMALS = 6;
/** NAI of VESTS on both chains. */
const VESTS_NAI = '000000037';

function defineChain(
  family: GrapheneFamily,
  reference: string,
  spec: Omit<GrapheneChain, 'family' | 'chainId' | 'native' | 'dollar' | 'power'> & { slip44: number },
): GrapheneChain {
  const id = chainId(family, reference);
  return {
    family,
    chainId: id,
    name: spec.name,
    native: nativeAssetId(id, spec.slip44),
    nativeSymbol: spec.nativeSymbol,
    dollar: assetId(id, 'nai', '000000013'),
    dollarSymbol: spec.dollarSymbol,
    power: assetId(id, 'nai', VESTS_NAI),
    powerName: spec.powerName,
    fields: spec.fields,
    publicNodes: spec.publicNodes,
    history: spec.history,
    logos: spec.logos,
    ...(spec.treasury === undefined ? {} : { treasury: spec.treasury }),
  };
}

export const STEEM = defineChain('steem', '00000000000000000000000000000000', {
  name: 'Steem',
  slip44: 135,
  nativeSymbol: 'STEEM',
  dollarSymbol: 'SBD',
  powerName: 'Steem Power',
  fields: {
    dollar: 'sbd_balance',
    savingsDollar: 'savings_sbd_balance',
    vestingFund: 'total_vesting_fund_steem',
    dollarSupply: 'current_sbd_supply',
    rewardNative: 'reward_steem_balance',
    rewardDollar: 'reward_sbd_balance',
  },
  publicNodes: ['https://api.steemit.com', 'https://api.justyy.com'],
  history: { pageLimit: 100, limitIsSpan: true, filtersOperations: false },
  logos: {
    native: 'https://coin-images.coingecko.com/coins/images/398/large/steem.png',
    dollar: 'https://coin-images.coingecko.com/coins/images/652/large/steem_dollars.png',
  },
});

export const HIVE = defineChain('hive', 'beeab0de000000000000000000000000', {
  name: 'Hive',
  slip44: 3054,
  nativeSymbol: 'HIVE',
  dollarSymbol: 'HBD',
  powerName: 'Hive Power',
  fields: {
    dollar: 'hbd_balance',
    savingsDollar: 'savings_hbd_balance',
    vestingFund: 'total_vesting_fund_hive',
    dollarSupply: 'current_hbd_supply',
    rewardNative: 'reward_hive_balance',
    rewardDollar: 'reward_hbd_balance',
  },
  publicNodes: ['https://api.hive.blog', 'https://api.deathwing.me'],
  history: { pageLimit: 1000, limitIsSpan: false, filtersOperations: true },
  treasury: 'hive.fund',
  logos: {
    native: 'https://coin-images.coingecko.com/coins/images/10840/large/logo_transparent_4x.png',
    dollar: 'https://coin-images.coingecko.com/coins/images/10855/large/w_q7vezk_400x400.jpg',
  },
});

export const GRAPHENE_CHAINS: readonly GrapheneChain[] = [STEEM, HIVE];

export function findGrapheneChain(chain: ChainId): GrapheneChain | undefined {
  return GRAPHENE_CHAINS.find((c) => c.chainId === chain);
}

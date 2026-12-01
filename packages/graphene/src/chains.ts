import { assetId, chainId, nativeAssetId, type AssetId, type ChainId } from '@defigents/core';

/**
 * Steem and Hive (ADR 0003): no official CAIP namespace, so the family name plus the first 32
 * characters of the chain id (read from `condenser_api.get_config` on 2026-11-30).
 *
 * Assets: the native coin uses SLIP-44 (STEEM 135, HIVE 3054); the dollar tokens use the chain's
 * own asset identifier (NAI) without the `@@` prefix, which CAIP-19 does not allow.
 * STEEM/HIVE Power is not a separate asset here: it is converted to the native coin (see
 * `toBalances`). Splitting liquid, savings and power is a position, which comes in Phase 3.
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
  /** Field names that differ between the two chains. */
  readonly fields: { dollar: string; savingsDollar: string; vestingFund: string };
  readonly publicNodes: readonly string[];
  /** Most operations per account-history call the public nodes accept (Steem: 100, seen 2026-12-01). */
  readonly historyPageLimit: number;
}

export const GRAPHENE_DECIMALS = 3;
export const VESTS_DECIMALS = 6;

function defineChain(
  family: GrapheneFamily,
  reference: string,
  spec: Omit<GrapheneChain, 'family' | 'chainId' | 'native' | 'dollar'> & { slip44: number },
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
    fields: spec.fields,
    publicNodes: spec.publicNodes,
    historyPageLimit: spec.historyPageLimit,
  };
}

export const STEEM = defineChain('steem', '00000000000000000000000000000000', {
  name: 'Steem',
  slip44: 135,
  nativeSymbol: 'STEEM',
  dollarSymbol: 'SBD',
  fields: { dollar: 'sbd_balance', savingsDollar: 'savings_sbd_balance', vestingFund: 'total_vesting_fund_steem' },
  publicNodes: ['https://api.steemit.com', 'https://api.justyy.com'],
  historyPageLimit: 100,
});

export const HIVE = defineChain('hive', 'beeab0de000000000000000000000000', {
  name: 'Hive',
  slip44: 3054,
  nativeSymbol: 'HIVE',
  dollarSymbol: 'HBD',
  fields: { dollar: 'hbd_balance', savingsDollar: 'savings_hbd_balance', vestingFund: 'total_vesting_fund_hive' },
  publicNodes: ['https://api.hive.blog', 'https://api.deathwing.me'],
  historyPageLimit: 1000,
});

export const GRAPHENE_CHAINS: readonly GrapheneChain[] = [STEEM, HIVE];

export function findGrapheneChain(chain: ChainId): GrapheneChain | undefined {
  return GRAPHENE_CHAINS.find((c) => c.chainId === chain);
}

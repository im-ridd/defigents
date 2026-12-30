import type { ActivityCoin, AssetHolding } from '@defigents/api-contract';
import { decimal, looksLikeSpam, type DecimalString } from '@defigents/core';
import type { AssetMetaRow } from './activity-repository.ts';
import { groupCoins } from './coins.ts';
import { POWER_UNITS } from './power-units.ts';

/** As many tokens as the list of transactions takes in one request (`activityQuery`). */
const MAX_TOKENS = 50;

/**
 * An asset that moved, as the portfolio would show it with nothing held: Steem/Hive Power goes with
 * its coin, under the coin's price.
 */
function toHolding(asset: AssetMetaRow, prices: ReadonlyMap<string, DecimalString>): AssetHolding {
  const unit = POWER_UNITS.get(asset.id);
  return {
    assetId: asset.id,
    chainId: asset.id.split('/')[0] ?? '',
    symbol: unit?.symbol ?? asset.symbol,
    name: asset.name,
    logoUrl: asset.logoUrl,
    spam: false,
    amount: decimal('0'),
    decimals: asset.decimals,
    priceUsd: prices.get(unit?.nativeAssetId ?? asset.id) ?? null,
    valueUsd: null,
    change24hUsd: null,
    wallets: [],
  };
}

/** The native coin, or a token not judged spam that a price provider knows: fakes stay out of the filter. */
function isReal(asset: AssetMetaRow): boolean {
  if (asset.id.includes('/slip44:')) return true;
  return asset.priced && !(asset.spam ?? looksLikeSpam(asset));
}

/** The coins of the assets that moved, the same coins as the home page (one Bitcoin, one USDC), by name. */
export function coinsMoved(
  assets: readonly AssetMetaRow[],
  prices: ReadonlyMap<string, DecimalString>,
): ActivityCoin[] {
  return groupCoins(assets.filter(isReal).map((asset) => toHolding(asset, prices)))
    .map(({ assetIds, key, name, symbol, logoUrl }) => ({
      key,
      name,
      symbol,
      logoUrl,
      assetIds: assetIds.slice(0, MAX_TOKENS),
    }))
    .toSorted((a, b) => a.name.localeCompare(b.name, 'en'));
}

import type { CoinCategory, HoldingPlace } from '@defigents/api-contract';

/** How the analytics name the kinds of coin and the places (Fase 4b). */
export const CATEGORY_LABEL: Readonly<Record<CoinCategory, string>> = {
  stablecoins: 'Dollar stablecoins',
  bitcoin: 'Bitcoin and its tokens',
  ethereum: 'Ether and its tokens',
  other: 'Other coins',
};

export const PLACE_LABEL: Readonly<Record<HoldingPlace, string>> = {
  wallets: 'Wallets',
  exchanges: 'Exchanges',
  manual: 'Manual',
};

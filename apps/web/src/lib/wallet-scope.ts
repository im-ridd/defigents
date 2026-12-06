'use client';

import { useSearchParams } from 'next/navigation';

/** The wallet shown on the home page travels in the URL (`/?wallet=<id>`): shareable and back-button friendly. */
export const WALLET_PARAM = 'wallet';

/** Pages that show the selected wallet (or all of them); elsewhere the switcher goes home. */
const SCOPED_PAGES = new Set(['/', '/activity', '/earn', '/analytics']);

export function walletHref(walletId: string | undefined, page = '/'): string {
  const path = SCOPED_PAGES.has(page) ? page : '/';
  return walletId === undefined ? path : `${path}?${new URLSearchParams({ [WALLET_PARAM]: walletId }).toString()}`;
}

/**
 * A section's link: the pages that show the picked wallet keep it, the others (Smart Money: other
 * people's wallets) open as they are. `walletHref` would send them home.
 */
export function sectionHref(walletId: string | undefined, page: string): string {
  return SCOPED_PAGES.has(page) ? walletHref(walletId, page) : page;
}

/** Selected wallet id, or undefined for "all wallets". Needs a Suspense boundary above it. */
export function useSelectedWallet(): string | undefined {
  return useSearchParams().get(WALLET_PARAM) ?? undefined;
}

/** A tab of the Earn page (`staking`, `lending`…), in the wallet's view when one is picked. */
export function earnHref(tab: string, walletId: string | undefined): string {
  const params = new URLSearchParams({ tab });
  if (walletId !== undefined) params.set(WALLET_PARAM, walletId);
  return `/earn?${params.toString()}`;
}

/** Detail page of a coin (home list), in the wallet's view when one is picked. */
export function coinHref(key: string, walletId: string | undefined): string {
  const params = new URLSearchParams({ key });
  if (walletId !== undefined) params.set(WALLET_PARAM, walletId);
  return `/coin?${params.toString()}`;
}

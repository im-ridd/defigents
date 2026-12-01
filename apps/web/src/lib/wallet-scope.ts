'use client';

import { useSearchParams } from 'next/navigation';

/** The wallet shown on the home page travels in the URL (`/?wallet=<id>`): shareable and back-button friendly. */
export const WALLET_PARAM = 'wallet';

/** Pages that show the selected wallet (or all of them); elsewhere the switcher goes home. */
const SCOPED_PAGES = new Set(['/', '/activity', '/earn']);

export function walletHref(walletId: string | undefined, page = '/'): string {
  const path = SCOPED_PAGES.has(page) ? page : '/';
  return walletId === undefined ? path : `${path}?${new URLSearchParams({ [WALLET_PARAM]: walletId }).toString()}`;
}

/** Selected wallet id, or undefined for "all wallets". Needs a Suspense boundary above it. */
export function useSelectedWallet(): string | undefined {
  return useSearchParams().get(WALLET_PARAM) ?? undefined;
}

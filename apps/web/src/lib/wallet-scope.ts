'use client';

import { useSearchParams } from 'next/navigation';

/** The wallet shown on the home page travels in the URL (`/?wallet=<id>`): shareable and back-button friendly. */
export const WALLET_PARAM = 'wallet';

export function walletHref(walletId: string | undefined): string {
  return walletId === undefined ? '/' : `/?${new URLSearchParams({ [WALLET_PARAM]: walletId }).toString()}`;
}

/** Selected wallet id, or undefined for "all wallets". Needs a Suspense boundary above it. */
export function useSelectedWallet(): string | undefined {
  return useSearchParams().get(WALLET_PARAM) ?? undefined;
}

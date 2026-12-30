'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useSyncExternalStore } from 'react';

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

/** Pages whose address says which wallet is shown (a coin's page too, though the switcher goes home from it). */
const WALLET_PAGES: ReadonlySet<string> = new Set([...SCOPED_PAGES, '/coin']);

/**
 * The wallet the header shows: on a page that shows wallets, the one in its address; on the others
 * (Smart Money, the wallets list) the one picked last, so the pick survives a visit there.
 */
export function navWallet(
  pathname: string,
  fromUrl: string | undefined,
  remembered: string | null,
): string | undefined {
  if (WALLET_PAGES.has(pathname)) return fromUrl;
  return remembered === null || remembered === '' ? undefined : remembered;
}

/** The pick of this tab, kept in its session storage (an empty string for "all wallets"). */
const REMEMBERED_KEY = 'defigents.wallet';
const listeners = new Set<() => void>();

function remember(walletId: string | undefined): void {
  const value = walletId ?? '';
  if (sessionStorage.getItem(REMEMBERED_KEY) === value) return;
  sessionStorage.setItem(REMEMBERED_KEY, value);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The wallet of the header and of the section links (see `navWallet`). Needs a Suspense boundary above it. */
export function useNavWallet(): string | undefined {
  const pathname = usePathname();
  const fromUrl = useSelectedWallet();
  const remembered = useSyncExternalStore(
    subscribe,
    () => sessionStorage.getItem(REMEMBERED_KEY),
    () => null,
  );
  const showsWallets = WALLET_PAGES.has(pathname);
  useEffect(() => {
    if (showsWallets) remember(fromUrl);
  }, [showsWallets, fromUrl]);
  return navWallet(pathname, fromUrl, remembered);
}

/** A tab of the Earn page (`positions`, `ideas`), in the wallet's view when one is picked. */
export function earnHref(tab: string, walletId: string | undefined): string {
  const params = new URLSearchParams({ tab });
  if (walletId !== undefined) params.set(WALLET_PARAM, walletId);
  return `/earn?${params.toString()}`;
}

/** In the address of the Activity: the coin to show, as its page names it. */
export const COIN_PARAM = 'coin';

/** The Activity page, on one coin only when it is given, in the wallet's view when one is picked. */
export function activityHref(walletId: string | undefined, coinKey?: string): string {
  const page = walletHref(walletId, '/activity');
  if (coinKey === undefined) return page;
  return `${page}${page.includes('?') ? '&' : '?'}${new URLSearchParams({ [COIN_PARAM]: coinKey }).toString()}`;
}

/** Detail page of a coin (home list), in the wallet's view when one is picked. */
export function coinHref(key: string, walletId: string | undefined): string {
  const params = new URLSearchParams({ key });
  if (walletId !== undefined) params.set(WALLET_PARAM, walletId);
  return `/coin?${params.toString()}`;
}

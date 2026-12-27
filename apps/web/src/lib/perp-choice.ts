'use client';

import type { AccountVenueSlug } from '@defigents/api-contract';
import { useCallback } from 'react';
import { useChoicePreference } from './preferences.ts';
import { PERP_VENUES, type AccountSlug } from './venues.ts';

/** What a managed wallet's page shows when it opens, kept on this device. */

/** The two sides of a managed wallet's page (3-10): what it holds on chain, and its perp accounts. */
export type WalletSection = 'spot' | 'perp';
export const WALLET_SECTIONS: readonly WalletSection[] = ['spot', 'perp'];
export const VENUE_KEYS: readonly AccountSlug[] = [...Object.values(PERP_VENUES).map((v) => v.slug), 'arch'];

export const useWalletSection = (): [WalletSection, (section: WalletSection) => void] =>
  useChoicePreference<WalletSection>('agents-wallet-section', WALLET_SECTIONS, 'spot');

export const usePerpVenueChoice = (): [AccountSlug, (venue: AccountSlug) => void] =>
  useChoicePreference<AccountSlug>('agents-perp-venue', VENUE_KEYS, 'hyperliquid');

/** Makes the next wallet page opened show its account on this exchange. */
export function useShowVenue(): (venue: AccountVenueSlug) => void {
  const [, setSection] = useWalletSection();
  const [, setVenue] = usePerpVenueChoice();
  return useCallback(
    (venue) => {
      setSection('perp');
      setVenue(venue);
    },
    [setSection, setVenue],
  );
}

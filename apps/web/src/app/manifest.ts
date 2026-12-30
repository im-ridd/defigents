import type { MetadataRoute } from 'next';
import { PAGE_COLOR } from '@/lib/theme.ts';

/**
 * Web app manifest: makes DeFiGents installable on phone and desktop (block 1c). No service worker
 * is needed for installation; offline support is not a goal (data is always live).
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'DeFiGents',
    short_name: 'DeFiGents',
    description: 'Self-hosted crypto, airdrop and DeFi portfolio',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: PAGE_COLOR,
    theme_color: PAGE_COLOR,
    lang: 'en',
    // Made from apps/web/brand/logo-source.jpg. A new logo or crop goes in a new folder (v4…): installed
    // apps notice the changed addresses and fetch the icon again.
    icons: [
      { src: '/icons/v3/192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/v3/512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      // More room around the D: Android crops maskable icons to a circle or a squircle.
      { src: '/icons/v3/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

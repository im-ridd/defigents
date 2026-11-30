import type { MetadataRoute } from 'next';

/**
 * Web app manifest: makes DeFiGents installable on phone and desktop (block 1c). No service worker
 * is needed for installation; offline support is not a goal (data is always live).
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'DeFiGents',
    short_name: 'DeFiGents',
    description: 'Portfolio crypto, airdrop e DeFi self-hosted',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#09090b',
    theme_color: '#09090b',
    lang: 'it',
    icons: [
      { src: '/pwa-icons/192', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/pwa-icons/512', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/pwa-icons/512', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

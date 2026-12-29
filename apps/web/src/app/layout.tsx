import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import type { JSX, ReactNode } from 'react';
import { PAGE_COLOR } from '@/lib/theme.ts';
import './globals.css';

/** Geist (SIL Open Font License, `fonts/OFL.txt`), from the npm package `geist` 1.10.0; served by us, no call to others. */
const geist = localFont({ src: './fonts/geist.woff2', weight: '100 900', variable: '--font-geist', display: 'swap' });

export const metadata: Metadata = {
  title: 'DeFiGents',
  description: 'Self-hosted crypto, airdrop and DeFi portfolio',
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: 'DeFiGents', statusBarStyle: 'black-translucent' },
};

export const viewport: Viewport = {
  themeColor: PAGE_COLOR,
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  return (
    <html lang="en" className={geist.variable}>
      <body>{children}</body>
    </html>
  );
}

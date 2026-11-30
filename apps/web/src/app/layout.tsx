import type { Metadata, Viewport } from 'next';
import type { JSX, ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'DeFiGents',
  description: 'Portfolio crypto, airdrop e DeFi self-hosted',
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: 'DeFiGents', statusBarStyle: 'black-translucent' },
};

export const viewport: Viewport = {
  themeColor: '#09090b',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  return (
    <html lang="it">
      <body>{children}</body>
    </html>
  );
}

import type { Metadata } from 'next';
import type { JSX, ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'DeFiGents',
  description: 'Portfolio crypto, airdrop e DeFi self-hosted',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  return (
    <html lang="it">
      <body>{children}</body>
    </html>
  );
}

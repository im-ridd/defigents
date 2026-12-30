'use client';

import type { PortfolioResponse } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { SplitBar, type SplitPart } from '@/components/split-bar.tsx';
import { Section, TextButton, Toggle } from '@/components/ui.tsx';
import { sharesOf, type Holding, type Share } from '@/lib/portfolio-shares.ts';
import { usePageState } from '@/lib/preferences.ts';
import { walletHref } from '@/lib/wallet-scope.ts';

/** One colour fading from the largest down: the order of the list says which is which. */
const SHADES = ['bg-accent', 'bg-accent/75', 'bg-accent/55', 'bg-accent/40', 'bg-accent/28'] as const;
/** The others together. */
const REST_SHADE = 'bg-edge';

type By = 'wallets' | 'networks';
const BY: readonly { value: By; label: string }[] = [
  { value: 'wallets', label: 'Wallets' },
  { value: 'networks', label: 'Networks' },
];

const painted = (share: Share, index: number): SplitPart => ({ ...share, fill: SHADES[index] ?? REST_SHADE });

function Breakdown({
  label,
  holdings,
  what,
}: Readonly<{ label: string; holdings: readonly Holding[]; what: By }>): JSX.Element {
  const [all, setAll] = usePageState(`${what}-all`, false);
  const { rows, largest, rest } = sharesOf(holdings, SHADES.length);
  const parts = [...largest.map(painted), ...(rest ? [{ ...rest, fill: REST_SHADE }] : [])];
  return (
    <>
      <SplitBar label={label} parts={parts} listed={all ? rows.map(painted) : parts} />
      {rest ? (
        <TextButton
          className="mt-2"
          onClick={() => {
            setAll(!all);
          }}
        >
          {all ? 'Show fewer' : `Show all ${String(rows.length)} ${what}`}
        </TextButton>
      ) : null}
    </>
  );
}

/** Where the value is: by wallet or by network; for one wallet, by network only. */
export function WhereItIs({
  portfolio,
  oneWallet,
}: Readonly<{ portfolio: PortfolioResponse; oneWallet: boolean }>): JSX.Element {
  const [chosen, setChosen] = usePageState<By>('where-it-is', 'wallets');
  const by = oneWallet ? 'networks' : chosen;
  const title = oneWallet ? 'Networks' : 'Where it is';
  const holdings: Holding[] =
    by === 'networks'
      ? portfolio.byChain.map((c) => ({ key: c.chainId, label: c.name, valueUsd: c.valueUsd }))
      : portfolio.byWallet.map((w) => ({
          key: w.walletId,
          label: w.label,
          valueUsd: w.valueUsd,
          href: walletHref(w.walletId),
        }));
  return (
    <Section
      title={title}
      actions={oneWallet ? null : <Toggle label={title} options={BY} value={by} onChange={setChosen} />}
    >
      <Breakdown key={by} label={title} holdings={holdings} what={by} />
      {by === 'wallets' ? (
        <Link href="/wallets" className="mt-3 block text-sm text-sub hover:text-ink">
          Manage wallets
        </Link>
      ) : null}
    </Section>
  );
}

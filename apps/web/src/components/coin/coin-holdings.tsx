'use client';

import type { AssetHolding, CoinHolding, PortfolioResponse } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { TokenLogo } from '@/components/token-logo.tsx';
import { Section, ShowMore } from '@/components/ui.tsx';
import { firstOf } from '@/lib/earn-view.ts';
import { formatAmount, plural } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { usePageState } from '@/lib/preferences.ts';
import { walletHref } from '@/lib/wallet-scope.ts';

/** One token of the coin on one network, and the wallets holding it. */
function Holding({
  asset,
  network,
  labels,
}: Readonly<{ asset: AssetHolding; network: string; labels: ReadonlyMap<string, string> }>): JSX.Element {
  const money = useMoney();
  return (
    <li className="border-t border-line py-3 first:border-t-0">
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <TokenLogo url={asset.logoUrl} symbol={asset.symbol} load={!asset.spam} />
          <div className="min-w-0">
            <p className="truncate font-medium text-ink">
              {asset.symbol ?? '?'} <span className="font-normal text-mute">on {network}</span>
            </p>
            {asset.name ? <p className="truncate text-xs text-mute">{asset.name}</p> : null}
          </div>
        </div>
        <div className="text-right">
          <p className="text-sm font-medium tabular-nums text-ink">{money.format(asset.valueUsd)}</p>
          <p className="text-xs tabular-nums text-mute">
            {formatAmount(asset.amount)} {asset.symbol ?? ''}
          </p>
        </div>
      </div>
      {asset.wallets.length > 0 ? (
        <ul className="mt-2 space-y-1 pl-11 text-xs">
          {asset.wallets.map((w) => (
            <li key={w.walletId} className="flex justify-between gap-4">
              <Link href={walletHref(w.walletId)} className="min-w-0 truncate text-sub hover:text-ink">
                {labels.get(w.walletId) ?? 'Wallet'}
              </Link>
              <span className="shrink-0 tabular-nums text-sub">
                {formatAmount(w.amount)} · {money.format(w.valueUsd)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** Holdings listed before "Show more": the largest ones. */
const SHOWN_HOLDINGS = 3;

/** Every token of the coin the wallets hold, on each network, the largest first. */
export function CoinHoldings({ coin, data }: Readonly<{ coin: CoinHolding; data: PortfolioResponse }>): JSX.Element {
  const [all, setAll] = usePageState('coin-holdings-all', false);
  const networks = new Map(data.byChain.map((c) => [c.chainId, c.name]));
  const labels = new Map(data.byWallet.map((w) => [w.walletId, w.label]));
  // The API sends the holdings largest first.
  const members = data.assets.filter((a) => coin.assetIds.includes(a.assetId));
  const { shown, hidden } = firstOf(members, SHOWN_HOLDINGS, all);
  const chains = new Set(members.map((m) => m.chainId)).size;
  return (
    <Section title="Where you hold it" hint={`${plural(members.length, 'token')} on ${plural(chains, 'network')}`}>
      <ul>
        {shown.map((asset) => (
          <Holding
            key={asset.assetId}
            asset={asset}
            network={networks.get(asset.chainId) ?? asset.chainId}
            labels={labels}
          />
        ))}
      </ul>
      <ShowMore
        hidden={hidden}
        open={all}
        onToggle={() => {
          setAll(!all);
        }}
      />
    </Section>
  );
}

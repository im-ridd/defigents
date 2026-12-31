'use client';

import type { MarketCoinView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { crowdLongShare, crowdVerdict } from '@/lib/market.ts';
import { InfoButton } from '../sheet.tsx';
import { ShareBar } from '../smart-money/figures.tsx';
import { TokenLogo } from '../token-logo.tsx';
import { Section } from '../ui.tsx';

function CrowdRow({ coin, onOpen }: Readonly<{ coin: MarketCoinView; onOpen: () => void }>): JSX.Element {
  const verdict = crowdVerdict(coin);
  const smart = coin.smartMoney;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="grid w-full grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 py-3 text-left"
      >
        <TokenLogo url={coin.logoUrl} symbol={coin.coin} />
        <div className="min-w-0 space-y-2">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-ink">
            {coin.coin}
            {verdict?.tone === 'warn' ? (
              <span className="rounded-full bg-warn/10 px-2 py-0.5 text-xs font-medium text-warn">{verdict.text}</span>
            ) : null}
          </p>
          <ul className="space-y-1.5">
            <ShareBar
              label={smart ? `Best traders (${String(smart.longs + smart.shorts)})` : 'Best traders'}
              share={smart?.longShare ?? null}
            />
            <ShareBar label="Crowd" share={crowdLongShare(coin)} />
          </ul>
        </div>
      </button>
    </li>
  );
}

/** The best traders next to the crowd on the majors, flagged in amber where they sit on opposite sides. */
export function Crowd({
  coins,
  onCoin,
}: Readonly<{ coins: readonly MarketCoinView[]; onCoin: (coin: string) => void }>): JSX.Element | null {
  const majors = coins.filter((c) => c.crowd !== null);
  if (majors.length === 0) return null;
  return (
    <Section
      title="Best traders vs the crowd"
      hint="Share of traders long on the majors"
      actions={
        <InfoButton title="Best traders vs the crowd">
          <p>
            <span className="text-ink">Best traders</span>: the best analysed traders on Hyperliquid holding the coin,
            in brackets how many. <span className="text-ink">Crowd</span>: Binance&apos;s top traders, or every Binance
            or Bybit account when that is missing.
          </p>
          <p>
            <span className="text-gain">Green is long</span>, <span className="text-loss">red is short</span>. When most
            of the crowd sits on one side, a sharp move the other way gets more likely; when the best traders sit on the
            other side, the coin gets an <span className="text-warn">amber</span> tag.
          </p>
          <p>Tap a coin for the crowd on each venue, funding and who holds it.</p>
        </InfoButton>
      }
    >
      <ul className="divide-y divide-line">
        {majors.map((coin) => (
          <CrowdRow
            key={coin.asset}
            coin={coin}
            onOpen={() => {
              onCoin(coin.coin);
            }}
          />
        ))}
      </ul>
    </Section>
  );
}

'use client';

import type { MarketCoinView } from '@defigents/api-contract';
import type { JSX } from 'react';
import type { CoinItem } from '@/lib/coins.ts';
import { crowdVerdict } from '@/lib/market.ts';
import { useMoney } from '@/lib/money.tsx';
import { signed, tone } from '@/lib/pnl.ts';
import { sidesText } from '@/lib/smart-money.ts';
import { Sheet, SheetSection } from '../sheet.tsx';
import { TokenLogo } from '../token-logo.tsx';
import { cn } from '../ui.tsx';
import { Change, ShareBar, SignalLine } from './figures.tsx';
import { CoinTraders } from './holders.tsx';

/** Price, change and size of the market on Hyperliquid. */
function MarketFacts({ coin }: Readonly<{ coin: MarketCoinView }>): JSX.Element {
  const money = useMoney();
  return (
    <div className="grid grid-cols-2 gap-3 text-sm">
      <div>
        <p className="text-2xl font-semibold tabular-nums">{money.format(coin.price, 'fine')}</p>
        <p className="text-xs text-zinc-400">
          <Change value={coin.change24h} /> in 24h
        </p>
      </div>
      <dl className="space-y-1 text-right text-xs text-zinc-400 tabular-nums">
        <div>
          <dt className="inline">Volume </dt>
          <dd className="inline text-zinc-200">{money.format(coin.volume24hUsd, 'compact')}</dd>
        </div>
        <div>
          <dt className="inline">Open interest </dt>
          <dd className="inline text-zinc-200">{money.format(coin.openInterestUsd, 'compact')}</dd>{' '}
          <Change value={coin.openInterestChange24h} />
        </div>
      </dl>
    </div>
  );
}

/** The best traders next to the crowd on the largest venues, with the verdict when they differ. */
function Sides({ coin }: Readonly<{ coin: MarketCoinView }>): JSX.Element | null {
  const smart = coin.smartMoney;
  if (!smart && !coin.crowd) return null;
  const verdict = crowdVerdict(coin);
  return (
    <SheetSection title="Who is long">
      {verdict ? (
        <p className={cn('text-sm', verdict.tone === 'warn' ? 'text-amber-300' : 'text-zinc-300')}>{verdict.text}</p>
      ) : null}
      <ul className="space-y-2">
        <ShareBar
          label={smart ? `Best traders (${String(smart.longs + smart.shorts)})` : 'Best traders'}
          share={smart?.longShare ?? null}
        />
        <ShareBar label="Binance top traders" share={coin.crowd?.topTraders ?? null} />
        <ShareBar label="Binance accounts" share={coin.crowd?.binanceAccounts ?? null} />
        <ShareBar label="Bybit accounts" share={coin.crowd?.bybitAccounts ?? null} />
      </ul>
    </SheetSection>
  );
}

const VENUES = [
  ['Hyperliquid', 'hyperliquid'],
  ['Binance', 'binance'],
  ['Bybit', 'bybit'],
] as const;

/** Funding a year on each venue that lists the coin: what longs pay shorts (negative: the reverse). */
function Funding({ funding }: Readonly<{ funding: MarketCoinView['funding'] }>): JSX.Element {
  return (
    <SheetSection title="Funding a year">
      <div className="grid grid-cols-3 gap-2">
        {VENUES.map(([name, key]) => (
          <div key={key} className="rounded-xl border border-zinc-800 px-3 py-2">
            <p className="text-xs text-zinc-500">{name}</p>
            <p className="text-sm font-medium tabular-nums">
              {funding[key] === null ? <span className="text-zinc-600">—</span> : <Change value={funding[key]} />}
            </p>
          </div>
        ))}
      </div>
      <p className="text-xs text-zinc-500">Positive: longs pay shorts. Very high means a crowded long side.</p>
    </SheetSection>
  );
}

/** What the followed wallets hold of the coin and how the best traders' bet moved. */
function Exposure({ item }: Readonly<{ item: CoinItem }>): JSX.Element | null {
  const money = useMoney();
  const top = item.positioning?.top;
  const followed = item.positioning?.followed;
  if (!top && !followed) return null;
  const change = (label: string, usd: string | null): JSX.Element | null => {
    if (usd === null) return null;
    const value = money.convert(usd);
    return (
      <span>
        {label} <span className={tone(value)}>{signed(value, money, 'compact')}</span>
      </span>
    );
  };
  return (
    <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-400 tabular-nums">
      {top ? (
        <>
          <span>Best traders: {sidesText(top)}</span>
          {change('net 24h', top.change24h)}
          {change('7d', top.change7d)}
        </>
      ) : null}
      {followed ? (
        <span>
          You follow: {sidesText(followed)} ({signed(money.convert(followed.netUsd), money, 'compact')})
        </span>
      ) : null}
    </p>
  );
}

/**
 * Everything about one coin (SM-2e), in a panel over the list: price and size, the signals on it,
 * who is long, funding on each venue, and who holds it, with the Follow button.
 */
export function CoinSheet({
  item,
  tenantId,
  canEdit,
  onFollowed,
  onClose,
}: Readonly<{
  item: CoinItem | null;
  tenantId: string;
  canEdit: boolean;
  onFollowed: () => Promise<void>;
  onClose: () => void;
}>): JSX.Element {
  return (
    <Sheet
      open={item !== null}
      onClose={onClose}
      title={
        item ? (
          <>
            <TokenLogo url={item.logoUrl} symbol={item.coin} />
            <span className="truncate">{item.coin}</span>
          </>
        ) : null
      }
    >
      {item ? (
        <>
          {item.market ? <MarketFacts coin={item.market} /> : null}
          {item.signals.length > 0 ? (
            <SheetSection title="Signals now">
              <ul className="divide-y divide-zinc-800">
                {item.signals.map((signal) => (
                  <SignalLine key={signal.kind} signal={signal} />
                ))}
              </ul>
            </SheetSection>
          ) : null}
          {item.market ? <Sides coin={item.market} /> : null}
          {item.market ? <Funding funding={item.market.funding} /> : null}
          <SheetSection title="Who holds it">
            <Exposure item={item} />
            <CoinTraders tenantId={tenantId} symbol={item.coin} canEdit={canEdit} onFollowed={onFollowed} />
          </SheetSection>
        </>
      ) : null}
    </Sheet>
  );
}

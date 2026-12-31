'use client';

import type { CoinLiquidationsView, MarketCoinView, OpenInterestTotalView } from '@defigents/api-contract';
import type { JSX } from 'react';
import type { CoinItem } from '@/lib/coins.ts';
import { crowdVerdict, fundingGap, openInterestPart, venueName } from '@/lib/market.ts';
import { useMoney } from '@/lib/money.tsx';
import { percentFormat, signed, tone } from '@/lib/pnl.ts';
import { fractionPercent, sidesText } from '@/lib/smart-money.ts';
import { Sheet, SheetSection } from '../sheet.tsx';
import { TokenLogo } from '../token-logo.tsx';
import { cn, Stat } from '../ui.tsx';
import { Change, LiquidationSplit, ShareBar, SignalLine } from './figures.tsx';
import { CoinTraders } from './holders.tsx';

/** Price, change and size of the market on Hyperliquid. */
function MarketFacts({ coin }: Readonly<{ coin: MarketCoinView }>): JSX.Element {
  const money = useMoney();
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
      <div>
        <p className="text-3xl font-semibold tracking-tight tabular-nums">{money.format(coin.price, 'fine')}</p>
        <p className="mt-1 text-sm text-sub">
          <Change value={coin.change24h} /> in 24h
        </p>
      </div>
      <div className="flex gap-8">
        <Stat bare compact label="Volume, 24h" value={money.format(coin.volume24hUsd, 'compact')} hint="Hyperliquid" />
        <Stat
          bare
          compact
          label="Open interest"
          value={money.format(coin.openInterestUsd, 'compact')}
          hint={
            <>
              Hyperliquid <Change value={coin.openInterestChange24h} />
            </>
          }
        />
      </div>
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
        <p className={cn('text-sm', verdict.tone === 'warn' ? 'text-warn' : 'text-sub')}>{verdict.text}</p>
      ) : null}
      <ul className="space-y-2">
        <ShareBar
          label={smart ? `Best traders (${String(smart.longs + smart.shorts)})` : 'Best traders'}
          share={smart?.longShare ?? null}
        />
        <ShareBar label="Binance top traders" share={coin.crowd?.topTraders ?? null} />
        <ShareBar label="Binance accounts" share={coin.crowd?.binanceAccounts ?? null} />
        <ShareBar label="Bybit accounts" share={coin.crowd?.bybitAccounts ?? null} />
        <ShareBar label="OKX accounts" share={coin.crowd?.okxAccounts ?? null} />
      </ul>
    </SheetSection>
  );
}

/**
 * Funding a year on each venue that lists the coin, the highest first: what longs pay shorts
 * (negative: the reverse), and the widest gap between two venues.
 */
function Funding({ funding }: Readonly<{ funding: MarketCoinView['funding'] }>): JSX.Element | null {
  if (funding.length === 0) return null;
  const gap = fundingGap(funding);
  return (
    <SheetSection title="Funding a year">
      <ul className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
        {funding.map((f) => (
          <li key={f.venue} className="flex justify-between gap-2 tabular-nums">
            <span className="text-sub">{venueName(f.venue)}</span>
            <span className="text-ink">{fractionPercent(f.yearly)}</span>
          </li>
        ))}
      </ul>
      {gap ? (
        <p className="text-xs text-sub">
          Widest gap <span className="text-ink tabular-nums">{percentFormat(1).format(gap.yearly * 100)}%</span> a year:
          short on {venueName(gap.high)}, long on {venueName(gap.low)}.
        </p>
      ) : null}
      <p className="text-xs text-mute">Positive: longs pay shorts. Very high means a crowded long side.</p>
    </SheetSection>
  );
}

/** Open interest over the venues read, each venue's part of it. */
function OpenInterest({ total }: Readonly<{ total: OpenInterestTotalView }>): JSX.Element {
  const money = useMoney();
  return (
    <SheetSection title="Open interest">
      <p className="text-sm">
        <span className="font-medium tabular-nums">{money.format(total.usd, 'compact')}</span>{' '}
        <span className="text-xs text-mute">
          on {total.venues.length} {total.venues.length === 1 ? 'venue' : 'venues'}
        </span>
      </p>
      <ul className="space-y-1.5">
        {total.venues.map((v) => {
          const part = openInterestPart(v.usd, total.usd);
          return (
            <li key={v.venue} className="grid grid-cols-[6rem_minmax(0,1fr)_4.5rem] items-center gap-2 text-xs">
              <span className="truncate text-sub">{venueName(v.venue)}</span>
              <div className="h-1.5 overflow-hidden rounded-full bg-strong" aria-hidden="true">
                <div className="h-1.5 bg-accent/70" style={{ width: `${String(part)}%` }} />
              </div>
              <span className="text-right text-sub tabular-nums">{money.format(v.usd, 'compact')}</span>
            </li>
          );
        })}
      </ul>
    </SheetSection>
  );
}

/** Longs and shorts liquidated in the last day, on each venue. */
function Liquidations({ liquidations }: Readonly<{ liquidations: CoinLiquidationsView }>): JSX.Element {
  const money = useMoney();
  const format = (usd: string): string => money.format(usd, 'compact');
  return (
    <SheetSection title="Liquidated in 24h">
      <p className="text-xs text-mute">
        <span className="text-loss">Longs</span> · <span className="text-gain">shorts</span>, on Binance, Bybit and OKX
      </p>
      <ul className="space-y-2">
        <LiquidationSplit label="All" longUsd={liquidations.longUsd} shortUsd={liquidations.shortUsd} format={format} />
        {liquidations.venues.map((v) => (
          <LiquidationSplit
            key={v.venue}
            label={venueName(v.venue)}
            longUsd={v.longUsd}
            shortUsd={v.shortUsd}
            format={format}
          />
        ))}
      </ul>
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
    <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-sub tabular-nums">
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

/** What there is on a coin; on a computer the market beside the people. */
function CoinDetails({
  item,
  tenantId,
  canEdit,
  onFollowed,
}: Readonly<{
  item: CoinItem;
  tenantId: string;
  canEdit: boolean;
  onFollowed: () => Promise<void>;
}>): JSX.Element {
  const { market, signals } = item;
  const holders = (
    <SheetSection title="Who holds it">
      <Exposure item={item} />
      <CoinTraders tenantId={tenantId} symbol={item.coin} canEdit={canEdit} onFollowed={onFollowed} />
    </SheetSection>
  );
  return (
    <div className="space-y-6">
      {market ? <MarketFacts coin={market} /> : null}
      {signals.length > 0 ? (
        <SheetSection title="Signals now">
          <ul className="divide-y divide-line">
            {signals.map((signal) => (
              <SignalLine key={signal.kind} signal={signal} />
            ))}
          </ul>
        </SheetSection>
      ) : null}
      {market ? (
        <div className="grid gap-x-10 gap-y-6 lg:grid-cols-2">
          <div className="min-w-0 space-y-6">
            <Sides coin={market} />
            {market.liquidations24h ? <Liquidations liquidations={market.liquidations24h} /> : null}
          </div>
          <div className="min-w-0 space-y-6">
            <Funding funding={market.funding} />
            {market.openInterestTotal ? <OpenInterest total={market.openInterestTotal} /> : null}
          </div>
        </div>
      ) : null}
      {holders}
    </div>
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
      wide={item?.market !== null}
      title={
        item ? (
          <>
            <TokenLogo url={item.logoUrl} symbol={item.coin} />
            <span className="truncate">{item.coin}</span>
          </>
        ) : null
      }
    >
      {item ? <CoinDetails item={item} tenantId={tenantId} canEdit={canEdit} onFollowed={onFollowed} /> : null}
    </Sheet>
  );
}

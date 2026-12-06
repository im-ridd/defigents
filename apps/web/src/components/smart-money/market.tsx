'use client';

import type { FedView, MarketCoinView, MarketResponse } from '@defigents/api-contract';
import { useCallback, useState, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { formatAgo, formatDate } from '@/lib/format.ts';
import { averageText, crowdVerdict, fearGreedLabel, fearGreedTone, REGIME_WORDS, sharePercent } from '@/lib/market.ts';
import { useMoney } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { tone } from '@/lib/pnl.ts';
import { fractionPercent, plainPercent } from '@/lib/smart-money.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { TokenLogo } from '../token-logo.tsx';
import { Today, TrackRecord } from './market-signals.tsx';
import { Alert, Card, cn, ShowMore, Stat } from '../ui.tsx';

/** Perps shown before "Show more". */
const FIRST_COINS = 12;

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** A signed fraction coloured by its sign ("+4.2%" green). */
function Change({ value, places = 1 }: Readonly<{ value: string | null; places?: number }>): JSX.Element | null {
  if (value === null) return null;
  return <span className={tone(Number(value))}>{fractionPercent(value, places)}</span>;
}

function Trends({ regimes }: Readonly<{ regimes: MarketResponse['regimes'] }>): JSX.Element[] {
  return regimes.map((r) => (
    <Stat
      key={r.coin}
      label={`${r.coin} trend`}
      value={<span className={REGIME_WORDS[r.regime].tone}>{REGIME_WORDS[r.regime].label}</span>}
      hint={
        <>
          <Change value={r.return30d} /> in 30 days · {averageText(r.sma200Distance)}
        </>
      }
    />
  ));
}

function FearGreed({ fear }: Readonly<{ fear: NonNullable<MarketResponse['fearGreed']> }>): JSX.Element {
  const before = [
    fear.weekAgo === null ? null : `a week ago ${fear.weekAgo}`,
    fear.monthAgo === null ? null : `a month ago ${fear.monthAgo}`,
  ].filter(Boolean);
  return (
    <Stat
      label="Fear & Greed"
      value={
        <span className={fearGreedTone(fear.value)}>
          {fear.value} <span className="text-base font-medium">{fearGreedLabel(fear.value)}</span>
        </span>
      }
      hint={before.join(' · ') || 'Sentiment of the crypto market, 0 to 100'}
    />
  );
}

function Stablecoins({ stable }: Readonly<{ stable: NonNullable<MarketResponse['stablecoins']> }>): JSX.Element {
  const money = useMoney();
  return (
    <Stat
      label="Stablecoins"
      value={money.format(stable.valueUsd, 'compact')}
      hint={
        <>
          {stable.change7d === null ? null : (
            <>
              <Change value={stable.change7d} places={2} /> in 7 days ·{' '}
            </>
          )}
          {stable.change30d === null ? (
            'Money ready to buy'
          ) : (
            <>
              <Change value={stable.change30d} places={2} /> in 30 days
            </>
          )}
        </>
      }
    />
  );
}

function Volatility({ volatility }: Readonly<{ volatility: MarketResponse['volatility'] }>): JSX.Element | null {
  const [first, ...others] = volatility;
  if (first === undefined) return null;
  const parts = [
    first.dayAgo === null ? null : `${whole.format(Number(first.dayAgo))}% a day ago`,
    ...others.map((v) => `${v.coin} ${whole.format(Number(v.value))}%`),
  ].filter(Boolean);
  return (
    <Stat
      label={`${first.coin} volatility`}
      value={`${whole.format(Number(first.value))}%`}
      hint={parts.join(' · ') || 'Expected by the options market, yearly'}
    />
  );
}

function FedOdds({ fed }: Readonly<{ fed: FedView }>): JSX.Element {
  const shown = fed.outcomes.filter((o) => Number(o.probability) >= 0.01).slice(0, 3);
  return (
    <div className="mt-4 rounded-xl border border-zinc-800 p-3">
      <p className="text-xs font-medium tracking-wide text-zinc-400 uppercase">
        Fed decision · {formatDate(`${fed.meeting}T12:00:00Z`)}
      </p>
      <ul className="mt-2 space-y-1.5">
        {shown.map((o) => (
          <li key={o.outcome} className="grid grid-cols-[minmax(0,1fr)_3rem] items-center gap-3 text-sm">
            <div className="min-w-0">
              <p className="truncate text-zinc-100">{o.outcome}</p>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-zinc-800" aria-hidden="true">
                <div className="h-1.5 bg-sky-400/70" style={{ width: `${String(sharePercent(o.probability))}%` }} />
              </div>
            </div>
            <span className="text-right text-zinc-300 tabular-nums">{plainPercent(o.probability)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-zinc-500">Odds on Polymarket. Higher rates usually weigh on crypto.</p>
    </div>
  );
}

function Overview({ data }: Readonly<{ data: MarketResponse }>): JSX.Element {
  return (
    <Card
      title="The market today"
      description={data.updatedAt ? `Updated ${formatAgo(data.updatedAt)}` : 'Read every hour from public sources'}
    >
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Trends regimes={data.regimes} />
        {data.fearGreed ? <FearGreed fear={data.fearGreed} /> : null}
        {data.stablecoins ? <Stablecoins stable={data.stablecoins} /> : null}
        <Volatility volatility={data.volatility} />
      </div>
      {data.fed ? <FedOdds fed={data.fed} /> : null}
    </Card>
  );
}

/** One group's share of accounts long, as a bar. */
function ShareBar({ label, share }: Readonly<{ label: string; share: string | null }>): JSX.Element | null {
  if (share === null) return null;
  return (
    <li className="grid grid-cols-[8.5rem_minmax(0,1fr)_3rem] items-center gap-2 text-xs sm:grid-cols-[11rem_minmax(0,1fr)_3rem]">
      <span className="truncate text-zinc-400">{label}</span>
      <div className="flex h-1.5 overflow-hidden rounded-full bg-red-400/70" aria-hidden="true">
        <div className="h-1.5 bg-emerald-400/70" style={{ width: `${String(sharePercent(share))}%` }} />
      </div>
      <span className="text-right text-zinc-300 tabular-nums">{plainPercent(share)}</span>
    </li>
  );
}

function FundingLine({ funding }: Readonly<{ funding: MarketCoinView['funding'] }>): JSX.Element {
  const venues = [
    ['Hyperliquid', funding.hyperliquid],
    ['Binance', funding.binance],
    ['Bybit', funding.bybit],
  ] as const;
  return (
    <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-400">
      <span>Funding a year:</span>
      {venues.map(([name, value]) =>
        value === null ? null : (
          <span key={name}>
            {name} <Change value={value} />
          </span>
        ),
      )}
    </p>
  );
}

function CoinHead({ coin }: Readonly<{ coin: MarketCoinView }>): JSX.Element {
  const money = useMoney();
  return (
    <div className="flex items-center gap-3">
      <TokenLogo url={coin.logoUrl} symbol={coin.coin} />
      <p className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-100">{coin.coin}</p>
      <p className="text-right text-sm text-zinc-100 tabular-nums">
        {money.format(coin.price, 'fine')} <Change value={coin.change24h} />
      </p>
    </div>
  );
}

function CrowdRow({ coin }: Readonly<{ coin: MarketCoinView }>): JSX.Element {
  const verdict = crowdVerdict(coin);
  const smart = coin.smartMoney;
  return (
    <li className="space-y-2.5 py-4">
      <CoinHead coin={coin} />
      {verdict ? (
        <p className={cn('text-sm', verdict.tone === 'warn' ? 'text-amber-300' : 'text-zinc-300')}>{verdict.text}</p>
      ) : null}
      <ul className="space-y-1.5">
        <ShareBar
          label={smart ? `Best traders (${String(smart.longs + smart.shorts)})` : 'Best traders'}
          share={smart?.longShare ?? null}
        />
        <ShareBar label="Binance top traders" share={coin.crowd?.topTraders ?? null} />
        <ShareBar label="Binance accounts" share={coin.crowd?.binanceAccounts ?? null} />
        <ShareBar label="Bybit accounts" share={coin.crowd?.bybitAccounts ?? null} />
      </ul>
      <FundingLine funding={coin.funding} />
    </li>
  );
}

/** The majors: the best traders' side next to the crowd's on the largest venues. */
function Crowd({ coins }: Readonly<{ coins: readonly MarketCoinView[] }>): JSX.Element | null {
  const majors = coins.filter((c) => c.crowd !== null);
  if (majors.length === 0) return null;
  return (
    <Card
      title="Best traders vs the crowd"
      description="Share of traders long on each coin: the best analysed traders on Hyperliquid, and everyone else on Binance and Bybit."
    >
      <ul className="divide-y divide-zinc-800">
        {majors.map((coin) => (
          <CrowdRow key={coin.asset} coin={coin} />
        ))}
      </ul>
      <p className="mt-3 text-xs text-zinc-500">
        Green is long, red is short. When most of the crowd sits on one side, a sharp move the other way gets more
        likely. Funding is what longs pay shorts in a year: high means crowded longs.
      </p>
    </Card>
  );
}

function PerpRow({ coin }: Readonly<{ coin: MarketCoinView }>): JSX.Element {
  const money = useMoney();
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 py-2.5">
      <TokenLogo url={coin.logoUrl} symbol={coin.coin} />
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-zinc-100">{coin.coin}</p>
        <p className="truncate text-xs text-zinc-400 tabular-nums">
          OI {money.format(coin.openInterestUsd, 'compact')} <Change value={coin.openInterestChange24h} /> · Vol{' '}
          {money.format(coin.volume24hUsd, 'compact')}
        </p>
      </div>
      <div className="text-right tabular-nums">
        <p className="text-sm text-zinc-100">
          {money.format(coin.price, 'fine')} <Change value={coin.change24h} />
        </p>
        <p className="text-xs text-zinc-400">
          Funding <Change value={coin.funding.hyperliquid} />
        </p>
      </div>
    </li>
  );
}

/** The most traded perps on Hyperliquid: price, open interest, volume and funding. */
function Perps({ coins }: Readonly<{ coins: readonly MarketCoinView[] }>): JSX.Element | null {
  const [all, setAll] = useState(false);
  if (coins.length === 0) return null;
  const shown = all ? coins : coins.slice(0, FIRST_COINS);
  return (
    <Card
      title="Most traded perps"
      description="On Hyperliquid, the last 24 hours. Funding a year, open interest (OI) and its change in a day."
    >
      <ul className="divide-y divide-zinc-800">
        {shown.map((coin) => (
          <PerpRow key={coin.asset} coin={coin} />
        ))}
      </ul>
      <ShowMore
        hidden={coins.length - shown.length}
        open={all}
        onToggle={() => {
          setAll(!all);
        }}
        what="perps"
      />
    </Card>
  );
}

/**
 * Market (ADR 0034, SM-2c): the trend, the mood, the money waiting, the expected swings and the
 * Fed's odds; then the best traders next to the crowd on the majors, and the most traded perps.
 */
export function Market({ tenantId }: Readonly<{ tenantId: string }>): JSX.Element {
  const load = useCallback(() => api.market(tenantId), [tenantId]);
  const data = useApiData(load, cacheKey('smart-market', tenantId));
  if (data.error !== undefined) return <Alert tone="error">{errorMessage(data.error)}</Alert>;
  if (!data.data) return <p className="text-sm text-zinc-500">Loading…</p>;
  if (data.data.updatedAt === null) {
    return (
      <Card>
        <p className="text-sm text-zinc-400">The market is read every hour: it shows up after the first reading.</p>
      </Card>
    );
  }
  return (
    <div className="space-y-4">
      <Today data={data.data} />
      <Overview data={data.data} />
      <Crowd coins={data.data.coins} />
      <Perps coins={data.data.coins} />
      <TrackRecord record={data.data.trackRecord} />
    </div>
  );
}

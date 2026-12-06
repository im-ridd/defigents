'use client';

import type { MarketCoinView, MarketResponse } from '@defigents/api-contract';
import { useCallback, useState, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { coinItems } from '@/lib/coins.ts';
import { crowdLongShare, crowdVerdict } from '@/lib/market.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { InfoButton } from '../sheet.tsx';
import { TokenLogo } from '../token-logo.tsx';
import { Alert, Button, Card } from '../ui.tsx';
import { CoinSheet } from './coin-sheet.tsx';
import { ShareBar } from './figures.tsx';
import { SignalsCard } from './market-signals.tsx';
import { MoodStrip } from './mood.tsx';
import { StoryRow, SummaryFlows, summaryCounts } from './stories.tsx';

/** Coins of the followed traders' day and their latest stories on the overview. */
const FIRST_FLOWS = 5;
const FIRST_STORIES = 3;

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
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-zinc-100">
            {coin.coin}
            {verdict?.tone === 'warn' ? (
              <span className="rounded-full bg-amber-400/10 px-2 py-0.5 text-xs font-medium text-amber-300">
                {verdict.text}
              </span>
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
function CrowdCard({
  coins,
  onCoin,
}: Readonly<{ coins: readonly MarketCoinView[]; onCoin: (coin: string) => void }>): JSX.Element | null {
  const majors = coins.filter((c) => c.crowd !== null);
  if (majors.length === 0) return null;
  return (
    <Card
      title="Best traders vs the crowd"
      description="Share of traders long on the majors"
      actions={
        <InfoButton title="Best traders vs the crowd">
          <p>
            <span className="text-zinc-100">Best traders</span>: the best analysed traders on Hyperliquid holding the
            coin, in brackets how many. <span className="text-zinc-100">Crowd</span>: Binance&apos;s top traders, or
            every Binance or Bybit account when that is missing.
          </p>
          <p>
            <span className="text-emerald-300">Green is long</span>, <span className="text-red-300">red is short</span>.
            When most of the crowd sits on one side, a sharp move the other way gets more likely; when the best traders
            sit on the other side, the coin gets an <span className="text-amber-300">amber</span> tag.
          </p>
          <p>Tap a coin for the crowd on each venue, funding and who holds it.</p>
        </InfoButton>
      }
    >
      <ul className="divide-y divide-zinc-800">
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
    </Card>
  );
}

/** The followed traders' last day: where their money went and their latest stories. */
function FollowedDay({ tenantId, onFeed }: Readonly<{ tenantId: string; onFeed: () => void }>): JSX.Element | null {
  // The feed's own first page (same filters and cache key): opening the feed after shows it at once.
  const load = useCallback(() => api.stories(tenantId, { source: 'all', notable: 'true' }), [tenantId]);
  const stories = useApiData(load, cacheKey('smart-stories', tenantId, undefined, 'all', 'true'));
  if (stories.error !== undefined) return <Alert tone="error">{errorMessage(stories.error)}</Alert>;
  if (!stories.data) return null;
  const { summary } = stories.data;
  const latest = stories.data.stories.slice(0, FIRST_STORIES);
  return (
    <Card
      title="Your traders, last 24 hours"
      description={summary?.traders ? summaryCounts(summary) : 'None of them moved in the last day.'}
    >
      {summary?.traders ? <SummaryFlows summary={summary} limit={FIRST_FLOWS} /> : null}
      {latest.length > 0 ? (
        <>
          <h3 className="mt-4 text-xs font-medium tracking-wide text-zinc-400 uppercase">Latest moves</h3>
          <ul className="divide-y divide-zinc-800">
            {latest.map((story) => (
              <StoryRow key={story.id} story={story} showTrader />
            ))}
          </ul>
        </>
      ) : null}
      <Button variant="secondary" className="mt-3" onClick={onFeed}>
        See all their moves
      </Button>
    </Card>
  );
}

function FollowSomeone({ onTraders }: Readonly<{ onTraders: () => void }>): JSX.Element {
  return (
    <Card title="Your traders">
      <div className="space-y-3 text-sm text-zinc-400">
        <p>Follow a few traders to see here what they did in the last day.</p>
        <Button variant="secondary" onClick={onTraders}>
          Find traders to follow
        </Button>
      </div>
    </Card>
  );
}

function OverviewBody({
  data,
  tenantId,
  canEdit,
  following,
  onFollowed,
  onTab,
}: Readonly<{
  data: MarketResponse;
  tenantId: string;
  canEdit: boolean;
  following: boolean;
  onFollowed: () => Promise<void>;
  onTab: (tab: 'following' | 'discover') => void;
}>): JSX.Element {
  const loadPositioning = useCallback(() => api.positioning(tenantId), [tenantId]);
  const positioning = useApiData(loadPositioning, cacheKey('smart-positioning', tenantId));
  const [openCoin, setOpenCoin] = useState<string | null>(null);
  const reloadPositioning = positioning.reload;
  const followed = useCallback(async () => {
    await Promise.all([reloadPositioning(), onFollowed()]);
  }, [reloadPositioning, onFollowed]);
  const close = useCallback(() => {
    setOpenCoin(null);
  }, []);
  const item =
    openCoin === null
      ? null
      : (coinItems(data.coins, positioning.data?.coins ?? [], data.signals).find((i) => i.coin === openCoin) ?? null);
  return (
    <div className="space-y-4">
      <MoodStrip data={data} />
      <div className="space-y-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-4 lg:space-y-0">
        <SignalsCard data={data} onCoin={setOpenCoin} />
        <CrowdCard coins={data.coins} onCoin={setOpenCoin} />
      </div>
      {following ? (
        <FollowedDay
          tenantId={tenantId}
          onFeed={() => {
            onTab('following');
          }}
        />
      ) : (
        <FollowSomeone
          onTraders={() => {
            onTab('discover');
          }}
        />
      )}
      <CoinSheet item={item} tenantId={tenantId} canEdit={canEdit} onFollowed={followed} onClose={close} />
    </div>
  );
}

/**
 * Overview (SM-2e), the first tab of Smart Money: the market's mood, the signals firing now, the
 * best traders against the crowd on the majors, and the followed traders' last day. Each figure
 * lives here or in another tab, never in both.
 */
export function Overview({
  tenantId,
  canEdit,
  following,
  onFollowed,
  onTab,
}: Readonly<{
  tenantId: string;
  canEdit: boolean;
  following: boolean;
  onFollowed: () => Promise<void>;
  onTab: (tab: 'following' | 'discover') => void;
}>): JSX.Element {
  const load = useCallback(() => api.market(tenantId), [tenantId]);
  const market = useApiData(load, cacheKey('smart-market', tenantId));
  if (market.error !== undefined) return <Alert tone="error">{errorMessage(market.error)}</Alert>;
  if (!market.data) return <p className="text-sm text-zinc-500">Loading…</p>;
  if (market.data.updatedAt === null) {
    return (
      <Card>
        <p className="text-sm text-zinc-400">The market is read every hour: it shows up after the first reading.</p>
      </Card>
    );
  }
  return (
    <OverviewBody
      data={market.data}
      tenantId={tenantId}
      canEdit={canEdit}
      following={following}
      onFollowed={onFollowed}
      onTab={onTab}
    />
  );
}

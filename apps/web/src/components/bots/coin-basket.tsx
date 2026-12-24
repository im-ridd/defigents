'use client';

import type { BasketCoinView, BasketPositionView, CoinBasketResponse } from '@defigents/api-contract';
import { useCallback, type JSX } from 'react';
import { Badge, Card, Fold, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import {
  BASKET_JUDGE,
  basketCostPerThousand,
  basketCosts,
  coinBasketOf,
  nextRanking,
  SIMULATED_COST,
  yearlyFunding,
} from '@/lib/coin-baskets.ts';
import { formatDateTime, formatPrice, formatUsd } from '@/lib/format.ts';
import { fundingEventLook } from '@/lib/funding.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { percent } from '@/lib/ratios.ts';
import { count } from '@/lib/trials.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { BotLog } from './bot-log.tsx';
import { CapitalChart, StopPaper } from './funding-parts.tsx';
import { Result, signedUsd } from './parts.tsx';
import { TrialPage } from './trial-parts.tsx';

const POLL_MS = 20_000;

function costHint(basket: CoinBasketResponse): string {
  const each = basketCostPerThousand(basket);
  const expected = formatUsd(String(SIMULATED_COST));
  if (each === null) return `${expected} per $1,000 traded expected`;
  return `${formatUsd(String(each))} per $1,000 traded, ${expected} expected`;
}

function Figures({ basket }: Readonly<{ basket: CoinBasketResponse }>): JSX.Element {
  const limit = percent(BASKET_JUDGE.worstFall);
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <Stat label="Result" value={<Result value={basket.result} />} hint={`${formatUsd(basket.equity)} now`} />
      <Stat label="Funding" value={<Result value={basket.funding} />} hint="received minus paid" />
      <Stat label="Costs" value={formatUsd(String(basketCosts(basket)))} hint={costHint(basket)} />
      <Stat
        label="Deepest fall"
        value={percent(basket.deepest)}
        hint={`${percent(basket.fall)} now, given up over ${limit}`}
      />
    </div>
  );
}

function HeldCoin({ position }: Readonly<{ position: BasketPositionView }>): JSX.Element {
  const { coin, value, net, mark, entry, stop, price, funding, fees } = position;
  return (
    <li className="py-2 text-xs text-zinc-500 tabular-nums">
      <p className="flex items-baseline justify-between gap-3">
        <span className="min-w-0">
          <span className="text-sm font-semibold text-zinc-100">{coin}</span> {formatUsd(value)}
        </span>
        <Result value={net} className="shrink-0 text-sm font-semibold" />
      </p>
      <p className="mt-0.5 text-zinc-400">
        {formatPrice(mark)} now, {formatPrice(entry)} when taken, stop at {formatPrice(stop)}
      </p>
      <p>
        Prices {signedUsd(Number(price))} · funding {signedUsd(Number(funding))} · fees {formatUsd(fees)}
      </p>
    </li>
  );
}

const SIDES = {
  long: { title: 'Long, the lowest funding', color: 'text-emerald-300' },
  short: { title: 'Short, the highest funding', color: 'text-rose-300' },
} as const;

function Side({
  side,
  positions,
}: Readonly<{ side: keyof typeof SIDES; positions: readonly BasketPositionView[] }>): JSX.Element {
  const held = positions.filter((p) => p.side === side);
  const total = held.reduce((sum, p) => sum + Number(p.value), 0);
  const { title, color } = SIDES[side];
  return (
    <section className="min-w-0">
      <h3 className="flex items-baseline justify-between gap-3 text-sm font-medium">
        <span className={color}>{title}</span>
        <span className="shrink-0 text-xs text-zinc-400 tabular-nums">{formatUsd(String(total))}</span>
      </h3>
      <ul className="mt-1 divide-y divide-zinc-800">
        {held.map((p) => (
          <HeldCoin key={p.coin} position={p} />
        ))}
      </ul>
    </section>
  );
}

/** The two sides, next to each other where there is room. */
function Held({ basket }: Readonly<{ basket: CoinBasketResponse }>): JSX.Element {
  const { positions, estimatedHours } = basket;
  return (
    <Card title={`Held now (${String(positions.length)})`} description={nextRanking(basket)}>
      {positions.length === 0 ? (
        <p className="text-sm text-zinc-500">Nothing.</p>
      ) : (
        <div className="grid gap-6 sm:grid-cols-2">
          <Side side="long" positions={positions} />
          <Side side="short" positions={positions} />
        </div>
      )}
      {estimatedHours === 0 ? null : (
        <p className="mt-3 text-xs text-zinc-500">
          {count(estimatedHours, 'hour')} of funding could not be read: they were counted at the rate of the moment.
        </p>
      )}
    </Card>
  );
}

function RankedCoin({ ranked }: Readonly<{ ranked: BasketCoinView }>): JSX.Element {
  const { coin, side, weight } = ranked;
  return (
    <li className="flex items-baseline justify-between gap-3 py-1.5">
      <span className="min-w-0 text-zinc-500">
        <span className="font-semibold text-zinc-100">{coin}</span> {percent(yearlyFunding(ranked))} a year
      </span>
      {side === null ? (
        <span className="shrink-0 text-zinc-500">not held</span>
      ) : (
        <span className="shrink-0 text-zinc-400">
          {percent(weight)} <Badge tone={side === 'long' ? 'good' : 'bad'}>{side === 'long' ? 'Long' : 'Short'}</Badge>
        </span>
      )}
    </li>
  );
}

function Ranking({ basket }: Readonly<{ basket: CoinBasketResponse }>): JSX.Element {
  return (
    <>
      <p className="text-xs text-zinc-500">
        Of {formatDateTime(basket.rankedOn)}. The funding is the one of the week before on Binance; the share of the
        money is smaller for the coins whose price moves more.
      </p>
      <ol className="divide-y divide-zinc-800 text-xs tabular-nums">
        {basket.ranking.map((ranked) => (
          <RankedCoin key={ranked.coin} ranked={ranked} />
        ))}
      </ol>
    </>
  );
}

/** What it holds and what it made, from its first orders on. */
function Progress({ basket }: Readonly<{ basket: CoinBasketResponse }>): JSX.Element {
  return (
    <>
      <Figures basket={basket} />
      <CapitalChart curve={basket.curve} equity={basket.equity} />
      <Held basket={basket} />
      <Fold title="The last ranking" hint="The most traded coins, from the lowest funding to the highest.">
        <Ranking basket={basket} />
      </Fold>
    </>
  );
}

function Detail({ basket, onChanged }: Readonly<{ basket: CoinBasketResponse; onChanged: () => void }>): JSX.Element {
  return (
    <>
      {basket.tradingSince === null ? null : <Progress basket={basket} />}
      <Fold title="What it did">
        <BotLog events={basket.events} look={fundingEventLook} />
      </Fold>
      {basket.status === 'running' ? (
        <StopPaper label="Stop this trial" onStop={() => api.stopCoinBasket(basket.id)} onStopped={onChanged} />
      ) : null}
    </>
  );
}

/**
 * A paper trial of the funding between coins (Agents 7, ADR 0048): long the coins with the lowest funding and
 * short the ones with the highest, changed every Monday, on Hyperliquid's real prices and books.
 */
export function CoinBasketPage({ id }: Readonly<{ id: string }>): JSX.Element {
  const fetcher = useCallback(() => api.coinBasket(id), [id]);
  const { data, error, reload } = useApiData(fetcher, cacheKey('coin-basket', id));
  usePoll(reload, POLL_MS, data?.status !== 'stopped');
  return (
    <TrialPage
      trial={data === undefined ? undefined : coinBasketOf(data)}
      about="Every Monday it ranks the most traded coins by what longs paid to hold them in the week. It goes long the third that paid the least and short the third that paid the most, for the same money: it earns the funding of the crowded coins, and gains when they do worse than the others."
      failure={error === undefined ? null : errorMessage(error)}
    >
      {data === undefined ? null : (
        <Detail
          basket={data}
          onChanged={() => {
            reload().catch(() => undefined);
          }}
        />
      )}
    </TrialPage>
  );
}

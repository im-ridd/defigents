'use client';

import type { BasketCoinView, CoinBasketResponse } from '@defigents/api-contract';
import { useCallback, type JSX } from 'react';
import { Fold, Folds } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { BASKET_JUDGE, coinBasketOf, nextRanking, yearlyFunding } from '@/lib/coin-baskets.ts';
import { formatDateTime } from '@/lib/format.ts';
import { fundingEventLook } from '@/lib/funding.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { percent } from '@/lib/ratios.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { BotLog } from './bot-log.tsx';
import { CapitalChart, StopPaper } from './funding-parts.tsx';
import { HeldFigures, HeldNow, SideBadge } from './held-coins.tsx';
import { TrialPage } from './trial-parts.tsx';

const POLL_MS = 20_000;

const SIDES = { long: 'Long, the lowest funding', short: 'Short, the highest funding' } as const;

function RankedCoin({ ranked }: Readonly<{ ranked: BasketCoinView }>): JSX.Element {
  const { coin, side, weight } = ranked;
  return (
    <li className="flex items-baseline justify-between gap-3 py-1.5">
      <span className="min-w-0 text-mute">
        <span className="font-semibold text-ink">{coin}</span> {percent(yearlyFunding(ranked))} a year
      </span>
      {side === null ? (
        <span className="shrink-0 text-mute">not held</span>
      ) : (
        <span className="shrink-0 text-sub">
          {percent(weight)} <SideBadge side={side} />
        </span>
      )}
    </li>
  );
}

function Ranking({ basket }: Readonly<{ basket: CoinBasketResponse }>): JSX.Element {
  return (
    <>
      <p className="text-xs text-mute">
        Of {formatDateTime(basket.rankedOn)}. The funding is the one of the week before on Binance; the share of the
        money is smaller for the coins whose price moves more.
      </p>
      <ol className="divide-y divide-line text-xs tabular-nums">
        {basket.ranking.map((ranked) => (
          <RankedCoin key={ranked.coin} ranked={ranked} />
        ))}
      </ol>
    </>
  );
}

function Details({ basket, onChanged }: Readonly<{ basket: CoinBasketResponse; onChanged: () => void }>): JSX.Element {
  return (
    <>
      {basket.tradingSince === null ? null : (
        <HeldNow
          positions={basket.positions}
          titles={SIDES}
          description={nextRanking(basket)}
          estimatedHours={basket.estimatedHours}
        />
      )}
      <Folds>
        {basket.tradingSince === null ? null : (
          <Fold bare title="The last ranking" hint="The most traded coins, from the lowest funding to the highest.">
            <Ranking basket={basket} />
          </Fold>
        )}
        <Fold bare title="What it did">
          <BotLog events={basket.events} look={fundingEventLook} />
        </Fold>
      </Folds>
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
  const hasStarted = data !== undefined && data.tradingSince !== null;
  return (
    <TrialPage
      figures={hasStarted ? <HeldFigures held={data} judge={BASKET_JUDGE} /> : null}
      trial={data === undefined ? undefined : coinBasketOf(data)}
      failure={error === undefined ? null : errorMessage(error)}
      details={
        data === undefined ? null : (
          <Details
            basket={data}
            onChanged={() => {
              reload().catch(() => undefined);
            }}
          />
        )
      }
    >
      {hasStarted ? <CapitalChart curve={data.curve} equity={data.equity} /> : null}
    </TrialPage>
  );
}

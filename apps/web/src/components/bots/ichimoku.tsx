'use client';

import type { IchimokuCoinView, IchimokuPositionView, IchimokuResponse } from '@defigents/api-contract';
import { useCallback, type JSX } from 'react';
import { Badge, Fold, Folds, Section } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatDateTime, formatPrice } from '@/lib/format.ts';
import {
  coinText,
  ICHIMOKU_CONDITIONS,
  ichimokuEventLook,
  ICHIMOKU_JUDGE,
  ichimokuOf,
  metText,
  nextLook,
} from '@/lib/ichimoku.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { BotLog } from './bot-log.tsx';
import { CapitalChart, StopPaper } from './funding-parts.tsx';
import { HeldFigures, HeldNow, SideBadge } from './held-coins.tsx';
import { TrialPage } from './trial-parts.tsx';

const POLL_MS = 20_000;

const SIDES = { long: 'Long', short: 'Short' } as const;

function exitText({ side, kijun }: IchimokuPositionView): string | undefined {
  if (kijun === null) return undefined;
  return `Closes if a day ends ${side === 'long' ? 'under' : 'over'} the Kijun, ${formatPrice(String(kijun))}`;
}

function DayCoin({ coin: view }: Readonly<{ coin: IchimokuCoinView }>): JSX.Element {
  const { coin, side, since, held } = view;
  return (
    <li className="flex items-start justify-between gap-3 py-2">
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-sm font-semibold text-ink">{coin}</span>
          <SideBadge side={side} />
          {held ? <Badge>Held</Badge> : null}
        </span>
        <span className={since === 1 ? 'mt-0.5 block text-accent' : 'mt-0.5 block text-mute'}>{coinText(view)}</span>
      </span>
      <span className="shrink-0 pt-0.5 text-sub">{metText(view)}</span>
    </li>
  );
}

/** The most traded coins at the last look, the ones that meet more conditions first; to read, not to trade from. */
function DayList({ trial }: Readonly<{ trial: IchimokuResponse }>): JSX.Element {
  return (
    <Section
      title="Coins of the day"
      hint={`Of ${formatDateTime(trial.lookedOn)}. It only opens the new ones: a signal that has lasted for days is late.`}
    >
      <ol className="divide-y divide-line text-xs tabular-nums sm:grid sm:grid-cols-2 sm:gap-x-6">
        {trial.coins.map((coin) => (
          <DayCoin key={coin.coin} coin={coin} />
        ))}
      </ol>
    </Section>
  );
}

function Conditions(): JSX.Element {
  return (
    <ol className="space-y-2 text-sm">
      {ICHIMOKU_CONDITIONS.map(({ name, means }) => (
        <li key={name}>
          <span className="text-ink">{name}.</span> <span className="text-sub">{means}</span>
        </li>
      ))}
    </ol>
  );
}

function Details({ trial, onChanged }: Readonly<{ trial: IchimokuResponse; onChanged: () => void }>): JSX.Element {
  return (
    <>
      {trial.tradingSince === null ? null : (
        <HeldNow
          positions={trial.positions}
          titles={SIDES}
          exitOf={exitText}
          description={nextLook(trial)}
          estimatedHours={trial.estimatedHours}
        />
      )}
      {trial.lookedOn === null ? null : <DayList trial={trial} />}
      <Folds>
        <Fold bare title="The five conditions" hint="Written for a long: a short wants the opposite of each.">
          <Conditions />
        </Fold>
        <Fold bare title="What it did">
          <BotLog events={trial.events} look={ichimokuEventLook} />
        </Fold>
      </Folds>
      {trial.status === 'running' ? (
        <StopPaper label="Stop this trial" onStop={() => api.stopIchimoku(trial.id)} onStopped={onChanged} />
      ) : null}
    </>
  );
}

/**
 * A paper trial of Ichimoku on many coins (Agents 10, ADR 0059): opened on the first day all five conditions
 * are met and closed beyond the Kijun, on Hyperliquid's real prices and books.
 */
export function IchimokuPage({ id }: Readonly<{ id: string }>): JSX.Element {
  const fetcher = useCallback(() => api.ichimokuTrial(id), [id]);
  const { data, error, reload } = useApiData(fetcher, cacheKey('ichimoku', id));
  usePoll(reload, POLL_MS, data?.status !== 'stopped');
  const hasStarted = data !== undefined && data.tradingSince !== null;
  return (
    <TrialPage
      figures={hasStarted ? <HeldFigures held={data} judge={ICHIMOKU_JUDGE} /> : null}
      trial={data === undefined ? undefined : ichimokuOf(data)}
      failure={error === undefined ? null : errorMessage(error)}
      details={
        data === undefined ? null : (
          <Details
            trial={data}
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

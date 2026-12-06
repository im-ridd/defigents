'use client';

import type { HorizonResultView, MarketResponse, MarketSignalView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { formatDate } from '@/lib/format.ts';
import { briefLines, RULE_NAMES, signalText } from '@/lib/market.ts';
import { tone } from '@/lib/pnl.ts';
import { fractionPercent, plainPercent } from '@/lib/smart-money.ts';
import { Badge, Card, ShowMore } from '../ui.tsx';

/** Signals shown before "Show more". */
const FIRST_SIGNALS = 6;

function SignalRow({ signal }: Readonly<{ signal: MarketSignalView }>): JSX.Element {
  const up = signal.direction === 'up';
  return (
    <li className="flex items-start justify-between gap-3 py-2 text-sm">
      <span className="min-w-0 text-zinc-200">{signalText(signal)}</span>
      <span className="shrink-0">
        <Badge tone={up ? 'good' : 'bad'}>{up ? 'Leans up' : 'Leans down'}</Badge>
      </span>
    </li>
  );
}

/**
 * Today (SM-2d): the day in a few sentences and the rules firing now, each with the move it
 * expects. How far to trust them is in the track record below.
 */
export function Today({ data }: Readonly<{ data: MarketResponse }>): JSX.Element {
  const [all, setAll] = useState(false);
  const lines = briefLines(data);
  const shown = all ? data.signals : data.signals.slice(0, FIRST_SIGNALS);
  return (
    <Card title="Today" description="The market in a few lines, and the signals firing now.">
      <div className="space-y-1.5 text-sm text-zinc-200">
        {lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
      {data.signals.length > 0 ? (
        <>
          <ul className="mt-4 divide-y divide-zinc-800 border-t border-zinc-800">
            {shown.map((signal) => (
              <SignalRow key={`${signal.kind}-${signal.coin}`} signal={signal} />
            ))}
          </ul>
          <ShowMore
            hidden={data.signals.length - shown.length}
            open={all}
            onToggle={() => {
              setAll(!all);
            }}
            what="signals"
          />
        </>
      ) : (
        <p className="mt-4 text-sm text-zinc-400">No signal fires right now.</p>
      )}
      <p className="mt-3 text-xs text-zinc-500">
        Simple rules, not advice: a signal says which way the odds may lean, not when. Their results are measured below.
      </p>
    </Card>
  );
}

function Horizon({ result }: Readonly<{ result: HorizonResultView }>): JSX.Element {
  if (result.count === 0 || result.hitRate === null) return <span className="text-zinc-600">—</span>;
  return (
    <span className="tabular-nums">
      <span className="text-zinc-100">{plainPercent(result.hitRate)}</span>{' '}
      <span className={tone(Number(result.averageReturn))}>{fractionPercent(result.averageReturn, 1)}</span>
    </span>
  );
}

/**
 * Do the signals work? (SM-2d): for each rule, how often it fired, how often the coin then moved
 * the expected way, and the average move in that direction, 1, 3 and 7 days later.
 */
export function TrackRecord({ record }: Readonly<{ record: MarketResponse['trackRecord'] }>): JSX.Element {
  const measured = record.rules.some((r) => r.after1d.count > 0);
  return (
    <Card
      title="Do the signals work?"
      description={
        record.since
          ? `Every signal recorded since ${formatDate(record.since)}, once a day per coin.`
          : 'Signals are recorded every hour from now on.'
      }
    >
      {measured ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-zinc-500">
              <tr>
                <th className="py-1.5 pr-3 font-medium">Rule</th>
                <th className="py-1.5 pr-3 font-medium">Times</th>
                <th className="py-1.5 pr-3 font-medium whitespace-nowrap">1 day</th>
                <th className="py-1.5 pr-3 font-medium whitespace-nowrap">3 days</th>
                <th className="py-1.5 font-medium whitespace-nowrap">7 days</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800 text-zinc-300">
              {record.rules.map((rule) => (
                <tr key={rule.kind}>
                  <td className="py-2 pr-3 whitespace-nowrap">{RULE_NAMES[rule.kind]}</td>
                  <td className="py-2 pr-3 tabular-nums">{rule.observations}</td>
                  <td className="py-2 pr-3 whitespace-nowrap">
                    <Horizon result={rule.after1d} />
                  </td>
                  <td className="py-2 pr-3 whitespace-nowrap">
                    <Horizon result={rule.after3d} />
                  </td>
                  <td className="py-2 whitespace-nowrap">
                    <Horizon result={rule.after7d} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-zinc-400">
          The first results come a day after the first signals: each one is checked 1, 3 and 7 days later.
        </p>
      )}
      <p className="mt-3 text-xs text-zinc-500">
        For each period: how often the coin moved the expected way, then the average move in that direction (green: the
        rule was right on average). A signal that lasts a week counts seven times, so the days overlap: trust a rule
        only after many weeks.
      </p>
    </Card>
  );
}

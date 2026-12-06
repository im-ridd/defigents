'use client';

import type { HorizonResultView, MarketResponse } from '@defigents/api-contract';
import { Fragment, useState, type JSX } from 'react';
import { formatDate } from '@/lib/format.ts';
import { RULE_NAMES, signalGroups, type SignalGroup } from '@/lib/market.ts';
import { tone } from '@/lib/pnl.ts';
import { fractionPercent, plainPercent } from '@/lib/smart-money.ts';
import { InfoButton, Sheet, SheetSection } from '../sheet.tsx';
import { TokenLogo } from '../token-logo.tsx';
import { Card } from '../ui.tsx';
import { LeanChip, SignalLine } from './figures.tsx';

/** Coins shown on the overview before "All signals". */
const FIRST_GROUPS = 4;

/** "1 coin", "3 coins". */
const counted = (n: number, one: string, many: string): string => [String(n), n === 1 ? one : many].join(' ');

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
function TrackRecord({ record }: Readonly<{ record: MarketResponse['trackRecord'] }>): JSX.Element {
  const measured = record.rules.some((r) => r.after1d.count > 0);
  return (
    <SheetSection title="Do the signals work?">
      <p className="text-xs text-zinc-500">
        {record.since
          ? `Every signal recorded since ${formatDate(record.since)}, once a day per coin.`
          : 'Signals are recorded every hour from now on.'}
      </p>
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
      <p className="text-xs text-zinc-500">
        For each period: how often the coin moved the expected way, then the average move in that direction (green: the
        rule was right on average). A signal that lasts a week counts seven times, so the days overlap: trust a rule
        only after many weeks.
      </p>
    </SheetSection>
  );
}

function GroupRow({
  group,
  logoUrl,
  onOpen,
}: Readonly<{ group: SignalGroup; logoUrl: string | null; onOpen: () => void }>): JSX.Element {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 py-2.5 text-left"
      >
        <TokenLogo url={logoUrl} symbol={group.coin} />
        <div className="min-w-0">
          <p className="text-sm font-medium text-zinc-100">{group.coin}</p>
          <p className="text-xs">
            {group.signals.map((s, i) => (
              <Fragment key={s.kind}>
                {i > 0 ? <span className="text-zinc-600"> · </span> : null}
                <span className={s.direction === 'up' ? 'text-emerald-300' : 'text-red-300'}>{RULE_NAMES[s.kind]}</span>
              </Fragment>
            ))}
          </p>
        </div>
        <LeanChip lean={group.lean} />
      </button>
    </li>
  );
}

function AboutSignals(): JSX.Element {
  return (
    <InfoButton title="About the signals">
      <p>
        Simple rules on public figures: the crowd&apos;s side on Binance and Bybit, the best traders&apos; side on
        Hyperliquid, funding, open interest, Fear &amp; Greed and the trend. Each rule says which way the odds may lean,
        not when.
      </p>
      <p>
        A coin <span className="text-red-300">leans down</span> when more of its signals point down than up, and the
        other way round. Each rule is in <span className="text-emerald-300">green</span> when it points up and in{' '}
        <span className="text-red-300">red</span> when it points down.
      </p>
      <p>Every signal is recorded and checked 1, 3 and 7 days later: the results are under &quot;All signals&quot;.</p>
      <p className="text-zinc-500">Not advice.</p>
    </InfoButton>
  );
}

/**
 * Signals now (SM-2e): the rules firing, coin by coin, the clearest first; a tap on a coin opens it.
 * Every signal in words and how the rules did so far sit in a panel behind "All signals".
 */
export function SignalsCard({
  data,
  onCoin,
}: Readonly<{ data: MarketResponse; onCoin: (coin: string) => void }>): JSX.Element {
  const [open, setOpen] = useState(false);
  const groups = signalGroups(data.signals);
  const logos = new Map(data.coins.map((c) => [c.coin, c.logoUrl]));
  const count = data.signals.length;
  return (
    <Card
      title="Signals now"
      description={
        count > 0
          ? `${counted(count, 'rule fires', 'rules fire')} on ${counted(groups.length, 'coin', 'coins')}`
          : undefined
      }
      actions={<AboutSignals />}
    >
      {groups.length === 0 ? (
        <p className="text-sm text-zinc-400">No signal fires right now.</p>
      ) : (
        <ul className="divide-y divide-zinc-800">
          {groups.slice(0, FIRST_GROUPS).map((group) => (
            <GroupRow
              key={group.coin}
              group={group}
              logoUrl={logos.get(group.coin) ?? null}
              onOpen={() => {
                onCoin(group.coin);
              }}
            />
          ))}
        </ul>
      )}
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
        className="mt-3 rounded-lg px-2 py-1 text-xs font-medium text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
      >
        {count > 0 ? `All ${String(count)} signals and their results` : 'How the signals did'}
      </button>
      <Sheet
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        title="Signals"
      >
        {count > 0 ? (
          <SheetSection title="Firing now">
            <ul className="divide-y divide-zinc-800">
              {data.signals.map((signal) => (
                <SignalLine key={`${signal.kind}-${signal.coin}`} signal={signal} />
              ))}
            </ul>
          </SheetSection>
        ) : null}
        <TrackRecord record={data.trackRecord} />
      </Sheet>
    </Card>
  );
}

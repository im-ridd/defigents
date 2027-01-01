'use client';

import type { HorizonResultView, MarketResponse } from '@defigents/api-contract';
import { Fragment, useState, type JSX, type ReactNode } from 'react';
import { formatDate } from '@/lib/format.ts';
import { RULE_NAMES, signalGroups, signalsRightPercent, type SignalGroup } from '@/lib/market.ts';
import { tone } from '@/lib/pnl.ts';
import { fractionPercent, plainPercent } from '@/lib/smart-money.ts';
import { InfoButton, Sheet, SheetSection } from '../sheet.tsx';
import { TokenLogo } from '../token-logo.tsx';
import { Fold, Folds, Section, TextButton } from '../ui.tsx';
import { LeanChip, SignalLine } from '../smart-money/figures.tsx';

/** Coins shown before "All signals". */
const FIRST_GROUPS = 4;

/** "1 coin", "3 coins". */
const counted = (n: number, one: string, many: string): string => [String(n), n === 1 ? one : many].join(' ');

function Horizon({ result }: Readonly<{ result: HorizonResultView }>): JSX.Element {
  if (result.count === 0 || result.hitRate === null) return <span className="text-mute">—</span>;
  return (
    <span className="tabular-nums">
      <span className="text-ink">{plainPercent(result.hitRate)}</span>{' '}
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
      <p className="text-xs text-mute">
        {record.since
          ? `Every signal recorded since ${formatDate(record.since)}, once a day per coin.`
          : 'Signals are recorded every hour from now on.'}
      </p>
      {measured ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-mute">
              <tr>
                <th className="py-1.5 pr-3 font-medium">Rule</th>
                <th className="py-1.5 pr-3 font-medium">Times</th>
                <th className="py-1.5 pr-3 font-medium whitespace-nowrap">1 day</th>
                <th className="py-1.5 pr-3 font-medium whitespace-nowrap">3 days</th>
                <th className="py-1.5 font-medium whitespace-nowrap">7 days</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-sub">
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
        <p className="text-sm text-sub">
          The first results come a day after the first signals: each one is checked 1, 3 and 7 days later.
        </p>
      )}
      <p className="text-xs text-mute">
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
          <p className="text-sm font-medium text-ink">{group.coin}</p>
          <p className="text-xs">
            {group.signals.map((s, i) => (
              <Fragment key={s.kind}>
                {i > 0 ? <span className="text-mute"> · </span> : null}
                <span className={s.direction === 'up' ? 'text-gain' : 'text-loss'}>{RULE_NAMES[s.kind]}</span>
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
        A coin <span className="text-loss">leans down</span> when more of its signals point down than up, and the other
        way round. Each rule is in <span className="text-gain">green</span> when it points up and in{' '}
        <span className="text-loss">red</span> when it points down.
      </p>
      <p>Every signal is recorded and checked 1, 3 and 7 days later: the results are under &quot;All signals&quot;.</p>
      <p className="text-mute">Not advice.</p>
    </InfoButton>
  );
}

/** The coins with a signal, the clearest first, and the way to all of them. */
function SignalGroups({
  data,
  groups,
  onCoin,
  onAll,
  about,
}: Readonly<{
  data: MarketResponse;
  groups: readonly SignalGroup[];
  onCoin: (coin: string) => void;
  onAll: () => void;
  /** What the signals are, where no title holds it. */
  about?: ReactNode;
}>): JSX.Element {
  const logos = new Map(data.coins.map((c) => [c.coin, c.logoUrl]));
  const count = data.signals.length;
  return (
    <>
      {groups.length === 0 ? (
        <p className="text-sm text-sub">No signal fires right now.</p>
      ) : (
        <ul className="divide-y divide-line">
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
      <div className="mt-3 flex items-center justify-between gap-3">
        <TextButton onClick={onAll}>
          {count > 0 ? `All ${String(count)} signals and their results` : 'How the signals did'}
        </TextButton>
        {about}
      </div>
    </>
  );
}

/**
 * Signals now (SM-2e): the rules firing, coin by coin; a tap on a coin opens it. Beside the coins on a
 * computer; where there is a single column, one line over them that opens. Every signal in words and
 * how the rules did so far sit in a panel behind "All signals".
 */
export function Signals({
  data,
  place,
  onCoin,
}: Readonly<{
  data: MarketResponse;
  /** `side`: a part of the side column, on a computer; `line`: one line that opens, in a single column. */
  place: 'side' | 'line';
  onCoin: (coin: string) => void;
}>): JSX.Element {
  const [open, setOpen] = useState(false);
  const groups = signalGroups(data.signals);
  const count = data.signals.length;
  const right = signalsRightPercent(data.trackRecord.rules);
  const firing =
    count > 0
      ? `${counted(count, 'rule fires', 'rules fire')} on ${counted(groups.length, 'coin', 'coins')}`
      : 'None right now';
  // Beside the signals, not behind a tap: nobody should take them for advice.
  const hint = right === null ? firing : `${firing} · so far right ${String(right)}% of the time after a day`;
  const list = {
    data,
    groups,
    onCoin,
    onAll: () => {
      setOpen(true);
    },
  };
  return (
    <div className={place === 'side' ? 'max-lg:hidden' : 'lg:hidden'}>
      {place === 'side' ? (
        <Section title="Signals now" hint={hint} actions={<AboutSignals />}>
          <SignalGroups {...list} />
        </Section>
      ) : (
        <Folds>
          <Fold bare title="Signals now" hint={hint}>
            <SignalGroups {...list} about={<AboutSignals />} />
          </Fold>
        </Folds>
      )}
      <Sheet
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        title="Signals"
      >
        {count > 0 ? (
          <SheetSection title="Firing now">
            <ul className="divide-y divide-line">
              {data.signals.map((signal) => (
                <SignalLine key={`${signal.kind}-${signal.coin}`} signal={signal} />
              ))}
            </ul>
          </SheetSection>
        ) : null}
        <TrackRecord record={data.trackRecord} />
      </Sheet>
    </div>
  );
}

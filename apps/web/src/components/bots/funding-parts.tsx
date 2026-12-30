'use client';

import type { FundingAccountView, FundingPositionView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Badge, Button, cn, Empty, Section } from '@/components/ui.tsx';
import { ValueChart } from '@/components/value-chart.tsx';
import { formatAgo, formatPrice, formatUsd, signedUsd } from '@/lib/format.ts';
import { venueName } from '@/lib/market.ts';
import { percent } from '@/lib/ratios.ts';
import { Result } from './parts.tsx';
import { useAction } from './use-action.ts';

/** What the pages of the simulated funding bots share, trials (ADR 0045) and points plans (ADR 0047). */

function PairRow({ position }: Readonly<{ position: FundingPositionView }>): JSX.Element {
  const { short, long } = position;
  return (
    <li className="min-w-0 py-3">
      <p className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium text-ink">
          {position.coin} <span className="font-normal text-mute">{formatUsd(position.value)} a side</span>
        </span>
        <Result value={position.net} className="font-medium" />
      </p>
      <p className="mt-1 text-xs text-sub tabular-nums">
        <span className="text-loss">Short</span> {venueName(short.venue)} {formatPrice(short.mark)} ·{' '}
        <span className="text-gain">Long</span> {venueName(long.venue)} {formatPrice(long.mark)}
      </p>
      <p className="mt-1 text-xs text-mute tabular-nums">
        Funding {signedUsd(Number(position.funding))} · prices {signedUsd(Number(position.price))} · fees{' '}
        {formatUsd(position.fees)}
      </p>
      <p className="text-xs text-mute tabular-nums">
        Opened {formatAgo(position.openedAt)} for {percent(position.spread)} a year · prices {percent(position.gap)}{' '}
        apart
      </p>
    </li>
  );
}

/** The pairs held now; `description` says when they change. */
export function OpenPairs({
  positions,
  description,
}: Readonly<{ positions: readonly FundingPositionView[]; description: string }>): JSX.Element {
  return (
    <Section title="Open pairs" count={positions.length} hint={description}>
      {positions.length === 0 ? (
        <Empty>None now.</Empty>
      ) : (
        <ul className="divide-y divide-line">
          {positions.map((p) => (
            <PairRow key={p.id} position={p} />
          ))}
        </ul>
      )}
    </Section>
  );
}

/** The simulated money over time, once there are two hours of it. */
export function CapitalChart({
  curve,
  equity,
}: Readonly<{ curve: readonly { at: string; equity: string }[]; equity: string }>): JSX.Element | null {
  if (curve.length < 2) return null;
  return (
    <Section title="Capital" hint={`${formatUsd(equity)} now.`}>
      <ValueChart points={curve.map((p) => ({ ts: p.at, value: p.equity }))} busy={false} />
    </Section>
  );
}

const CELL = 'py-1.5 pr-3 last:pr-0';

export function VenueTable({ accounts }: Readonly<{ accounts: readonly FundingAccountView[] }>): JSX.Element {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs whitespace-nowrap tabular-nums">
        <thead className="text-mute">
          <tr>
            {['Venue', 'Money', 'Margin', 'Funding', 'Fees', 'Traded', 'Position-hours'].map((name) => (
              <th key={name} className={cn(CELL, 'font-medium')}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="text-ink">
          {accounts.map((a) => (
            <tr key={a.venue} className="border-t border-line">
              <td className={CELL}>
                {venueName(a.venue)} {a.points ? <Badge>Points</Badge> : null}
              </td>
              <td className={CELL}>{formatUsd(a.equity)}</td>
              <td className={CELL}>{percent(a.margin)}</td>
              <td className={CELL}>
                <Result value={a.funding} />
              </td>
              <td className={CELL}>{formatUsd(a.fees)}</td>
              <td className={CELL}>{formatUsd(a.volume, true)}</td>
              <td className={CELL}>{formatUsd(a.positionHours, true)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Stops a simulated bot for good, after saying what that does. */
export function StopPaper({
  label,
  onStop,
  onStopped,
}: Readonly<{ label: string; onStop: () => Promise<unknown>; onStopped: () => void }>): JSX.Element {
  const [asking, setAsking] = useState(false);
  const { busy, failure, act } = useAction(() => {
    setAsking(false);
    onStopped();
  });
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setAsking(true);
        }}
      >
        {label}
      </Button>
      <Sheet
        open={asking}
        title={label}
        onClose={() => {
          setAsking(false);
        }}
      >
        <div className="space-y-4">
          <p className="text-sm text-sub">
            It stops for good. Its open positions close at the prices of the venues’ order books, in simulation.
          </p>
          {failure === null ? null : <Alert tone="error">{failure}</Alert>}
          <Button
            variant="danger"
            className="w-full"
            busy={busy}
            onClick={() => {
              act(onStop);
            }}
          >
            {label}
          </Button>
        </div>
      </Sheet>
    </>
  );
}

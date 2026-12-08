'use client';

import type { CurveWindow, PerpPositionView, TraderResponse } from '@defigents/api-contract';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type SubmitEvent, type JSX, type ReactNode } from 'react';
import { api } from '@/lib/api.ts';
import { formatAgo, formatAmount, formatDate, formatDay, shortAddress } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { signed, tone } from '@/lib/pnl.ts';
import {
  curveChange,
  curvePoints,
  DIRECTION_LABELS,
  fractionPercent,
  plainPercent,
  STYLE_LABELS,
  traderHref,
} from '@/lib/smart-money.ts';
import { TokenLogo } from '../token-logo.tsx';
import { Alert, Button, Card, cn, Field, Toggle } from '../ui.tsx';
import { ValueChart, type ChartFormat, type ChartPoint } from '../value-chart.tsx';

type Perp = NonNullable<TraderResponse['perp']>;
type Field_ = 'pnl' | 'value';

const WINDOWS: readonly { value: CurveWindow; label: string }[] = [
  { value: 'day', label: '24H' },
  { value: 'week', label: '7D' },
  { value: 'month', label: '30D' },
  { value: 'allTime', label: 'All' },
];

const SPAN_NAMES: Readonly<Record<CurveWindow, string>> = {
  day: 'Last 24 hours',
  week: 'Last 7 days',
  month: 'Last 30 days',
  allTime: 'All time',
};

const FIELDS: readonly { value: Field_; label: string }[] = [
  { value: 'pnl', label: 'PnL' },
  { value: 'value', label: 'Account' },
];

/** Under the headline: the account's change in the window; PnL is already counted from its start. */
function PeriodChange({
  field,
  span,
  change,
}: Readonly<{ field: Field_; span: CurveWindow; change: number | null }>): JSX.Element {
  const money = useMoney();
  if (field === 'pnl' || change === null) return <p className="text-xs text-zinc-500">{SPAN_NAMES[span]}</p>;
  return <p className={cn('text-sm tabular-nums', tone(change))}>{signed(change, money)} in the period</p>;
}

/** The Hyperliquid account's PnL or value over a window, from the venue's own curves. */
export function AccountChart({ perp }: Readonly<{ perp: Perp }>): JSX.Element {
  const money = useMoney();
  const [span, setSpan] = useState<CurveWindow>('month');
  const [field, setField] = useState<Field_>('pnl');
  const [hovered, setHovered] = useState<ChartPoint | null>(null);
  const points = curvePoints(perp, span, field);
  const format: ChartFormat = (value, style) => money.formatAmount(money.convert(String(value)), style);
  const change = curveChange(points);
  const changeShown = change === null ? null : money.convert(String(change));
  const last = points.at(-1);
  const headline = hovered ?? last;
  return (
    <Card
      title={field === 'pnl' ? 'Profit and loss' : 'Account value'}
      actions={
        <div className="flex flex-wrap gap-2">
          <Toggle label="Figure" options={FIELDS} value={field} onChange={setField} />
          <Toggle label="Period" options={WINDOWS} value={span} onChange={setSpan} />
        </div>
      }
    >
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3">
        <p className="text-2xl font-semibold tabular-nums text-zinc-50">
          {headline ? money.format(headline.value) : '—'}
        </p>
        {hovered ? (
          <p className="text-xs text-zinc-500">{formatDay(hovered.ts, true)}</p>
        ) : (
          <PeriodChange field={field} span={span} change={changeShown} />
        )}
      </div>
      <ValueChart points={points} busy={false} onActive={setHovered} format={format} />
    </Card>
  );
}

function PositionRow({ position }: Readonly<{ position: PerpPositionView }>): JSX.Element {
  const money = useMoney();
  const pnl = money.convert(position.unrealizedPnl);
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 py-3">
      <TokenLogo url={null} symbol={position.coin} />
      <div className="min-w-0">
        <p className="truncate font-medium text-zinc-100">
          {position.coin}{' '}
          <span className={position.side === 'long' ? 'text-emerald-300' : 'text-red-300'}>{position.side}</span>
          {position.leverage === null ? null : (
            <span className="text-zinc-500"> · {formatAmount(position.leverage)}×</span>
          )}
        </p>
        <p className="truncate text-xs text-zinc-500">
          {formatAmount(position.size)} {position.coin}
          {position.entryPrice === null ? '' : ` · entry ${money.format(position.entryPrice, 'fine')}`}
          {position.liquidationPrice === null ? '' : ` · liq. ${money.format(position.liquidationPrice, 'fine')}`}
        </p>
      </div>
      <div className="text-right tabular-nums">
        <p className="text-sm text-zinc-100">{money.format(position.valueUsd)}</p>
        <p className={cn('text-xs', tone(pnl))}>{signed(pnl, money)}</p>
      </div>
    </li>
  );
}

/** Positions shown before "Show all": a whale can hold fifty, largest first. */
const POSITIONS_SHOWN = 8;

export function PositionsCard({ perp }: Readonly<{ perp: Perp }>): JSX.Element {
  const [all, setAll] = useState(false);
  const total = perp.positions.length;
  const shown = all ? perp.positions : perp.positions.slice(0, POSITIONS_SHOWN);
  return (
    <Card
      title={total > 0 ? `Open positions (${String(total)})` : 'Open positions'}
      description={perp.live ? 'Hyperliquid · read just now' : `Hyperliquid · read ${formatAgo(perp.updatedAt)}`}
    >
      {total === 0 ? (
        <p className="text-sm text-zinc-500">No open positions.</p>
      ) : (
        <ul className="divide-y divide-zinc-800">
          {shown.map((p) => (
            <PositionRow key={`${p.coin}-${p.side}`} position={p} />
          ))}
        </ul>
      )}
      {total > POSITIONS_SHOWN ? (
        <Button
          variant="ghost"
          className="mt-2 w-full text-sm"
          onClick={() => {
            setAll(!all);
          }}
        >
          {all ? 'Show fewer' : `Show all ${String(total)}`}
        </Button>
      ) : null}
    </Card>
  );
}

function Row({ label, children }: Readonly<{ label: string; children: ReactNode }>): JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t border-zinc-800 py-2 first:border-t-0">
      <dt className="text-zinc-400">{label}</dt>
      <dd className="text-right tabular-nums text-zinc-100">{children}</dd>
    </div>
  );
}

/** A Hyperliquid vault: its deposits, the venue's APR and the leader who trades it. */
export function VaultCard({ trader }: Readonly<{ trader: TraderResponse }>): JSX.Element | null {
  const money = useMoney();
  const { vault } = trader;
  if (!vault) return null;
  return (
    <Card title="Vault" description="A leader trades the money anyone can deposit; its moves are the leader's.">
      <dl className="text-sm">
        <Row label="Deposits">{money.format(vault.tvl, 'compact')}</Row>
        <Row label="APR on Hyperliquid">{fractionPercent(vault.apr) || '—'}</Row>
        <Row label="Leader">
          <Link prefetch={false} href={traderHref(vault.leader)} className="font-mono hover:underline">
            {shortAddress(vault.leader)}
          </Link>
        </Row>
      </dl>
    </Card>
  );
}

/** What the analysis of the candidate found, and the leaderboard's numbers. */
export function AnalysisCard({ trader }: Readonly<{ trader: TraderResponse }>): JSX.Element | null {
  const money = useMoney();
  const { analysis, leaderboard } = trader;
  if (!analysis && !leaderboard) return null;
  const pnl = (usd: string): JSX.Element => {
    const value = money.convert(usd);
    return <span className={tone(value)}>{signed(value, money, 'compact')}</span>;
  };
  return (
    <Card
      title="Track record"
      description={analysis ? `Analysed ${formatAgo(analysis.analyzedAt)}` : 'From the Hyperliquid leaderboard'}
    >
      <dl className="text-sm">
        {analysis ? (
          <>
            <Row label="Style">{STYLE_LABELS[analysis.style]}</Row>
            <Row label="Direction">{DIRECTION_LABELS[analysis.direction]}</Row>
            <Row label="Profitable fortnights">
              {analysis.positiveFortnights} of {analysis.fortnights}
            </Row>
            <Row label="30-day return">{fractionPercent(analysis.return30d) || '—'}</Row>
            <Row label="90-day return">{fractionPercent(analysis.return90d) || '—'}</Row>
            <Row label="Largest fall">{plainPercent(analysis.maxDrawdown)}</Row>
            <Row label="Exposure">{analysis.leverage === null ? '—' : `${formatAmount(analysis.leverage)}×`}</Row>
            <Row label="Trades a day">{formatAmount(analysis.fillsPerDay)}</Row>
            <Row label="Typical hold">
              {analysis.medianHoldHours === null ? '—' : `${formatAmount(analysis.medianHoldHours)} h`}
            </Row>
          </>
        ) : null}
        {leaderboard ? (
          <>
            <Row label="PnL 7 days">{pnl(leaderboard.pnlWeek)}</Row>
            <Row label="PnL 30 days">{pnl(leaderboard.pnlMonth)}</Row>
            <Row label="PnL all time">{pnl(leaderboard.pnlAllTime)}</Row>
            <Row label="Volume 30 days">{money.format(leaderboard.volumeMonth, 'compact')}</Row>
          </>
        ) : null}
      </dl>
    </Card>
  );
}

export function SmartMoneyCard({ trader }: Readonly<{ trader: TraderResponse }>): JSX.Element | null {
  const money = useMoney();
  if (trader.smartMoney.length === 0) return null;
  return (
    <Card title="Smart money labels" description="Lists of providers that label wallets, with their 30-day numbers.">
      <dl className="text-sm">
        {trader.smartMoney.map((s) => {
          const pnl = money.convert(s.pnlUsd);
          return (
            <Row key={`${s.source}-${s.scope}`} label={`${s.label ?? 'Smart money'} (${s.source}, ${s.scope})`}>
              <span className={tone(pnl)}>{signed(pnl, money, 'compact')}</span>
              {s.roi === null ? '' : ` · ${fractionPercent(s.roi)}`}
            </Row>
          );
        })}
      </dl>
    </Card>
  );
}

export function TokensCard({ evm }: Readonly<{ evm: NonNullable<TraderResponse['evm']> }>): JSX.Element {
  const money = useMoney();
  const read = evm.updatedAt ? `read ${formatAgo(evm.updatedAt)}` : 'reading…';
  let description = 'Looking for the networks where this wallet is active…';
  if (evm.chains?.length === 0) description = 'No activity on the EVM networks the app reads.';
  else if (evm.chains) description = `${evm.chains.map((c) => c.name).join(', ')} · ${read}`;
  return (
    <Card title={`EVM tokens ${evm.balances.length > 0 ? money.format(evm.valueUsd) : ''}`} description={description}>
      {evm.balances.length === 0 ? (
        <p className="text-sm text-zinc-500">No tokens worth $1 or more.</p>
      ) : (
        <ul className="divide-y divide-zinc-800">
          {evm.balances.map((b) => (
            <li key={b.asset} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 py-3">
              <TokenLogo url={b.logoUrl} symbol={b.symbol} />
              <div className="min-w-0">
                <p className="truncate font-medium text-zinc-100">{b.symbol ?? '?'}</p>
                <p className="truncate text-xs text-zinc-500">
                  {formatAmount(b.quantity)} · {b.chainName}
                </p>
              </div>
              <p className="text-right text-sm tabular-nums text-zinc-100">{money.format(b.valueUsd)}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Name and note of a followed wallet, and stop following it. */
export function ManageCard({
  tenantId,
  followed,
  onSaved,
}: Readonly<{
  tenantId: string;
  followed: NonNullable<TraderResponse['followed']>;
  onSaved: () => Promise<void>;
}>): JSX.Element {
  const router = useRouter();
  const [label, setLabel] = useState(followed.label);
  const [note, setNote] = useState(followed.note ?? '');
  const [busy, setBusy] = useState<'save' | 'stop' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = (kind: 'save' | 'stop', action: () => Promise<unknown>): void => {
    setBusy(kind);
    setError(null);
    action()
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(null);
      });
  };
  const save = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    run('save', async () => {
      await api.updateFollowed(tenantId, followed.id, { label: label.trim(), note: note.trim() });
      await onSaved();
    });
  };
  const stop = (): void => {
    if (!window.confirm(`Stop following ${followed.label}? Its moves leave your feed.`)) return;
    run('stop', async () => {
      await api.unfollow(tenantId, followed.id);
      router.push('/smart-money?tab=following');
    });
  };
  return (
    <Card title="Following" description={`Since ${formatDate(followed.createdAt)}`}>
      <form onSubmit={save} className="space-y-3">
        <Field
          label="Name"
          value={label}
          maxLength={100}
          required
          onChange={(event) => {
            setLabel(event.target.value);
          }}
        />
        <Field
          label="Note"
          value={note}
          maxLength={1000}
          placeholder="Why you follow it"
          onChange={(event) => {
            setNote(event.target.value);
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="secondary" busy={busy === 'save'} disabled={label.trim() === ''}>
            Save
          </Button>
          <Button variant="danger" busy={busy === 'stop'} onClick={stop}>
            Stop following
          </Button>
        </div>
      </form>
      {error ? (
        <div className="mt-3">
          <Alert tone="error">{error}</Alert>
        </div>
      ) : null}
    </Card>
  );
}

import type { PositionView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { ChainDot } from '@/components/agents/look.tsx';
import { ListTable, ListTableFold, ListTableItem, type ColumnTitle } from '@/components/list-table.tsx';
import { cn, Facts, type Fact } from '@/components/ui.tsx';
import type { Delegation } from '@/lib/earn-view.ts';
import { formatAmount, formatDate, formatPercent } from '@/lib/format.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import {
  hasLoan,
  healthTone,
  holdingOf,
  lineLabel,
  rateOf,
  rateTone,
  shownAmount,
  wordingOf,
} from '@/lib/position-view.ts';

type Line = PositionView['lines'][number];

/** Amount, value and rate of one line; on a loan the rate is what it costs. */
function lineFigures(line: Line, money: Money): JSX.Element {
  return (
    <>
      {shownAmount(line)}
      {line.valueUsd === null ? null : <span className="ml-2 text-xs text-mute">{money.format(line.valueUsd)}</span>}
      {line.apy === null ? null : (
        <span className={cn('ml-2 text-xs', line.role === 'borrowed' ? 'text-warn' : rateTone(line.apy))}>
          {line.role === 'borrowed' ? 'costs ' : ''}
          {formatPercent(line.apy)}
        </span>
      )}
    </>
  );
}

/** Everything about a position, one fact per line. */
function factsOf(position: PositionView, money: Money): Fact[] {
  const wording = wordingOf(position);
  const { next, health } = position;
  const lines = position.lines.map((line) => ({
    label: lineLabel(line.role, position),
    value: lineFigures(line, money),
  }));
  const rate = position.apy && {
    label: wording.yieldLabel,
    value: `${formatPercent(position.apy)} APR`,
    className: rateTone(position.apy),
  };
  const loan = health && {
    label: 'Health factor',
    value: health.factor ?? 'No debt',
    className: health.factor === null ? 'text-ink' : healthTone(health.factor),
  };
  const change = next && {
    label: wording.next,
    value: (
      <>
        {shownAmount(next)} <span className="text-xs text-mute">next on {formatDate(next.at)}</span>
      </>
    ),
  };
  return [...lines, ...[rate, loan, change].filter((fact) => fact !== null && fact !== '')];
}

/** The validators, pools or accounts behind a position; the ones power is lent to are the delegations. */
function Counterparties({ position }: Readonly<{ position: PositionView }>): JSX.Element | null {
  const { entries } = position;
  if (entries.length === 0 || position.lines.some((l) => l.role === 'delegated-out')) return null;
  const wording = wordingOf(position);
  return (
    <div>
      <p className="text-xs text-mute">
        {entries.length} {entries.length === 1 ? wording.entries[0] : wording.entries[1]}
      </p>
      <ul className="mt-1 space-y-1">
        {entries.map((e) => (
          <li key={e.name} className="flex justify-between gap-4 tabular-nums">
            {/* min-w-0: a long validator address is cut, instead of widening the page on phones. */}
            <span className="min-w-0 truncate text-sub" title={e.name}>
              {wording.at}
              {e.name}
            </span>
            <span className="shrink-0 text-ink">
              {shownAmount(e)}
              {e.apr === null ? null : <span className="ml-2 text-xs">{formatPercent(e.apr)} APR</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PositionDetails({ position }: Readonly<{ position: PositionView }>): JSX.Element {
  const money = useMoney();
  const { note } = wordingOf(position);
  return (
    <div className="space-y-3">
      <Facts rows={factsOf(position, money)} />
      <Counterparties position={position} />
      <div className="space-y-1 text-xs text-mute">
        {position.apy !== null && note !== null ? <p>{note}</p> : null}
        {position.apy === null && hasLoan(position) ? (
          <p>No yearly return: the rate of a deposit or the cost of a loan here is not known.</p>
        ) : null}
        <p>Updated {formatDate(position.updatedAt)}</p>
      </div>
    </div>
  );
}

/** What asks for attention without opening the row: the loan's health, the next payment on its way. */
function Notice({ position }: Readonly<{ position: PositionView }>): JSX.Element | null {
  const { next, health } = position;
  if (next) {
    return (
      <span className="block text-xs text-sub">
        {wordingOf(position).next}: {shownAmount(next)} on {formatDate(next.at)}
      </span>
    );
  }
  const factor = health?.factor ?? null;
  if (factor === null) return null;
  const tone = healthTone(factor);
  return <span className={cn('block text-xs', tone === 'text-ink' ? 'text-mute' : tone)}>Health factor {factor}</span>;
}

/** The network's mark, what it is, then where. */
function Name({
  chainId,
  chainName,
  name,
  where,
  children,
}: Readonly<{
  chainId: string;
  chainName: string;
  name: string;
  where: string;
  children?: JSX.Element | null;
}>): JSX.Element {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <ChainDot chainId={chainId} name={chainName} size="lg" />
      <div className="min-w-0">
        <span className="block truncate font-medium text-ink">{name}</span>
        <span className="block truncate text-xs text-mute">
          {chainName} · {where}
        </span>
        {children}
      </div>
    </div>
  );
}

/** What it is worth, over what it is made of. */
function Worth({ value, parts }: Readonly<{ value: string; parts: readonly string[] }>): JSX.Element {
  return (
    <div className="text-right tabular-nums">
      <div className="font-medium text-ink">{value}</div>
      {parts.map((part) => (
        <div key={part} className="text-xs text-mute">
          {part}
        </div>
      ))}
    </div>
  );
}

const usdOf = (position: PositionView, borrowed: boolean): string =>
  String(
    position.lines
      .filter((l) => (l.role === 'borrowed') === borrowed && l.role !== 'unclaimed')
      .reduce((sum, l) => sum + Number(l.valueUsd ?? '0'), 0),
  );

const COLUMNS = '@xl:grid-cols-[minmax(0,1fr)_9rem_10rem_0.75rem]';
const HEAD: readonly ColumnTitle[] = [{ label: 'Position' }, { label: 'Rate' }, { label: 'Value' }];

function PositionRow({ position }: Readonly<{ position: PositionView }>): JSX.Element {
  const money = useMoney();
  const rate = rateOf(position);
  const parts = hasLoan(position)
    ? [`${money.format(usdOf(position, false))} supplied`, `${money.format(usdOf(position, true))} borrowed`]
    : [holdingOf(position)];
  return (
    <ListTableFold
      columns={COLUMNS}
      label={`${position.label}, ${position.chainName}, ${position.walletLabel}`}
      details={<PositionDetails position={position} />}
    >
      <Name
        chainId={position.chainId}
        chainName={position.chainName}
        name={position.label}
        where={position.walletLabel}
      >
        <>
          <Notice position={position} />
          {rate ? (
            <span className="block text-xs text-sub @xl:hidden">
              {formatPercent(rate.value)} · {rate.note}
            </span>
          ) : null}
        </>
      </Name>
      <div className="hidden text-right tabular-nums @xl:block">
        {rate ? (
          <>
            <div className={rateTone(rate.value)}>{formatPercent(rate.value)}</div>
            <div className="text-xs text-mute">{rate.note}</div>
          </>
        ) : (
          <span className="text-mute">—</span>
        )}
      </div>
      <Worth value={money.format(position.valueUsd)} parts={parts} />
    </ListTableFold>
  );
}

/** The positions of a mechanism: what each is worth and earns; opened, every line of it. */
export function PositionRows({ positions }: Readonly<{ positions: readonly PositionView[] }>): JSX.Element {
  return (
    <ListTable columns={COLUMNS} head={HEAD}>
      {positions.map((p) => (
        <PositionRow key={`${p.walletId}|${p.chainId}|${p.key}`} position={p} />
      ))}
    </ListTable>
  );
}

const LENT_COLUMNS = '@xl:grid-cols-[minmax(0,1fr)_8rem_7rem_9rem]';
const LENT_HEAD: readonly ColumnTitle[] = [
  { label: 'Account' },
  { label: 'Rate' },
  { label: 'Earned' },
  { label: 'Value' },
];

/** The yearly return, or why there is none: no payouts, or too few days of them (or no price). */
function returnLabel(d: Delegation): string {
  if (d.apr !== null) return `${formatPercent(d.apr)} APR`;
  return d.earned ? 'APR not known yet' : 'Not paid';
}

function DelegationRow({ delegation: d }: Readonly<{ delegation: Delegation }>): JSX.Element {
  const money = useMoney();
  const paid = d.earned?.valueUsd ?? null;
  const unpriced = d.earned ? 'No price' : null;
  const earned = paid === null ? unpriced : `+${money.format(paid)}`;
  return (
    <ListTableItem columns={LENT_COLUMNS}>
      <Name chainId={d.chainId} chainName={d.chainName} name={`@${d.account}`} where={d.walletLabel}>
        <span className="block text-xs @xl:hidden">
          <span className="text-sub">{returnLabel(d)}</span>
          {earned === null ? null : <span className="text-gain"> · {earned} in the period</span>}
        </span>
      </Name>
      <span className={cn('hidden text-right tabular-nums @xl:block', d.apr === null ? 'text-mute' : 'text-ink')}>
        {returnLabel(d)}
      </span>
      <div className="hidden text-right tabular-nums @xl:block">
        {earned === null ? (
          <span className="text-mute">—</span>
        ) : (
          <>
            <div className="text-gain">{earned}</div>
            <div className="text-xs text-mute">In the period</div>
          </>
        )}
      </div>
      <Worth value={money.format(d.valueUsd)} parts={[`${formatAmount(d.amount)} ${d.symbol ?? ''}`.trim()]} />
    </ListTableItem>
  );
}

/** The accounts power is lent to, with the yearly return each gives and what it paid. */
export function DelegationRows({ delegations }: Readonly<{ delegations: readonly Delegation[] }>): JSX.Element {
  return (
    <ListTable columns={LENT_COLUMNS} head={LENT_HEAD}>
      {delegations.map((d) => (
        <DelegationRow key={d.key} delegation={d} />
      ))}
    </ListTable>
  );
}

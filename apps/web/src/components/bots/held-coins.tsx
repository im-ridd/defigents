import type { HeldPositionView, HeldSide } from '@defigents/api-contract';
import type { JSX } from 'react';
import { Badge, Card, Stat } from '@/components/ui.tsx';
import { formatPrice, formatUsd, signedUsd } from '@/lib/format.ts';
import { costPerThousand, heldCosts, SIMULATED_COST, type Held, type HeldJudge } from '@/lib/held-coins.ts';
import { percent } from '@/lib/ratios.ts';
import { count } from '@/lib/trials.ts';
import { CapitalChart } from './funding-parts.tsx';
import { Result } from './parts.tsx';

/** What the pages of the paper trials that hold many coins share (ADR 0048, 0059). */

function costHint(held: Held): string {
  const each = costPerThousand(held);
  const expected = formatUsd(String(SIMULATED_COST));
  if (each === null) return `${expected} per $1,000 traded expected`;
  return `${formatUsd(String(each))} per $1,000 traded, ${expected} expected`;
}

function Figures({ held, judge }: Readonly<{ held: Held; judge: HeldJudge }>): JSX.Element {
  const limit = percent(judge.worstFall);
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <Stat label="Result" value={<Result value={held.result} />} hint={`${formatUsd(held.equity)} now`} />
      <Stat label="Funding" value={<Result value={held.funding} />} hint="received minus paid" />
      <Stat label="Costs" value={formatUsd(String(heldCosts(held)))} hint={costHint(held)} />
      <Stat
        label="Deepest fall"
        value={percent(held.deepest)}
        hint={`${percent(held.fall)} now, given up over ${limit}`}
      />
    </div>
  );
}

/** What it made, since it could first open something. */
export function HeldProgress({
  held,
  judge,
  curve,
}: Readonly<{
  held: Held;
  judge: HeldJudge;
  curve: Parameters<typeof CapitalChart>[0]['curve'];
}>): JSX.Element | null {
  if (held.tradingSince === null) return null;
  return (
    <>
      <Figures held={held} judge={judge} />
      <CapitalChart curve={curve} equity={held.equity} />
    </>
  );
}

export function SideBadge({ side }: Readonly<{ side: HeldSide }>): JSX.Element {
  return <Badge tone={side === 'long' ? 'good' : 'bad'}>{side === 'long' ? 'Long' : 'Short'}</Badge>;
}

function HeldCoin({ position, exit }: Readonly<{ position: HeldPositionView; exit: string | undefined }>): JSX.Element {
  const { coin, value, net, mark, entry, stop, price, funding, fees } = position;
  const stopText = Number(stop) === 0 ? 'no stop' : `stop at ${formatPrice(stop)}`;
  return (
    <li className="py-2 text-xs text-zinc-500 tabular-nums">
      <p className="flex items-baseline justify-between gap-3">
        <span className="min-w-0">
          <span className="text-sm font-semibold text-zinc-100">{coin}</span> {formatUsd(value)}
        </span>
        <Result value={net} className="shrink-0 text-sm font-semibold" />
      </p>
      <p className="mt-0.5 text-zinc-400">
        {formatPrice(mark)} now, {formatPrice(entry)} when taken, {stopText}
      </p>
      {exit === undefined ? null : <p className="text-zinc-400">{exit}</p>}
      <p>
        Prices {signedUsd(Number(price))} · funding {signedUsd(Number(funding))} · fees {formatUsd(fees)}
      </p>
    </li>
  );
}

const COLORS: Readonly<Record<HeldSide, string>> = { long: 'text-emerald-300', short: 'text-rose-300' };

interface HeldListProps<P extends HeldPositionView> {
  readonly positions: readonly P[];
  readonly titles: Readonly<Record<HeldSide, string>>;
  /** What closes a position besides its stop. */
  readonly exitOf?: (position: P) => string | undefined;
}

function Side<P extends HeldPositionView>({
  side,
  positions,
  titles,
  exitOf,
}: HeldListProps<P> & Readonly<{ side: HeldSide }>): JSX.Element {
  const held = positions.filter((p) => p.side === side);
  const total = held.reduce((sum, p) => sum + Number(p.value), 0);
  return (
    <section className="min-w-0">
      <h3 className="flex items-baseline justify-between gap-3 text-sm font-medium">
        <span className={COLORS[side]}>{titles[side]}</span>
        <span className="shrink-0 text-xs text-zinc-400 tabular-nums">{formatUsd(String(total))}</span>
      </h3>
      <ul className="mt-1 divide-y divide-zinc-800">
        {held.map((p) => (
          <HeldCoin key={p.coin} position={p} exit={exitOf?.(p)} />
        ))}
      </ul>
    </section>
  );
}

/** The two sides, next to each other where there is room. */
export function HeldNow<P extends HeldPositionView>({
  description,
  estimatedHours,
  ...list
}: HeldListProps<P> & Readonly<{ description: string | undefined; estimatedHours: number }>): JSX.Element {
  const { positions } = list;
  return (
    <Card title={`Held now (${String(positions.length)})`} description={description}>
      {positions.length === 0 ? (
        <p className="text-sm text-zinc-500">Nothing.</p>
      ) : (
        <div className="grid gap-6 sm:grid-cols-2">
          <Side side="long" {...list} />
          <Side side="short" {...list} />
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

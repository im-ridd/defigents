'use client';

import type { TradeOrderView, VenueMarketView, VenuePositionView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { ListTable, ListTableItem, type ColumnTitle } from '@/components/list-table.tsx';
import { Button, cn } from '@/components/ui.tsx';
import { formatAmount, formatPrice, formatUsd, signedUsd } from '@/lib/format.ts';
import { signedPercent } from '@/lib/pnl.ts';
import { positionFigures, type LinkedExit, type PositionFigures } from '@/lib/position.ts';
import { coinOf } from '@/lib/trade.ts';
import { ClosePosition, type CloseChoice } from './close-position.tsx';
import { ExitLine } from './exit-line.tsx';
import { SideBadge } from './perp-row.tsx';
import { pnlTone, RiskRewardBlock } from './risk-reward.tsx';

/** What can be done to a position from here; absent when nothing (trading off, wallet removed). */
export interface PositionActions {
  close: (market: string, choice: CloseChoice) => Promise<void>;
  /** Opens its take profits and stops. */
  exits: (market: string) => void;
  /** The venue takes limits that close (`PerpVenue.bookLimits`). */
  limits: boolean;
}

const ORIGIN: Readonly<Record<TradeOrderView['origin'], string>> = {
  user: 'Opened by you',
  flatten: 'Opened by Flatten',
  guard: 'Opened by the guard',
  bot: 'Opened by a bot',
};

/** Four figures where there is some room; the buttons end the line where they fit too, else they go under it. */
const COLUMNS =
  '@xl:grid-cols-[minmax(0,1fr)_6rem_6.5rem_6rem] @min-[41rem]:grid-cols-[minmax(0,1fr)_6rem_6.5rem_6rem_10rem]';
const WIDE = 'hidden @xl:block';
const HEAD: readonly ColumnTitle[] = [
  { label: 'Position' },
  { label: 'Size' },
  { label: 'Price now' },
  { label: 'PnL' },
  { label: '', className: 'hidden @min-[41rem]:block' },
];
const FIGURE = 'text-right tabular-nums';
const UNDER = 'block text-xs text-sub';

/** A bar that empties as the mark nears the liquidation price: full at 50% away or more. */
function LiquidationBar({ distance, near }: Readonly<{ distance: number; near: boolean }>): JSX.Element {
  const width = Math.min(100, Math.max(4, distance * 2));
  return (
    <span className="block h-1.5 w-full overflow-hidden rounded-full bg-strong" aria-hidden>
      <span
        className={cn('block h-full rounded-full', near ? 'bg-warn' : 'bg-accent/70')}
        style={{ width: `${String(width)}%` }}
      />
    </span>
  );
}

function LiquidationBlock({
  price,
  distance,
  alertAt,
}: Readonly<{ price: string; distance: number | null; alertAt: number }>): JSX.Element {
  const near = distance !== null && distance < alertAt;
  return (
    <div className="space-y-1">
      <p className={cn('flex justify-between tabular-nums', near ? 'text-warn' : 'text-sub')}>
        <span>Liq. {formatPrice(price)}</span>
        <span>{distance === null ? '' : `${distance.toFixed(1)}% away`}</span>
      </p>
      {distance === null ? null : <LiquidationBar distance={distance} near={near} />}
    </div>
  );
}

function ExitsBlock({ exits }: Readonly<{ exits: readonly LinkedExit[] }>): JSX.Element {
  if (exits.length === 0) return <p className="text-mute">No take profit or stop: TP / SL sets them.</p>;
  return (
    <ul className="space-y-1">
      {exits.map((exit) => (
        <li key={exit.id}>
          <ExitLine exit={exit} />
        </li>
      ))}
    </ul>
  );
}

/** Under the figures: the exits that go with it, how far liquidation is, what it risks and aims for. */
function Details({
  position,
  figures,
  alertAt,
}: Readonly<{ position: VenuePositionView; figures: PositionFigures; alertAt: number }>): JSX.Element {
  return (
    <div className="col-span-full grid gap-x-8 gap-y-3 text-xs @xl:grid-cols-2">
      <ExitsBlock exits={figures.exits} />
      <div className="space-y-3">
        {position.liquidationPrice === null ? null : (
          <LiquidationBlock
            price={position.liquidationPrice}
            distance={figures.liquidationDistance}
            alertAt={alertAt}
          />
        )}
        {figures.riskReward === null ? null : <RiskRewardBlock figures={figures.riskReward} />}
      </div>
    </div>
  );
}

function RowActions({
  position,
  market,
  actions,
}: Readonly<{
  position: VenuePositionView;
  market: VenueMarketView | undefined;
  actions: PositionActions;
}>): JSX.Element {
  const [closing, setClosing] = useState(false);
  if (closing) {
    return (
      <div className="col-span-full @xl:max-w-md">
        <ClosePosition
          position={position}
          market={market}
          limits={actions.limits}
          onClose={(choice) => actions.close(position.market, choice)}
          onDone={() => {
            setClosing(false);
          }}
        />
      </div>
    );
  }
  return (
    <div className="col-span-full grid grid-cols-2 gap-2 @xl:w-fit @min-[41rem]:col-span-1 @min-[41rem]:col-start-5 @min-[41rem]:row-start-1 @min-[41rem]:justify-self-end">
      <Button
        variant="secondary"
        className="px-3 whitespace-nowrap"
        onClick={() => {
          actions.exits(position.market);
        }}
      >
        TP / SL
      </Button>
      <Button
        variant="secondary"
        className="px-3 whitespace-nowrap"
        onClick={() => {
          setClosing(true);
        }}
      >
        Close
      </Button>
    </div>
  );
}

/**
 * An open position as on a perp DEX (Agents 3-10): size and value, entry and price now, the PnL in
 * USDC and on the margin, how far liquidation is, the exits that go with it and what each would
 * give, and who opened it.
 */
function PositionRow({
  position,
  market,
  orders,
  alertAt,
  actions,
}: Readonly<{
  position: VenuePositionView;
  /** Its market, with the price now; undefined while it loads. */
  market: VenueMarketView | undefined;
  orders: readonly TradeOrderView[];
  /** Distance to liquidation (percent) under which it shows as near: the guard's alert. */
  alertAt: number;
  actions: PositionActions | undefined;
}>): JSX.Element {
  const coin = coinOf(position.market);
  const mark = market?.mark ?? null;
  const figures = positionFigures(position, mark, orders);
  const pnl = Number(position.unrealizedPnl);
  const size = `${formatAmount(position.size)} ${coin}`;
  const value = formatUsd(position.value);
  const now = mark === null ? '—' : formatPrice(mark);
  const entry = position.entryPrice === null ? '—' : formatPrice(position.entryPrice);
  return (
    <ListTableItem columns={COLUMNS}>
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-ink">
          {coin}
          <SideBadge side={position.side} leverage={position.leverage} />
        </p>
        <p className="mt-0.5 text-xs text-sub">{figures.openedBy === null ? '' : ORIGIN[figures.openedBy]}</p>
        <p className="mt-0.5 text-xs text-sub tabular-nums @xl:hidden">
          {size} · {value}
          <span className="block">
            {entry} → {now}
          </span>
        </p>
      </div>
      <span className={cn(WIDE, FIGURE, 'text-ink')}>
        {value}
        <span className={UNDER}>{size}</span>
      </span>
      <span className={cn(WIDE, FIGURE, 'text-ink')}>
        {now}
        <span className={UNDER}>from {entry}</span>
      </span>
      <span className={cn(FIGURE, 'self-start @xl:self-auto', pnlTone(pnl))}>
        <span className="block font-medium">{signedUsd(pnl)}</span>
        {figures.roePercent === null ? null : (
          <span className="block text-xs" title="On the margin put in">
            {signedPercent(figures.roePercent)}
          </span>
        )}
      </span>
      <Details position={position} figures={figures} alertAt={alertAt} />
      {actions ? <RowActions position={position} market={market} actions={actions} /> : null}
    </ListTableItem>
  );
}

/** The account's open positions, one row each. */
export function PositionsTable({
  positions,
  markets,
  orders,
  alertAt,
  actions,
}: Readonly<{
  positions: readonly VenuePositionView[];
  markets: ReadonlyMap<string, VenueMarketView>;
  orders: readonly TradeOrderView[];
  /** Distance to liquidation (percent) under which a position shows as near. */
  alertAt: (position: VenuePositionView) => number;
  actions: PositionActions | undefined;
}>): JSX.Element {
  return (
    <ListTable columns={COLUMNS} head={HEAD}>
      {positions.map((p) => (
        <PositionRow
          key={p.market}
          position={p}
          market={markets.get(p.market)}
          orders={orders}
          alertAt={alertAt(p)}
          actions={actions}
        />
      ))}
    </ListTable>
  );
}

'use client';

import type { TradeOrderView, VenueMarketView, VenuePositionView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Button, cn } from '@/components/ui.tsx';
import { formatAmount, formatPrice, formatUsd, signedUsd } from '@/lib/format.ts';
import { signedPercent } from '@/lib/pnl.ts';
import { exitSides, positionFigures, type RiskReward } from '@/lib/position.ts';
import { coinOf } from '@/lib/trade.ts';
import { ClosePosition, type CloseChoice } from './close-position.tsx';
import { SideBadge } from './perp-row.tsx';
import { PositionWay } from './position-way.tsx';
import { pnlTone } from './risk-reward.tsx';

/** What can be done to a position from here; absent when nothing (trading off, wallet removed). */
export interface PositionActions {
  close: (market: string, choice: CloseChoice) => Promise<void>;
  /** Opens its take profits and stops. */
  exits: (market: string) => void;
  /** The venue takes limits that close (`PerpVenue.bookLimits`). */
  limits: boolean;
}

const ORIGIN: Readonly<Record<TradeOrderView['origin'], string>> = {
  user: 'opened by you',
  flatten: 'opened by Flatten',
  guard: 'opened by the guard',
  bot: 'opened by a bot',
};

/** How far liquidation is, in words; amber when it is near. */
function Liquidation({
  price,
  distance,
  alertAt,
}: Readonly<{ price: string; distance: number | null; alertAt: number }>): JSX.Element {
  const near = distance !== null && distance < alertAt;
  return (
    <p className={near ? 'text-warn' : 'text-sub'}>
      Liquidation at <span className={near ? '' : 'text-ink'}>{formatPrice(price)}</span>
      {distance === null ? '' : `, ${distance.toFixed(1)}% away`}
    </p>
  );
}

/** What it aims for against what it risks, or the part of it no stop closes. */
function Balance({ figures }: Readonly<{ figures: RiskReward }>): JSX.Element | null {
  const { ratio, stopPnl, stopShare } = figures;
  if (stopPnl !== null && stopShare < 100) {
    return <p className="text-warn">{100 - stopShare}% of it has no stop</p>;
  }
  if (ratio === null) return null;
  return (
    <p className="text-sub">
      Risk to reward <span className="text-ink">1 : {ratio.toFixed(2)}</span>
    </p>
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
      <div className="basis-full @xl:max-w-md">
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
    <div className="grid grid-cols-2 gap-2 max-sm:basis-full sm:ml-auto">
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
 * An open position (Agents 3-10): what it is and who opened it, the PnL in USDC and on the margin,
 * the way from its stop to its take profit with what each would give, how far liquidation is, and
 * what can be done to it.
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
  const what = [
    formatUsd(position.value),
    `${formatAmount(position.size)} ${coin}`,
    ...(figures.openedBy === null ? [] : [ORIGIN[figures.openedBy]]),
  ];
  return (
    <li className="space-y-4 py-5 first:pt-2">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base font-semibold text-ink">
            {coin}
            <SideBadge side={position.side} leverage={position.leverage} />
          </p>
          <p className="mt-1 text-xs text-sub tabular-nums">{what.join(' · ')}</p>
        </div>
        <p className={cn('shrink-0 text-right tabular-nums', pnlTone(pnl))}>
          <span className="block text-lg font-medium">{signedUsd(pnl)}</span>
          {figures.roePercent === null ? null : (
            <span className="block text-xs">{signedPercent(figures.roePercent)} on the margin</span>
          )}
        </p>
      </div>
      <PositionWay position={position} mark={mark} sides={exitSides(figures.exits)} />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-xs tabular-nums">
        {position.liquidationPrice === null ? null : (
          <Liquidation price={position.liquidationPrice} distance={figures.liquidationDistance} alertAt={alertAt} />
        )}
        {figures.riskReward === null ? null : <Balance figures={figures.riskReward} />}
        {actions ? <RowActions position={position} market={market} actions={actions} /> : null}
      </div>
    </li>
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
    <ul className="@container divide-y divide-line">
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
    </ul>
  );
}

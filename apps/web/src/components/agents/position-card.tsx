'use client';

import type { TradeOrderView, VenuePositionView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Badge, Button, cn } from '@/components/ui.tsx';
import { formatAmount, formatDateTime, formatPrice, formatUsd } from '@/lib/format.ts';
import { positionFigures, type LinkedExit, type RiskReward } from '@/lib/position.ts';
import { coinOf } from '@/lib/trade.ts';
import { ClosePosition } from './close-position.tsx';

/** What can be done to a position from here; absent when nothing (trading off, wallet removed). */
export interface PositionActions {
  /** Closes this share (whole percent) at the market. */
  close: (market: string, percent: number) => Promise<void>;
  protect: (market: string) => void;
}

const ORIGIN: Readonly<Record<TradeOrderView['origin'], string>> = {
  user: 'Opened by you',
  flatten: 'Opened by Flatten',
  guard: 'Opened by the guard',
  bot: 'Opened by a bot',
};

const EXIT_LABEL: Readonly<Record<LinkedExit['kind'], string>> = {
  'take-profit': 'TP',
  stop: 'SL',
  trailing: 'Trailing SL',
  breakeven: 'Break-even SL',
  'time-exit': 'Close',
};

function signed(value: number): string {
  return `${value > 0 ? '+' : ''}${formatUsd(String(value))}`;
}

function toneOf(value: number | null): string {
  if (value === null || value === 0) return 'text-zinc-300';
  return value > 0 ? 'text-emerald-300' : 'text-red-300';
}

/** A bar that empties as the mark nears the liquidation price: full at 50% away or more. */
function LiquidationBar({ distance, near }: Readonly<{ distance: number; near: boolean }>): JSX.Element {
  const width = Math.min(100, Math.max(4, distance * 2));
  return (
    <span className="block h-1.5 w-full overflow-hidden rounded-full bg-zinc-800" aria-hidden>
      <span
        className={cn('block h-full rounded-full', near ? 'bg-amber-400' : 'bg-emerald-400/70')}
        style={{ width: `${String(width)}%` }}
      />
    </span>
  );
}

function ExitLine({ exit }: Readonly<{ exit: LinkedExit }>): JSX.Element {
  let where = 'waiting for its stop';
  if (exit.kind === 'time-exit') where = `at ${formatDateTime(exit.closeAt)}`;
  else if (exit.price !== null) where = formatPrice(exit.price);
  return (
    <li className="flex items-baseline justify-between gap-3">
      <span className="text-zinc-400">
        {EXIT_LABEL[exit.kind]} <span className="text-zinc-200 tabular-nums">{where}</span>
      </span>
      <span className={cn('tabular-nums', toneOf(exit.pnl))}>{exit.pnl === null ? '' : signed(exit.pnl)}</span>
    </li>
  );
}

function roeText(roe: number | null): string {
  if (roe === null) return '';
  return `${roe > 0 ? '+' : ''}${roe.toFixed(1)}% on margin`;
}

function LiquidationBlock({
  price,
  distance,
  alertAt,
}: Readonly<{ price: string; distance: number | null; alertAt: number }>): JSX.Element {
  const near = distance !== null && distance < alertAt;
  return (
    <div className="space-y-1">
      <p className={cn('flex justify-between text-xs tabular-nums', near ? 'text-amber-300' : 'text-zinc-400')}>
        <span>Liq. {formatPrice(price)}</span>
        <span>{distance === null ? '' : `${distance.toFixed(1)}% away`}</span>
      </p>
      {distance === null ? null : <LiquidationBar distance={distance} near={near} />}
    </div>
  );
}

function ExitsBlock({ exits }: Readonly<{ exits: readonly LinkedExit[] }>): JSX.Element {
  if (exits.length === 0) {
    return (
      <p className="border-t border-zinc-800 pt-2 text-xs text-zinc-500">No take profit or stop: Protect sets them.</p>
    );
  }
  return (
    <ul className="space-y-1 border-t border-zinc-800 pt-2 text-xs">
      {exits.map((exit) => (
        <ExitLine key={exit.id} exit={exit} />
      ))}
    </ul>
  );
}

function RiskText({ stopPnl }: Readonly<{ stopPnl: number | null }>): JSX.Element {
  if (stopPnl === null) return <span className="text-amber-300">Risk: no stop</span>;
  if (stopPnl >= 0) return <span className="text-emerald-300">Locked in {signed(stopPnl)}</span>;
  return <span className="text-zinc-400">Risk {formatUsd(String(-stopPnl))}</span>;
}

/** Reward over risk from the entry, as the exits stand now. Fees and funding are left out. */
function RiskRewardBlock({ figures }: Readonly<{ figures: RiskReward }>): JSX.Element {
  const { stopPnl, targetPnl, targetShare, ratio } = figures;
  const part = targetShare < 100 ? ` on ${String(targetShare)}%` : '';
  return (
    <div className="space-y-0.5 border-t border-zinc-800 pt-2 text-xs tabular-nums">
      <p className="flex justify-between gap-3">
        <span className="text-zinc-400">Reward / risk</span>
        <span className="font-medium text-zinc-100">{ratio === null ? '—' : `1 : ${ratio.toFixed(2)}`}</span>
      </p>
      <p className="flex justify-between gap-3">
        <RiskText stopPnl={stopPnl} />
        <span className="text-zinc-400">
          {targetPnl === null ? 'Reward: no take profit' : `Reward ${formatUsd(String(targetPnl))}${part}`}
        </span>
      </p>
    </div>
  );
}

function PositionActionsRow({
  position,
  actions,
}: Readonly<{ position: VenuePositionView; actions: PositionActions }>): JSX.Element {
  const [closing, setClosing] = useState(false);
  const { market } = position;
  if (closing) {
    return (
      <ClosePosition
        position={position}
        onClose={(percent) => actions.close(market, percent)}
        onDone={() => {
          setClosing(false);
        }}
      />
    );
  }
  return (
    <div className="grid grid-cols-2 gap-2">
      <Button
        variant="secondary"
        onClick={() => {
          actions.protect(market);
        }}
      >
        Protect
      </Button>
      <Button
        variant="ghost"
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
export function PositionCard({
  position,
  mark,
  orders,
  alertAt,
  actions,
}: Readonly<{
  position: VenuePositionView;
  mark: string | null;
  orders: readonly TradeOrderView[];
  /** Distance to liquidation (percent) under which it shows as near: the guard's alert. */
  alertAt: number;
  actions: PositionActions | undefined;
}>): JSX.Element {
  const coin = coinOf(position.market);
  const figures = positionFigures(position, mark, orders);
  const pnl = Number(position.unrealizedPnl);
  const long = position.side === 'long';
  const leverage = position.leverage === null ? '' : ` ${position.leverage}x`;
  return (
    <li className="space-y-2.5 rounded-xl border border-white/10 bg-white/5 p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <span className="font-semibold text-zinc-50">{coin}-USD</span>
          <Badge tone={long ? 'good' : 'bad'}>
            {long ? 'Long' : 'Short'}
            {leverage}
          </Badge>
        </span>
        <span className="text-xs text-zinc-500">{figures.openedBy === null ? '' : ORIGIN[figures.openedBy]}</span>
      </div>
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-zinc-300 tabular-nums">
            {formatAmount(position.size)} {coin} · {formatUsd(position.value)}
          </p>
          <p className="text-xs text-zinc-400 tabular-nums">
            Entry {position.entryPrice === null ? '—' : formatPrice(position.entryPrice)} → Now{' '}
            {mark === null ? '—' : formatPrice(mark)}
          </p>
        </div>
        <div className={cn('shrink-0 text-right tabular-nums', toneOf(pnl))}>
          <p className="text-base font-semibold">{signed(pnl)}</p>
          <p className="text-xs">{roeText(figures.roePercent)}</p>
        </div>
      </div>
      {position.liquidationPrice === null ? null : (
        <LiquidationBlock price={position.liquidationPrice} distance={figures.liquidationDistance} alertAt={alertAt} />
      )}
      <ExitsBlock exits={figures.exits} />
      {figures.riskReward === null ? null : <RiskRewardBlock figures={figures.riskReward} />}
      {actions ? <PositionActionsRow position={position} actions={actions} /> : null}
    </li>
  );
}

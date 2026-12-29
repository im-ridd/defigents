'use client';

import type {
  PlaceOrderBody,
  TradeOrderView,
  VenueCandlesRange,
  VenueCandlesResponse,
  VenueMarketsResponse,
  VenueMarketView,
  VenuePositionView,
} from '@defigents/api-contract';
import { useCallback, useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, Field, Toggle } from '@/components/ui.tsx';
import { EMPTY_EXITS, exitsOf, priceOnVenue, withoutPrices, type ExitDraft, type ExitFrame } from '@/lib/exit-draft.ts';
import { formatAmount, formatPrice, formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { combinedPosition, heldLeverage, startLeverage, type CombinedPosition } from '@/lib/combined-position.ts';
import {
  coinOf,
  estimateTicket,
  goesAgainst,
  sizeFromCoins,
  sizeFromValue,
  ticketFrame,
  ticketProblem,
  type TicketDraft,
  type TicketEstimate,
  type TicketStart,
} from '@/lib/trade.ts';
import { withLiveClose, type ChartLevel } from '@/lib/price-chart.ts';
import { maxTicketValue, shareOfValue, ticketOutcome, type TicketOutcome } from '@/lib/ticket-outcome.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import type { PerpVenue } from '@/lib/venues.ts';
import { CombinedBlock } from './combined-position.tsx';
import { ExitFields } from './exits.tsx';
import { PriceChart } from './price-chart.tsx';
import { SELECT } from './parts.tsx';
import { RiskRewardBlock } from './risk-reward.tsx';
import { ShareButtons } from './share-buttons.tsx';

type SizeUnit = 'usdc' | 'coin';

const SIDES = [
  { value: 'buy', label: 'Long' },
  { value: 'sell', label: 'Short' },
] as const;
const TYPES = [
  { value: 'market', label: 'Market' },
  { value: 'limit', label: 'Limit' },
] as const;
const DEFAULT_LEVERAGE = 3;

interface FormState {
  market: string;
  side: 'buy' | 'sell';
  type: 'market' | 'limit';
  unit: SizeUnit;
  amount: string;
  price: string;
  postOnly: boolean;
  /** The one chosen by hand; null: that of the position held on the market, or the usual one. */
  leverage: number | null;
  exits: ExitDraft;
}

function sizeOf(form: FormState, market: VenueMarketView): string | null {
  if (form.unit === 'coin') return sizeFromCoins(form.amount, market.lot);
  const reference = form.type === 'limit' ? form.price : market.mark;
  return reference ? sizeFromValue(form.amount, reference, market.lot) : null;
}

function draftOf(form: FormState, size: string | null, leverage: number): TicketDraft {
  return {
    side: form.side,
    type: form.type,
    size: size ?? '',
    price: form.price,
    leverage,
    exits: form.exits,
  };
}

/** The order as the API takes it; null while something is wrong (the page says what). */
function bodyOf(form: FormState, draft: TicketDraft, frame: ExitFrame): PlaceOrderBody | null {
  const exits = exitsOf(form.exits, frame, new Date());
  if ('problem' in exits) return null;
  return {
    market: form.market,
    side: form.side,
    size: draft.size,
    type: form.type,
    ...(form.type === 'limit' ? { price: form.price.trim(), postOnly: form.postOnly } : { postOnly: false }),
    leverage: draft.leverage,
    ...exits.value,
  };
}

function MarketSelect({
  markets,
  closeOnly,
  value,
  onChange,
}: Readonly<{
  markets: readonly VenueMarketView[];
  /** How many more the venue has, where positions are not opened from here. */
  closeOnly: number;
  value: string;
  onChange: (market: string) => void;
}>): JSX.Element {
  return (
    <label className="block text-sm">
      <span className="font-medium text-zinc-200">Market</span>
      <select
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className={SELECT}
      >
        {markets.map((m) => (
          <option key={m.market} value={m.market} disabled={m.mark === null}>
            {m.symbol}-USD {m.mark === null ? '(no price)' : `· ${formatUsd(m.mark)}`}
          </option>
        ))}
      </select>
      {closeOnly > 0 ? (
        <span className="mt-1 block text-xs text-zinc-500">
          Coins with enough trades only: on the other {closeOnly} markets you can close, not open.
        </span>
      ) : null}
    </label>
  );
}

/** What the leverage is for: one per market, so with a position open it is that position's too. */
function LeverageHint({
  value,
  held,
  coin,
  perOrder,
}: Readonly<{ value: number; held: number; coin: string; perOrder: boolean }>): JSX.Element {
  if (perOrder && value !== held) {
    return (
      <span className="mt-1 block text-xs text-zinc-500">
        For this order alone: its margin is added to that of your {coin} position, now at about {held}x.
      </span>
    );
  }
  return value === held ? (
    <span className="mt-1 block text-xs text-zinc-500">The same as your open {coin} position.</span>
  ) : (
    <span className="mt-1 block text-xs text-amber-300">
      The leverage is one per market: this changes it for your whole {coin} position, now at {held}x.
    </span>
  );
}

function LeverageField({
  value,
  min,
  max,
  held,
  coin,
  perOrder,
  onChange,
}: Readonly<{
  value: number;
  min: number;
  max: number;
  /** That of the position open on the market; null without one. */
  held: number | null;
  coin: string;
  /** Each order keeps its own (`PerpVenue.leveragePerOrder`). */
  perOrder: boolean;
  onChange: (leverage: number) => void;
}>): JSX.Element {
  return (
    <label className="block text-sm">
      <span className="flex justify-between font-medium text-zinc-200">
        <span>Leverage</span>
        <span className="text-zinc-100 tabular-nums">{value}x</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        onChange={(event) => {
          onChange(Number(event.target.value));
        }}
        className="mt-2 block w-full accent-emerald-400"
      />
      <span className="mt-1 block text-xs text-zinc-500">
        Isolated margin, {min > 1 ? `from ${String(min)}x ` : ''}up to {max}x on this market.
      </span>
      {held === null ? null : <LeverageHint value={value} held={held} coin={coin} perOrder={perOrder} />}
    </label>
  );
}

function Summary({
  estimate,
  outcome,
  coin,
  size,
  market,
  slippageBps,
  maxValue,
  alone,
}: Readonly<{
  estimate: TicketEstimate | null;
  outcome: TicketOutcome | null;
  coin: string;
  size: string | null;
  /** A market order: expected at the mark, accepted up to the slippage from it. */
  market: boolean;
  slippageBps: number;
  maxValue: string;
  /** No position is open on the market: the order is liquidated on its own. */
  alone: boolean;
}>): JSX.Element {
  const liquidation = outcome?.liquidation ?? null;
  const price = (value: number | undefined): string => (value === undefined ? '—' : formatPrice(String(value)));
  const usd = (value: number | undefined): string => (value === undefined ? '—' : formatUsd(String(value)));
  const rows: [string, string][] = [
    ['Size', size === null ? '—' : `${formatAmount(size)} ${coin}`],
    [market ? 'Expected price ≈' : 'Limit price', price(estimate?.expected)],
    ...(market ? [[`Worst accepted (${String(slippageBps / 100)}%)`, price(estimate?.price)] as [string, string]] : []),
    ['Value ≈', usd(estimate?.expectedValue)],
    ['Margin ≈', usd(estimate?.expectedMargin)],
    ...(alone
      ? [['Liquidation ≈', liquidation === null ? '—' : formatPrice(String(liquidation))] as [string, string]]
      : []),
  ];
  return (
    <div className="rounded-lg bg-zinc-950/60 px-3 py-2 text-sm">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-zinc-400">{label}</dt>
            <dd className="text-right text-zinc-100 tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {outcome?.riskReward ? <RiskRewardBlock figures={outcome.riskReward} className="mt-2" /> : null}
      <p className="mt-2 text-xs text-zinc-500">Before fees and funding. At most {maxValue} USDC per order for now.</p>
    </div>
  );
}

/** The size typed, in USDC or in coins, or a share of what the free margin allows at this leverage. */
function SizeField({
  form,
  leverage,
  coin,
  maxValue,
  onChange,
}: Readonly<{
  form: FormState;
  leverage: number;
  coin: string;
  /** The largest value the free margin allows; null when unknown or none. */
  maxValue: string | null;
  onChange: (patch: Partial<FormState>) => void;
}>): JSX.Element {
  return (
    <div className="space-y-2">
      <Field
        label={form.unit === 'usdc' ? 'Size (USDC)' : `Size (${coin})`}
        inputMode="decimal"
        autoComplete="off"
        value={form.amount}
        onChange={(event) => {
          onChange({ amount: event.target.value });
        }}
        hint={
          maxValue === null
            ? 'Free margin unknown.'
            : `Up to ${maxValue} USDC with the free margin at ${String(leverage)}x.`
        }
      />
      {maxValue === null ? null : (
        <ShareButtons
          label="Share of the largest order"
          all="Max"
          pressed={(share) => form.unit === 'usdc' && form.amount === shareOfValue(maxValue, share)}
          onPick={(share) => {
            onChange({ unit: 'usdc', amount: shareOfValue(maxValue, share) });
          }}
        />
      )}
      <Toggle
        label="Size in"
        options={[
          { value: 'usdc', label: 'USDC' },
          { value: 'coin', label: coin },
        ]}
        value={form.unit}
        onChange={(unit) => {
          onChange({ unit, amount: '' });
        }}
        className="w-fit"
      />
    </div>
  );
}

function PriceFields({
  form,
  postOnly,
  onChange,
}: Readonly<{
  form: FormState;
  /** The venue takes orders that only wait. */
  postOnly: boolean;
  onChange: (patch: Partial<FormState>) => void;
}>): JSX.Element {
  return (
    <>
      <Field
        label="Limit price (USD)"
        inputMode="decimal"
        autoComplete="off"
        value={form.price}
        onChange={(event) => {
          onChange({ price: event.target.value });
        }}
      />
      {postOnly ? (
        <label className="flex items-center gap-2 text-sm text-zinc-300">
          <input
            type="checkbox"
            checked={form.postOnly}
            onChange={(event) => {
              onChange({ postOnly: event.target.checked });
            }}
            className="accent-emerald-400"
          />
          Post only: cancel it rather than take liquidity
        </label>
      ) : null}
    </>
  );
}

/** Reads a market's candles for a range: the API's call, bound to the wallet. */
export type LoadCandles = (market: string, range: VenueCandlesRange) => Promise<VenueCandlesResponse>;

/** The lines of some exits, numbered when they are more than one. */
function exitLevels(kind: ChartLevel['kind'], name: string, exits: TicketOutcome['stops']): ChartLevel[] {
  return exits.map((exit, i) => ({
    kind,
    label: exits.length > 1 ? `${name} ${String(i + 1)}` : name,
    price: exit.price,
  }));
}

/** The order's lines on the chart: where it starts, its take profits, its stops and the liquidation. */
function levelsOf(
  entry: number | null,
  limit: boolean,
  outcome: TicketOutcome | null,
  liquidation: number | null | undefined,
): ChartLevel[] {
  const levels: ChartLevel[] = [];
  if (entry !== null) levels.push({ kind: 'entry', label: limit ? 'Limit' : 'Entry', price: entry });
  if (!outcome) return levels;
  levels.push(...exitLevels('take-profit', 'TP', outcome.takeProfits), ...exitLevels('stop', 'SL', outcome.stops));
  if (liquidation) levels.push({ kind: 'liquidation', label: 'Liq.', price: liquidation });
  return levels;
}

function TicketChart({
  market,
  mark,
  levels,
  loadCandles,
}: Readonly<{
  market: string;
  /** The live mark: the chart's last candle closes at it. */
  mark: string | null;
  levels: readonly ChartLevel[];
  loadCandles: LoadCandles;
}>): JSX.Element {
  const [range, setRange] = useState<VenueCandlesRange>('1d');
  const load = useCallback(() => loadCandles(market, range), [loadCandles, market, range]);
  const candles = useApiData(load, cacheKey('venue-candles', market, range));
  // The candles come with the market asked: the mark of another market must not close them.
  const shown = candles.data?.market === market ? withLiveClose(candles.data.candles, mark) : candles.data?.candles;
  return (
    <PriceChart
      candles={shown}
      levels={levels}
      range={range}
      busy={candles.data === undefined && candles.error === undefined}
      failed={candles.error !== undefined}
      onRange={setRange}
    />
  );
}

/** The market's mark, read again every few seconds while the ticket is open (3-10i). */
function LivePrice({ mark }: Readonly<{ mark: string | null }>): JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="flex items-center gap-1.5 text-xs text-zinc-400">
        <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-emerald-400" />
        Mark price, live
      </span>
      <span className="text-xl font-semibold text-zinc-50 tabular-nums">{mark === null ? '—' : formatPrice(mark)}</span>
    </div>
  );
}

/** The price now as a limit starts from it, written as the venue does; empty without one. */
function limitFrom(market: VenueMarketView | undefined): string {
  return market === undefined || market.mark === null ? '' : priceOnVenue(Number(market.mark), market.price);
}

/** The ticket on another market: what was a price of the old one goes. */
function onMarket(
  form: FormState,
  market: string,
  chosen: VenueMarketView | undefined,
  position: VenuePositionView | undefined,
): Partial<FormState> {
  return {
    market,
    leverage: position || form.leverage === null ? null : Math.min(form.leverage, chosen?.maxLeverage ?? 1),
    price: form.type === 'limit' ? limitFrom(chosen) : '',
    exits: withoutPrices(form.exits),
  };
}

/** The leverages to choose from, and the one chosen: what the position held on the market starts from. */
function leverageOf(
  chosen: number | null,
  position: VenuePositionView | undefined,
  market: VenueMarketView,
  onlyUp: boolean,
): { value: number; min: number; held: number | null } {
  const held = heldLeverage(position);
  const min = onlyUp && held !== null ? held : 1;
  return { value: chosen ?? startLeverage(position, DEFAULT_LEVERAGE, market.maxLeverage), min, held };
}

/** The position the order adds to: none where an order against it would open a second one, which the ticket refuses. */
function joinedBy(
  form: FormState,
  position: VenuePositionView | undefined,
  nets: boolean,
): VenuePositionView | undefined {
  return !nets && goesAgainst(form, position) ? undefined : position;
}

/** The position held with the order in it; null without one, or without a size and a price. */
function withOrder(
  position: VenuePositionView | undefined,
  draft: TicketDraft,
  frame: ExitFrame | null,
  maxLeverage: number,
  ownMargin: boolean,
): CombinedPosition | null {
  if (position === undefined || frame === null) return null;
  const { long, from, size } = frame;
  const order = { long, from, size: size ?? 0, leverage: draft.leverage, ownMargin };
  return combinedPosition(position, order, maxLeverage);
}

/**
 * A new order on a venue: an entry at the market or at a limit, with its exits (take profits and
 * stops held by the venue, the exits the engine keeps). The engine sends it a moment after the
 * passkey confirms it.
 */
export function TradeSheet({
  venue,
  markets,
  free,
  positions,
  orders,
  loadCandles,
  start,
  onClose,
  onPlace,
}: Readonly<{
  venue: PerpVenue;
  markets: VenueMarketsResponse;
  loadCandles: LoadCandles;
  /** The account's free margin (withdrawable), in USDC; null while unknown. */
  free: string | null;
  /** The open positions: an order against one needs no margin for the part it closes. */
  positions: readonly VenuePositionView[];
  /** The wallet's orders: the exits of the open positions are among them. */
  orders: readonly TradeOrderView[];
  /** What it is filled in with at first; every field can still be changed. */
  start?: TicketStart;
  onClose: () => void;
  onPlace: (body: PlaceOrderBody) => Promise<void>;
}>): JSX.Element {
  const openable = markets.markets.filter((m) => m.closeOnly === null);
  const first = openable.find((m) => m.mark !== null) ?? openable[0];
  const [form, setForm] = useState<FormState>({
    market: first?.market ?? '',
    side: 'buy',
    type: 'market',
    unit: 'usdc',
    amount: '',
    price: '',
    postOnly: false,
    leverage: null,
    exits: EMPTY_EXITS,
    ...start,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const patch = (change: Partial<FormState>): void => {
    setForm((previous) => ({ ...previous, ...change }));
  };
  const market = openable.find((m) => m.market === form.market);
  if (!market) {
    return (
      <Sheet open onClose={onClose} title="Trade">
        <Alert tone="warning">{venue.name} lists no market to trade right now.</Alert>
      </Sheet>
    );
  }
  const coin = coinOf(market.market);
  const size = sizeOf(form, market);
  const position = positions.find((p) => p.market === market.market);
  const leverage = leverageOf(form.leverage, position, market, venue.leverageOnlyUp);
  const draft = draftOf(form, size, leverage.value);
  const estimate = market.mark === null ? null : estimateTicket(draft, market.mark, markets.slippageBps);
  const funds = free === null ? undefined : { free, position, leverageOnlyUp: venue.leverageOnlyUp, nets: venue.nets };
  const problem = ticketProblem(draft, market, estimate, markets.maxOrderNotional, funds);
  const frame = ticketFrame(draft, market);
  const outcome = frame === null ? null : ticketOutcome(draft, frame, market.maxLeverage);
  const joined = joinedBy(form, position, venue.nets);
  const combined = withOrder(joined, draft, frame, market.maxLeverage, venue.leveragePerOrder);
  const submit = (): void => {
    const body = frame === null ? null : bodyOf(form, draft, frame);
    if (body === null) return;
    setBusy(true);
    setError(null);
    onPlace(body)
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const typed = form.amount.trim() !== '';
  // The cap counts the worst price the order accepts: above the mark only for a buy at the market.
  const slippage = form.type === 'market' && form.side === 'buy' ? markets.slippageBps : 0;
  return (
    <Sheet open onClose={onClose} title={`Trade on ${venue.name}`}>
      <div className="space-y-4">
        <MarketSelect
          markets={openable}
          closeOnly={markets.markets.length - openable.length}
          value={form.market}
          onChange={(next) => {
            const chosen = openable.find((m) => m.market === next);
            const there = positions.find((p) => p.market === next);
            setForm((previous) => ({ ...previous, ...onMarket(previous, next, chosen, there) }));
          }}
        />
        <LivePrice mark={market.mark} />
        <TicketChart
          market={form.market}
          mark={market.mark}
          levels={levelsOf(
            frame?.from ?? null,
            form.type === 'limit',
            outcome,
            combined ? combined.liquidation : outcome?.liquidation,
          )}
          loadCandles={loadCandles}
        />
        <div className="flex flex-wrap gap-2">
          <Toggle
            label="Side"
            options={SIDES}
            value={form.side}
            onChange={(side) => {
              patch({ side });
            }}
          />
          <Toggle
            label="Order type"
            options={TYPES}
            value={form.type}
            onChange={(type) => {
              // The price now to start from: the user moves it from there.
              patch(type === 'limit' && form.price === '' ? { type, price: limitFrom(market) } : { type });
            }}
          />
        </div>
        {form.type === 'limit' ? <PriceFields form={form} postOnly={venue.bookLimits} onChange={patch} /> : null}
        <SizeField
          form={form}
          leverage={leverage.value}
          coin={coin}
          maxValue={free === null ? null : maxTicketValue(free, leverage.value, markets.maxOrderNotional, slippage)}
          onChange={patch}
        />
        <LeverageField
          {...leverage}
          max={market.maxLeverage}
          coin={coin}
          perOrder={venue.leveragePerOrder}
          onChange={(chosen) => {
            patch({ leverage: chosen });
          }}
        />
        <ExitFields
          venueName={venue.name}
          coin={coin}
          frame={frame}
          draft={form.exits}
          onChange={(change) => {
            setForm((previous) => ({ ...previous, exits: { ...previous.exits, ...change } }));
          }}
        />
        <Summary
          estimate={estimate}
          outcome={outcome}
          coin={coin}
          size={size}
          market={form.type === 'market'}
          slippageBps={markets.slippageBps}
          maxValue={markets.maxOrderNotional}
          alone={joined === undefined}
        />
        <CombinedBlock position={joined} combined={combined} orders={orders} draft={draft} outcome={outcome} />
        {typed && problem ? <Alert tone="warning">{problem}</Alert> : null}
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Button
          className="w-full"
          variant={form.side === 'buy' ? 'primary' : 'danger'}
          busy={busy}
          disabled={problem !== undefined}
          onClick={submit}
        >
          {form.side === 'buy' ? `Long ${coin}` : `Short ${coin}`}
        </Button>
        <p className="text-center text-xs text-zinc-500">
          You confirm with your passkey. A market order {venue.marketOrders}; it is cancelled rather than filled more
          than {markets.slippageBps / 100}% away.
        </p>
      </div>
    </Sheet>
  );
}

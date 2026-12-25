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
import { Alert, Badge, Button, cn, Field, ShowMore, Toggle } from '@/components/ui.tsx';
import { formatAmount, formatPrice, formatDay, formatUsd } from '@/lib/format.ts';
import { originLabel } from '@/lib/emergency.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import {
  coinOf,
  EMPTY_EXITS,
  endReason,
  estimateTicket,
  exitsOf,
  groupOrders,
  isLive,
  isManaged,
  latencyText,
  orderDetail,
  orderState,
  orderTypeLabel,
  sizeFromCoins,
  sizeFromValue,
  ticketProblem,
  type ExitDraft,
  type TicketDraft,
  type TicketEstimate,
} from '@/lib/trade.ts';
import { withLiveClose, type ChartLevel } from '@/lib/price-chart.ts';
import { maxTicketValue, ticketOutcome, type TicketOutcome } from '@/lib/ticket-outcome.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import type { PerpVenue } from '@/lib/venues.ts';
import { ExitFields } from './exits.tsx';
import { PriceChart } from './price-chart.tsx';
import { SELECT } from './parts.tsx';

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
  leverage: number;
  exits: ExitDraft;
}

function sizeOf(form: FormState, market: VenueMarketView): string | null {
  if (form.unit === 'coin') return sizeFromCoins(form.amount, market.lot);
  const reference = form.type === 'limit' ? form.price : market.mark;
  return reference ? sizeFromValue(form.amount, reference, market.lot) : null;
}

function draftOf(form: FormState, size: string | null): TicketDraft {
  return {
    side: form.side,
    type: form.type,
    size: size ?? '',
    price: form.price,
    leverage: form.leverage,
    exits: form.exits,
  };
}

/** The order as the API takes it; null while something is wrong (the page says what). */
function bodyOf(form: FormState, draft: TicketDraft, market: VenueMarketView): PlaceOrderBody | null {
  const reference = form.type === 'limit' ? Number(form.price) : Number(market.mark);
  const exits = exitsOf(form.exits, form.side === 'buy', reference, new Date());
  if ('problem' in exits) return null;
  return {
    market: form.market,
    side: form.side,
    size: draft.size,
    type: form.type,
    ...(form.type === 'limit' ? { price: form.price.trim(), postOnly: form.postOnly } : { postOnly: false }),
    leverage: form.leverage,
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

function LeverageField({
  value,
  max,
  onChange,
}: Readonly<{ value: number; max: number; onChange: (leverage: number) => void }>): JSX.Element {
  return (
    <label className="block text-sm">
      <span className="flex justify-between font-medium text-zinc-200">
        <span>Leverage</span>
        <span className="text-zinc-100 tabular-nums">{value}x</span>
      </span>
      <input
        type="range"
        min={1}
        max={max}
        step={1}
        value={value}
        onChange={(event) => {
          onChange(Number(event.target.value));
        }}
        className="mt-2 block w-full accent-emerald-400"
      />
      <span className="mt-1 block text-xs text-zinc-500">Isolated margin, up to {max}x on this market.</span>
    </label>
  );
}

function signedUsd(value: number): string {
  return `${value > 0 ? '+' : ''}${formatUsd(String(value))}`;
}

function pnlTone(value: number): string {
  return value >= 0 ? 'text-emerald-300' : 'text-red-300';
}

/** What each exit would give from the entry, and reward over risk. */
function Outcomes({ outcome }: Readonly<{ outcome: TicketOutcome }>): JSX.Element | null {
  const { takeProfits, stop, rewardRisk } = outcome;
  if (takeProfits.length === 0 && stop === null) return null;
  const many = takeProfits.length > 1;
  return (
    <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t border-zinc-800 pt-2">
      {takeProfits.map((step, i) => (
        <div key={`${String(step.price)}-${String(i)}`} className="contents">
          <dt className="text-zinc-400">
            TP{many ? ` ${String(i + 1)}` : ''} {formatPrice(String(step.price))}
            {many ? <span className="text-zinc-500"> · {step.percent}%</span> : null}
          </dt>
          <dd className={cn('text-right tabular-nums', pnlTone(step.pnl))}>{signedUsd(step.pnl)}</dd>
        </div>
      ))}
      {stop ? (
        <div className="contents">
          <dt className="text-zinc-400">Stop {formatPrice(String(stop.price))}</dt>
          <dd className={cn('text-right tabular-nums', pnlTone(stop.pnl))}>{signedUsd(stop.pnl)}</dd>
        </div>
      ) : null}
      {rewardRisk === null ? null : (
        <div className="contents">
          <dt className="text-zinc-400">Reward / risk</dt>
          <dd className="text-right text-zinc-100 tabular-nums">1 : {rewardRisk.toFixed(2)}</dd>
        </div>
      )}
    </dl>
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
}: Readonly<{
  estimate: TicketEstimate | null;
  outcome: TicketOutcome | null;
  coin: string;
  size: string | null;
  /** A market order: expected at the mark, accepted up to the slippage from it. */
  market: boolean;
  slippageBps: number;
  maxValue: string;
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
    ['Liquidation ≈', liquidation === null ? '—' : formatPrice(String(liquidation))],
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
      {outcome ? <Outcomes outcome={outcome} /> : null}
      <p className="mt-2 text-xs text-zinc-500">Before fees and funding. At most {maxValue} USDC per order for now.</p>
    </div>
  );
}

/** The size typed, in USDC or in coins, with Max: what the free margin allows at this leverage. */
function SizeField({
  form,
  coin,
  maxValue,
  onChange,
}: Readonly<{
  form: FormState;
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
            : `Up to ${maxValue} USDC with the free margin at ${String(form.leverage)}x.`
        }
      />
      <div className="flex items-center justify-between gap-2">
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
        {maxValue === null ? null : (
          <Button
            variant="ghost"
            onClick={() => {
              onChange({ unit: 'usdc', amount: maxValue });
            }}
          >
            Max
          </Button>
        )}
      </div>
    </div>
  );
}

function PriceFields({
  form,
  onChange,
}: Readonly<{ form: FormState; onChange: (patch: Partial<FormState>) => void }>): JSX.Element {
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
    </>
  );
}

/** Reads a market's candles for a range: the API's call, bound to the wallet. */
export type LoadCandles = (market: string, range: VenueCandlesRange) => Promise<VenueCandlesResponse>;

/** The order's lines on the chart: where it starts, its take profits, its stop and its liquidation. */
function levelsOf(entry: number | null, limit: boolean, outcome: TicketOutcome | null): ChartLevel[] {
  const levels: ChartLevel[] = [];
  if (entry !== null) levels.push({ kind: 'entry', label: limit ? 'Limit' : 'Entry', price: entry });
  if (!outcome) return levels;
  const many = outcome.takeProfits.length > 1;
  outcome.takeProfits.forEach((step, i) => {
    levels.push({ kind: 'take-profit', label: many ? `TP ${String(i + 1)}` : 'TP', price: step.price });
  });
  if (outcome.stop) levels.push({ kind: 'stop', label: 'SL', price: outcome.stop.price });
  if (outcome.liquidation !== null) levels.push({ kind: 'liquidation', label: 'Liq.', price: outcome.liquidation });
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

function positiveOrNull(value: string | null): number | null {
  const number = Number(value);
  return value !== null && Number.isFinite(number) && number > 0 ? number : null;
}

/**
 * A new order on a venue: an entry at the market or at a limit, with its exits (take profits in
 * steps and a stop held by the venue, the exits the engine keeps). The engine sends it a moment
 * after the passkey confirms it.
 */
export function TradeSheet({
  venue,
  markets,
  free,
  positions,
  loadCandles,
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
    leverage: Math.min(DEFAULT_LEVERAGE, first?.maxLeverage ?? 1),
    exits: EMPTY_EXITS,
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
  const draft = draftOf(form, size);
  const estimate = market.mark === null ? null : estimateTicket(draft, market.mark, markets.slippageBps);
  const position = positions.find((p) => p.market === market.market);
  const funds = free === null ? undefined : { free, position, leverageOnlyUp: venue.leverageOnlyUp };
  const problem = ticketProblem(draft, market, estimate, markets.maxOrderNotional, funds);
  // Where the position starts: the limit, or the mark for a market order.
  const reference = form.type === 'limit' ? positiveOrNull(form.price) : positiveOrNull(market.mark);
  const outcome = reference === null ? null : ticketOutcome(draft, reference, market.maxLeverage);
  const submit = (): void => {
    const body = bodyOf(form, draft, market);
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
  return (
    <Sheet open onClose={onClose} title={`Trade on ${venue.name}`}>
      <div className="space-y-4">
        <MarketSelect
          markets={openable}
          closeOnly={markets.markets.length - openable.length}
          value={form.market}
          onChange={(next) => {
            const chosen = openable.find((m) => m.market === next);
            patch({ market: next, leverage: Math.min(form.leverage, chosen?.maxLeverage ?? 1) });
          }}
        />
        <LivePrice mark={market.mark} />
        <TicketChart
          market={form.market}
          mark={market.mark}
          levels={levelsOf(reference, form.type === 'limit', outcome)}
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
              patch({ type });
            }}
          />
        </div>
        {form.type === 'limit' ? <PriceFields form={form} onChange={patch} /> : null}
        <SizeField
          form={form}
          coin={coin}
          maxValue={free === null ? null : maxTicketValue(free, form.leverage, markets.maxOrderNotional)}
          onChange={patch}
        />
        <LeverageField
          value={form.leverage}
          max={market.maxLeverage}
          onChange={(leverage) => {
            patch({ leverage });
          }}
        />
        <ExitFields
          venueName={venue.name}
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
        />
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
          You confirm with your passkey. A market order fills at the book&apos;s best prices, near the mark; it is
          cancelled rather than filled more than {markets.slippageBps / 100}% away.
        </p>
      </div>
    </Sheet>
  );
}

function OrderRow({
  order,
  carrier,
  canCancel,
  onCancel,
}: Readonly<{
  order: TradeOrderView;
  /** For an exit the engine keeps: the latest stop or close it placed. */
  carrier: TradeOrderView | undefined;
  canCancel: boolean;
  onCancel: (id: string) => void;
}>): JSX.Element {
  const state = orderState(order);
  const origin = originLabel(order);
  const live = isLive(order);
  const timing = latencyText(carrier ?? order);
  const timingNote = isManaged(order) ? `last stop: ${timing}` : timing;
  const notes = [
    formatDay(order.createdAt, true),
    origin ?? '',
    endReason(order),
    timing === '' ? '' : timingNote,
  ].filter((part) => part !== '');
  return (
    <li className="flex items-start justify-between gap-3 py-2 text-sm">
      <div className="min-w-0 space-y-0.5">
        <p className="text-zinc-100">
          <span className={cn('font-medium', order.side === 'buy' ? 'text-emerald-300' : 'text-red-300')}>
            {order.side === 'buy' ? 'Buy' : 'Sell'}
          </span>{' '}
          <span className="tabular-nums">
            {formatAmount(order.size)} {coinOf(order.market)}
          </span>{' '}
          <span className="text-zinc-400">
            · {orderTypeLabel(order)} {orderDetail(order)}
          </span>
        </p>
        <p className="text-xs text-zinc-500 tabular-nums">{notes.join(' · ')}</p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <Badge tone={state.tone}>{state.label}</Badge>
        {live && canCancel && !order.cancelRequested ? (
          <button
            type="button"
            onClick={() => {
              onCancel(order.id);
            }}
            className="text-xs text-zinc-400 hover:text-zinc-100"
          >
            Cancel
          </button>
        ) : null}
      </div>
    </li>
  );
}

const PAST_SHOWN = 5;

/** The wallet's orders: the live ones with their cancel, then the last ones done. */
export function OrdersList({
  orders,
  canCancel,
  onCancel,
}: Readonly<{
  orders: readonly TradeOrderView[];
  canCancel: boolean;
  onCancel: (id: string) => Promise<void>;
}>): JSX.Element {
  const [allPast, setAllPast] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (orders.length === 0) return <p className="text-sm text-zinc-500">No orders yet.</p>;
  const { rows, latestCarrier } = groupOrders(orders);
  const live = rows.filter(isLive);
  const past = rows.filter((o) => !isLive(o));
  const shownPast = allPast ? past : past.slice(0, PAST_SHOWN);
  const cancel = (id: string): void => {
    setError(null);
    onCancel(id).catch((failure: unknown) => {
      setError(errorMessage(failure));
    });
  };
  return (
    <div className="space-y-2">
      {error ? <Alert tone="error">{error}</Alert> : null}
      {live.length > 0 ? (
        <ul className="divide-y divide-zinc-800">
          {live.map((o) => (
            <OrderRow key={o.id} order={o} carrier={latestCarrier.get(o.id)} canCancel={canCancel} onCancel={cancel} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-zinc-500">No open orders.</p>
      )}
      {past.length > 0 ? (
        <div>
          <h3 className="pt-2 text-xs font-medium tracking-wide text-zinc-500 uppercase">Past orders</h3>
          <ul className="divide-y divide-zinc-800 opacity-80">
            {shownPast.map((o) => (
              <OrderRow key={o.id} order={o} carrier={latestCarrier.get(o.id)} canCancel={false} onCancel={cancel} />
            ))}
          </ul>
          <ShowMore
            hidden={past.length - shownPast.length}
            open={allPast}
            onToggle={() => {
              setAllPast((open) => !open);
            }}
            what="orders"
          />
        </div>
      ) : null}
    </div>
  );
}

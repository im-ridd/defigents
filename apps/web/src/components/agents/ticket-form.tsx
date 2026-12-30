'use client';

import type { TradeOrderView, VenueMarketsResponse } from '@defigents/api-contract';
import type { JSX } from 'react';
import { Alert, Button, cn, Field, Toggle } from '@/components/ui.tsx';
import { formatAmount, formatPrice, formatUsd } from '@/lib/format.ts';
import { limitFrom, type TicketForm as Form, type TicketReading } from '@/lib/ticket-form.ts';
import { shareOfValue } from '@/lib/ticket-outcome.ts';
import type { Ticket } from '@/lib/use-ticket.ts';
import type { PerpVenue } from '@/lib/venues.ts';
import { CombinedBlock } from './combined-position.tsx';
import { ExitFields } from './exits.tsx';
import { RiskRewardBlock } from './risk-reward.tsx';
import { ShareButtons } from './share-buttons.tsx';

const SIDES = [
  { value: 'buy', label: 'Long', on: 'bg-gain/20 text-gain' },
  { value: 'sell', label: 'Short', on: 'bg-loss/20 text-loss' },
] as const;
const TYPES = [
  { value: 'market', label: 'Market' },
  { value: 'limit', label: 'Limit' },
] as const;

type Change = (patch: Partial<Form>) => void;

/** Long or Short, the first choice of an order: as wide as the ticket, each in its colour. */
function SidePicker({ side, onChange }: Readonly<{ side: Form['side']; onChange: Change }>): JSX.Element {
  return (
    <div role="group" aria-label="Side" className="grid grid-cols-2 gap-1 rounded-xl bg-raised p-1">
      {SIDES.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={side === option.value}
          onClick={() => {
            onChange({ side: option.value });
          }}
          className={cn(
            'rounded-lg py-2.5 text-sm font-semibold transition',
            side === option.value ? option.on : 'text-sub hover:text-ink',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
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
      <span className="mt-1 block text-xs text-mute">
        For this order alone: its margin is added to that of your {coin} position, now at about {held}x.
      </span>
    );
  }
  return value === held ? (
    <span className="mt-1 block text-xs text-mute">The same as your open {coin} position.</span>
  ) : (
    <span className="mt-1 block text-xs text-warn">
      The leverage is one per market: this changes it for your whole {coin} position, now at {held}x.
    </span>
  );
}

function LeverageField({
  reading: { leverage, market, coin },
  perOrder,
  onChange,
}: Readonly<{
  reading: TicketReading;
  /** Each order keeps its own (`PerpVenue.leveragePerOrder`). */
  perOrder: boolean;
  onChange: Change;
}>): JSX.Element {
  const { value, min, held } = leverage;
  const max = market.maxLeverage;
  return (
    <label className="block text-sm">
      <span className="flex justify-between font-medium text-ink">
        <span>Leverage</span>
        <span className="text-ink tabular-nums">{value}x</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        onChange={(event) => {
          onChange({ leverage: Number(event.target.value) });
        }}
        className="mt-2 block w-full accent-accent"
      />
      <span className="mt-1 block text-xs text-mute">
        Isolated margin, {min > 1 ? `from ${String(min)}x ` : ''}up to {max}x on this market.
      </span>
      {held === null ? null : <LeverageHint value={value} held={held} coin={coin} perOrder={perOrder} />}
    </label>
  );
}

/** The size typed, in USDC or in coins, or a share of what the free margin allows at this leverage. */
function SizeField({
  form,
  reading: { coin, leverage, maxValue },
  onChange,
}: Readonly<{ form: Form; reading: TicketReading; onChange: Change }>): JSX.Element {
  return (
    <div className="space-y-2">
      <div className="relative">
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
              : `Up to ${maxValue} USDC with the free margin at ${String(leverage.value)}x.`
          }
        />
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
          className="absolute -top-2 right-0"
        />
      </div>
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
    </div>
  );
}

function PriceFields({
  form,
  postOnly,
  onChange,
}: Readonly<{
  form: Form;
  /** The venue takes orders that only wait. */
  postOnly: boolean;
  onChange: Change;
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
        <label className="flex items-center gap-2 text-sm text-sub">
          <input
            type="checkbox"
            checked={form.postOnly}
            onChange={(event) => {
              onChange({ postOnly: event.target.checked });
            }}
            className="accent-accent"
          />
          Post only: cancel it rather than take liquidity
        </label>
      ) : null}
    </>
  );
}

const priceText = (value: number | null | undefined): string =>
  value === null || value === undefined ? '—' : formatPrice(String(value));
const usdText = (value: number | undefined): string => (value === undefined ? '—' : formatUsd(String(value)));

function Summary({
  form,
  reading: { estimate, outcome, coin, size, joined },
  slippageBps,
  maxValue,
}: Readonly<{ form: Form; reading: TicketReading; slippageBps: number; maxValue: string }>): JSX.Element {
  // A market order is expected at the mark, accepted up to the slippage from it.
  const market = form.type === 'market';
  const rows: [string, string][] = [
    ['Size', size === null ? '—' : `${formatAmount(size)} ${coin}`],
    [market ? 'Expected price ≈' : 'Limit price', priceText(estimate?.expected)],
  ];
  if (market) rows.push([`Worst accepted (${String(slippageBps / 100)}%)`, priceText(estimate?.price)]);
  rows.push(['Value ≈', usdText(estimate?.expectedValue)], ['Margin ≈', usdText(estimate?.expectedMargin)]);
  // With a position on the market the order is not liquidated on its own: the block under it tells.
  if (joined === undefined) rows.push(['Liquidation ≈', priceText(outcome?.liquidation)]);
  return (
    <div className="space-y-3 text-sm">
      {outcome?.riskReward ? <RiskRewardBlock figures={outcome.riskReward} /> : null}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-sub">{label}</dt>
            <dd className="text-right text-ink tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-mute">Before fees and funding. At most {maxValue} USDC per order for now.</p>
    </div>
  );
}

/** What went wrong, what stops the order, or that the last one left. */
function Notices({
  ticket: { form, reading, error, sent },
  blocked,
}: Readonly<{ ticket: Ticket; blocked: string | undefined }>): JSX.Element {
  const typed = form.amount.trim() !== '';
  const problem = blocked ?? (typed ? reading?.problem : undefined);
  return (
    <>
      {problem ? <Alert tone="warning">{problem}</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      {sent ? <Alert tone="success">Order sent. Follow it under Orders.</Alert> : null}
    </>
  );
}

/**
 * A new order on a venue, without its market and chart: an entry at the market or at a limit, with
 * its exits (take profits and stops held by the venue, the exits the engine keeps). The engine sends
 * it a moment after the passkey confirms it.
 */
export function TicketForm({
  ticket,
  venue,
  markets,
  free,
  orders,
  blocked,
}: Readonly<{
  ticket: Ticket;
  venue: PerpVenue;
  markets: VenueMarketsResponse;
  /** The account's free margin, in USDC; null while unknown. */
  free: string | null;
  /** The wallet's orders: the exits of the open positions are among them. */
  orders: readonly TradeOrderView[];
  /** Why no order can leave from here now, or nothing. */
  blocked?: string | undefined;
}>): JSX.Element {
  const { form, reading, patch } = ticket;
  if (reading === null) {
    return <Alert tone="warning">{venue.name} lists no market to trade right now.</Alert>;
  }
  const { coin, market, frame, draft, outcome, joined, combined, problem } = reading;
  const buying = form.side === 'buy';
  return (
    <div className="space-y-4">
      <SidePicker side={form.side} onChange={patch} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Toggle
          label="Order type"
          options={TYPES}
          value={form.type}
          onChange={(type) => {
            // The price now to start from: the user moves it from there.
            patch(type === 'limit' && form.price === '' ? { type, price: limitFrom(market) } : { type });
          }}
        />
        {free === null ? null : <span className="text-sm text-mute tabular-nums">{formatUsd(free)} free</span>}
      </div>
      {form.type === 'limit' ? <PriceFields form={form} postOnly={venue.bookLimits} onChange={patch} /> : null}
      <SizeField form={form} reading={reading} onChange={patch} />
      <LeverageField reading={reading} perOrder={venue.leveragePerOrder} onChange={patch} />
      <ExitFields
        venueName={venue.name}
        coin={coin}
        frame={frame}
        draft={form.exits}
        onChange={(change) => {
          patch({ exits: { ...form.exits, ...change } });
        }}
      />
      <Summary form={form} reading={reading} slippageBps={markets.slippageBps} maxValue={markets.maxOrderNotional} />
      <CombinedBlock position={joined} combined={combined} orders={orders} draft={draft} outcome={outcome} />
      <Notices ticket={ticket} blocked={blocked} />
      <Button
        className="w-full py-3"
        variant={buying ? 'long' : 'short'}
        busy={ticket.busy}
        disabled={problem !== undefined || blocked !== undefined}
        onClick={ticket.submit}
      >
        {buying ? `Long ${coin}` : `Short ${coin}`}
      </Button>
      <p className="text-center text-xs text-mute">
        You confirm with your passkey. A market order {venue.marketOrders}; it is cancelled rather than filled more than{' '}
        {markets.slippageBps / 100}% away.
      </p>
    </div>
  );
}

import type { PlaceOrderBody, VenueMarketsResponse, VenueMarketView, VenuePositionView } from '@defigents/api-contract';
import { combinedPosition, heldLeverage, startLeverage, type CombinedPosition } from './combined-position.ts';
import { EMPTY_EXITS, exitsOf, priceOnVenue, withoutPrices, type ExitDraft, type ExitFrame } from './exit-draft.ts';
import type { LinkedExit } from './position.ts';
import type { ChartLevel } from './price-chart.ts';
import { maxTicketValue, ticketOutcome, type TicketOutcome } from './ticket-outcome.ts';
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
} from './trade.ts';
import type { PerpVenue } from './venues.ts';

/**
 * The order ticket as it is typed, and what it reads as on its market: the same for the panel beside
 * the chart and for the sheet of a phone or of a trade idea.
 */

export type SizeUnit = 'usdc' | 'coin';

export interface TicketForm {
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

export const EMPTY_FORM: TicketForm = {
  market: '',
  side: 'buy',
  type: 'market',
  unit: 'usdc',
  amount: '',
  price: '',
  postOnly: false,
  leverage: null,
  exits: EMPTY_EXITS,
};

const DEFAULT_LEVERAGE = 3;

/** The account and the venue an order is written for. */
export interface TicketContext {
  readonly venue: Pick<PerpVenue, 'leverageOnlyUp' | 'nets' | 'leveragePerOrder'>;
  readonly markets: VenueMarketsResponse;
  /** The account's free margin (withdrawable), in USDC; null while unknown. */
  readonly free: string | null;
  /** The open positions: an order against one needs no margin for the part it closes. */
  readonly positions: readonly VenuePositionView[];
}

/** What a ticket says at the prices of now. */
export interface TicketReading {
  readonly market: VenueMarketView;
  readonly coin: string;
  /** In coins, cut to the lot; null without one. */
  readonly size: string | null;
  readonly leverage: { readonly value: number; readonly min: number; readonly held: number | null };
  readonly draft: TicketDraft;
  readonly estimate: TicketEstimate | null;
  readonly frame: ExitFrame | null;
  readonly outcome: TicketOutcome | null;
  /** What stops the order, or nothing. */
  readonly problem: string | undefined;
  /** The position held on the market. */
  readonly position: VenuePositionView | undefined;
  /** The one the order adds to, and how it would be with the order in it. */
  readonly joined: VenuePositionView | undefined;
  readonly combined: CombinedPosition | null;
  /** The largest value the free margin allows; null when unknown or none. */
  readonly maxValue: string | null;
}

/** The markets a position can be opened on from here. */
export function openMarkets(markets: VenueMarketsResponse): readonly VenueMarketView[] {
  return markets.markets.filter((m) => m.closeOnly === null);
}

/** The market a ticket opens on: that of a position held, else the first one with a price. */
export function firstMarket({ markets, positions }: Pick<TicketContext, 'markets' | 'positions'>): string {
  const openable = openMarkets(markets);
  const held = openable.find((m) => positions.some((p) => p.market === m.market));
  return (held ?? openable.find((m) => m.mark !== null) ?? openable[0])?.market ?? '';
}

function sizeOf(form: TicketForm, market: VenueMarketView): string | null {
  if (form.unit === 'coin') return sizeFromCoins(form.amount, market.lot);
  const reference = form.type === 'limit' ? form.price : market.mark;
  return reference ? sizeFromValue(form.amount, reference, market.lot) : null;
}

function draftOf(form: TicketForm, size: string | null, leverage: number): TicketDraft {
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
export function bodyOf(form: TicketForm, draft: TicketDraft, frame: ExitFrame): PlaceOrderBody | null {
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

/** The price now as a limit starts from it, written as the venue does; empty without one. */
export function limitFrom(market: VenueMarketView | undefined): string {
  return market === undefined || market.mark === null ? '' : priceOnVenue(Number(market.mark), market.price);
}

/** The ticket on another market: what was a price of the old one goes. */
export function onMarket(
  form: TicketForm,
  market: string,
  chosen: VenueMarketView | undefined,
  position: VenuePositionView | undefined,
): Partial<TicketForm> {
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
): TicketReading['leverage'] {
  const held = heldLeverage(position);
  const min = onlyUp && held !== null ? held : 1;
  return { value: chosen ?? startLeverage(position, DEFAULT_LEVERAGE, market.maxLeverage), min, held };
}

/** The position the order adds to: none where an order against it would open a second one, which the ticket refuses. */
function joinedBy(
  form: TicketForm,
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

/** What the ticket says at the prices of now; null when its market cannot be traded. */
export function readTicket(form: TicketForm, { venue, markets, free, positions }: TicketContext): TicketReading | null {
  const market = openMarkets(markets).find((m) => m.market === form.market);
  if (market === undefined) return null;
  const size = sizeOf(form, market);
  const position = positions.find((p) => p.market === market.market);
  const leverage = leverageOf(form.leverage, position, market, venue.leverageOnlyUp);
  const draft = draftOf(form, size, leverage.value);
  const estimate = market.mark === null ? null : estimateTicket(draft, market.mark, markets.slippageBps);
  const funds = free === null ? undefined : { free, position, leverageOnlyUp: venue.leverageOnlyUp, nets: venue.nets };
  const frame = ticketFrame(draft, market);
  const joined = joinedBy(form, position, venue.nets);
  // The cap counts the worst price the order accepts: above the mark only for a buy at the market.
  const slippage = form.type === 'market' && form.side === 'buy' ? markets.slippageBps : 0;
  return {
    market,
    coin: coinOf(market.market),
    size,
    leverage,
    draft,
    estimate,
    frame,
    outcome: frame === null ? null : ticketOutcome(draft, frame, market.maxLeverage),
    problem: ticketProblem(draft, market, estimate, markets.maxOrderNotional, funds),
    position,
    joined,
    combined: withOrder(joined, draft, frame, market.maxLeverage, venue.leveragePerOrder),
    maxValue: free === null ? null : maxTicketValue(free, leverage.value, markets.maxOrderNotional, slippage),
  };
}

/** Lines of one kind, numbered when they are more than one. */
function numbered(kind: ChartLevel['kind'], label: string, prices: readonly number[]): ChartLevel[] {
  const many = prices.length > 1;
  return prices.map((price, i) => ({ kind, label: many ? `${label} ${String(i + 1)}` : label, price }));
}

function exitLevels({ takeProfits, stops }: TicketOutcome, prefix = ''): ChartLevel[] {
  return [
    ...numbered(
      'take-profit',
      `${prefix}TP`,
      takeProfits.map((exit) => exit.price),
    ),
    ...numbered(
      'stop',
      `${prefix}SL`,
      stops.map((exit) => exit.price),
    ),
  ];
}

function liquidationLevel(price: number | string | null | undefined): ChartLevel[] {
  return price === null || price === undefined || Number(price) <= 0
    ? []
    : [{ kind: 'liquidation', label: 'Liq.', price: Number(price) }];
}

/** The order's lines on the sheet's chart: where it starts, its take profits, its stops and the liquidation. */
export function ticketLevels(form: TicketForm, { frame, outcome, combined }: TicketReading): ChartLevel[] {
  if (frame === null) return [];
  const entry: ChartLevel = { kind: 'entry', label: form.type === 'limit' ? 'Limit' : 'Entry', price: frame.from };
  if (outcome === null) return [entry];
  return [entry, ...exitLevels(outcome), ...liquidationLevel(combined ? combined.liquidation : outcome.liquidation)];
}

const HELD_EXIT: Readonly<Record<LinkedExit['kind'], Pick<ChartLevel, 'kind' | 'label'> | null>> = {
  'take-profit': { kind: 'take-profit', label: 'TP' },
  limit: { kind: 'take-profit', label: 'Limit close' },
  stop: { kind: 'stop', label: 'SL' },
  trailing: { kind: 'stop', label: 'Trailing SL' },
  breakeven: { kind: 'stop', label: 'Break-even SL' },
  'time-exit': null,
};

function heldLevels(position: VenuePositionView, exits: readonly LinkedExit[]): ChartLevel[] {
  const entry = position.entryPrice === null ? [] : numbered('held', 'Your entry', [Number(position.entryPrice)]);
  const kinds = Object.entries(HELD_EXIT).flatMap(([kind, level]) => (level === null ? [] : [{ kind, level }]));
  const lines = kinds.flatMap(({ kind, level }) =>
    numbered(
      level.kind,
      level.label,
      exits.filter((e) => e.kind === kind && !e.idle).flatMap((e) => (e.price === null ? [] : [Number(e.price)])),
    ),
  );
  return [...entry, ...lines];
}

/**
 * The lines of the page's chart: the price now, what the wallet holds on the market with its exits,
 * and the order being written, whose exits are "new" beside those of a position.
 */
export function deskLevels(
  form: TicketForm,
  { market, frame, outcome, position, combined }: TicketReading,
  exits: readonly LinkedExit[],
): ChartLevel[] {
  const now = market.mark === null ? [] : numbered('now', 'Now', [Number(market.mark)]);
  const held = position === undefined ? [] : heldLevels(position, exits);
  const limit = form.type === 'limit' && frame !== null ? numbered('entry', 'Limit', [frame.from]) : [];
  const prefix = position === undefined ? '' : 'New ';
  const order = outcome === null ? [] : exitLevels(outcome, prefix);
  // Without a size the order changes nothing yet: the exchange's own liquidation price stands.
  const written = combined === null ? outcome?.liquidation : combined.liquidation;
  const liquidation = outcome === null ? position?.liquidationPrice : written;
  return [...now, ...held, ...limit, ...order, ...liquidationLevel(liquidation)];
}

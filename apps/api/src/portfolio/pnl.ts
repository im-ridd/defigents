import type { CoinHolding, MeasuresView, PnlResponse } from '@defigents/api-contract';
import {
  addDecimals,
  amount as toAmount,
  compareDecimals,
  CostLedger,
  decimal,
  divideDecimals,
  formatUnits,
  multiplyDecimals,
  roundDecimal,
  type DecimalString,
  type LedgerEvent,
  type Measures,
} from '@defigents/core';
import type { LedgerRow } from './pnl-repository.ts';

/**
 * Profit and loss of the coins (Fase 4b, ADR 0028), from the transaction history: each transaction
 * becomes events of the cost ledger (core), with the market value of its coins at its moment.
 * The user's choices of 2026-12-04: average cost; rewards and airdrops cost their value on arrival;
 * coins held beyond what the history explains cost the price of the first day the app saw them;
 * network fees are part of the cost. Pure: prices and rates are given.
 */

export const UNITS = ['usd', 'eur', 'btc'] as const;
export type Unit = (typeof UNITS)[number];

export interface PnlInput {
  /** Movements and fees in time order. */
  readonly rows: readonly LedgerRow[];
  /** Addresses of the workspace's wallets (lower case): transfers between them are not trades. */
  readonly ownAddresses: ReadonlySet<string>;
  /** Decimals of the assets; an asset without them is left out. */
  readonly decimals: ReadonlyMap<string, number>;
  /** Assets that count: priced, not spam. */
  readonly tracked: ReadonlySet<string>;
  /** Dollar price of an asset at a moment, if known. */
  readonly priceAt: (assetId: string, at: Date) => DecimalString | undefined;
  /** Dollars per euro or per bitcoin at a moment, if known. */
  readonly rateAt: (unit: Exclude<Unit, 'usd'>, at: Date) => DecimalString | undefined;
  /** Base units held now per asset (all the wallets in view). */
  readonly held: ReadonlyMap<string, { raw: bigint; decimals: number }>;
  /** When each held asset first showed in a snapshot. */
  readonly firstSeen: ReadonlyMap<string, Date>;
  /** The coins as the home page lists them (values now, members). */
  readonly coins: readonly CoinHolding[];
  /** Dollars per euro and per bitcoin now. */
  readonly ratesNow: Readonly<Record<Exclude<Unit, 'usd'>, DecimalString | null>>;
}

const ZERO = decimal('0');
/** Below this share of the coins held, an unexplained or unpriced part is dust, not worth a mention. */
const MATERIAL = decimal('0.01');
/** Coins without a price when they came in: mentioned from this share of the coin's value. */
const UNPRICED_MATERIAL = decimal('0.05');
const min = (a: DecimalString, b: DecimalString): DecimalString => (compareDecimals(a, b) <= 0 ? a : b);
const TRADES = new Set(['swap', 'trade']);
const CONVERSIONS = new Set(['stake', 'contract']);

/** A dollar value in every unit, each at the rate of the moment. */
function measuresAt(usd: DecimalString, at: Date, input: PnlInput): Measures {
  const out: Record<string, DecimalString | null> = { usd };
  for (const unit of ['eur', 'btc'] as const) {
    const rate = input.rateAt(unit, at);
    out[unit] = rate === undefined ? null : (divideDecimals(usd, rate, 12) ?? null);
  }
  return out;
}

const exact = (raw: string, decimals: number): DecimalString => decimal(formatUnits(toAmount(BigInt(raw), decimals)));

/** The market value of an amount at a moment, null without a price. */
function valueAt(assetId: string, amountOf: DecimalString, at: Date, input: PnlInput): Measures | null {
  const price = input.priceAt(assetId, at);
  return price === undefined ? null : measuresAt(multiplyDecimals(amountOf, price), at, input);
}

interface Move {
  readonly assetId: string;
  readonly amount: DecimalString;
}

/** The tracked coins a transaction moved: out (as positive amounts) and in. */
function movesOf(rows: readonly LedgerRow[], input: PnlInput): { outs: Move[]; ins: Move[] } {
  const outs: Move[] = [];
  const ins: Move[] = [];
  for (const r of rows) {
    const decimals = r.assetId === null ? undefined : input.decimals.get(r.assetId);
    if (r.assetId === null || r.delta === null || decimals === undefined || !input.tracked.has(r.assetId)) continue;
    const signed = exact(r.delta, decimals);
    if (signed.startsWith('-')) outs.push({ assetId: r.assetId, amount: decimal(signed.slice(1)) });
    else ins.push({ assetId: r.assetId, amount: signed });
  }
  return { outs, ins };
}

/** What the coins of a transaction did to the ledger, by its kind. */
function movesToEvents(first: LedgerRow, outs: readonly Move[], ins: readonly Move[], input: PnlInput): LedgerEvent[] {
  const at = first.ts;
  const value = (m: Move): Measures | null => valueAt(m.assetId, m.amount, at, input);
  const both = outs.length > 0 && ins.length > 0;
  if (both && TRADES.has(first.kind)) {
    return [
      ...outs.map((o): LedgerEvent => ({ type: 'dispose', ...o, value: value(o) })),
      ...ins.map((i): LedgerEvent => ({ type: 'acquire', ...i, value: value(i) })),
    ];
  }
  if (both && CONVERSIONS.has(first.kind)) {
    return [{ type: 'convert', out: outs, in: ins.map((i) => ({ ...i, weight: value(i)?.usd ?? null })) }];
  }
  // Between the workspace's own wallets: neither a buy nor a sale.
  if (first.counterparty !== null && input.ownAddresses.has(first.counterparty.toLowerCase())) return [];
  // Coins in from outside cost their value on arrival (rewards and airdrops too); coins sent away leave at cost.
  return [
    ...ins.map((i): LedgerEvent => ({ type: 'acquire', ...i, value: value(i) })),
    ...outs.map((o): LedgerEvent => ({ type: 'remove', ...o })),
  ];
}

/** The events of one transaction, its fee last. */
function eventsOf(rows: readonly LedgerRow[], input: PnlInput): LedgerEvent[] {
  const [first] = rows;
  if (!first) return [];
  const { outs, ins } = movesOf(rows, input);
  const events = movesToEvents(first, outs, ins, input);
  const decimals = input.decimals.get(first.feeAssetId);
  if (first.fee !== null && decimals !== undefined && input.tracked.has(first.feeAssetId)) {
    events.push({ type: 'fee', assetId: first.feeAssetId, amount: exact(first.fee, decimals) });
  }
  return events;
}

/** Rows of the same transaction together, in time order. */
function transactions(rows: readonly LedgerRow[]): LedgerRow[][] {
  const groups = new Map<string, LedgerRow[]>();
  for (const row of rows) {
    const key = `${row.walletId}|${row.chainId}|${row.hash}`;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()];
}

const sub = (a: DecimalString | null, b: DecimalString | null): DecimalString | null =>
  a === null || b === null ? null : addDecimals(a, multiplyDecimals(b, decimal('-1')));
const add = (a: DecimalString | null, b: DecimalString | null): DecimalString | null =>
  a === null || b === null ? null : addDecimals(a, b);
const cents = (value: DecimalString | null, places = 2): DecimalString | null =>
  value === null ? null : roundDecimal(value, places);

/** Places per unit: cents for money, eight decimals for bitcoin. */
const PLACES: Readonly<Record<Unit, number>> = { usd: 2, eur: 2, btc: 8 };

function view(values: Record<Unit, DecimalString | null>): MeasuresView {
  return { usd: cents(values.usd, PLACES.usd), eur: cents(values.eur, PLACES.eur), btc: cents(values.btc, PLACES.btc) };
}

function sumMeasures(items: readonly Measures[]): Record<Unit, DecimalString | null> {
  const out: Record<Unit, DecimalString | null> = { usd: ZERO, eur: ZERO, btc: ZERO };
  for (const item of items) for (const unit of UNITS) out[unit] = add(out[unit], item[unit] ?? null);
  return out;
}

/** A dollar value now in every unit, at today's rates. */
function nowMeasures(usd: DecimalString, input: PnlInput): Record<Unit, DecimalString | null> {
  const eur = input.ratesNow.eur;
  const btc = input.ratesNow.btc;
  return {
    usd,
    eur: eur === null ? null : (divideDecimals(usd, eur, 12) ?? null),
    btc: btc === null ? null : (divideDecimals(usd, btc, 12) ?? null),
  };
}

export function profitAndLoss(input: PnlInput): PnlResponse {
  const ledger = new CostLedger(UNITS);
  for (const tx of transactions(input.rows)) for (const event of eventsOf(tx, input)) ledger.apply(event);
  // Coins held beyond what the history explains: bought the first day the app saw them (decision 3).
  const since = new Map<string, { at: Date; amount: DecimalString }>();
  for (const [assetId, now] of input.held) {
    if (!input.tracked.has(assetId)) continue;
    const held = decimal(formatUnits(toAmount(now.raw, now.decimals)));
    const gap = addDecimals(held, multiplyDecimals(ledger.holding(assetId).amount, decimal('-1')));
    const seen = input.firstSeen.get(assetId);
    if (compareDecimals(gap, ZERO) > 0 && seen) {
      ledger.apply({ type: 'acquire', assetId, amount: gap, value: valueAt(assetId, gap, seen, input) });
      // Dust (staking rewards paid without a transaction, rounding) is not worth a mention.
      if (compareDecimals(gap, multiplyDecimals(held, MATERIAL)) >= 0) since.set(assetId, { at: seen, amount: gap });
    } else if (compareDecimals(gap, ZERO) < 0) {
      ledger.apply({ type: 'remove', assetId, amount: decimal(gap.slice(1)) });
    }
  }
  const holdings = ledger.holdings();
  const coins = input.coins
    .filter((c) => !c.spam && c.valueUsd !== null)
    .map((coin) => {
      const members = coin.assetIds.flatMap((id) => {
        const h = holdings.get(id);
        return h ? [h] : [];
      });
      const value = nowMeasures(decimal(coin.valueUsd ?? '0'), input);
      const cost = sumMeasures(members.map((m) => m.cost));
      const realized = sumMeasures(members.map((m) => m.realized));
      const unrealized = {
        usd: sub(value.usd, cost.usd),
        eur: sub(value.eur, cost.eur),
        btc: sub(value.btc, cost.btc),
      };
      const per = (total: DecimalString | null): DecimalString | null =>
        total === null ? null : (divideDecimals(total, decimal(coin.amount), 12) ?? null);
      const seen = coin.assetIds.flatMap((id) => {
        const s = since.get(id);
        return s ? [{ id, ...s }] : [];
      });
      const now = new Date();
      const seenValue = seen.reduce<DecimalString>((total, s) => {
        const price = input.priceAt(s.id, now);
        return price === undefined ? total : addDecimals(total, multiplyDecimals(s.amount, price));
      }, ZERO);
      const coinValue = decimal(coin.valueUsd ?? '0');
      const share = divideDecimals(seenValue, coinValue, 8);
      // Coins that came in without a price, valued today, as a share of the coin.
      const unpricedValue = coin.assetIds.reduce<DecimalString>((total, id) => {
        const h = holdings.get(id);
        const price = input.priceAt(id, now);
        return h === undefined || price === undefined
          ? total
          : addDecimals(total, multiplyDecimals(min(h.unpriced, h.amount), price));
      }, ZERO);
      const unpricedShare = divideDecimals(unpricedValue, coinValue, 8);
      const material = (part: DecimalString | undefined, floor: DecimalString): boolean =>
        part !== undefined && compareDecimals(part, floor) >= 0;
      return {
        key: coin.key,
        name: coin.name,
        symbol: coin.symbol,
        logoUrl: coin.logoUrl,
        amount: coin.amount,
        value: view(value),
        cost: view(cost),
        unrealized: view(unrealized),
        realized: view(realized),
        averagePrice: { usd: cents(per(cost.usd), 6), eur: cents(per(cost.eur), 6), btc: cents(per(cost.btc), 10) },
        partial: material(unpricedShare, UNPRICED_MATERIAL),
        since:
          seen.length > 0 && material(share, MATERIAL)
            ? new Date(Math.min(...seen.map((s) => s.at.getTime()))).toISOString()
            : null,
        sinceShare:
          seen.length > 0 && share !== undefined && material(share, MATERIAL)
            ? roundDecimal(multiplyDecimals(min(share, decimal('1')), decimal('100')), 0)
            : null,
      };
    });
  const allRealized = sumMeasures([...holdings.values()].map((h) => h.realized));
  const pick = (unit: Unit, field: 'value' | 'cost' | 'unrealized'): DecimalString | null =>
    coins.reduce<DecimalString | null>((total, c) => {
      const v = c[field][unit];
      return add(total, v === null ? null : decimal(v));
    }, ZERO);
  const totals = (field: 'value' | 'cost' | 'unrealized'): MeasuresView =>
    view({ usd: pick('usd', field), eur: pick('eur', field), btc: pick('btc', field) });
  return {
    total: {
      value: totals('value'),
      cost: totals('cost'),
      unrealized: totals('unrealized'),
      realized: view(allRealized),
    },
    coins: coins.toSorted((a, b) => compareDecimals(decimal(b.value.usd ?? '0'), decimal(a.value.usd ?? '0'))),
  };
}

import { z } from 'zod';
import type { Judged } from '../context.ts';
import { parseUnits, wireDecimal } from '../decimal.ts';
import type { Packable } from '../hyperliquid/msgpack.ts';

/**
 * What callers ask to send to Imperial (ADR 0057). Imperial takes no signed orders: these are ours,
 * written so that the policy can judge them, and the engine turns them into Imperial's requests. The
 * signer's answer to one is the permission to send exactly that, and nothing can force it to.
 */

const decimalText = z
  .string()
  .max(40)
  .refine((text) => (parseUnits(text) ?? 0n) > 0n, 'a positive decimal');
const symbol = z.string().regex(/^[A-Za-z0-9]{1,24}$/u);
const side = z.enum(['buy', 'sell']);
const orderId = z.uuid();
const address = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/u);

const entry = z.strictObject({
  kind: z.enum(['market', 'limit']),
  id: orderId,
  side,
  size: decimalText,
  /** The limit, or the worst price of a market order. */
  price: decimalText,
  leverage: z.number().int().min(1).max(100),
});
const exit = z.strictObject({
  kind: z.enum(['take-profit', 'stop']),
  id: orderId,
  side,
  size: decimalText,
  trigger: decimalText,
  /** The worst price once it triggered. */
  price: decimalText,
});
/** Imperial's own trailing stop (ADR 0058): only a distance in dollars, from a price on or at once. */
const trailing = z.strictObject({
  id: orderId,
  side,
  size: decimalText,
  distance: decimalText,
  activation: decimalText.nullable(),
});
const close = z.strictObject({ id: orderId, side, size: decimalText, price: decimalText });

export const imperialOrderSchema = z.discriminatedUnion('type', [
  /** An entry, with at most a take profit and a stop that close all of it. */
  z
    .strictObject({ type: z.literal('open'), symbol, entry, exits: z.array(exit).max(2) })
    .refine(
      ({ entry: e, exits }) => exits.every((x) => x.side !== e.side && x.size === e.size),
      'exits close all of their entry',
    ),
  /** A take profit or a stop on a position. */
  z.strictObject({ type: z.literal('protect'), symbol, exit }),
  z.strictObject({ type: z.literal('trail'), symbol, trailing }),
  z.strictObject({ type: z.literal('close'), symbol, close }),
]);

export const imperialCancelSchema = z.strictObject({
  type: z.literal('cancel'),
  symbol,
  id: orderId,
  /** The order's address on Imperial. */
  order: address,
});

export type ImperialOrder = z.infer<typeof imperialOrderSchema>;
export type ImperialCancel = z.infer<typeof imperialCancelSchema>;

const wire = (text: string): string => wireDecimal(text) ?? '0';
const units = (text: string): bigint => parseUnits(text) ?? 0n;

const exitWire = (value: z.infer<typeof exit>): Readonly<Record<string, Packable>> => ({
  kind: value.kind,
  id: value.id,
  side: value.side,
  size: wire(value.size),
  trigger: wire(value.trigger),
  price: wire(value.price),
});

/** The action written again from what was checked. */
export function canonicalImperialOrder(action: ImperialOrder): Readonly<Record<string, Packable>> {
  const { type, symbol: market } = action;
  switch (type) {
    case 'open': {
      const e = action.entry;
      return {
        type,
        symbol: market,
        entry: {
          kind: e.kind,
          id: e.id,
          side: e.side,
          size: wire(e.size),
          price: wire(e.price),
          leverage: e.leverage,
        },
        exits: action.exits.map(exitWire),
      };
    }
    case 'protect':
      return { type, symbol: market, exit: exitWire(action.exit) };
    case 'trail': {
      const t = action.trailing;
      return {
        type,
        symbol: market,
        trailing: {
          id: t.id,
          side: t.side,
          size: wire(t.size),
          distance: wire(t.distance),
          activation: t.activation === null ? null : wire(t.activation),
        },
      };
    }
    case 'close': {
      const c = action.close;
      return {
        type,
        symbol: market,
        close: { id: c.id, side: c.side, size: wire(c.size), price: wire(c.price) },
      };
    }
  }
}

export const canonicalImperialCancel = (action: ImperialCancel): Readonly<Record<string, Packable>> => ({
  type: action.type,
  symbol: action.symbol,
  id: action.id,
  order: action.order,
});

/**
 * What the policy judges: the entry's leverage first, then its value. Take profits, stops, trailing
 * stops and closes only shrink a position: the engine asks Imperial to close, never to sell.
 */
export function judgedImperial(action: ImperialOrder): Judged[] {
  if (action.type !== 'open') return [{ kind: 'orders', lines: [] }];
  const { symbol: market, entry: e } = action;
  const line = { market, side: e.side, price: units(e.price), size: units(e.size), reduceOnly: false };
  return [
    { kind: 'leverage', market, leverage: e.leverage, cross: false },
    { kind: 'orders', lines: [line] },
  ];
}

import { DEPOSIT_SWAP_TROUBLES, type Alert } from '@defigents/core';
import type { DueAlert } from '@defigents/db';
import { z } from 'zod';

/**
 * The facts of a queued alert, checked before its message is written (ADR 0043): they come from the
 * database, where an older version of the app may have put them.
 */

const Text = z.string().max(200);
/** A decimal the message compares or rounds: anything else would break it. */
const Amount = z
  .string()
  .max(100)
  .regex(/^-?\d+(\.\d+)?$/);
const Leverage = z.number().positive().nullable();
/** Far more than a step of a trial or a ladder of exits writes. */
const MAX_LINES = 30;

const Cause = z.enum([
  'market',
  'limit',
  'take-profit',
  'stop',
  'trailing',
  'breakeven',
  'time-exit',
  'flatten',
  'guard',
  'liquidation',
  'adl',
]);

const Exits = z.array(z.object({ what: Cause, size: Text, how: Text })).max(MAX_LINES);

const AlertSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('agents.transfer.finished'),
    data: z.object({
      outcome: z.enum(['confirmed', 'failed', 'dropped']),
      wallet: Text,
      amount: Text,
      symbol: Text,
      network: Text,
    }),
  }),
  z.object({
    kind: z.literal('agents.wallet.funds'),
    data: z.object({
      direction: z.enum(['in', 'out']),
      wallet: Text,
      network: Text,
      amounts: z.array(Text).min(1).max(MAX_LINES),
    }),
  }),
  z.object({
    kind: z.literal('agents.pause.changed'),
    data: z.object({
      paused: z.boolean(),
      workspace: Text,
      wallet: Text.nullable(),
      channel: z.enum(['app', 'telegram']),
    }),
  }),
  z.object({
    kind: z.literal('agents.trading.order'),
    data: z.object({
      wallet: Text,
      venue: Text,
      market: Text,
      side: z.enum(['buy', 'sell']),
      size: Text,
      notional: Text,
      // Alerts written before ADR 0055 have none of these.
      limitPrice: Text.nullable().default(null),
      leverage: Leverage.default(null),
      moved: z.boolean().default(false),
      exits: Exits.default([]),
    }),
  }),
  z.object({
    kind: z.literal('agents.trading.exits'),
    data: z.object({
      stage: z.enum(['added', 'moved', 'removed']),
      wallet: Text,
      venue: Text,
      market: Text,
      exits: Exits,
    }),
  }),
  z.object({
    kind: z.literal('agents.trading.position'),
    data: z.object({
      change: z.enum(['opened', 'increased', 'reduced', 'closed', 'reversed']),
      side: z.enum(['long', 'short']),
      wallet: Text,
      venue: Text,
      market: Text,
      size: Text,
      price: Text,
      left: Text,
      net: Amount.nullable(),
      leverage: Leverage,
      cause: Cause,
      bot: Text.nullable(),
      filling: z.object({ filled: Text, size: Text }).nullable(),
    }),
  }),
  z.object({
    kind: z.literal('agents.trading.ended'),
    data: z.object({
      outcome: z.enum(['rejected', 'cancelled', 'expired']),
      what: Cause,
      closes: z.boolean(),
      wallet: Text,
      venue: Text,
      market: Text,
      side: z.enum(['buy', 'sell']),
      size: Text,
      filled: Amount,
      reason: z.string().max(500).nullable(),
      bot: Text.nullable(),
    }),
  }),
  z.object({
    kind: z.literal('agents.venue.move'),
    data: z.object({
      direction: z.enum(['deposit', 'withdraw']),
      stage: z.enum(['arrived', 'late', 'returned']),
      wallet: Text,
      venue: Text,
      amount: Text,
      symbol: Text,
      network: Text,
    }),
  }),
  z.object({
    kind: z.literal('agents.trading.foreign'),
    data: z.object({
      wallet: Text,
      venue: Text,
      orders: z.number().int().nonnegative(),
      trades: z.number().int().nonnegative(),
    }),
  }),
  z.object({
    kind: z.literal('agents.trading.unanswered'),
    data: z.object({
      wallet: Text,
      venue: Text,
      market: Text,
      side: z.enum(['buy', 'sell']),
      size: Text,
    }),
  }),
  z.object({
    kind: z.literal('agents.trading.flatten'),
    data: z.object({
      wallet: Text,
      venue: Text,
      outcome: z.enum(['done', 'failed']),
      closed: z.number().int().nonnegative(),
      reason: Text.nullable(),
    }),
  }),
  z.object({
    kind: z.literal('agents.trading.liquidation'),
    data: z.object({
      wallet: Text,
      venue: Text,
      market: Text,
      side: z.enum(['long', 'short']),
      distance: Text,
      liquidationPrice: Text,
      reduced: Text.nullable(),
    }),
  }),
  z.object({
    kind: z.literal('agents.trading.stop-missed'),
    data: z.object({
      wallet: Text,
      venue: Text,
      market: Text,
      side: z.enum(['long', 'short']),
      size: Text,
      trigger: Text,
      again: z.boolean(),
    }),
  }),
  z.object({
    kind: z.literal('agents.trading.key'),
    data: z.object({ wallet: Text, venue: Text, validUntil: Text, reason: Text }),
  }),
  z.object({
    kind: z.literal('agents.trading.swap'),
    data: z.object({
      stage: z.enum(['placed', 'triggered', 'missed', 'confirmed', 'cancelled', 'failed', 'expired']),
      wallet: Text,
      network: Text,
      sold: Text,
      sellSymbol: Text,
      minimum: Text,
      buySymbol: Text,
      reason: Text.nullable(),
      order: z
        .object({
          kind: z.enum(['limit-buy', 'limit-sell', 'stop-loss']),
          pricedSymbol: Text,
          otherSymbol: Text,
          trigger: Text,
          seen: Text.nullable(),
        })
        .nullable()
        // Alerts written before 3-9 have no order.
        .default(null),
    }),
  }),
  z.object({
    kind: z.literal('agents.bot'),
    data: z.object({
      stage: z.enum([
        'started',
        'stopped',
        'paused',
        'resumed',
        'error',
        'loss-limit',
        'mandate',
        'unknown-position',
        'skipped',
        'retired',
      ]),
      wallet: Text,
      strategy: Text,
      market: Text,
      reason: z.string().max(500).nullable(),
    }),
  }),
  z.object({
    kind: z.literal('swap.progress'),
    data: z.object({
      news: z.enum(['received', 'incomplete', 'rest-missing', 'refunding', 'delivered', 'refunded', 'failed', 'late']),
      service: Text,
      sent: Text,
      promised: Text,
      arrived: Text.nullable(),
      refunded: Text.nullable(),
      trouble: z.enum(DEPOSIT_SWAP_TROUBLES).nullable(),
    }),
  }),
  z.object({
    kind: z.literal('paper.bot'),
    data: z.object({
      stage: z.enum(['opened', 'closed', 'blocked', 'stopped', 'error', 'retired']),
      wallet: Text,
      strategy: Text,
      market: Text,
      venue: Text,
      text: z.string().max(500),
    }),
  }),
  z.object({
    kind: z.literal('paper.trial'),
    data: z.object({
      trial: Text,
      lines: z.array(z.string().max(500)).max(MAX_LINES),
      more: z.number().int().nonnegative(),
    }),
  }),
  z.object({
    kind: z.literal('ideas.new'),
    data: z.object({
      id: z.uuid(),
      headline: Text,
      side: z.enum(['long', 'short']),
      lines: z.array(z.string().max(500)).max(MAX_LINES),
      hours: z.number().int().positive(),
      last: z.boolean(),
    }),
  }),
  z.object({
    kind: z.literal('operator.signer.locked'),
    data: z.object({ state: z.enum(['locked', 'uninitialized', 'unreachable']) }),
  }),
  z.object({
    kind: z.literal('operator.job.failing'),
    data: z.object({ job: Text, queue: Text, failures: z.number().int().positive(), error: z.string().max(500) }),
  }),
  z.object({
    kind: z.literal('operator.provider.quota'),
    data: z.object({
      provider: Text,
      period: z.enum(['day', 'month']),
      used: z.number().int().nonnegative(),
      limit: z.number().int().nonnegative(),
    }),
  }),
  z.object({
    kind: z.literal('operator.swap.paused'),
    data: z.object({ provider: Text, opening: z.boolean() }),
  }),
  z.object({
    kind: z.literal('operator.swap.gas'),
    data: z.object({ network: Text, empty: z.boolean() }),
  }),
  z.object({
    kind: z.literal('operator.backup.stale'),
    data: z.object({
      lastAt: z.iso.datetime({ offset: true }).nullable(),
      hours: z.number().int().nonnegative().nullable(),
    }),
  }),
]);

/** The alert a queued row describes; undefined when the row does not match any kind. */
export function parseAlert(row: Pick<DueAlert, 'kind' | 'data'>): Alert | undefined {
  const parsed = AlertSchema.safeParse({ kind: row.kind, data: row.data });
  return parsed.success ? parsed.data : undefined;
}

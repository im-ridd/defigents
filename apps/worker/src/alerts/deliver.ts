import { renderAlert, type Alert, type ChatChannel, type ChatDelivery } from '@defigents/core';
import type { AlertOutcome, DueAlert } from '@defigents/db';
import { ProviderError } from '@defigents/providers';
import { z } from 'zod';

/**
 * Delivery of the queued alerts (ADR 0043): every few seconds the worker takes the due ones, writes
 * each message and sends it. Facts come from the database, so they are checked before rendering:
 * an alert that does not match its kind is dropped, never sent half-written.
 */

const Text = z.string().max(200);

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
    kind: z.literal('agents.trading.swap'),
    data: z.object({
      stage: z.enum(['placed', 'triggered', 'missed', 'confirmed', 'failed', 'expired']),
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
        'retired',
      ]),
      wallet: Text,
      strategy: Text,
      market: Text,
      reason: z.string().max(500).nullable(),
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

export interface AlertQueue {
  due(limit: number): Promise<readonly DueAlert[]>;
  delivered(id: string, outcome: AlertOutcome, error: string | undefined): Promise<void>;
}

export interface DeliveryDeps {
  readonly queue: AlertQueue;
  readonly channel: ChatChannel;
  /** The app's origin, for the link under each message; none in development without it. */
  readonly appUrl: string | undefined;
}

/** Alerts sent in one round: a few a second at most, well under Telegram's limits. */
const ROUND = 20;

/** Failures of the channel as a whole: the round stops and the alerts wait, their attempts untouched. */
function channelDown(error: unknown): boolean {
  return error instanceof ProviderError && (error.kind === 'circuit-open' || error.kind === 'quota-exhausted');
}

/** A refusal of this message: trying again would fail the same way. */
function refused(error: unknown): boolean {
  return error instanceof ProviderError && (error.kind === 'rejected' || error.kind === 'invalid-response');
}

/** What happened to one alert: `stop` ends the round (the channel is down). */
type Attempt = 'sent' | 'not-sent' | 'stop';

async function deliverOne(row: DueAlert, deps: DeliveryDeps): Promise<Attempt> {
  const alert = parseAlert(row);
  if (alert === undefined) {
    await deps.queue.delivered(row.id, 'failed', 'unknown alert');
    return 'not-sent';
  }
  let delivery: ChatDelivery;
  try {
    delivery = await deps.channel.send(row.chatId, renderAlert(alert, deps.appUrl));
  } catch (error) {
    if (channelDown(error)) return 'stop';
    const reason = error instanceof ProviderError ? error.message : 'unexpected error';
    await deps.queue.delivered(row.id, refused(error) ? 'failed' : 'retry', reason);
    return 'not-sent';
  }
  if (delivery === 'sent') {
    await deps.queue.delivered(row.id, 'sent', undefined);
    return 'sent';
  }
  await deps.queue.delivered(row.id, 'failed', delivery);
  return 'not-sent';
}

/** Sends the due alerts; returns how many were sent. */
export async function deliverAlerts(deps: DeliveryDeps): Promise<number> {
  let sent = 0;
  for (const row of await deps.queue.due(ROUND)) {
    const attempt = await deliverOne(row, deps);
    if (attempt === 'stop') break;
    if (attempt === 'sent') sent += 1;
  }
  return sent;
}

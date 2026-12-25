import { ALERT_KINDS, type Alert, type AlertKind, type ChatChannel, type ChatDelivery } from '@defigents/core';
import type { AlertOutcome, DueAlert } from '@defigents/db';
import { ProviderError } from '@defigents/providers';
import { describe, expect, it } from 'vitest';
import { deliverAlerts, parseAlert, type AlertQueue } from './deliver.ts';

const transfer = {
  kind: 'agents.transfer.finished',
  data: { outcome: 'confirmed', wallet: 'Farm', amount: '1', symbol: 'ETH', network: 'Arbitrum' },
};

function queueOf(rows: DueAlert[]): AlertQueue & { outcomes: [string, AlertOutcome, string | undefined][] } {
  const outcomes: [string, AlertOutcome, string | undefined][] = [];
  return {
    outcomes,
    due: () => Promise.resolve(rows),
    delivered: (id, outcome, error) => {
      outcomes.push([id, outcome, error]);
      return Promise.resolve();
    },
  };
}

function channelOf(answer: (chatId: string) => ChatDelivery | Error): ChatChannel & { sent: string[] } {
  const sent: string[] = [];
  return {
    id: 'fake',
    sent,
    poll: () => Promise.resolve({ last: undefined, messages: [] }),
    send: (chatId, html) => {
      const result = answer(chatId);
      if (result instanceof Error) return Promise.reject(result);
      sent.push(html);
      return Promise.resolve(result);
    },
  };
}

const row = (id: string, chatId = '1', alert: { kind: string; data: unknown } = transfer): DueAlert => ({
  id,
  chatId,
  kind: alert.kind,
  data: alert.data,
  attempts: 0,
});

describe('parseAlert', () => {
  it('accepts a known kind with its facts', () => {
    expect(parseAlert(transfer)).toEqual(transfer);
  });

  it('knows every kind core can raise', () => {
    const samples: Record<AlertKind, Alert> = {
      'agents.transfer.finished': {
        kind: 'agents.transfer.finished',
        data: { outcome: 'failed', wallet: 'Farm', amount: '1', symbol: 'ETH', network: 'Base' },
      },
      'agents.pause.changed': {
        kind: 'agents.pause.changed',
        data: { paused: true, workspace: 'Home', wallet: null, channel: 'telegram' },
      },
      'agents.trading.order': {
        kind: 'agents.trading.order',
        data: { wallet: 'Trading', venue: 'Hyperliquid', market: 'BTC', side: 'buy', size: '0.001', notional: '101' },
      },
      'agents.trading.foreign': {
        kind: 'agents.trading.foreign',
        data: { wallet: 'Trading', venue: 'Hyperliquid', orders: 1, trades: 0 },
      },
      'agents.trading.unanswered': {
        kind: 'agents.trading.unanswered',
        data: { wallet: 'Trading', venue: 'Pacifica', market: 'BTC', side: 'buy', size: '0.0002' },
      },
      'agents.trading.flatten': {
        kind: 'agents.trading.flatten',
        data: { wallet: 'Trading', venue: 'Hyperliquid', outcome: 'failed', closed: 1, reason: 'timeout' },
      },
      'agents.trading.liquidation': {
        kind: 'agents.trading.liquidation',
        data: {
          wallet: 'Trading',
          venue: 'Hyperliquid',
          market: 'BTC',
          side: 'short',
          distance: '4.9',
          liquidationPrice: '105000',
          reduced: '0.001',
        },
      },
      'agents.bot': {
        kind: 'agents.bot',
        data: {
          stage: 'paused',
          wallet: 'Bot',
          strategy: 'Trend following v1',
          market: 'BTC',
          reason: 'The wallet was flattened.',
        },
      },
      'agents.trading.swap': {
        kind: 'agents.trading.swap',
        data: {
          stage: 'failed',
          wallet: 'Spot',
          network: 'Base',
          sold: '100',
          sellSymbol: 'USDC',
          minimum: '0.03',
          buySymbol: 'ETH',
          reason: 'the price moved',
          order: { kind: 'limit-buy', pricedSymbol: 'ETH', otherSymbol: 'USDC', trigger: '3000', seen: '2999.5' },
        },
      },
      'operator.signer.locked': { kind: 'operator.signer.locked', data: { state: 'unreachable' } },
      'operator.job.failing': {
        kind: 'operator.job.failing',
        data: { job: 'snapshot', queue: 'portfolio', failures: 3, error: 'timeout' },
      },
      'operator.provider.quota': {
        kind: 'operator.provider.quota',
        data: { provider: 'zerion', period: 'month', used: 10, limit: 10 },
      },
      'operator.backup.stale': {
        kind: 'operator.backup.stale',
        data: { lastAt: '2026-12-16T03:15:00.000Z', hours: 30 },
      },
    };
    for (const kind of ALERT_KINDS) expect(parseAlert(samples[kind])).toEqual(samples[kind]);
  });

  it('refuses unknown kinds and facts that do not match', () => {
    expect(parseAlert({ kind: 'agents.unknown', data: {} })).toBeUndefined();
    expect(parseAlert({ kind: 'operator.signer.locked', data: { state: 'open' } })).toBeUndefined();
  });
});

describe('deliverAlerts', () => {
  it('sends each due alert with a link to the app and marks it sent', async () => {
    const queue = queueOf([row('a')]);
    const channel = channelOf(() => 'sent');
    expect(await deliverAlerts({ queue, channel, appUrl: 'https://app.example' })).toBe(1);
    expect(channel.sent[0]).toContain('<a href="https://app.example/agents">');
    expect(queue.outcomes).toEqual([['a', 'sent', undefined]]);
  });

  it('gives up on a chat that refuses messages and on alerts it cannot read', async () => {
    const queue = queueOf([row('a'), row('b', '1', { kind: 'nope', data: {} })]);
    await deliverAlerts({ queue, channel: channelOf(() => 'unreachable'), appUrl: undefined });
    expect(queue.outcomes).toEqual([
      ['a', 'failed', 'unreachable'],
      ['b', 'failed', 'unknown alert'],
    ]);
  });

  it('retries after an outage, but not a message the service refused', async () => {
    const queue = queueOf([row('a', '1'), row('b', '2')]);
    const channel = channelOf((chatId) =>
      chatId === '1'
        ? new ProviderError('telegram', 'transient', 'timeout')
        : new ProviderError('telegram', 'rejected', 'bad html'),
    );
    await deliverAlerts({ queue, channel, appUrl: undefined });
    expect(queue.outcomes).toEqual([
      ['a', 'retry', 'telegram: timeout'],
      ['b', 'failed', 'telegram: bad html'],
    ]);
  });

  it('stops the round without spending attempts while the service is paused', async () => {
    const queue = queueOf([row('a'), row('b')]);
    const channel = channelOf(() => new ProviderError('telegram', 'circuit-open', 'paused'));
    await deliverAlerts({ queue, channel, appUrl: undefined });
    expect(queue.outcomes).toEqual([]);
  });
});

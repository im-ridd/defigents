import { ALERT_KINDS, type Alert, type AlertKind, type ChatChannel, type ChatDelivery } from '@defigents/core';
import type { AlertOutcome, DueAlert } from '@defigents/db';
import { ProviderError } from '@defigents/providers';
import { describe, expect, it } from 'vitest';
import { parseAlert } from './alert-schema.ts';
import { deliverAlerts, type AlertQueue } from './deliver.ts';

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
        data: {
          wallet: 'Trading',
          venue: 'Hyperliquid',
          market: 'BTC',
          side: 'buy',
          size: '0.001',
          notional: '101',
          limitPrice: '99000',
          leverage: 5,
          moved: true,
          exits: [{ what: 'stop', size: '0.001', how: 'at 95000' }],
        },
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
      'agents.trading.stop-missed': {
        kind: 'agents.trading.stop-missed',
        data: {
          wallet: 'Trading',
          venue: 'Imperial',
          market: 'ZEC',
          side: 'long',
          size: '0.024',
          trigger: '700',
          again: false,
        },
      },
      'agents.trading.key': {
        kind: 'agents.trading.key',
        data: { wallet: 'Trading', venue: 'Arch', validUntil: 'Jan 26, 2027', reason: 'the signer is locked' },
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
      'agents.trading.exits': {
        kind: 'agents.trading.exits',
        data: {
          stage: 'moved',
          wallet: 'Perp',
          venue: 'Pacifica',
          market: 'BTC',
          exits: [{ what: 'stop', size: '0.001', how: 'at 49551' }],
        },
      },
      'agents.trading.position': {
        kind: 'agents.trading.position',
        data: {
          change: 'closed',
          side: 'long',
          wallet: 'Perp',
          venue: 'Pacifica',
          market: 'BTC',
          size: '0.001',
          price: '49517',
          left: '0',
          net: '-0.2049',
          leverage: 10,
          cause: 'stop',
          bot: null,
          filling: { filled: '0.001', size: '0.002' },
        },
      },
      'agents.trading.ended': {
        kind: 'agents.trading.ended',
        data: {
          outcome: 'rejected',
          what: 'limit',
          closes: false,
          wallet: 'Perp',
          venue: 'Pacifica',
          market: 'BTC',
          side: 'buy',
          size: '0.001',
          filled: '0',
          reason: 'not enough margin',
          bot: 'Breakout v1',
        },
      },
      'agents.wallet.funds': {
        kind: 'agents.wallet.funds',
        data: { direction: 'in', wallet: 'Perp', network: 'Solana', amounts: ['5 USDC'] },
      },
      'agents.venue.move': {
        kind: 'agents.venue.move',
        data: {
          direction: 'deposit',
          stage: 'arrived',
          wallet: 'Perp',
          venue: 'Pacifica',
          amount: '5',
          symbol: 'USDC',
          network: 'Solana',
        },
      },
      'swap.progress': {
        kind: 'swap.progress',
        data: {
          news: 'refunded',
          service: 'Relay',
          sent: '0.02 BTC on Bitcoin',
          promised: '0.62 ETH on Ethereum',
          arrived: null,
          refunded: '0.0199 BTC',
          trouble: 'price-moved',
        },
      },
      'paper.bot': {
        kind: 'paper.bot',
        data: {
          stage: 'opened',
          wallet: 'Bot',
          strategy: 'Trend following v1',
          market: 'BTC',
          venue: 'Pacifica',
          text: 'Opened a long of 0.01 at 50000',
        },
      },
      'paper.trial': { kind: 'paper.trial', data: { trial: 'Crowded coins', lines: ['Opened AAA'], more: 2 } },
      'ideas.new': {
        kind: 'ideas.new',
        data: {
          id: '7d1f3a52-5c39-4a0e-9d9d-0f2f0a4f4a11',
          headline: 'ETH broke out of its range',
          side: 'short',
          lines: ['Closed at 2,985.'],
          hours: 4,
          last: false,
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
      'operator.swap.paused': { kind: 'operator.swap.paused', data: { provider: 'relay', opening: false } },
      'operator.swap.gas': { kind: 'operator.swap.gas', data: { network: 'Arbitrum', empty: false } },
      'operator.backup.stale': {
        kind: 'operator.backup.stale',
        data: { lastAt: '2026-12-16T03:15:00.000Z', hours: 30 },
      },
    };
    for (const kind of ALERT_KINDS) expect(parseAlert(samples[kind])).toEqual(samples[kind]);
  });

  it('still reads the orders queued before their price and exits were told', () => {
    const data = { wallet: 'Perp', venue: 'Pacifica', market: 'BTC', side: 'buy', size: '0.001', notional: '50' };
    expect(parseAlert({ kind: 'agents.trading.order', data })?.data).toEqual({
      ...data,
      limitPrice: null,
      leverage: null,
      moved: false,
      exits: [],
    });
  });

  it('refuses unknown kinds and facts that do not match', () => {
    const ended = { outcome: 'expired', what: 'limit', closes: false, wallet: 'P', venue: 'V', market: 'M' };
    const amounts = { side: 'buy', size: '1', filled: 'none', reason: null, bot: null };
    expect(parseAlert({ kind: 'agents.trading.ended', data: { ...ended, ...amounts } })).toBeUndefined();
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

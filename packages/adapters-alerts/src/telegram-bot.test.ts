import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  constantFetch,
  describeChatChannelContract,
  ManualClock,
  replayFetch,
  TEST_API_KEY,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { TELEGRAM_ANSWERED_STATUSES, TelegramBot } from './telegram-bot.ts';

interface Answer {
  readonly status: number;
  readonly body: unknown;
}
const fixtures = JSON.parse(readFileSync(resolve(import.meta.dirname, '../fixtures/telegram-bot.json'), 'utf8')) as {
  exchanges: RecordedExchange[];
  refused: Answer;
  badRequest: Answer;
};

const bot = (fetch: FetchFn) =>
  new TelegramBot({
    http: new HttpClient(new ProviderGate('telegram', DEFAULT_GATE_POLICY, { clock: new ManualClock() }), {
      fetch,
      answeredStatuses: TELEGRAM_ANSWERED_STATUSES,
    }),
    token: TEST_API_KEY,
  });

describeChatChannelContract('Telegram bot', {
  create: bot,
  fetch: replayFetch(fixtures.exchanges),
  after: 100,
  chatId: '555000111',
  refusedFetch: constantFetch(fixtures.refused.status, fixtures.refused.body),
});

describe('TelegramBot', () => {
  it('keeps text messages, says which are private, and moves past every update', async () => {
    const poll = await bot(replayFetch(fixtures.exchanges)).poll(100, 0);
    expect(poll).toEqual({
      last: 103,
      messages: [
        { chatId: '555000111', privateChat: true, text: '/start AbCdEfGhIjKlMnOpQrStUv', username: 'test_user' },
        { chatId: '-1001234567890', privateChat: false, text: '/status', username: undefined },
      ],
    });
  });

  it('reads nothing new as no last update', async () => {
    expect(await bot(constantFetch(200, { ok: true, result: [] })).poll(5, 0)).toEqual({
      last: undefined,
      messages: [],
    });
  });

  it('asks from the start when nothing was read yet', async () => {
    const bodies: unknown[] = [];
    const fetch: FetchFn = (_url, init) => {
      bodies.push(typeof init.body === 'string' ? JSON.parse(init.body) : undefined);
      return constantFetch(200, { ok: true, result: [] })(_url, init);
    };
    await bot(fetch).poll(undefined, 25);
    expect(bodies).toEqual([{ timeout: 25, allowed_updates: ['message'] }]);
  });

  it('reports a message Telegram cannot read as rejected, not as an unreachable chat', async () => {
    await expect(
      bot(constantFetch(fixtures.badRequest.status, fixtures.badRequest.body)).send('1', '<b>'),
    ).rejects.toMatchObject({ kind: 'rejected' });
  });
});

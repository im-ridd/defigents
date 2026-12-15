import type { ChatChannel, ChatMessage, ChatPoll } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { ChatAccounts } from './commands.ts';
import { pollOnce, type TelegramLoopDeps } from './telegram-loop.ts';

const text = (t: string): ChatMessage => ({ chatId: '9', privateChat: true, text: t, username: undefined });

function deps(poll: ChatPoll, accounts: Partial<ChatAccounts> = {}) {
  const sent: string[] = [];
  const asked: (number | undefined)[] = [];
  let position: number | undefined = 41;
  const warnings: string[] = [];
  const channel: ChatChannel = {
    id: 'fake',
    poll: (after) => {
      asked.push(after);
      return Promise.resolve(poll);
    },
    send: (_chat, html) => {
      sent.push(html);
      return Promise.resolve('sent');
    },
  };
  const loop: TelegramLoopDeps = {
    channel,
    accounts: {
      link: () => Promise.resolve(false),
      unlink: () => Promise.resolve(false),
      status: () => Promise.resolve(undefined),
      pauseAll: () => Promise.resolve(undefined),
      ...accounts,
    },
    queue: { due: () => Promise.resolve([]), delivered: () => Promise.resolve() },
    position: {
      get: () => Promise.resolve(position),
      set: (id) => {
        position = id;
        return Promise.resolve();
      },
    },
    appUrl: undefined,
    sleep: () => Promise.resolve(),
    warn: (message) => warnings.push(message),
  };
  return { loop, sent, asked, warnings, position: () => position };
}

describe('pollOnce', () => {
  it('reads after the saved position, answers each message and moves past the batch', async () => {
    const d = deps({ last: 45, messages: [text('/help'), text('/status')] });
    expect(await pollOnce(d.loop, 0)).toBe(2);
    expect(d.asked).toEqual([41]);
    expect(d.sent).toHaveLength(2);
    expect(d.position()).toBe(45);
  });

  it('skips a message whose answer fails, without losing the rest', async () => {
    const d = deps(
      { last: 50, messages: [text('/status'), text('/help')] },
      { status: () => Promise.reject(new Error('db down')) },
    );
    await pollOnce(d.loop, 0);
    expect(d.warnings).toEqual(['telegram command not answered']);
    expect(d.sent).toHaveLength(1);
    expect(d.position()).toBe(50);
  });

  it('keeps the position when nothing came', async () => {
    const d = deps({ last: undefined, messages: [] });
    await pollOnce(d.loop, 0);
    expect(d.position()).toBe(41);
  });
});

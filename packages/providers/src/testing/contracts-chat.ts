import type { ChatChannel } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { FetchFn } from '../http.ts';
import { expectCleanFailure, failureScenarios, type AdapterFactory } from './contracts.ts';
import { ManualClock } from './fixtures.ts';

export interface ChatChannelContract {
  readonly create: AdapterFactory<ChatChannel>;
  /** Answers the recorded requests: a poll after `after` and a message sent to `chatId`. */
  readonly fetch: FetchFn;
  readonly after: number | undefined;
  readonly chatId: string;
  /** Answers a message to a chat that refuses it (the bot blocked). */
  readonly refusedFetch: FetchFn;
}

const CHAT_ID = /^-?\d{1,20}$/;

/** The chat service of the alerts (ADR 0043): reads messages, sends alerts, tells a refused chat from an outage. */
export function describeChatChannelContract(name: string, contract: ChatChannelContract): void {
  describe(`ChatChannel contract: ${name}`, () => {
    const channel = (fetch: FetchFn = contract.fetch) => contract.create(fetch, new ManualClock());

    it('reads the messages with their chat, and where the next read starts', async () => {
      const poll = await channel().poll(contract.after, 0);
      expect(poll.messages.length).toBeGreaterThan(0);
      expect(poll.last).toBeDefined();
      for (const message of poll.messages) {
        expect(message.chatId).toMatch(CHAT_ID);
        expect(typeof message.text).toBe('string');
      }
      if (contract.after !== undefined) expect(poll.last).toBeGreaterThan(contract.after);
    });

    it('sends a message', async () => {
      expect(await channel().send(contract.chatId, '<b>test</b>')).toBe('sent');
    });

    it('says when a chat refuses messages, without throwing', async () => {
      expect(await channel(contract.refusedFetch).send(contract.chatId, 'test')).toBe('unreachable');
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        await expectCleanFailure(async () => {
          await channel(scenario.fetch).poll(contract.after, 0);
          return { failedCount: 0, requested: 1 };
        }, scenario.kinds);
        await expectCleanFailure(async () => {
          await channel(scenario.fetch).send(contract.chatId, 'test');
          return { failedCount: 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}

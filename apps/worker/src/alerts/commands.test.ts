import type { ChatMessage } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { replyTo, type ChatAccounts, type PauseResult, type WorkspaceAgents } from './commands.ts';

const message = (text: string, privateChat = true): ChatMessage => ({
  chatId: '9',
  privateChat,
  text,
  username: 'someone',
});

function accounts(linked: boolean, overrides: Partial<ChatAccounts> = {}): ChatAccounts & { links: string[] } {
  const links: string[] = [];
  const workspaces: WorkspaceAgents[] = [
    { name: 'Main', state: 'active', wallets: 2 },
    { name: 'Lab <x>', state: 'off', wallets: 0 },
  ];
  const pause: PauseResult = { paused: ['Main'], alreadyPaused: [], notAllowed: ['Shared'] };
  return {
    links,
    link: (code) => {
      links.push(code);
      return Promise.resolve(code === 'AbCdEfGhIjKlMnOpQrSt');
    },
    unlink: () => Promise.resolve(linked),
    status: () => Promise.resolve(linked ? workspaces : undefined),
    pauseAll: () => Promise.resolve(linked ? pause : undefined),
    ...overrides,
  };
}

describe('replyTo', () => {
  it('links the chat with a valid code', async () => {
    const store = accounts(false);
    expect(await replyTo(message('/start AbCdEfGhIjKlMnOpQrSt'), store)).toMatch(/^✅ This chat is linked/);
    expect(store.links).toEqual(['AbCdEfGhIjKlMnOpQrSt']);
  });

  it('says when a code expired, and explains how to link without one', async () => {
    expect(await replyTo(message('/start ZZZZZZZZZZZZZZZZZZZZ'), accounts(false))).toMatch(/expired/);
    expect(await replyTo(message('/start'), accounts(false))).toMatch(/not linked/);
  });

  it('tells the state of Agents in each workspace, names escaped', async () => {
    expect(await replyTo(message('/status'), accounts(true))).toBe(
      '<b>Main</b>: Agents running · 2 wallets\n<b>Lab &lt;x&gt;</b>: Agents off',
    );
  });

  it('pauses where the user manages Agents and says where it could not', async () => {
    expect(await replyTo(message('/pause'), accounts(true))).toBe(
      '⏸ Agents paused in Main. Resume it from the app.\nOnly owners and admins can pause Shared.',
    );
  });

  it('answers strangers that the chat is not linked', async () => {
    for (const text of ['/status', '/pause', '/stop']) {
      expect(await replyTo(message(text), accounts(false))).toMatch(/not linked/);
    }
  });

  it('stops the alerts of a linked chat', async () => {
    expect(await replyTo(message('/stop'), accounts(true))).toMatch(/^Alerts stopped/);
  });

  it('stays silent in groups and shows the help for anything else', async () => {
    expect(await replyTo(message('/pause', false), accounts(true))).toBeUndefined();
    expect(await replyTo(message('hi'), accounts(true))).toMatch(/^<b>DeFiGents alerts<\/b>/);
    expect(await replyTo(message('/unlock'), accounts(true))).toMatch(/^<b>DeFiGents alerts<\/b>/);
  });
});

import { escapeHtml, parseChatCommand, type ChatMessage } from '@defigents/core';

/**
 * The bot's commands (ADR 0043): link a chat, read the state of Agents, pause it, forget the chat.
 * Nothing here unlocks, resumes or starts anything: from Telegram the risk only goes down.
 */

/** Agents in one workspace of the user, as `/status` tells it. */
export interface WorkspaceAgents {
  readonly name: string;
  /** `off`: Agents never turned on there. */
  readonly state: 'off' | 'active' | 'paused';
  readonly wallets: number;
}

/** What `/pause` did across the user's workspaces. */
export interface PauseResult {
  readonly paused: readonly string[];
  readonly alreadyPaused: readonly string[];
  /** Workspaces with Agents where the user only views. */
  readonly notAllowed: readonly string[];
}

/** The accounts behind the chats; every method answers undefined for a chat nobody linked. */
export interface ChatAccounts {
  /** True when the code was valid and the chat is now linked. */
  link(code: string, chatId: string, username: string | undefined): Promise<boolean>;
  unlink(chatId: string): Promise<boolean>;
  status(chatId: string): Promise<readonly WorkspaceAgents[] | undefined>;
  pauseAll(chatId: string): Promise<PauseResult | undefined>;
}

const HELP = [
  '<b>DeFiGents alerts</b>',
  '/status: Agents in your workspaces',
  '/pause: pause Agents everywhere you manage it (resume from the app)',
  '/stop: stop the alerts in this chat',
].join('\n');

const NOT_LINKED = 'This chat is not linked. Open DeFiGents, go to Security and connect Telegram.';

const STATES: Readonly<Record<WorkspaceAgents['state'], string>> = {
  off: 'Agents off',
  active: 'Agents running',
  paused: 'Agents paused',
};

function statusText(workspaces: readonly WorkspaceAgents[]): string {
  if (workspaces.length === 0) return 'You have no workspaces.';
  const rows = workspaces.map((w) => {
    const plural = w.wallets === 1 ? '' : 's';
    const wallets = w.state === 'off' ? '' : ` · ${w.wallets} wallet${plural}`;
    return `<b>${escapeHtml(w.name)}</b>: ${STATES[w.state]}${wallets}`;
  });
  return rows.join('\n');
}

const names = (list: readonly string[]): string => list.map((n) => escapeHtml(n)).join(', ');

function pauseText(result: PauseResult): string {
  const lines = [
    result.paused.length > 0 ? `⏸ Agents paused in ${names(result.paused)}. Resume it from the app.` : undefined,
    result.alreadyPaused.length > 0 ? `Already paused in ${names(result.alreadyPaused)}.` : undefined,
    result.notAllowed.length > 0 ? `Only owners and admins can pause ${names(result.notAllowed)}.` : undefined,
  ].filter((line) => line !== undefined);
  return lines.length > 0 ? lines.join('\n') : 'Agents is not on in any of your workspaces.';
}

async function start(message: ChatMessage, code: string | undefined, accounts: ChatAccounts): Promise<string> {
  if (code === undefined) return `${NOT_LINKED}\n\n${HELP}`;
  const linked = await accounts.link(code, message.chatId, message.username);
  return linked
    ? `✅ This chat is linked: alerts will arrive here.\n\n${HELP}`
    : 'This link expired or was already used. Ask for a new one in DeFiGents, under Security.';
}

/** The reply to a message (the help for anything it does not know); undefined in groups, where it stays silent. */
export async function replyTo(message: ChatMessage, accounts: ChatAccounts): Promise<string | undefined> {
  if (!message.privateChat) return undefined;
  const command = parseChatCommand(message.text);
  switch (command?.name) {
    case undefined:
      return HELP;
    case 'help':
      return HELP;
    case 'start':
      return start(message, command.code, accounts);
    case 'status': {
      const workspaces = await accounts.status(message.chatId);
      return workspaces === undefined ? NOT_LINKED : statusText(workspaces);
    }
    case 'pause': {
      const result = await accounts.pauseAll(message.chatId);
      return result === undefined ? NOT_LINKED : pauseText(result);
    }
    case 'stop':
      return (await accounts.unlink(message.chatId))
        ? 'Alerts stopped for this chat. You can link it again from the app.'
        : NOT_LINKED;
  }
}

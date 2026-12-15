import type { Provider } from '../portfolio/ports.ts';

/**
 * The chat service the alerts go through (ADR 0043: a Telegram bot). The worker reads the messages
 * sent to the bot with long polling and sends the alerts; adapters never decide what to send.
 */

/** A text message sent to the bot. */
export interface ChatMessage {
  /** The chat, as the service writes it (an integer, kept as text). */
  readonly chatId: string;
  readonly privateChat: boolean;
  readonly text: string;
  /** The sender's public handle, when they have one. */
  readonly username: string | undefined;
}

/** `unreachable`: the chat refused the message (bot blocked, chat gone); trying again will not help. */
export type ChatDelivery = 'sent' | 'unreachable';

/** What one read of the queue found. */
export interface ChatPoll {
  /** The last update read, messages or not: the next read starts after it. Undefined when none came. */
  readonly last: number | undefined;
  /** The text messages among the updates. */
  readonly messages: readonly ChatMessage[];
}

export interface ChatChannel extends Provider {
  /** Updates after `after` (exclusive), waiting up to `waitSeconds` for the first one. */
  poll(after: number | undefined, waitSeconds: number): Promise<ChatPoll>;
  /** Sends a message in the service's HTML mode. Outages throw. */
  send(chatId: string, html: string): Promise<ChatDelivery>;
}

/** What the bot understands (ADR 0043): reading and lowering the risk, never unlocking or starting. */
export type ChatCommand =
  | { readonly name: 'start'; readonly code: string | undefined }
  | { readonly name: 'status' }
  | { readonly name: 'pause' }
  | { readonly name: 'stop' }
  | { readonly name: 'help' };

const SIMPLE: ReadonlyMap<string, ChatCommand> = new Map(
  (['status', 'pause', 'stop', 'help'] as const).map((name) => [name, { name }]),
);
/** `/name`, optionally `@bot`, then optional arguments. */
const COMMAND = /^\/([a-z]+)(?:@\w+)?(?:\s+(\S+))?\s*$/iu;
/** Link codes are URL-safe base64 (Telegram allows A-Z, a-z, 0-9, _ and - in a start parameter). */
const LINK_CODE = /^[\w-]{16,64}$/u;

/** The command in a message; undefined for anything else (plain text, unknown commands). */
export function parseChatCommand(text: string): ChatCommand | undefined {
  const match = COMMAND.exec(text.trim());
  if (!match) return undefined;
  const name = (match[1] ?? '').toLowerCase();
  const argument = match[2];
  if (name === 'start') {
    return { name, code: argument !== undefined && LINK_CODE.test(argument) ? argument : undefined };
  }
  return SIMPLE.get(name);
}

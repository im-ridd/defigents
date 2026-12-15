import type { AlertCategoryName, TelegramLinkResponse, TelegramResponse } from '@defigents/api-contract';
import { randomToken } from '../auth/crypto.ts';
import { requireRecentReauth, type SessionContext } from '../auth/session.ts';
import type { SessionPolicy } from '../config.ts';
import { NotFoundError, TelegramDisabledError } from '../errors.ts';
import type { TelegramLink } from './telegram-repository.ts';

/** A link must be opened within this time; only its hash is stored. */
export const TELEGRAM_LINK_MINUTES = 10;

export interface TelegramLinks {
  link(userId: string): Promise<TelegramLink | undefined>;
  createCode(userId: string, code: string, expiresAt: Date): Promise<void>;
  unlink(userId: string): Promise<void>;
  setMuted(userId: string, muted: AlertCategoryName[]): Promise<boolean>;
}

export interface TelegramServiceDeps {
  links: TelegramLinks;
  /** Username of the platform's bot; undefined: Telegram is off. */
  bot: string | undefined;
  policy: SessionPolicy;
  now?: (() => Date) | undefined;
}

/**
 * Links the user's Telegram chat (ADR 0043). The API only creates the one-time code: the worker,
 * which holds the bot's token, receives `/start <code>` and links the chat that sent it. Creating
 * a link needs a recent re-authentication, because the chat then receives names and amounts and
 * can pause Agents; unlinking and muting only reduce what it receives.
 */
export class TelegramService {
  readonly #deps: TelegramServiceDeps;
  readonly #now: () => Date;

  constructor(deps: TelegramServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async status(ctx: SessionContext): Promise<TelegramResponse> {
    if (this.#deps.bot === undefined) return { available: false, link: null };
    const link = await this.#deps.links.link(ctx.userId);
    return {
      available: true,
      link: link === undefined ? null : { ...link, linkedAt: link.linkedAt.toISOString() },
    };
  }

  /** A new link replaces the unused one. */
  async createLink(ctx: SessionContext): Promise<TelegramLinkResponse> {
    const bot = this.#deps.bot;
    if (bot === undefined) throw new TelegramDisabledError();
    requireRecentReauth(ctx, this.#deps.policy, this.#now());
    const code = randomToken();
    const expiresAt = new Date(this.#now().getTime() + TELEGRAM_LINK_MINUTES * 60_000);
    await this.#deps.links.createCode(ctx.userId, code, expiresAt);
    return { url: `https://t.me/${bot}?start=${code}`, expiresAt: expiresAt.toISOString() };
  }

  unlink(ctx: SessionContext): Promise<void> {
    return this.#deps.links.unlink(ctx.userId);
  }

  async setMuted(ctx: SessionContext, muted: AlertCategoryName[]): Promise<void> {
    const changed = await this.#deps.links.setMuted(ctx.userId, [...new Set(muted)]);
    if (!changed) throw new NotFoundError('No Telegram chat is linked');
  }
}

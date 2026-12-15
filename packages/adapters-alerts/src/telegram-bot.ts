import type { ChatChannel, ChatDelivery, ChatMessage, ChatPoll } from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';

export const TELEGRAM_API = 'https://api.telegram.org';

/** Refusals Telegram explains in the body: the HttpClient must hand these statuses back. */
export const TELEGRAM_ANSWERED_STATUSES: readonly number[] = [400, 403];

/** Telegram allows 4096 characters in a message; alerts are short, a longer one is cut. */
const MAX_MESSAGE = 4000;
/** Answers that mean "this chat will not take messages": trying again would not help. */
const UNREACHABLE = /blocked|deactivated|chat not found|kicked|not enough rights/iu;

const Refusal = z.object({ ok: z.literal(false), description: z.string().optional() });

const UpdatesSchema = z.object({
  ok: z.literal(true),
  result: z.array(
    z.object({
      update_id: z.number().int().nonnegative(),
      message: z
        .object({
          text: z.string().optional(),
          chat: z.object({ id: z.number().int(), type: z.string() }),
          from: z.object({ username: z.string().optional() }).optional(),
        })
        .optional(),
    }),
  ),
});

const SentSchema = z.object({ ok: z.literal(true), result: z.object({ message_id: z.number().int() }) });

/**
 * The platform's Telegram bot (ADR 0043), through the Bot API: long polling for the commands, plain
 * messages in HTML mode for the alerts. The token travels in the URL, which the HttpClient never
 * logs; create the client with `answeredStatuses: TELEGRAM_ANSWERED_STATUSES` and a timeout longer
 * than the polls' wait.
 */
export class TelegramBot implements ChatChannel {
  readonly id = 'telegram-bot';
  readonly #http: HttpClient;
  readonly #base: string;

  constructor(options: { readonly http: HttpClient; readonly token: string }) {
    this.#http = options.http;
    this.#base = `${TELEGRAM_API}/bot${options.token}`;
  }

  async poll(after: number | undefined, waitSeconds: number): Promise<ChatPoll> {
    const body = await this.#call('getUpdates', {
      ...(after === undefined ? {} : { offset: after + 1 }),
      timeout: waitSeconds,
      allowed_updates: ['message'],
    });
    const parsed = UpdatesSchema.safeParse(body);
    if (!parsed.success) throw this.#refusedOrInvalid(body, 'updates');
    const updates = parsed.data.result;
    const messages: ChatMessage[] = updates.flatMap((u) => {
      const message = u.message;
      if (message?.text === undefined) return [];
      return [
        {
          chatId: String(message.chat.id),
          privateChat: message.chat.type === 'private',
          text: message.text,
          username: message.from?.username,
        },
      ];
    });
    const last = updates.reduce<number | undefined>((top, u) => Math.max(top ?? u.update_id, u.update_id), undefined);
    return { last, messages };
  }

  async send(chatId: string, html: string): Promise<ChatDelivery> {
    const body = await this.#call('sendMessage', {
      chat_id: chatId,
      text: html.slice(0, MAX_MESSAGE),
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    });
    if (SentSchema.safeParse(body).success) return 'sent';
    const refusal = Refusal.safeParse(body);
    if (refusal.success && UNREACHABLE.test(refusal.data.description ?? '')) return 'unreachable';
    throw this.#refusedOrInvalid(body, 'message');
  }

  #call(method: string, body: Record<string, unknown>): Promise<unknown> {
    return this.#http.json({ url: `${this.#base}/${method}`, method: 'POST', body });
  }

  /** A refusal Telegram explained (bad request) or an answer of unknown shape. */
  #refusedOrInvalid(body: unknown, what: string): ProviderError {
    const refusal = Refusal.safeParse(body);
    if (refusal.success) {
      const reason = (refusal.data.description ?? 'refused').slice(0, 120);
      return new ProviderError(this.#http.service, 'rejected', `${what}: ${reason}`);
    }
    return new ProviderError(this.#http.service, 'invalid-response', what);
  }
}

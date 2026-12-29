import { z } from 'zod';
import { isoDate } from './common.ts';

/**
 * Categories of alerts a user can switch off (ADR 0043): `swap` is the swaps with a deposit address
 * (ADR 0056), `paper` what moves no funds (ADR 0055), `ideas` the trades the app suggests (ADR 0064), `operator` only matters to the platform's account.
 */
export const alertCategory = z.enum(['agents', 'swap', 'paper', 'ideas', 'operator']);
export type AlertCategoryName = z.infer<typeof alertCategory>;

/** The user's Telegram chat, if linked, and whether the platform has a bot at all. */
export const telegramResponse = z.object({
  /** False when the platform has no bot: the page says so. */
  available: z.boolean(),
  link: z
    .object({
      username: z.string().nullable(),
      linkedAt: isoDate,
      muted: z.array(alertCategory),
    })
    .nullable(),
});
export type TelegramResponse = z.infer<typeof telegramResponse>;

/** A one-time link that opens the bot and links the chat that presses Start. */
export const telegramLinkResponse = z.object({
  url: z.url(),
  expiresAt: isoDate,
});
export type TelegramLinkResponse = z.infer<typeof telegramLinkResponse>;

export const telegramMutedBody = z.object({ muted: z.array(alertCategory).max(5) });
export type TelegramMutedBody = z.infer<typeof telegramMutedBody>;

import { z } from 'zod';
import { isoDate, uuid } from './common.ts';

/** Invites from the site (ADR 0014): one-time links that open a new, separate account. */
export const inviteStatus = z.enum(['pending', 'used', 'expired', 'revoked']);
export type InviteStatus = z.infer<typeof inviteStatus>;

export const inviteSummary = z.object({
  id: uuid,
  /** Who the invite is for, as written by the inviter. */
  note: z.string().nullable(),
  status: inviteStatus,
  createdAt: isoDate,
  expiresAt: isoDate,
  usedAt: isoDate.nullable(),
});
export type InviteSummary = z.infer<typeof inviteSummary>;

export const invitesResponse = z.object({
  /** False for accounts that were themselves invited: invites do not chain. */
  allowed: z.boolean(),
  maxPending: z.number().int(),
  invites: z.array(inviteSummary),
  /** Whether people can also come without an invite, and where. */
  signup: z.object({ open: z.boolean(), url: z.url() }),
});
export type InvitesResponse = z.infer<typeof invitesResponse>;

export const createInviteBody = z.object({
  note: z.string().trim().max(60).optional(),
});
export type CreateInviteBody = z.infer<typeof createInviteBody>;

/** The link is returned once: only its hash is stored. */
export const createInviteResponse = z.object({
  invite: inviteSummary,
  url: z.url(),
});
export type CreateInviteResponse = z.infer<typeof createInviteResponse>;

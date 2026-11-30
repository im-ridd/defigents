import { z } from 'zod';
import { isoDate, label, uuid } from './common.ts';
import { registrationCredential } from './webauthn.ts';

export const passkeySummary = z.object({
  id: z.string(),
  name: z.string(),
  deviceType: z.string(),
  backedUp: z.boolean(),
  createdAt: isoDate,
  lastUsedAt: isoDate.nullable(),
});
export type PasskeySummary = z.infer<typeof passkeySummary>;

export const sessionSummary = z.object({
  id: uuid,
  current: z.boolean(),
  method: z.string(),
  createdAt: isoDate,
  lastSeenAt: isoDate,
  userAgent: z.string().nullable(),
  ip: z.string().nullable(),
});
export type SessionSummary = z.infer<typeof sessionSummary>;

export const authEventSummary = z.object({
  type: z.string(),
  createdAt: isoDate,
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
});
export type AuthEventSummary = z.infer<typeof authEventSummary>;

export const securityResponse = z.object({
  passkeys: z.array(passkeySummary),
  recoveryCodesRemaining: z.number().int(),
  sessions: z.array(sessionSummary),
  events: z.array(authEventSummary),
});
export type SecurityResponse = z.infer<typeof securityResponse>;

export const addPasskeyVerifyBody = z.object({
  flowId: z.string().max(100),
  name: label,
  credential: registrationCredential,
});

/** A one-time link (shown as a QR code) that adds another device to the account (ADR 0015). */
export const deviceLinkResponse = z.object({
  url: z.url(),
  expiresAt: isoDate,
});
export type DeviceLinkResponse = z.infer<typeof deviceLinkResponse>;

export const idParam = z.object({ id: z.string().min(1).max(1024) });

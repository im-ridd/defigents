import { z } from 'zod';
import { isoDate, label, uuid } from './common.ts';
import { authenticationCredential, registrationCredential } from './webauthn.ts';

/** Whether anybody may make an account without a link. */
export const signupStatus = z.object({ open: z.boolean() });
export type SignupStatus = z.infer<typeof signupStatus>;

/** First access: through a one-time link, or without one while sign-up is open. */
export const setupOptionsBody = z.object({
  token: z.string().min(20).max(200).optional(),
  displayName: label,
  workspaceName: label,
});

export const setupVerifyBody = z.object({
  flowId: z.string().max(100),
  credential: registrationCredential,
});

/** Adding a device from a link created on a signed-in device (ADR 0015). */
export const deviceLinkOptionsBody = z.object({
  token: z.string().min(20).max(200),
});

export const deviceLinkVerifyBody = z.object({
  flowId: z.string().max(100),
  name: label,
  credential: registrationCredential,
});

export const loginVerifyBody = z.object({
  flowId: z.string().max(100),
  credential: authenticationCredential,
});

export const recoveryLoginBody = z.object({
  code: z.string().min(16).max(40),
});

export const reauthVerifyBody = loginVerifyBody;

/** Recovery codes are shown exactly once, right after they are generated. */
export const recoveryCodesResponse = z.object({
  recoveryCodes: z.array(z.string()),
});
export type RecoveryCodesResponse = z.infer<typeof recoveryCodesResponse>;

export const reauthResponse = z.object({
  reauthUntil: isoDate,
});

export const membershipRole = z.enum(['owner', 'admin', 'viewer']);
export type MembershipRole = z.infer<typeof membershipRole>;

export const meResponse = z.object({
  user: z.object({ id: uuid, displayName: z.string() }),
  /** Whether this account may invite other people (ADR 0014). */
  canInvite: z.boolean(),
  /** The platform's own account (opened with the setup link): it sees the operator page (ADR 0031). */
  operator: z.boolean(),
  session: z.object({
    id: uuid,
    method: z.string(),
    expiresAt: isoDate,
    /** Sensitive actions are allowed until this instant; null = re-authentication needed. */
    reauthUntil: isoDate.nullable(),
  }),
  tenants: z.array(z.object({ id: uuid, name: z.string(), role: membershipRole })),
});
export type MeResponse = z.infer<typeof meResponse>;

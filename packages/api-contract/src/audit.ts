import { z } from 'zod';
import { isoDate, uuid } from './common.ts';

export const auditParams = z.object({ tenantId: uuid });

export const auditQuery = z.object({
  /** Return entries with `seq` lower than this (pagination towards older entries). */
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const auditEntry = z.object({
  /** Position in the tenant's hash chain, as a decimal string (bigint). */
  seq: z.string(),
  action: z.string(),
  target: z.string().nullable(),
  actorUserId: uuid.nullable(),
  data: z.record(z.string(), z.unknown()),
  createdAt: isoDate,
  hash: z.string(),
});
export type AuditEntry = z.infer<typeof auditEntry>;

export const auditResponse = z.object({
  entries: z.array(auditEntry),
  /** Result of re-verifying the whole chain in the database. */
  chain: z.object({
    intact: z.boolean(),
    /** First `seq` that does not verify, when broken. */
    brokenAt: z.string().nullable(),
  }),
});
export type AuditResponse = z.infer<typeof auditResponse>;

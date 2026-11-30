import type { InviteRecord } from '@defigents/db';
import { describe, expect, it } from 'vitest';
import { inviteStatus } from './invite-service.ts';

const now = new Date('2026-12-01T12:00:00Z');
const base: InviteRecord = {
  id: '00000000-0000-4000-8000-000000000001',
  note: null,
  createdAt: new Date('2026-11-30T12:00:00Z'),
  expiresAt: new Date('2026-12-07T12:00:00Z'),
  usedAt: null,
  revokedAt: null,
};

describe('inviteStatus', () => {
  it('is pending until used, revoked or expired', () => {
    expect(inviteStatus(base, now)).toBe('pending');
    expect(inviteStatus({ ...base, expiresAt: now }, now)).toBe('expired');
    expect(inviteStatus({ ...base, revokedAt: now }, now)).toBe('revoked');
  });

  it('a used invite stays used, even after it would have expired', () => {
    expect(inviteStatus({ ...base, usedAt: now, expiresAt: new Date('2026-12-01T00:00:00Z') }, now)).toBe('used');
  });
});

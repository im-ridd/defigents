import { describe, expect, it } from 'vitest';
import type { Database } from './client.ts';
import { InvalidContextError, withTenant, withUser } from './context.ts';

/** A database that must never be reached: context validation happens before any query. */
const unreachable = {
  transaction: () => {
    throw new Error('database should not be called');
  },
} as unknown as Database;

describe('context validation', () => {
  it.each(['', 'tenant-1', "x' OR '1'='1", '00000000-0000-0000-0000-00000000000'])(
    'rejects tenant id "%s"',
    async (tenantId) => {
      await expect(withTenant(unreachable, { tenantId }, () => Promise.resolve())).rejects.toThrow(InvalidContextError);
    },
  );

  it('rejects an invalid user id inside a valid tenant context', async () => {
    const ctx = { tenantId: '0b2b2b20-76d9-4dda-9817-e785989fe353', userId: 'nope' };
    await expect(withTenant(unreachable, ctx, () => Promise.resolve())).rejects.toThrow(InvalidContextError);
  });

  it('rejects an invalid user id for the user-only context', async () => {
    await expect(withUser(unreachable, 'nope', () => Promise.resolve())).rejects.toThrow(InvalidContextError);
  });
});

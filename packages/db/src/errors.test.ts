import { describe, expect, it } from 'vitest';
import { databaseError } from './errors.ts';

function pgError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

describe('databaseError', () => {
  it('finds the PostgreSQL error inside wrapper errors', () => {
    const wrapped = new Error('Failed query: insert …', {
      cause: pgError('42501', 'permission denied for table chains'),
    });
    expect(databaseError(wrapped)).toEqual({ code: '42501', message: 'permission denied for table chains' });
  });

  it('returns undefined for errors that do not come from the database', () => {
    expect(databaseError(new Error('boom'))).toBeUndefined();
    expect(databaseError('not an error')).toBeUndefined();
    expect(databaseError(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }))).toBeUndefined();
  });
});

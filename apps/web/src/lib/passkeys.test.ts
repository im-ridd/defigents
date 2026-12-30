import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { errorMessage } from './passkeys.ts';

describe('errorMessage', () => {
  it('says what went wrong, never the fields of an answer that does not fit', () => {
    expect(errorMessage(new Error('Service unavailable'))).toBe('Service unavailable');
    expect(errorMessage('no')).toBe('Unexpected error');
    expect(errorMessage(z.string().safeParse(1).error)).toBe('Unexpected response from the server');
  });
});

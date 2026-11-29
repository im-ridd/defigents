import { describe, expect, it } from 'vitest';
import { randomToken, sha256Hex, userHandleToUuid, uuidToBytes } from './crypto.ts';

describe('auth crypto helpers', () => {
  it('random tokens are 256-bit base64url strings', () => {
    const token = randomToken();
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(randomToken()).not.toBe(token);
  });

  it('hashes with SHA-256', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('round-trips a user id through the WebAuthn user handle', () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const handle = Buffer.from(uuidToBytes(id)).toString('base64url');
    expect(userHandleToUuid(handle)).toBe(id);
  });

  it('rejects handles that are not a user id', () => {
    expect(userHandleToUuid('')).toBeUndefined();
    expect(userHandleToUuid(Buffer.from('not sixteen bytes!').toString('base64url'))).toBeUndefined();
    expect(() => uuidToBytes('nope')).toThrow();
  });
});

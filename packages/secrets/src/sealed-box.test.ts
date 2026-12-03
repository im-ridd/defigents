import { describe, expect, it } from 'vitest';
import { generateSealKeys, keyId, keysMatch, open, seal } from './sealed-box.ts';

const keys = generateSealKeys();
const place = 'tenant-1:account-1';
const secret = JSON.stringify({ apiKey: 'k', secret: 's' });

describe('sealed boxes (ADR 0027)', () => {
  it('opens with the private key what was sealed with the public one', () => {
    const box = seal(keys.publicKey, secret, place);
    expect(box.startsWith(`v1.${keyId(keys.publicKey)}.`)).toBe(true);
    expect(box).not.toContain('secret');
    expect(open(keys.privateKey, box, place)).toBe(secret);
  });

  it('gives a different box every time', () => {
    expect(seal(keys.publicKey, secret, place)).not.toBe(seal(keys.publicKey, secret, place));
  });

  it('does not open in another place, with another key, or once changed', () => {
    const box = seal(keys.publicKey, secret, place);
    expect(() => open(keys.privateKey, box, 'tenant-2:account-1')).toThrow(/does not open/);
    expect(() => open(generateSealKeys().privateKey, box, place)).toThrow(/another key/);
    const parts = box.split('.');
    const body = Buffer.from(parts[4] ?? '', 'base64url');
    body[0] = (body[0] ?? 0) ^ 1;
    parts[4] = body.toString('base64url');
    expect(() => open(keys.privateKey, parts.join('.'), place)).toThrow(/does not open/);
    expect(() => open(keys.privateKey, 'plain text', place)).toThrow(/not a sealed box/);
  });

  it('tells whether two halves belong together', () => {
    expect(keysMatch(keys.publicKey, keys.privateKey)).toBe(true);
    expect(keysMatch(generateSealKeys().publicKey, keys.privateKey)).toBe(false);
  });
});

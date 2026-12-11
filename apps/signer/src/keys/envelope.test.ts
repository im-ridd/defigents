import { describe, expect, it } from 'vitest';
import {
  createPlatformKey,
  deriveKek,
  isAcceptableKdf,
  open,
  openPlatformKey,
  openWalletSecret,
  rewrapDek,
  seal,
  sealWalletSecret,
  walletPlace,
  type KdfParams,
} from './envelope.ts';
import { EnvelopeError, WeakPassphraseError, WrongPassphraseError } from './errors.ts';

// The lightest parameters the bounds accept: fast tests, same code path as production.
const LIGHT: KdfParams = { algorithm: 'argon2id', memoryKiB: 19_456, passes: 2, parallelism: 1 };
const PASSPHRASE = 'correct horse battery staple';
const TENANT = '11111111-1111-4111-8111-111111111111';
const WALLET = '22222222-2222-4222-8222-222222222222';
const text = (value: string): Uint8Array => new TextEncoder().encode(value);
const read = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

describe('sealed values', () => {
  const key = Uint8Array.from({ length: 32 }, (_, i) => i);

  it('open only with the same key and the same place', () => {
    const sealed = seal(key, text('hello'), 'a:b');
    expect(read(open(key, sealed, 'a:b'))).toBe('hello');
    expect(() => open(key, sealed, 'a:c')).toThrow(EnvelopeError);
    expect(() => open(new Uint8Array(32), sealed, 'a:b')).toThrow(EnvelopeError);
  });

  it('refuse tampered or malformed values', () => {
    const sealed = seal(key, text('hello'), 'a:b');
    const [version, nonce, body] = sealed.split('.');
    const flipped = Buffer.from(body ?? '', 'base64url');
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    expect(() => open(key, [version, nonce, flipped.toString('base64url')].join('.'), 'a:b')).toThrow(EnvelopeError);
    expect(() => open(key, 'v2.x.y', 'a:b')).toThrow(EnvelopeError);
    expect(() => open(key, `v1.${nonce}`, 'a:b')).toThrow(EnvelopeError);
    expect(() => open(key, `v1.AAAA.${body}`, 'a:b')).toThrow(EnvelopeError);
  });

  it('use a fresh nonce every time', () => {
    expect(seal(key, text('same'), 'p')).not.toBe(seal(key, text('same'), 'p'));
  });
});

describe('platform key', () => {
  it('opens with the right passphrase only', async () => {
    const { record, kek } = await createPlatformKey(PASSPHRASE, LIGHT);
    expect(record.kdf).toEqual(LIGHT);
    expect(await openPlatformKey(PASSPHRASE, record)).toEqual(kek);
    await expect(openPlatformKey('correct horse battery stapler', record)).rejects.toBeInstanceOf(WrongPassphraseError);
  });

  it('treats visually equal passphrases the same (NFKC)', async () => {
    const { record } = await createPlatformKey('ﬁve and twenty passphrase', LIGHT);
    await expect(openPlatformKey('five and twenty passphrase', record)).resolves.toBeInstanceOf(Uint8Array);
  });

  it('refuses short passphrases and weak or absurd parameters', async () => {
    await expect(createPlatformKey('too short', LIGHT)).rejects.toBeInstanceOf(WeakPassphraseError);
    expect(isAcceptableKdf({ ...LIGHT, memoryKiB: 1024 })).toBe(false);
    expect(isAcceptableKdf({ ...LIGHT, passes: 1 })).toBe(false);
    expect(isAcceptableKdf({ ...LIGHT, parallelism: 64 })).toBe(false);
    await expect(deriveKek(PASSPHRASE, new Uint8Array(16), { ...LIGHT, memoryKiB: 4_000_000 })).rejects.toBeInstanceOf(
      EnvelopeError,
    );
  });
});

describe('wallet keys', () => {
  it('open in their own place only, and survive a passphrase change', async () => {
    const { kek } = await createPlatformKey(PASSPHRASE, LIGHT);
    const place = walletPlace(TENANT, WALLET);
    const sealed = sealWalletSecret(kek, place, text('the secret'));
    expect(read(openWalletSecret(kek, place, sealed))).toBe('the secret');
    expect(() => openWalletSecret(kek, walletPlace(WALLET, TENANT), sealed)).toThrow(EnvelopeError);
    // A DEK passed off as a secret (or the other way round) does not open either.
    expect(() => openWalletSecret(kek, place, { dek: sealed.secret, secret: sealed.dek })).toThrow(EnvelopeError);

    const { kek: next } = await createPlatformKey('a brand new platform passphrase', LIGHT);
    const moved = { ...sealed, dek: rewrapDek(kek, next, place, sealed.dek) };
    expect(read(openWalletSecret(next, place, moved))).toBe('the secret');
    expect(() => openWalletSecret(kek, place, moved)).toThrow(EnvelopeError);
  });
});

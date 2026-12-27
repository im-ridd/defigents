import { beforeEach, describe, expect, it } from 'vitest';
import { ABANDON, LIGHT_KDF, PASSPHRASE, TENANT_A, TENANT_B, WALLET_1, WALLET_2 } from '../../test/fixtures.ts';
import { createMemoryStore, type MemoryStore } from '../../test/memory-store.ts';
import {
  AlreadyInitializedError,
  KeyExistsError,
  KeyNotFoundError,
  NotAPhraseError,
  NotInitializedError,
  SignerLockedError,
  TooManyAttemptsError,
  WalletNotFoundError,
} from '../errors.ts';
import { InvalidSecretError, WeakPassphraseError, WrongPassphraseError } from '../keys/index.ts';
import { createAttemptLimiter } from './attempts.ts';
import { createVault, type Vault } from './vault.ts';

const REF_1 = { tenantId: TENANT_A, walletId: WALLET_1 };
const REF_2 = { tenantId: TENANT_A, walletId: WALLET_2 };

let store: MemoryStore;
let vault: Vault;

beforeEach(() => {
  store = createMemoryStore();
  store.addWallet(REF_1);
  store.addWallet(REF_2);
  vault = createVault({ store, kdf: LIGHT_KDF });
});

describe('platform passphrase', () => {
  it('starts uninitialized, then the first passphrase leaves it unlocked', async () => {
    expect(await vault.state()).toBe('uninitialized');
    await expect(vault.unlock(PASSPHRASE)).rejects.toBeInstanceOf(NotInitializedError);
    await vault.initialize(PASSPHRASE);
    expect(await vault.state()).toBe('unlocked');
    await expect(vault.initialize('another long passphrase')).rejects.toBeInstanceOf(AlreadyInitializedError);
  });

  it('refuses a short first passphrase', async () => {
    await expect(vault.initialize('short')).rejects.toBeInstanceOf(WeakPassphraseError);
    expect(await vault.state()).toBe('uninitialized');
  });

  it('locks and unlocks with the right passphrase only', async () => {
    await vault.initialize(PASSPHRASE);
    vault.lock();
    expect(await vault.state()).toBe('locked');
    await expect(vault.unlock('a wrong passphrase here')).rejects.toBeInstanceOf(WrongPassphraseError);
    await vault.unlock(PASSPHRASE);
    expect(await vault.state()).toBe('unlocked');
  });

  it('pauses unlocking after too many wrong passphrases', async () => {
    let now = 0;
    vault = createVault({
      store,
      kdf: LIGHT_KDF,
      limiter: createAttemptLimiter({ maxFailures: 2, windowMs: 1000, now: () => now }),
    });
    await vault.initialize(PASSPHRASE);
    vault.lock();
    await expect(vault.unlock('wrong passphrase one')).rejects.toBeInstanceOf(WrongPassphraseError);
    await expect(vault.unlock('wrong passphrase two')).rejects.toBeInstanceOf(WrongPassphraseError);
    await expect(vault.unlock(PASSPHRASE)).rejects.toBeInstanceOf(TooManyAttemptsError);
    now = 1001;
    await vault.unlock(PASSPHRASE);
    expect(await vault.state()).toBe('unlocked');
  });

  it('changes the passphrase and keeps every wallet readable', async () => {
    await vault.initialize(PASSPHRASE);
    const created = await vault.createWallet(REF_1);
    await vault.importWallet(REF_2, ABANDON);
    await expect(vault.changePassphrase('not the current one', 'brand new passphrase')).rejects.toBeInstanceOf(
      WrongPassphraseError,
    );
    expect(await vault.changePassphrase(PASSPHRASE, 'brand new passphrase')).toBe(2);
    expect(await vault.exportWallet(REF_1)).toBe(created.phrase);

    vault.lock();
    await expect(vault.unlock(PASSPHRASE)).rejects.toBeInstanceOf(WrongPassphraseError);
    await vault.unlock('brand new passphrase');
    expect(await vault.exportWallet(REF_2)).toBe(ABANDON);
  });
});

describe('managed wallets', () => {
  beforeEach(async () => {
    await vault.initialize(PASSPHRASE);
  });

  it('need the signer unlocked', async () => {
    vault.lock();
    await expect(vault.createWallet(REF_1)).rejects.toBeInstanceOf(SignerLockedError);
    await expect(vault.importWallet(REF_1, ABANDON)).rejects.toBeInstanceOf(SignerLockedError);
    await expect(vault.exportWallet(REF_1)).rejects.toBeInstanceOf(SignerLockedError);
    expect(store.keys.size).toBe(0);
  });

  it('create a 24-word phrase, store it sealed and confirm two of its words', async () => {
    const created = await vault.createWallet(REF_1);
    const words = created.phrase.split(' ');
    expect(words).toHaveLength(24);
    expect(created.addresses.evm).toMatch(/^0x[0-9a-fA-F]{40}$/u);
    expect(created.addresses.solana).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/u);
    // Its values, and the words too long to be there by chance: "all" is in "walletId", and in some sealed text.
    const stored = [...store.keys.values()].flatMap((row) => Object.values({ ...row })).join(' ');
    expect(words.filter((word) => word.length > 5 && stored.includes(word))).toEqual([]);

    const answers = created.confirmPositions.map((position) => ({ position, word: words[position - 1] ?? '' }));
    expect(await vault.confirmWallet(REF_1, answers)).toBe(true);
    const wrong = answers.map((a, i) => (i === 0 ? { ...a, word: 'notaword' } : a));
    expect(await vault.confirmWallet(REF_1, wrong)).toBe(false);
  });

  it('import a phrase or a key, once per wallet, and export it back', async () => {
    const imported = await vault.importWallet(REF_1, `  ${ABANDON.toUpperCase()} `);
    expect(imported).toEqual({
      kind: 'mnemonic',
      addresses: {
        evm: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94',
        solana: 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk',
        arch: 'cc8a4bc64d897bddc5fbc2f670f7a8ba0b386779106cf1223c6fc5d7cd6fc115',
      },
    });
    expect(await vault.exportWallet(REF_1)).toBe(ABANDON);
    await expect(vault.importWallet(REF_1, ABANDON)).rejects.toBeInstanceOf(KeyExistsError);
    await expect(vault.importWallet(REF_2, 'not a secret')).rejects.toBeInstanceOf(InvalidSecretError);
  });

  it('only confirm words of a recovery phrase', async () => {
    await vault.importWallet(REF_2, `0x${'1'.repeat(64)}`);
    await expect(
      vault.confirmWallet(REF_2, [
        { position: 1, word: 'a' },
        { position: 2, word: 'b' },
      ]),
    ).rejects.toBeInstanceOf(NotAPhraseError);
  });

  it('keep each key in its own workspace', async () => {
    await vault.importWallet(REF_1, ABANDON);
    const other = { tenantId: TENANT_B, walletId: WALLET_1 };
    await expect(vault.exportWallet(other)).rejects.toBeInstanceOf(KeyNotFoundError);
    await expect(vault.createWallet(other)).rejects.toBeInstanceOf(WalletNotFoundError);
    // A sealed key copied under another workspace does not open.
    const stored = store.keys.get(`${TENANT_A}:${WALLET_1}`);
    if (!stored) throw new Error('key not stored');
    store.addWallet(other);
    await store.insertKey(other, { dek: stored.dek, secret: stored.secret });
    await expect(vault.exportWallet(other)).rejects.toThrow(/does not open/u);
  });
});

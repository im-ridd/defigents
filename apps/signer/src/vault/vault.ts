import {
  AlreadyInitializedError,
  KeyNotFoundError,
  NotAPhraseError,
  NotInitializedError,
  SignerLockedError,
} from '../errors.ts';
import {
  addressesOf,
  confirmationMatches,
  createPlatformKey,
  decodeSecret,
  DEFAULT_KDF,
  encodeSecret,
  equalBytes,
  exportText,
  generateMnemonic,
  NEW_PHRASE_WORDS,
  openPlatformKey,
  openWalletSecret,
  parseImportedSecret,
  pickConfirmationPositions,
  rewrapDek,
  sealWalletSecret,
  signingKeysOf,
  walletPlace,
  wipe,
  wipeSecret,
  wipeSigningKeys,
  WrongPassphraseError,
  type ConfirmationAnswer,
  type KdfParams,
  type ManagedSecret,
  type SigningKeys,
  type WalletAddresses,
} from '../keys/index.ts';
import { signTransfer, type SignedTransfer, type TransferRequest } from '../signing/transfer.ts';
import { createAttemptLimiter, type AttemptLimiter } from './attempts.ts';
import type { KeyStore, PlatformRecord, WalletRef } from './key-store.ts';
import { createSerialQueue } from './serial.ts';

export type SignerState = 'uninitialized' | 'locked' | 'unlocked';

export interface CreatedWallet {
  /** Shown once to the user, never stored in clear, never logged. */
  phrase: string;
  addresses: WalletAddresses;
  /** 1-based positions of the words the user confirms. */
  confirmPositions: number[];
}

export interface ImportedWallet {
  addresses: WalletAddresses;
  kind: ManagedSecret['kind'];
}

export interface Vault {
  state(): Promise<SignerState>;
  /** First start: chooses the platform passphrase and leaves the signer unlocked. */
  initialize(passphrase: string): Promise<void>;
  unlock(passphrase: string): Promise<void>;
  /** Forgets the platform key. Never needs the passphrase: it lowers the risk. */
  lock(): void;
  changePassphrase(current: string, next: string): Promise<number>;
  createWallet(ref: WalletRef): Promise<CreatedWallet>;
  confirmWallet(ref: WalletRef, answers: readonly ConfirmationAnswer[]): Promise<boolean>;
  importWallet(ref: WalletRef, text: string): Promise<ImportedWallet>;
  exportWallet(ref: WalletRef): Promise<string>;
  /**
   * The wallet's keys ready to sign (Agents 2), derived on first use and kept in memory until the
   * signer is locked. The caller must not keep or wipe them.
   */
  signingKeys(ref: WalletRef): Promise<SigningKeys>;
  /** Signs one plain transfer to an allowed destination (Agents 2), or refuses it. */
  signTransfer(request: TransferRequest): Promise<SignedTransfer>;
}

export interface VaultOptions {
  store: KeyStore;
  /** Argon2id parameters for new platform keys (tests use lighter ones). */
  kdf?: KdfParams;
  limiter?: AttemptLimiter;
}

/** Five wrong passphrases in fifteen minutes pause unlocking. */
const DEFAULT_LIMITER = { maxFailures: 5, windowMs: 15 * 60_000 };

/**
 * The signer's key holder (ADR 0039, 0041). In memory while unlocked: the platform key (KEK) and the
 * signing keys of the wallets that signed since (section "Speed" of ADR 0039), all wiped on lock.
 * For anything else a wallet's data key is opened for one request and wiped right after.
 */
export function createVault(options: VaultOptions): Vault {
  const { store } = options;
  const kdf = options.kdf ?? DEFAULT_KDF;
  const limiter = options.limiter ?? createAttemptLimiter(DEFAULT_LIMITER);
  const serial = createSerialQueue();
  let kek: Uint8Array | undefined;
  const ready = new Map<string, SigningKeys>();
  const forgetSigningKeys = (): void => {
    for (const keys of ready.values()) wipeSigningKeys(keys);
    ready.clear();
  };

  const requireKek = (): Uint8Array => {
    if (!kek) throw new SignerLockedError('the signer is locked');
    return kek;
  };

  const requirePlatform = async (): Promise<PlatformRecord> => {
    const record = await store.readPlatform();
    if (!record) throw new NotInitializedError('no platform passphrase yet');
    return record;
  };

  /** Opens the platform key from a typed passphrase, counting wrong ones. */
  const openWithPassphrase = async (passphrase: string, record: PlatformRecord): Promise<Uint8Array> => {
    limiter.check();
    try {
      const key = await openPlatformKey(passphrase, record);
      limiter.reset();
      return key;
    } catch (error) {
      if (error instanceof WrongPassphraseError) limiter.recordFailure();
      throw error;
    }
  };

  /** Opens a wallet's secret for one use; the callback must not keep it. */
  const withSecret = async <T>(ref: WalletRef, use: (secret: ManagedSecret) => T): Promise<T> => {
    const key = requireKek();
    const stored = await store.readKey(ref);
    if (!stored) throw new KeyNotFoundError('no key for this wallet');
    const bytes = openWalletSecret(key, walletPlace(ref.tenantId, ref.walletId), stored);
    try {
      const secret = decodeSecret(bytes);
      try {
        return use(secret);
      } finally {
        wipeSecret(secret);
      }
    } finally {
      wipe(bytes);
    }
  };

  /** Seals and stores a wallet's secret; the caller wipes the secret. */
  const storeSecret = async (ref: WalletRef, secret: ManagedSecret): Promise<void> => {
    const plaintext = encodeSecret(secret);
    try {
      await store.insertKey(ref, sealWalletSecret(requireKek(), walletPlace(ref.tenantId, ref.walletId), plaintext));
    } finally {
      wipe(plaintext);
    }
  };

  const signingKeys = async (ref: WalletRef): Promise<SigningKeys> => {
    const place = walletPlace(ref.tenantId, ref.walletId);
    const known = ready.get(place);
    if (known) {
      requireKek();
      return known;
    }
    const keys = await withSecret(ref, signingKeysOf);
    // Locked meanwhile: nothing may stay in memory.
    if (!kek) {
      wipeSigningKeys(keys);
      throw new SignerLockedError('the signer is locked');
    }
    ready.set(place, keys);
    return keys;
  };

  return {
    async state() {
      if (kek) return 'unlocked';
      return (await store.readPlatform()) ? 'locked' : 'uninitialized';
    },

    initialize: (passphrase) =>
      serial(async () => {
        if (await store.readPlatform()) throw new AlreadyInitializedError('the platform passphrase is already set');
        const created = await createPlatformKey(passphrase, kdf);
        if (!(await store.createPlatform(created.record))) {
          wipe(created.kek);
          throw new AlreadyInitializedError('the platform passphrase is already set');
        }
        wipe(kek);
        kek = created.kek;
      }),

    unlock: (passphrase) =>
      serial(async () => {
        const opened = await openWithPassphrase(passphrase, await requirePlatform());
        wipe(kek);
        kek = opened;
      }),

    lock() {
      wipe(kek);
      kek = undefined;
      forgetSigningKeys();
    },

    changePassphrase: (current, next) =>
      serial(async () => {
        const oldKek = requireKek();
        const typed = await openWithPassphrase(current, await requirePlatform());
        const same = equalBytes(typed, oldKek);
        wipe(typed);
        if (!same) throw new WrongPassphraseError('wrong passphrase');
        const created = await createPlatformKey(next, kdf);
        try {
          const count = await store.rotatePlatform(created.record, (ref, dek) =>
            rewrapDek(oldKek, created.kek, walletPlace(ref.tenantId, ref.walletId), dek),
          );
          kek = created.kek;
          wipe(oldKek);
          return count;
        } catch (error) {
          wipe(created.kek);
          throw error;
        }
      }),

    createWallet: (ref) =>
      serial(async () => {
        requireKek();
        const secret: ManagedSecret = { kind: 'mnemonic', phrase: generateMnemonic() };
        await storeSecret(ref, secret);
        return {
          phrase: secret.phrase,
          addresses: addressesOf(secret),
          confirmPositions: pickConfirmationPositions(NEW_PHRASE_WORDS),
        };
      }),

    confirmWallet: (ref, answers) =>
      withSecret(ref, (secret) => {
        if (secret.kind !== 'mnemonic') throw new NotAPhraseError('this wallet has no recovery phrase');
        return confirmationMatches(secret.phrase, answers);
      }),

    importWallet: (ref, text) =>
      serial(async () => {
        requireKek();
        const secret = parseImportedSecret(text);
        try {
          await storeSecret(ref, secret);
          return { addresses: addressesOf(secret), kind: secret.kind };
        } finally {
          wipeSecret(secret);
        }
      }),

    exportWallet: (ref) => withSecret(ref, exportText),

    signingKeys,
    signTransfer: (request) =>
      signTransfer({ signingKeys, signingContext: (ref, family) => store.signingContext(ref, family) }, request),
  };
}

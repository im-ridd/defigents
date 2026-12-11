import type { PlatformKeyRecord } from '../keys/index.ts';

/** The platform key's stored record (ADR 0041): never the key or the passphrase. */
export type PlatformRecord = PlatformKeyRecord;

/** A wallet's place: every key belongs to one wallet of one workspace. */
export interface WalletRef {
  tenantId: string;
  walletId: string;
}

export interface StoredKey {
  /** Data key sealed with the platform key. */
  dek: string;
  /** Wallet secret sealed with the data key. */
  secret: string;
}

/** The families a managed wallet signs for, named as in the address book. */
export type SigningFamily = 'eip155' | 'solana';

/** What the signer checks before signing for a wallet (Agents 2), read fresh for every request. */
export interface SigningContext {
  /**
   * `ready`; `paused` by the user (the wallet or "Pause all") or with Agents off; `unavailable` when
   * the wallet is gone or not active yet.
   */
  wallet: 'ready' | 'paused' | 'unavailable';
  /** The other active managed wallets of the workspace: funds may move between them. */
  otherWallets: string[];
  /** The address book entries of this family already usable (24 hours after they were added). */
  book: string[];
}

/**
 * Where the signer keeps sealed values (the database in production, memory in tests). Implementations
 * raise `WalletNotFoundError` when the wallet row does not exist in that workspace and
 * `KeyExistsError` when the wallet already has a key.
 */
export interface KeyStore {
  readPlatform(): Promise<PlatformRecord | undefined>;
  /** False when a platform record already exists (it is never overwritten). */
  createPlatform(record: PlatformRecord): Promise<boolean>;
  insertKey(ref: WalletRef, key: StoredKey): Promise<void>;
  readKey(ref: WalletRef): Promise<StoredKey | undefined>;
  /**
   * Seals every data key again and replaces the platform record, all or nothing, while no key can be
   * added. Returns how many keys were rewrapped.
   */
  rotatePlatform(record: PlatformRecord, rewrap: (ref: WalletRef, dek: string) => string): Promise<number>;
  signingContext(ref: WalletRef, family: SigningFamily): Promise<SigningContext>;
}

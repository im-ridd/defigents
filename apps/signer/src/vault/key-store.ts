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
}

import { KeyExistsError, WalletNotFoundError } from '../src/errors.ts';
import type { KeyStore, PlatformRecord, StoredKey, WalletRef } from '../src/vault/key-store.ts';

/** In-memory key store with the same rules as the database: wallets must exist, keys never change hands. */
export interface MemoryStore extends KeyStore {
  addWallet(ref: WalletRef): void;
  keys: Map<string, StoredKey & WalletRef>;
}

export function createMemoryStore(): MemoryStore {
  let platform: PlatformRecord | undefined;
  const wallets = new Set<string>();
  const keys = new Map<string, StoredKey & WalletRef>();
  const id = (ref: WalletRef): string => `${ref.tenantId}:${ref.walletId}`;
  return {
    keys,
    addWallet: (ref) => wallets.add(id(ref)),
    readPlatform: () => Promise.resolve(platform),
    createPlatform(record) {
      if (platform) return Promise.resolve(false);
      platform = record;
      return Promise.resolve(true);
    },
    insertKey(ref, key) {
      if (!wallets.has(id(ref))) return Promise.reject(new WalletNotFoundError('no such wallet'));
      if (keys.has(id(ref))) return Promise.reject(new KeyExistsError('key exists'));
      keys.set(id(ref), { ...ref, ...key });
      return Promise.resolve();
    },
    readKey: (ref) => Promise.resolve(keys.get(id(ref))),
    rotatePlatform(record, rewrap) {
      const next = new Map([...keys].map(([k, v]) => [k, { ...v, dek: rewrap(v, v.dek) }]));
      for (const [k, v] of next) keys.set(k, v);
      platform = record;
      return Promise.resolve(next.size);
    },
  };
}

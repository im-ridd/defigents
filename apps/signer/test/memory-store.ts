import { KeyExistsError, WalletNotFoundError } from '../src/errors.ts';
import type {
  KeyStore,
  PlatformRecord,
  SigningContext,
  SigningFamily,
  StoredKey,
  WalletRef,
} from '../src/vault/key-store.ts';

/** In-memory key store with the same rules as the database: wallets must exist, keys never change hands. */
export interface MemoryStore extends KeyStore {
  addWallet(ref: WalletRef): void;
  keys: Map<string, StoredKey & WalletRef>;
  /** What signing checks (Agents 2): each wallet's state (absent: unavailable) and the usable book. */
  signing: {
    states: Map<string, SigningContext['wallet']>;
    book: { tenantId: string; family: SigningFamily; address: string }[];
  };
}

export function createMemoryStore(): MemoryStore {
  let platform: PlatformRecord | undefined;
  const wallets = new Set<string>();
  const keys = new Map<string, StoredKey & WalletRef>();
  const id = (ref: WalletRef): string => `${ref.tenantId}:${ref.walletId}`;
  const signing: MemoryStore['signing'] = { states: new Map(), book: [] };
  return {
    keys,
    signing,
    signingContext(ref, family) {
      const others = [...signing.states]
        .filter(([key, state]) => key.startsWith(`${ref.tenantId}:`) && key !== id(ref) && state !== 'unavailable')
        .map(([key]) => key.slice(ref.tenantId.length + 1));
      return Promise.resolve({
        wallet: signing.states.get(id(ref)) ?? 'unavailable',
        otherWallets: others,
        book: signing.book.filter((b) => b.tenantId === ref.tenantId && b.family === family).map((b) => b.address),
      });
    },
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

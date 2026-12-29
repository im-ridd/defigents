import type { PlatformKeyRecord } from '../keys/index.ts';
import type { TicketStore } from '../deposits/tickets.ts';
import type { PriceRecord, SwapMandateRecord } from '../swaps/policy.ts';
import type { MandateRecord, SignedSoFar } from '../venues/policy.ts';

/** A row of `trade_mandates`: orders on a venue, or swaps on a chain. */
export type StoredMandate = MandateRecord | SwapMandateRecord;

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

/** A wallet on a venue and network: where its trading key and nonces belong. */
export interface VenueRef extends WalletRef {
  /** CAIP-2 of the venue (`venue:hyperliquid`). */
  venue: string;
  network: 'mainnet' | 'testnet';
}

/** A trading key as stored: its address (lowercase on EVM venues), its sealed data key and its sealed secret. */
export interface StoredVenueKey extends StoredKey {
  address: string;
}

/** `pending`: made here, not yet confirmed by the venue (ADR 0050); only an `active` key signs orders. */
export type VenueKeyState = 'active' | 'pending';

export type VenuePurpose =
  | 'venue-order'
  | 'venue-cancel'
  | 'venue-agent'
  | 'venue-withdraw'
  | 'venue-deposit'
  | 'venue-transfer'
  | 'swap'
  | 'approve';

/**
 * One signature on a venue or a chain (swaps: `venue` is the chain's CAIP-2, `network` mainnet),
 * written before it leaves the signer.
 */
export interface SignatureRecord {
  ref: VenueRef;
  purpose: VenuePurpose;
  mandateId: string | null;
  /** Orders or swaps that open risk, and their value in units of 10^-18 of USDC (USD for swaps). */
  opening: number;
  notional: bigint;
  /** What a swap sold, in base units of the mandate's sell asset; zero for anything else. */
  amount: bigint;
  at: Date;
}

/** Where a sealed data key belongs, for a passphrase change: a wallet's key, a trading key, or the deposits' phrase. */
export type SealedPlace =
  { kind: 'wallet'; ref: WalletRef } | { kind: 'venue'; ref: VenueRef; address: string } | { kind: 'deposits' };

/**
 * Where the signer keeps sealed values (the database in production, memory in tests). Implementations
 * raise `WalletNotFoundError` when the wallet row does not exist in that workspace and
 * `KeyExistsError` when the wallet already has a key.
 */
export interface KeyStore {
  /** The swaps through deposit addresses of ours (ADR 0063). */
  readonly tickets: TicketStore;
  readPlatform(): Promise<PlatformRecord | undefined>;
  /** False when a platform record already exists (it is never overwritten). */
  createPlatform(record: PlatformRecord): Promise<boolean>;
  insertKey(ref: WalletRef, key: StoredKey): Promise<void>;
  readKey(ref: WalletRef): Promise<StoredKey | undefined>;
  /**
   * Seals every data key again and replaces the platform record, all or nothing, while no key can be
   * added. Returns how many keys were rewrapped.
   */
  rotatePlatform(record: PlatformRecord, rewrap: (place: SealedPlace, dek: string) => string): Promise<number>;
  signingContext(ref: WalletRef, family: SigningFamily): Promise<SigningContext>;
  /** The wallet's active trading key on the venue, if any. */
  readVenueKey(ref: VenueRef): Promise<StoredVenueKey | undefined>;
  /** Stores a new trading key; the active and the pending one, if any, become `replaced` (never used again). */
  replaceVenueKey(ref: VenueRef, key: StoredVenueKey, state: VenueKeyState): Promise<void>;
  /** The pending key with this address becomes active; false when it is neither pending nor active. */
  confirmVenueKey(ref: VenueRef, address: string): Promise<boolean>;
  /** The addresses of the wallet's last trading keys on the venue, whatever became of them, newest first. */
  venueKeyAddresses(ref: VenueRef, limit: number): Promise<string[]>;
  readMandate(id: string): Promise<StoredMandate | undefined>;
  /** What was signed in the mandate (null: none), and for the wallet over 24 hours and a minute. */
  signedSoFar(ref: WalletRef, mandateId: string | null, now: Date): Promise<SignedSoFar>;
  /** The newest price of each asset with its decimals (assets without a price are left out). */
  latestPrices(assets: readonly string[]): Promise<Map<string, PriceRecord>>;
  recordSignature(record: SignatureRecord): Promise<void>;
  /** The next nonce of a signing address: above the last one given, and at least `floor`. */
  nextNonce(ref: Pick<VenueRef, 'venue' | 'network'>, signer: string, floor: number): Promise<number>;
}

import type { ManagedSecret, SigningKeys } from '../keys/index.ts';
import type { KeyStore, VenueKeyState, VenueRef, WalletRef } from '../vault/key-store.ts';
import type { KeyedQueue } from '../vault/serial.ts';
import type { ArchCancel, ArchOrder } from './arch/actions.ts';
import type { CancelAction, OrderAction } from './hyperliquid/actions.ts';
import type { Packable } from './hyperliquid/msgpack.ts';
import type { HyperliquidSignature } from './hyperliquid/signing.ts';
import type { ImperialCancel, ImperialOrder } from './imperial/actions.ts';
import type { PacificaCancel, PacificaOrder } from './pacifica/actions.ts';
import type { PlatformCaps } from './policy.ts';

/** What the signer signs on venues (ADR 0042, 0050), whatever the venue. */

export type VenueNetwork = 'mainnet' | 'testnet';

export interface VenueRequest extends WalletRef {
  venue: string;
  network: VenueNetwork;
}

/** An order action as its venue writes it; each venue's signer checks it is one of its own. */
export type VenueOrderAction = OrderAction | PacificaOrder | ImperialOrder | ArchOrder;
export type VenueCancelAction = CancelAction | PacificaCancel | ImperialCancel | ArchCancel;

export interface OrderTerms {
  /** The mandate that covers the orders opening risk; null when every order only reduces. */
  mandateId: string | null;
  action: VenueOrderAction;
  /** Milliseconds: the venue refuses the action after it (null: no expiry, or the venue's shortest). */
  expiresAfter: number | null;
}

export interface CancelTerms {
  action: VenueCancelAction;
  expiresAfter: number | null;
}

export type OrderRequest = VenueRequest & OrderTerms;
export type CancelRequest = VenueRequest & CancelTerms;

export interface WithdrawRequest extends VenueRequest {
  /** USDC, as a decimal string. */
  amount: string;
}

/** USDC between the spot and the perp balances of the same account. */
export interface ClassTransferRequest extends VenueRequest {
  /** USDC, as a decimal string. */
  amount: string;
  toPerp: boolean;
}

/** A transaction of the wallet on the venue's chain, besides a deposit (Imperial, ADR 0057). */
export interface CallTerms {
  /** What it must do: USDC back to the wallet, or the trading key registered or taken away. */
  kind: 'withdraw' | 'trading-key';
  /** The unsigned message, base64. */
  transaction: string;
}

export type CallRequest = VenueRequest & CallTerms;

export interface DepositRequest extends VenueRequest {
  /** The unsigned transaction: `0x02…` hex on Arbitrum (Hyperliquid), a base64 message on Solana (Pacifica). */
  transaction: string;
}

export interface AgentConfirmation extends VenueRequest {
  /** The trading key the venue accepted. */
  address: string;
}

/** What the exchange says of the account's keys, where a new one has to know it (Arch). */
export interface AgentTerms {
  /** The number of the last change to the keys. */
  nonce: number;
  /** The keys it lists now. */
  live: readonly string[];
}

export type AgentRequest = VenueRequest & { keys?: AgentTerms | undefined };

export interface RenewRequest extends VenueRequest {
  /** The number of the last change to the account's keys. */
  nonce: number;
}

/** A signed action, ready to be posted to the venue by who asked for it. */
export interface SignedVenueAction {
  action: Packable;
  nonce: number;
  /** `r`, `s`, `v` on Hyperliquid; base58 on Pacifica and Imperial; hex on Arch. */
  signature: HyperliquidSignature | string;
  expiresAfter: number | null;
  /** The address that signed: the trading key, or the wallet itself. */
  signer: string;
}

/** A new trading key and what makes the venue accept it: the actions are posted in this order. */
export interface TradingApproval {
  agentAddress: string;
  /** The key signs no order until the venue took every action and `confirmAgent` said so. */
  pending: boolean;
  actions: SignedVenueAction[];
}

/** A signed transaction, and the USDC it moves in base units (zero for a trading key). */
export interface SignedDeposit {
  signed: string;
  hash: string;
  amount: string;
}

export interface TradingKey {
  address: string;
  /** The key's 32 private bytes: secp256k1 on Hyperliquid and Arch, an ed25519 seed on Pacifica. */
  privateKey: Uint8Array;
}

/** A single key of a venue's kind: a trading key is never a phrase. */
export type TradingSecret = Exclude<ManagedSecret, { kind: 'mnemonic' }>;

export interface VenueSettings {
  /** The only network this signer signs for: mainnet in production, testnet in development. */
  network: VenueNetwork;
  caps: PlatformCaps;
  /** The addresses Pacifica's trading keys work from: this server's (empty: none is made). */
  tradingKeyIps: readonly string[];
}

export interface VenueDeps {
  store: KeyStore;
  settings: VenueSettings;
  now(): Date;
  /** One queue per wallet shared with swaps, so the caps count every signature in turn. */
  perWallet: KeyedQueue;
  signingKeys(ref: WalletRef): Promise<SigningKeys>;
  /** The active trading key, opened and kept in memory until the signer locks. */
  tradingKey(ref: VenueRef): Promise<TradingKey>;
  /** Seals and stores a new trading key: the one before it is never used again. */
  storeTradingKey(ref: VenueRef, secret: TradingSecret, address: string, state: VenueKeyState): Promise<void>;
}

/** One venue's own signing; the wallet, the venue and the network are already checked. */
export interface VenueScheme {
  order(ref: VenueRef, terms: OrderTerms): Promise<SignedVenueAction>;
  cancel(ref: VenueRef, terms: CancelTerms): Promise<SignedVenueAction>;
  approveAgent(ref: VenueRef, keys?: AgentTerms): Promise<TradingApproval>;
  /** Only where trading keys expire and the same one can be approved again. */
  renewAgent?(ref: VenueRef, nonce: number): Promise<SignedVenueAction>;
  withdraw(ref: VenueRef, amount: string): Promise<SignedVenueAction>;
  classTransfer(ref: VenueRef, amount: string, toPerp: boolean): Promise<SignedVenueAction>;
  deposit(ref: VenueRef, transaction: string): Promise<SignedDeposit>;
  /** Only where the account is moved with transactions of the wallet. */
  call?(ref: VenueRef, terms: CallTerms): Promise<SignedDeposit>;
}

export interface VenueSigner {
  order(request: OrderRequest): Promise<SignedVenueAction>;
  cancel(request: CancelRequest): Promise<SignedVenueAction>;
  /** Makes a new trading key and signs what the venue needs to accept it, with the wallet's own key. */
  approveAgent(request: AgentRequest): Promise<TradingApproval>;
  /** Approves the active trading key again, before it expires. */
  renewAgent(request: RenewRequest): Promise<SignedVenueAction>;
  /** The venue accepted a pending trading key: from now on it signs orders. */
  confirmAgent(request: AgentConfirmation): Promise<void>;
  /** The active trading key's address (null: none yet). An address is public: read while locked too. */
  tradingAddress(request: VenueRequest): Promise<{ address: string | null }>;
  withdraw(request: WithdrawRequest): Promise<SignedVenueAction>;
  /** Moves USDC between spot and perp: the funds stay in the wallet's own account. */
  classTransfer(request: ClassTransferRequest): Promise<SignedVenueAction>;
  deposit(request: DepositRequest): Promise<SignedDeposit>;
  /** A withdrawal or a change of the trading key made with a transaction of the wallet. */
  call(request: CallRequest): Promise<SignedDeposit>;
}

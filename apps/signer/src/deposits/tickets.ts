import type { StoredKey } from '../vault/key-store.ts';

/**
 * Swaps through a deposit address of ours (ADR 0063). A ticket is what was agreed when one was opened: the signer
 * writes it once and nobody can change it, so whatever a caller asks later is held against it.
 */

/** What the caller asks for when it opens a ticket. */
export interface TicketTerms {
  /** Chosen by the caller, so that asking twice opens one. */
  id: string;
  tenantId: string;
  /** CAIP-2: both coins are on it. */
  chain: string;
  /** CAIP-19, and base units of each. */
  sellAsset: string;
  buyAsset: string;
  sellAmount: bigint;
  /** The least that must reach the recipient, whatever is sold for it. */
  minBuy: bigint;
  recipient: string;
  refundTo: string;
  /** What stays with us, in hundredths of a percent of what is sold, and where it goes; null without a fee. */
  feeBps: number;
  feeTo: string | null;
  /** The gas we put forward, in the same unit: it can only go back to the gas wallet, in a transaction of its own. */
  repayBps: number;
  /** Until when it may be swapped. A refund has no end. */
  expiresAt: Date;
}

export interface Ticket extends TicketTerms {
  /** Which key of the phrase it uses. The first, number 0, is the gas wallet. */
  keyIndex: number;
  depositAddress: string;
  /** Dollars when it was opened, in units of 10^-18: what counts against the caps. */
  value: bigint;
}

/** `account`: the gas wallet opens, on the ticket's address, the token account of what is deposited (Solana). */
export type TicketPurpose =
  'swap' | 'approve' | 'deliver' | 'refund' | 'fee' | 'repay' | 'gas' | 'fund' | 'sweep' | 'account';

/** One signature, written before it leaves the signer. */
export interface TicketSignature {
  ticketId: string;
  purpose: TicketPurpose;
  /** Base units of what it moves. */
  amount: bigint;
  /** Dollars that may leave the gas wallet with it, in units of 10^-18; zero when it is not from there. */
  gasValue: bigint;
  /** Two signatures with the same slot exclude each other on the chain: only one can go through. */
  slot: string;
  hash: string;
  at: Date;
}

/** The one phrase of these addresses, as stored, and whether they are in use. */
export interface StoredPhrase extends StoredKey {
  /** When the operator proved to have saved it; nothing is opened before. */
  confirmedAt: Date | null;
  pausedAt: Date | null;
}

export interface TicketStore {
  readPhrase(): Promise<StoredPhrase | undefined>;
  /** Replaces a phrase nobody confirmed; false when there is a confirmed one, which is never replaced. */
  savePhrase(key: StoredKey): Promise<boolean>;
  confirmPhrase(at: Date): Promise<void>;
  setPaused(at: Date | null): Promise<void>;
  /** The number of a key never used before, from 1. */
  nextKeyIndex(): Promise<number>;
  insertTicket(ticket: Ticket): Promise<void>;
  readTicket(id: string): Promise<Ticket | undefined>;
  signaturesOf(ticketId: string): Promise<TicketSignature[]>;
  recordSignature(signature: TicketSignature): Promise<void>;
  /** Dollars since then, for every workspace: of the tickets swapped, each once, and of what left the gas wallet. */
  signedSince(since: Date): Promise<{ swapped: bigint; gas: bigint; funded: bigint }>;
}

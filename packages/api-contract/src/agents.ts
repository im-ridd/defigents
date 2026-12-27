import { z } from 'zod';
import { isoDate, uuid } from './common.ts';
import { decimalString, tenantParams } from './portfolio.ts';

/**
 * Agents (ADR 0039, 0040, 0041): managed wallets whose keys the platform's signer holds. Release 1a
 * creates, imports and exports them; nothing is signed yet. Phrases and keys travel only in the
 * answers that need them (`Cache-Control: no-store`), never in lists, logs or the audit.
 */

/** Version of the risk notice a workspace accepts to turn Agents on; a new text bumps it. */
export const AGENTS_NOTICE_VERSION = 1;

export const walletGoal = z.enum(['trading', 'airdrops', 'arbitrage', 'funding', 'other']);
export type WalletGoal = z.infer<typeof walletGoal>;

/**
 * The platform's signer as users see it: `ready` (unlocked), `paused` (locked or not set up yet by
 * the operator) or `unavailable` (not reachable).
 */
export const signerAvailability = z.enum(['ready', 'paused', 'unavailable']);
export type SignerAvailability = z.infer<typeof signerAvailability>;

export const agentsStatusResponse = z.object({
  enabled: z.boolean(),
  activatedAt: isoDate.nullable(),
  /** The notice version the workspace accepted, and the current one. */
  acceptedNotice: z.number().int().positive().nullable(),
  currentNotice: z.number().int().positive(),
  signer: signerAvailability,
  /** Owners and admins manage the wallets; viewers only see them. */
  canManage: z.boolean(),
  /** "Pause all": since when the signer signs no new risk for this workspace (ADR 0042); null when running. */
  pausedAt: isoDate.nullable(),
});
export type AgentsStatusResponse = z.infer<typeof agentsStatusResponse>;

export const activateAgentsBody = z.object({ noticeVersion: z.number().int().positive() });
export type ActivateAgentsBody = z.infer<typeof activateAgentsBody>;

const walletName = z.string().trim().min(1).max(60);

/** Addresses stay null until the wallet is `active`: nobody sends funds before the phrase is saved. */
export const managedWalletView = z.object({
  id: uuid,
  name: z.string(),
  goal: walletGoal,
  origin: z.enum(['created', 'imported']),
  state: z.enum(['pending', 'active']),
  evmAddress: z.string().nullable(),
  solanaAddress: z.string().nullable(),
  /** Its account on Arch, a third address of the phrase (ADR 0060); null until it is opened there. */
  archAddress: z.string().nullable(),
  createdAt: isoDate,
  confirmedAt: isoDate.nullable(),
  lastExportedAt: isoDate.nullable(),
  /** Paused by the user: no sends or new positions, only cancels and closing orders. Null when running. */
  pausedAt: isoDate.nullable(),
});
export type ManagedWalletView = z.infer<typeof managedWalletView>;

export const managedWalletsResponse = z.object({ wallets: z.array(managedWalletView) });
export type ManagedWalletsResponse = z.infer<typeof managedWalletsResponse>;

export const managedWalletParams = tenantParams.extend({ walletId: uuid });

/**
 * The live look at a managed wallet (ADR 0052), asked every few seconds while its page is open.
 * `full`: also a whole reading of every network (the page just opened, something may be on its way).
 */
export const lookAtWalletBody = z.object({ full: z.boolean().default(false) });
export type LookAtWalletBody = z.input<typeof lookAtWalletBody>;

export const walletLookResponse = z.object({
  /** False while no network answers: the balances are then the ones of the last snapshot. */
  live: z.boolean(),
  /** Changes when the wallet's stored balances do; null without an answer. */
  holdings: z.string().nullable(),
  /** This look found different balances: they are stored, their transactions follow in seconds. */
  changed: z.boolean(),
  /** When its coins were last priced; null without an answer. */
  pricedAt: isoDate.nullable(),
});
export type WalletLookResponse = z.infer<typeof walletLookResponse>;

/** The perp venues a managed wallet has an account on, as the paths name them (ADR 0049, 0050, 0057, 0060). */
export const accountVenue = z.enum(['hyperliquid', 'pacifica', 'imperial', 'arch']);
export type AccountVenueSlug = z.infer<typeof accountVenue>;

/** A managed wallet's account on a venue. */
export const venueWalletParams = managedWalletParams.extend({ venue: accountVenue });
export type VenueWalletParams = z.infer<typeof venueWalletParams>;

/** The same where the account keeps a spot balance apart, to move USDC between the two. */
export const spotVenueWalletParams = managedWalletParams.extend({ venue: accountVenue.extract(['hyperliquid']) });

export const createManagedWalletBody = z.object({ name: walletName, goal: walletGoal });
export type CreateManagedWalletBody = z.infer<typeof createManagedWalletBody>;

/** Shown once: the phrase is never returned again except through an export. */
export const createdManagedWalletResponse = z.object({
  wallet: managedWalletView,
  phrase: z.string(),
  /** 1-based positions of the words to type back. */
  confirmPositions: z.array(z.number().int().min(1).max(24)),
  /** A pending wallet not confirmed by then is discarded with its key. */
  expiresAt: isoDate,
});
export type CreatedManagedWalletResponse = z.infer<typeof createdManagedWalletResponse>;

export const confirmManagedWalletBody = z.object({
  answers: z
    .array(z.object({ position: z.number().int().min(1).max(24), word: z.string().trim().min(1).max(16) }))
    .min(2)
    .max(4),
});
export type ConfirmManagedWalletBody = z.infer<typeof confirmManagedWalletBody>;

/** A recovery phrase (12 to 24 words) or one private key (EVM hex, Solana base58 or JSON array). */
export const importManagedWalletBody = z.object({
  name: walletName,
  goal: walletGoal,
  secret: z.string().min(1).max(2048),
});
export type ImportManagedWalletBody = z.infer<typeof importManagedWalletBody>;

export const updateManagedWalletBody = z
  .object({ name: walletName.optional(), goal: walletGoal.optional() })
  .refine((body) => body.name !== undefined || body.goal !== undefined, { message: 'Nothing to change' });
export type UpdateManagedWalletBody = z.infer<typeof updateManagedWalletBody>;

export const exportedManagedWalletResponse = z.object({ secret: z.string() });
export type ExportedManagedWalletResponse = z.infer<typeof exportedManagedWalletResponse>;

/** The signer on the operator page (ADR 0041): its real state, or `unavailable` when not reachable. */
export const operatorSignerState = z.enum(['uninitialized', 'locked', 'unlocked', 'unavailable']);
export type OperatorSignerState = z.infer<typeof operatorSignerState>;

export const operatorSignerResponse = z.object({ state: operatorSignerState });
export type OperatorSignerResponse = z.infer<typeof operatorSignerResponse>;

/** At least 16 characters, as the signer requires; the upper bound only limits the request. */
const platformPassphrase = z.string().min(16).max(1024);

export const signerPassphraseBody = z.object({ passphrase: platformPassphrase });
export type SignerPassphraseBody = z.infer<typeof signerPassphraseBody>;

/** Unlocking takes whatever was chosen: the length rule applies to new passphrases only. */
export const signerUnlockBody = z.object({ passphrase: z.string().min(1).max(1024) });
export type SignerUnlockBody = z.infer<typeof signerUnlockBody>;

export const changeSignerPassphraseBody = z.object({
  current: z.string().min(1).max(1024),
  next: platformPassphrase,
});
export type ChangeSignerPassphraseBody = z.infer<typeof changeSignerPassphraseBody>;

/**
 * The address book of withdrawals (ADR 0039, Agents 2): where a managed wallet may send funds,
 * besides the other managed wallets of the workspace. A new address, and a read-only wallet added
 * to the workspace, can be used 24 hours after it was added.
 */
export const withdrawalFamily = z.enum(['eip155', 'solana']);
export type WithdrawalFamily = z.infer<typeof withdrawalFamily>;

export const withdrawalAddressView = z.object({
  id: uuid,
  family: withdrawalFamily,
  address: z.string(),
  label: z.string(),
  /** The read-only wallet it comes from; null for an address added by hand. */
  walletId: uuid.nullable(),
  activeFrom: isoDate,
  active: z.boolean(),
  createdAt: isoDate,
});
export type WithdrawalAddressView = z.infer<typeof withdrawalAddressView>;

export const withdrawalAddressesResponse = z.object({ addresses: z.array(withdrawalAddressView) });
export type WithdrawalAddressesResponse = z.infer<typeof withdrawalAddressesResponse>;

export const addWithdrawalAddressBody = z.object({
  family: withdrawalFamily,
  address: z.string().trim().min(1).max(100),
  label: walletName,
});
export type AddWithdrawalAddressBody = z.infer<typeof addWithdrawalAddressBody>;

export const withdrawalAddressParams = tenantParams.extend({ addressId: uuid });

/** Exact base units of a coin or token (ADR 0003). */
export const baseUnits = z.string().regex(/^\d{1,78}$/);
export const caipChain = z.string().regex(/^(?:eip155:\d{1,10}|solana:[1-9A-HJ-NP-Za-km-z]{32})$/);

/**
 * A transfer from a managed wallet (Agents 2): to an address of the book that is usable, or to
 * another managed wallet of the workspace. `max` sends all of a token, or all of the coin but the fee.
 */
export const transferBody = z.object({
  chain: caipChain,
  asset: z.string().min(3).max(200),
  amount: z.union([z.string().regex(/^[1-9]\d{0,77}$/), z.literal('max')]),
  destination: z.string().trim().min(1).max(100),
});
export type TransferBody = z.infer<typeof transferBody>;

/** What a transfer would do now: the amount sent and its fee in the chain's coin, both in base units. */
export const transferQuoteResponse = z.object({
  chain: z.string(),
  asset: z.string(),
  destination: z.string(),
  amount: baseUnits,
  /** Expected cost: the network fee, plus any token account the transfer opens. */
  fee: baseUnits,
  /** The most it can cost. */
  maxFee: baseUnits,
});
export type TransferQuoteResponse = z.infer<typeof transferQuoteResponse>;

/** `preparing` until sent or refused; then `confirmed`, `failed` (fee spent) or `dropped` (nothing spent). */
export const agentOperationStatus = z.enum(['preparing', 'sent', 'confirmed', 'failed', 'dropped']);
export type AgentOperationStatus = z.infer<typeof agentOperationStatus>;

/** `venue-deposit` moves USDC to the venue's bridge or program; `venue-withdraw` comes back from the venue. */
export const agentOperationKind = z.enum(['transfer', 'venue-deposit', 'venue-withdraw']);
export type AgentOperationKind = z.infer<typeof agentOperationKind>;

export const agentOperationView = z.object({
  id: uuid,
  walletId: uuid,
  kind: agentOperationKind,
  chain: z.string(),
  asset: z.string(),
  /** The venue a deposit goes to or a withdrawal comes from; null for a transfer, and on older moves. */
  venue: z.string().nullable(),
  /** Null until prepared (a `max` not resolved yet, or refused before). */
  amount: baseUnits.nullable(),
  destination: z.string(),
  fee: baseUnits.nullable(),
  status: agentOperationStatus,
  /** Transaction hash (EVM) or signature (Solana); for a venue's withdrawal the one that paid it, once it arrived. */
  txHash: z.string().nullable(),
  /** Why it was refused or did not land. */
  error: z.string().nullable(),
  createdAt: isoDate,
  sentAt: isoDate.nullable(),
  finishedAt: isoDate.nullable(),
  /** When a venue's deposit was credited there, or its withdrawal reached the wallet; null until then (ADR 0052). */
  arrivedAt: isoDate.nullable(),
});
export type AgentOperationView = z.infer<typeof agentOperationView>;

export const agentOperationsResponse = z.object({ operations: z.array(agentOperationView) });
export type AgentOperationsResponse = z.infer<typeof agentOperationsResponse>;

/** A venue's network: the mainnet in production, the testnet (fake USDC) in development only. */
export const venueNetwork = z.enum(['mainnet', 'testnet']);
export type VenueNetwork = z.infer<typeof venueNetwork>;

export const venuePositionView = z.object({
  /** `venue:hyperliquid/perp:BTC`. */
  market: z.string(),
  side: z.enum(['long', 'short']),
  size: decimalString,
  entryPrice: decimalString.nullable(),
  value: decimalString,
  unrealizedPnl: decimalString,
  leverage: decimalString.nullable(),
  liquidationPrice: decimalString.nullable(),
});
export type VenuePositionView = z.infer<typeof venuePositionView>;

/**
 * Trading by the signer's key: `enabled` when the venue lists it as an API wallet of the account (or,
 * where the venue keeps that list private, when it accepted it); `unknown` when the signer cannot be asked.
 */
export const venueTradingState = z.enum(['enabled', 'not-enabled', 'unknown']);
export type VenueTradingState = z.infer<typeof venueTradingState>;

/** A managed wallet's account on a venue (Agents 3-5); amounts in USDC. */
export const venueAccountResponse = z.object({
  venue: z.string(),
  network: venueNetwork,
  /** The wallet's address that is its account on the venue (EVM on Hyperliquid, Solana on Pacifica). */
  account: z.string(),
  equity: decimalString,
  withdrawable: decimalString,
  marginUsed: decimalString,
  /** USDC on the venue's spot side; zero where the account is one balance (Pacifica). */
  spotUsdc: decimalString,
  positions: z.array(venuePositionView),
  trading: venueTradingState,
  /** When the venue stops honouring the trading key; null without an expiry or when not enabled. */
  tradingKeyExpiresAt: isoDate.nullable(),
  /** How to deposit: USDC on `chain` to the venue's bridge or program. Null on the testnet (use its faucet). */
  deposit: z
    .object({
      chain: z.string(),
      asset: z.string(),
      bridge: z.string(),
      minimum: baseUnits,
      decimals: z.number().int(),
    })
    .nullable(),
});
export type VenueAccountResponse = z.infer<typeof venueAccountResponse>;

/** USDC in base units (6 decimals). */
export const venueAmountBody = z.object({ amount: z.string().regex(/^[1-9]\d{0,17}$/) });
export type VenueAmountBody = z.infer<typeof venueAmountBody>;

/** USDC between the spot and the perp balances of the same Hyperliquid account (Agents 3-7c). */
export const venueClassTransferBody = venueAmountBody.extend({ direction: z.enum(['to-perp', 'to-spot']) });
export type VenueClassTransferBody = z.infer<typeof venueClassTransferBody>;

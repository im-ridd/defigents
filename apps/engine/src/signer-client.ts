import type { ChainId, OwnSwapPurpose, SignedVenueAction, UnsignedVenueAction, VenueNetwork } from '@defigents/core';
import { z } from 'zod';

/**
 * The engine's side of the signer (ADR 0042): orders and cancels only, with the engine's own token.
 * The signer checks each action against the mandate, the pause and the platform's caps, writes it
 * again, picks the nonce and signs; the engine sends what comes back, unchanged.
 */

export interface VenueWallet {
  readonly tenantId: string;
  readonly walletId: string;
  readonly venue: ChainId;
  readonly network: VenueNetwork;
}

/** The signer said no: nothing was signed, so nothing can reach the venue. */
export class SignerRefusedError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'SignerRefusedError';
    this.code = code;
  }
}

/** The signer did not answer (down, locked, a timeout): nothing was sent to the venue either. */
export class SignerUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SignerUnavailableError';
  }
}

export interface EngineSigner {
  /** An order or a leverage change; `mandateId` is needed when it opens risk. */
  signOrder(wallet: VenueWallet, mandateId: string | null, unsigned: UnsignedVenueAction): Promise<SignedVenueAction>;
  signCancel(wallet: VenueWallet, unsigned: UnsignedVenueAction): Promise<SignedVenueAction>;
}

/** The approval of a trading key, as the wallet's own key signed it. */
export type SignedApproval = Omit<SignedVenueAction, 'unsigned'>;

export interface KeySigner {
  /** The wallet's trading key again, for longer; `nonce`: the number of the account's last change of its keys. */
  signRenewal(wallet: VenueWallet, nonce: number): Promise<SignedApproval>;
}

/** A chain transaction of a swap (Agents 3-8b), as the worker built it. */
export interface SwapTransaction {
  readonly tenantId: string;
  readonly walletId: string;
  readonly mandateId: string;
  /** CAIP-2 of the chain. */
  readonly chain: string;
  /** Unsigned: EIP-1559 hex, or a Solana message in base64. */
  readonly transaction: string;
}

/** Signed bytes to broadcast, and the hash they will have. */
export interface SignedChainTransaction {
  readonly signed: string;
  readonly hash: string;
}

/** The signer reads each transaction on its own and checks it against the swap's mandate. */
export interface SwapSigner {
  signSwap(request: SwapTransaction): Promise<SignedChainTransaction>;
  signApproval(request: SwapTransaction): Promise<SignedChainTransaction>;
}

/** The deposit addresses of ours, as the signer tells them (ADR 0063). */
export interface DepositsStatus {
  readonly paused: boolean;
  /** Who sends gas to the addresses; null while the signer is locked, or before its phrase is confirmed. */
  readonly gasWallet: { readonly evm: string; readonly solana: string } | null;
}

/** The signer holds each transaction against the ticket of its swap, which nobody can change. */
export interface DepositSigner {
  depositsStatus(): Promise<DepositsStatus>;
  signDepositStep(
    purpose: OwnSwapPurpose,
    request: { readonly ticketId: string; readonly transaction: string },
  ): Promise<SignedChainTransaction>;
}

const depositsStatusSchema = z.object({
  paused: z.boolean(),
  gasWallet: z.object({ evm: z.string().min(1), solana: z.string().min(1) }).nullable(),
});

const hex64 = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const signedFields = {
  action: z.record(z.string(), z.unknown()),
  nonce: z.number().int().positive(),
  expiresAfter: z.number().int().positive().nullable(),
};
/** An EVM-style venue (Hyperliquid): the parts of a secp256k1 signature, and an address with no case. */
const evmSchema = z
  .object({
    ...signedFields,
    signature: z.object({ r: hex64, s: hex64, v: z.number().int().min(27).max(28) }),
    signer: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  })
  .transform(({ signature: { r, s, v }, signer, ...rest }) => ({
    ...rest,
    signature: `0x${r.slice(2)}${s.slice(2)}${v.toString(16)}`,
    signer: signer.toLowerCase(),
  }));
/** An ed25519 venue (Pacifica): base58 for both, where the case counts. */
const ed25519Schema = z.object({
  ...signedFields,
  signature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/),
  signer: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
});
/** Arch (BIP-322 for a key's approval, Schnorr or ed25519 for orders): plain hex for both. */
const archSchema = z.object({
  ...signedFields,
  signature: z.string().regex(/^[0-9a-f]{128}$/),
  signer: z.string().regex(/^[0-9a-f]{64}$/),
});
const signedSchema = z.union([evmSchema, archSchema, ed25519Schema]);
/**
 * Pacifica's expiry counts from the nonce, which moves on by a little when several actions are
 * signed in the same instant: it may be this much later than asked, never earlier.
 */
const EXPIRY_SLACK_MS = 5000;
const signedTransactionSchema = z.object({ signed: z.string().min(1).max(262_144), hash: z.string().min(1).max(200) });
const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string().optional() }) });

/** Unknown or locked answers are an outage, not a refusal: the order is not the problem. */
const OUTAGE_CODES = new Set(['SIGNER_LOCKED', 'NOT_INITIALIZED', 'UNAUTHORIZED', 'FORBIDDEN']);
const TIMEOUT_MS = 10_000;

export interface HttpEngineSignerOptions {
  readonly url: string;
  readonly token: string;
  readonly fetch?: typeof fetch;
}

export class HttpEngineSigner implements EngineSigner, KeySigner, SwapSigner, DepositSigner {
  readonly #base: URL;
  readonly #token: string;
  readonly #fetch: typeof fetch;

  constructor(options: HttpEngineSignerOptions) {
    this.#base = new URL(options.url);
    this.#token = options.token;
    this.#fetch = options.fetch ?? fetch;
  }

  signOrder(wallet: VenueWallet, mandateId: string | null, unsigned: UnsignedVenueAction): Promise<SignedVenueAction> {
    return this.#sign('/sign/venue-order', { ...wallet, mandateId }, unsigned);
  }

  signCancel(wallet: VenueWallet, unsigned: UnsignedVenueAction): Promise<SignedVenueAction> {
    return this.#sign('/sign/venue-cancel', { ...wallet }, unsigned);
  }

  async signRenewal(wallet: VenueWallet, nonce: number): Promise<SignedApproval> {
    const path = '/venues/agent-renew';
    const parsed = signedSchema.safeParse(await this.#post(path, { ...wallet, nonce }));
    if (!parsed.success) throw new SignerUnavailableError(`unexpected answer from the signer on ${path}`);
    return parsed.data;
  }

  signSwap(request: SwapTransaction): Promise<SignedChainTransaction> {
    return this.#signTransaction('/sign/swap', request);
  }

  signApproval(request: SwapTransaction): Promise<SignedChainTransaction> {
    return this.#signTransaction('/sign/approve', request);
  }

  async depositsStatus(): Promise<DepositsStatus> {
    const path = '/deposits/status';
    const parsed = depositsStatusSchema.safeParse(await this.#ask(path, { method: 'GET' }));
    if (!parsed.success) throw new SignerUnavailableError(`unexpected answer from the signer on ${path}`);
    return parsed.data;
  }

  signDepositStep(
    purpose: OwnSwapPurpose,
    request: { readonly ticketId: string; readonly transaction: string },
  ): Promise<SignedChainTransaction> {
    return this.#signTransaction(`/deposits/sign/${purpose}`, request);
  }

  async #signTransaction(path: string, request: object): Promise<SignedChainTransaction> {
    const parsed = signedTransactionSchema.safeParse(await this.#post(path, request));
    if (!parsed.success) throw new SignerUnavailableError(`unexpected answer from the signer on ${path}`);
    return parsed.data;
  }

  #post(path: string, body: object): Promise<unknown> {
    return this.#ask(path, { method: 'POST', body: JSON.stringify(body) });
  }

  /** The answer of the signer; its refusals and outages as errors. */
  async #ask(path: string, { method, body }: { readonly method: string; readonly body?: string }): Promise<unknown> {
    let response: Response;
    try {
      response = await this.#fetch(new URL(path, this.#base), {
        method,
        headers: { authorization: `Bearer ${this.#token}`, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
      });
    } catch (error) {
      throw new SignerUnavailableError('the signer did not answer', { cause: error });
    }
    const payload: unknown = await response.json().catch(() => undefined);
    if (!response.ok) throw errorOf(response.status, payload);
    return payload;
  }

  async #sign(path: string, ref: object, unsigned: UnsignedVenueAction): Promise<SignedVenueAction> {
    const expiresAfter = unsigned.expiresAt?.getTime() ?? null;
    const payload = await this.#post(path, { ...ref, action: unsigned.action, expiresAfter });
    const parsed = signedSchema.safeParse(payload);
    if (!parsed.success) throw new SignerUnavailableError(`unexpected answer from the signer on ${path}`);
    if (!sameExpiry(expiresAfter, parsed.data)) throw new SignerUnavailableError('the signer changed the expiry');
    return { unsigned, ...parsed.data };
  }
}

function sameExpiry(asked: number | null, signed: Pick<SignedVenueAction, 'expiresAfter' | 'signature'>): boolean {
  const { expiresAfter, signature } = signed;
  if (expiresAfter === asked) return true;
  if (expiresAfter === null || asked === null || signature.startsWith('0x')) return false;
  return expiresAfter > asked && expiresAfter - asked <= EXPIRY_SLACK_MS;
}

function errorOf(status: number, payload: unknown): Error {
  const parsed = errorSchema.safeParse(payload);
  const code = parsed.success ? parsed.data.error.code : 'UNKNOWN';
  if (status >= 500 || OUTAGE_CODES.has(code) || !parsed.success) {
    return new SignerUnavailableError(`the signer answered ${String(status)} ${code}`);
  }
  return new SignerRefusedError(code, parsed.data.error.message ?? code);
}

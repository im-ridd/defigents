import type { ChainId, SignedVenueAction, UnsignedVenueAction, VenueNetwork } from '@defigents/core';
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

const hex64 = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const signedSchema = z.object({
  action: z.record(z.string(), z.unknown()),
  nonce: z.number().int().positive(),
  signature: z.object({ r: hex64, s: hex64, v: z.number().int().min(27).max(28) }),
  expiresAfter: z.number().int().positive().nullable(),
  signer: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
});
const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string().optional() }) });

/** Unknown or locked answers are an outage, not a refusal: the order is not the problem. */
const OUTAGE_CODES = new Set(['SIGNER_LOCKED', 'NOT_INITIALIZED', 'UNAUTHORIZED', 'FORBIDDEN']);
const TIMEOUT_MS = 10_000;

export interface HttpEngineSignerOptions {
  readonly url: string;
  readonly token: string;
  readonly fetch?: typeof fetch;
}

export class HttpEngineSigner implements EngineSigner {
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

  async #sign(path: string, ref: object, unsigned: UnsignedVenueAction): Promise<SignedVenueAction> {
    const expiresAfter = unsigned.expiresAt?.getTime() ?? null;
    const body = { ...ref, action: unsigned.action, expiresAfter };
    let response: Response;
    try {
      response = await this.#fetch(new URL(path, this.#base), {
        method: 'POST',
        headers: { authorization: `Bearer ${this.#token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
      });
    } catch (error) {
      throw new SignerUnavailableError('the signer did not answer', { cause: error });
    }
    const payload: unknown = await response.json().catch(() => undefined);
    if (!response.ok) throw errorOf(response.status, payload);
    const parsed = signedSchema.safeParse(payload);
    if (!parsed.success) throw new SignerUnavailableError(`unexpected answer from the signer on ${path}`);
    const signed = parsed.data;
    if (signed.expiresAfter !== expiresAfter) throw new SignerUnavailableError('the signer changed the expiry');
    const { r, s, v } = signed.signature;
    return {
      unsigned,
      action: signed.action,
      nonce: signed.nonce,
      signature: `0x${r.slice(2)}${s.slice(2)}${v.toString(16)}`,
      signer: signed.signer.toLowerCase(),
    };
  }
}

function errorOf(status: number, payload: unknown): Error {
  const parsed = errorSchema.safeParse(payload);
  const code = parsed.success ? parsed.data.error.code : 'UNKNOWN';
  if (status >= 500 || OUTAGE_CODES.has(code) || !parsed.success) {
    return new SignerUnavailableError(`the signer answered ${String(status)} ${code}`);
  }
  return new SignerRefusedError(code, parsed.data.error.message ?? code);
}

import { TransferRefusedError } from '@defigents/core';
import { z } from 'zod';
import {
  DestinationNotAllowedError,
  InvalidSecretError,
  NotFoundError,
  SignerLockedError,
  SignerSetupError,
  SignerUnavailableError,
  TooManyAttemptsError,
  WalletPausedError,
  WalletStateError,
  WeakPassphraseError,
  WrongPassphraseError,
} from '../errors.ts';

/**
 * The API's side of the signer (ADR 0039, 0041): a thin client of its internal HTTP API. Phrases,
 * keys and passphrases cross it in request and answer bodies only; nothing here logs or keeps them.
 */

export type SignerState = 'uninitialized' | 'locked' | 'unlocked';

export interface WalletRef {
  tenantId: string;
  walletId: string;
}

export interface SignerAddresses {
  evm?: string | undefined;
  solana?: string | undefined;
}

export interface SignerCreatedWallet {
  phrase: string;
  addresses: SignerAddresses;
  confirmPositions: number[];
}

export interface SignerImportedWallet {
  addresses: SignerAddresses;
  kind: 'mnemonic' | 'evm-key' | 'solana-key';
}

export interface ConfirmationAnswer {
  position: number;
  word: string;
}

/** A transfer for the signer to check and sign (Agents 2): the unsigned transaction and where it should go. */
export type SignTransferRequest = WalletRef & { transaction: string; destination: string } & (
    { family: 'eip155'; chainId: number } | { family: 'solana' }
  );

export interface SignedTransfer {
  /** `0x` hex (EVM) or base64 (Solana): the bytes to broadcast. */
  signed: string;
  /** Transaction hash (EVM) or signature (Solana). */
  hash: string;
  /** Who the transaction pays, as the signer read it. */
  recipient: string;
  /** Token contract or mint; null for the chain's coin. */
  token: string | null;
  amount: string;
}

export interface Signer {
  state(): Promise<SignerState>;
  initialize(passphrase: string): Promise<void>;
  unlock(passphrase: string): Promise<void>;
  lock(): Promise<void>;
  /** Returns how many wallet keys were re-sealed. */
  changePassphrase(current: string, next: string): Promise<number>;
  createWallet(ref: WalletRef): Promise<SignerCreatedWallet>;
  confirmWallet(ref: WalletRef, answers: readonly ConfirmationAnswer[]): Promise<boolean>;
  importWallet(ref: WalletRef, secret: string): Promise<SignerImportedWallet>;
  exportWallet(ref: WalletRef): Promise<string>;
  signTransfer(request: SignTransferRequest): Promise<SignedTransfer>;
}

/** The signer answered something this client does not expect: a bug or a wrong token, never the user's fault. */
export class SignerRequestError extends Error {}

/** Without `SIGNER_URL` (development): every operation says the signer is unavailable. */
export const noSigner: Signer = {
  state: () => Promise.reject(notConfigured()),
  initialize: () => Promise.reject(notConfigured()),
  unlock: () => Promise.reject(notConfigured()),
  lock: () => Promise.reject(notConfigured()),
  changePassphrase: () => Promise.reject(notConfigured()),
  createWallet: () => Promise.reject(notConfigured()),
  confirmWallet: () => Promise.reject(notConfigured()),
  importWallet: () => Promise.reject(notConfigured()),
  exportWallet: () => Promise.reject(notConfigured()),
  signTransfer: () => Promise.reject(notConfigured()),
};

function notConfigured(): SignerUnavailableError {
  return new SignerUnavailableError('The signer is not configured on this server');
}

const addresses = z.object({ evm: z.string().optional(), solana: z.string().optional() });
const okAnswer = z.object({ ok: z.literal(true) });
const errorAnswer = z.object({ error: z.object({ code: z.string(), message: z.string().max(300).optional() }) });
const signedTransfer = z.object({
  signed: z.string().min(1),
  hash: z.string().min(1),
  recipient: z.string().min(1),
  token: z.string().nullable(),
  amount: z.string().regex(/^\d+$/),
});

/** Platform operations derive Argon2id keys (about a second each) and may re-seal every wallet key. */
const PLATFORM_TIMEOUT_MS = 60_000;
const WALLET_TIMEOUT_MS = 10_000;
const STATUS_TIMEOUT_MS = 3_000;

const NOT_FOUND_CODES = new Set(['KEY_NOT_FOUND', 'WALLET_NOT_FOUND']);

/** The signer's refusals of a transfer (Agents 2); its messages are written for the user. */
function transferError(code: string, message: string | undefined): Error | undefined {
  switch (code) {
    case 'TX_REFUSED':
      return new TransferRefusedError(
        'rejected',
        `The signer refused this transaction: ${message ?? 'not a plain transfer'}`,
      );
    case 'DESTINATION_NOT_ALLOWED':
      return new DestinationNotAllowedError();
    case 'WALLET_PAUSED':
      return new WalletPausedError();
    default:
      return undefined;
  }
}

/** The signer's error code as the API's typed error; undefined when it is not the user's concern. */
function knownError(code: string, message?: string): Error | undefined {
  const transfer = transferError(code, message);
  if (transfer) return transfer;
  switch (code) {
    case 'SIGNER_LOCKED':
      return new SignerLockedError();
    case 'ALREADY_INITIALIZED':
    case 'NOT_INITIALIZED':
      return new SignerSetupError(code);
    case 'WRONG_PASSPHRASE':
      return new WrongPassphraseError();
    case 'WEAK_PASSPHRASE':
      return new WeakPassphraseError();
    case 'TOO_MANY_ATTEMPTS':
      return new TooManyAttemptsError();
    case 'INVALID_SECRET':
      return new InvalidSecretError();
    case 'NOT_A_PHRASE':
      return new WalletStateError('This wallet has no recovery phrase to confirm');
    default:
      return NOT_FOUND_CODES.has(code) ? new NotFoundError('Wallet not found') : undefined;
  }
}

function answerError(status: number, payload: unknown): Error {
  const parsed = errorAnswer.safeParse(payload);
  const code = parsed.success ? parsed.data.error.code : 'UNKNOWN';
  const known = knownError(code, parsed.success ? parsed.data.error.message : undefined);
  if (known) return known;
  const detail = `signer answered ${String(status)} ${code}`;
  // The signer's own trouble (its database, a crash) is an outage; anything else is a bug here.
  return status >= 500 ? new SignerUnavailableError(undefined, { cause: detail }) : new SignerRequestError(detail);
}

export interface HttpSignerOptions {
  /** Base URL, e.g. `http://signer:3002`. */
  url: string;
  token: string;
  fetch?: typeof fetch;
}

/** Talks to the signer over its private network with the shared bearer token. */
export class HttpSigner implements Signer {
  readonly #base: URL;
  readonly #token: string;
  readonly #fetch: typeof fetch;

  constructor(options: HttpSignerOptions) {
    this.#base = new URL(options.url);
    this.#token = options.token;
    this.#fetch = options.fetch ?? fetch;
  }

  async state(): Promise<SignerState> {
    const answer = await this.#call(
      '/status',
      undefined,
      STATUS_TIMEOUT_MS,
      z.object({ state: z.enum(['uninitialized', 'locked', 'unlocked']) }),
    );
    return answer.state;
  }

  async initialize(passphrase: string): Promise<void> {
    await this.#call('/platform/initialize', { passphrase }, PLATFORM_TIMEOUT_MS, okAnswer);
  }

  async unlock(passphrase: string): Promise<void> {
    await this.#call('/platform/unlock', { passphrase }, PLATFORM_TIMEOUT_MS, okAnswer);
  }

  async lock(): Promise<void> {
    await this.#call('/platform/lock', {}, WALLET_TIMEOUT_MS, okAnswer);
  }

  async changePassphrase(current: string, next: string): Promise<number> {
    const answer = await this.#call(
      '/platform/passphrase',
      { current, next },
      PLATFORM_TIMEOUT_MS,
      z.object({ rewrapped: z.number().int().nonnegative() }),
    );
    return answer.rewrapped;
  }

  createWallet(ref: WalletRef): Promise<SignerCreatedWallet> {
    return this.#call(
      '/wallets/create',
      ref,
      WALLET_TIMEOUT_MS,
      z.object({ phrase: z.string().min(1), addresses, confirmPositions: z.array(z.number().int().min(1).max(24)) }),
    );
  }

  async confirmWallet(ref: WalletRef, answers: readonly ConfirmationAnswer[]): Promise<boolean> {
    const answer = await this.#call(
      '/wallets/confirm',
      { ...ref, answers },
      WALLET_TIMEOUT_MS,
      z.object({ confirmed: z.boolean() }),
    );
    return answer.confirmed;
  }

  importWallet(ref: WalletRef, secret: string): Promise<SignerImportedWallet> {
    return this.#call(
      '/wallets/import',
      { ...ref, secret },
      WALLET_TIMEOUT_MS,
      z.object({ addresses, kind: z.enum(['mnemonic', 'evm-key', 'solana-key']) }),
    );
  }

  async exportWallet(ref: WalletRef): Promise<string> {
    const answer = await this.#call('/wallets/export', ref, WALLET_TIMEOUT_MS, z.object({ secret: z.string().min(1) }));
    return answer.secret;
  }

  signTransfer(request: SignTransferRequest): Promise<SignedTransfer> {
    return this.#call('/sign/transfer', request, WALLET_TIMEOUT_MS, signedTransfer);
  }

  async #call<S extends z.ZodType>(
    path: string,
    body: object | undefined,
    timeoutMs: number,
    schema: S,
  ): Promise<z.infer<S>> {
    let response: Response;
    try {
      response = await this.#fetch(new URL(path, this.#base), {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          authorization: `Bearer ${this.#token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
      });
    } catch (error) {
      // Connection refused, DNS, timeout: the error names the URL at most, never the body.
      throw new SignerUnavailableError(undefined, { cause: error });
    }
    const payload: unknown = await response.json().catch(() => undefined);
    if (!response.ok) throw answerError(response.status, payload);
    const parsed = schema.safeParse(payload);
    // Never the payload in the error: it may hold a phrase.
    if (!parsed.success) throw new SignerRequestError(`unexpected answer from the signer on ${path}`);
    return parsed.data;
  }
}

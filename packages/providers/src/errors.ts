import { DomainError } from '@defigents/core';

/**
 * Why a provider call failed. The router reacts to the kind, never to the message:
 * - `transient`: network hiccup, timeout, HTTP 5xx; retried with backoff;
 * - `rate-limited`: HTTP 429 or a "rate limit" body (some providers answer HTTP 200); retried after a pause;
 * - `quota-exhausted`: our own daily/monthly budget for the provider is used up;
 * - `circuit-open`: the provider failed repeatedly and is paused;
 * - `auth`: missing or refused credentials;
 * - `rejected`: the provider refused this specific request (bad input, unsupported);
 * - `invalid-response`: the answer does not match the expected schema.
 */
export type ProviderFailureKind =
  'transient' | 'rate-limited' | 'quota-exhausted' | 'circuit-open' | 'auth' | 'rejected' | 'invalid-response';

export interface ProviderErrorOptions {
  retryAfterMs?: number | undefined;
  cause?: unknown;
}

/** Failure of an external provider. Messages never contain keys, URLs or response bodies. */
export class ProviderError extends DomainError {
  readonly code = 'PROVIDER_ERROR';
  readonly provider: string;
  readonly kind: ProviderFailureKind;
  readonly retryAfterMs: number | undefined;

  constructor(provider: string, kind: ProviderFailureKind, message: string, options: ProviderErrorOptions = {}) {
    super(`${provider}: ${message}`, options.cause === undefined ? undefined : { cause: options.cause });
    this.provider = provider;
    this.kind = kind;
    this.retryAfterMs = options.retryAfterMs;
  }
}

/** Configuration problem detected at startup (unknown adapter id, invalid policy...). */
export class ProviderConfigError extends DomainError {
  readonly code = 'PROVIDER_CONFIG';
}

export function isRetryable(error: ProviderError): boolean {
  return error.kind === 'transient' || error.kind === 'rate-limited';
}

/** Failures that say something about the provider's health (they feed the circuit breaker). */
export function countsAgainstHealth(error: ProviderError): boolean {
  return (
    error.kind === 'transient' ||
    error.kind === 'rate-limited' ||
    error.kind === 'invalid-response' ||
    error.kind === 'auth'
  );
}

/** Any thrown value as a ProviderError. Unknown errors are treated as an unexpected response. */
export function asProviderError(provider: string, error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  return new ProviderError(provider, 'invalid-response', 'risposta inattesa', { cause: error });
}

/** Short reason safe to store and log. */
export function failureReason(error: unknown): string {
  if (error instanceof DomainError) return error.message;
  return 'errore inatteso';
}

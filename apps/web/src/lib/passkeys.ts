import { z } from 'zod';
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  WebAuthnError,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/browser';
import { api, ApiError } from './api.ts';

/** Thrown for problems on the browser/authenticator side, with a message ready for the user. */
export class PasskeyError extends Error {}

const CANCELLED = new Set(['NotAllowedError', 'AbortError', 'ERROR_CEREMONY_ABORTED']);
const ALREADY_REGISTERED = new Set(['InvalidStateError', 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED']);

function errorNames(error: unknown): string[] {
  if (error instanceof WebAuthnError) return [error.name, error.code];
  return error instanceof Error ? [error.name] : [];
}

function explain(error: unknown): Error {
  if (error instanceof ApiError || error instanceof PasskeyError) return error;
  const names = errorNames(error);
  if (names.some((name) => CANCELLED.has(name))) return new PasskeyError('Cancelled or timed out');
  if (names.some((name) => ALREADY_REGISTERED.has(name))) {
    return new PasskeyError('This device already has a passkey for this account');
  }
  return new PasskeyError('This device could not use the passkey');
}

function ensureSupported(): void {
  if (!browserSupportsWebAuthn()) {
    throw new PasskeyError(
      'This browser does not support passkeys: use a recent version of Chrome, Edge, Safari or Firefox',
    );
  }
}

/** Options come from our API, which generated them with SimpleWebAuthn: same JSON shape. */
export async function createPasskey(options: Record<string, unknown>): Promise<RegistrationResponseJSON> {
  ensureSupported();
  try {
    return await startRegistration({ optionsJSON: options as unknown as PublicKeyCredentialCreationOptionsJSON });
  } catch (error) {
    throw explain(error);
  }
}

export async function requestPasskey(options: Record<string, unknown>): Promise<AuthenticationResponseJSON> {
  ensureSupported();
  try {
    return await startAuthentication({ optionsJSON: options as unknown as PublicKeyCredentialRequestOptionsJSON });
  } catch (error) {
    throw explain(error);
  }
}

/** Until when the server accepts sensitive actions without a new passkey confirmation (ms). */
let reauthFreshUntil = 0;
/** Ask again a little before the server would, so that a slow click never meets a refusal. */
const REAUTH_MARGIN_MS = 15_000;

/** Records the server's re-authentication deadline (from the session or a confirmation). */
export function noteReauthUntil(iso: string | null): void {
  reauthFreshUntil = iso === null ? 0 : Date.parse(iso);
}

export async function confirmIdentity(): Promise<void> {
  const start = await api.reauthOptions();
  noteReauthUntil(await api.reauthVerify(start.flowId, await requestPasskey(start.options)));
}

/**
 * Runs a sensitive action, asking for the passkey first when the last confirmation is too old.
 * If the API still asks for one (clock skew, revoked confirmation), prompts and retries once.
 */
export async function withReauth<T>(action: () => Promise<T>): Promise<T> {
  if (Date.now() > reauthFreshUntil - REAUTH_MARGIN_MS) await confirmIdentity();
  try {
    return await action();
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== 'REAUTH_REQUIRED') throw error;
  }
  await confirmIdentity();
  return action();
}

/**
 * Runs an action that needs the passkey only sometimes (the API decides, e.g. a change that protects
 * less): it goes without, and asks for the passkey only when the API says so, then retries once.
 */
export async function withReauthIfAsked<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== 'REAUTH_REQUIRED') throw error;
  }
  await confirmIdentity();
  return action();
}

export function errorMessage(error: unknown): string {
  // An answer that is not what the page expects (the app was just updated): its list of fields helps nobody.
  if (error instanceof z.ZodError) return 'Unexpected response from the server';
  return error instanceof Error ? error.message : 'Unexpected error';
}

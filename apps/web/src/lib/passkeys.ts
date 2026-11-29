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
  if (names.some((name) => CANCELLED.has(name))) return new PasskeyError('Operazione annullata o scaduta');
  if (names.some((name) => ALREADY_REGISTERED.has(name))) {
    return new PasskeyError('Su questo dispositivo esiste già una passkey per questo account');
  }
  return new PasskeyError('Il dispositivo non è riuscito a usare la passkey');
}

function ensureSupported(): void {
  if (!browserSupportsWebAuthn()) {
    throw new PasskeyError(
      'Questo browser non supporta le passkey: usa una versione recente di Chrome, Edge, Safari o Firefox',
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

export async function confirmIdentity(): Promise<void> {
  const start = await api.reauthOptions();
  await api.reauthVerify(start.flowId, await requestPasskey(start.options));
}

/**
 * Runs a sensitive action; if the API asks for a fresh re-authentication, prompts for the
 * passkey and retries once.
 */
export async function withReauth<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== 'REAUTH_REQUIRED') throw error;
  }
  await confirmIdentity();
  return action();
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Errore imprevisto';
}

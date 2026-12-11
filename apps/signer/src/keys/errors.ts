import { SignerError } from '../errors.ts';

/** A recovery phrase or private key that cannot be used. The message never contains the secret. */
export class InvalidSecretError extends SignerError {
  readonly code = 'INVALID_SECRET';
}

/** The platform passphrase does not open the platform key (ADR 0041). */
export class WrongPassphraseError extends SignerError {
  readonly code = 'WRONG_PASSPHRASE';
}

/** A new platform passphrase that is too short. */
export class WeakPassphraseError extends SignerError {
  readonly code = 'WEAK_PASSPHRASE';
}

/** A sealed value that does not open: tampered, moved to another place or sealed with another key. */
export class EnvelopeError extends SignerError {
  readonly code = 'ENVELOPE_INVALID';
}

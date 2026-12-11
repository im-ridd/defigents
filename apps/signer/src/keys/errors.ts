import { DomainError } from '@defigents/core';

/** A recovery phrase or private key that cannot be used. The message never contains the secret. */
export class InvalidSecretError extends DomainError {
  readonly code = 'INVALID_SECRET';
}

/** The platform passphrase does not open the platform key (ADR 0041). */
export class WrongPassphraseError extends DomainError {
  readonly code = 'WRONG_PASSPHRASE';
}

/** A sealed value that does not open: tampered, moved to another place or sealed with another key. */
export class EnvelopeError extends DomainError {
  readonly code = 'ENVELOPE_INVALID';
}

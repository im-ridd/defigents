/**
 * Base of the signer's errors: `code` is stable and machine-readable, the message never holds a
 * secret. The signer has its own base instead of `DomainError` from `@defigents/core`: it imports no
 * workspace package, so its image changes only with its own code and the deploy restarts it rarely
 * (ADR 0041: after a restart the operator has to unlock it again).
 */
export abstract class SignerError extends Error {
  abstract readonly code: string;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

/** The platform key is not in memory: the operator has to unlock the signer. */
export class SignerLockedError extends SignerError {
  readonly code = 'SIGNER_LOCKED';
}

/** No platform passphrase chosen yet (first start, ADR 0041). */
export class NotInitializedError extends SignerError {
  readonly code = 'NOT_INITIALIZED';
}

export class AlreadyInitializedError extends SignerError {
  readonly code = 'ALREADY_INITIALIZED';
}

/** Too many wrong passphrases in a short time: unlocking pauses for a while. */
export class TooManyAttemptsError extends SignerError {
  readonly code = 'TOO_MANY_ATTEMPTS';
}

/** No key for this wallet in this workspace. */
export class KeyNotFoundError extends SignerError {
  readonly code = 'KEY_NOT_FOUND';
}

/** The wallet row does not exist in this workspace, so no key can be attached to it. */
export class WalletNotFoundError extends SignerError {
  readonly code = 'WALLET_NOT_FOUND';
}

/** The wallet already has a key: keys are never replaced. */
export class KeyExistsError extends SignerError {
  readonly code = 'KEY_EXISTS';
}

/**
 * A transaction the signer will not sign (Agents 2): malformed, or not what its purpose allows (for
 * `transfer`, one plain transfer of a coin or a token and nothing else).
 */
export class TransactionRefusedError extends SignerError {
  readonly code = 'TX_REFUSED';
}

/** The destination is neither another managed wallet of the workspace nor a usable address of its book. */
export class DestinationNotAllowedError extends SignerError {
  readonly code = 'DESTINATION_NOT_ALLOWED';
}

/** The wallet or its whole workspace is paused, or the wallet is not active (kill switch, ADR 0039). */
export class WalletPausedError extends SignerError {
  readonly code = 'WALLET_PAUSED';
}

/** The stored key is not a recovery phrase, so there are no words to confirm. */
export class NotAPhraseError extends SignerError {
  readonly code = 'NOT_A_PHRASE';
}

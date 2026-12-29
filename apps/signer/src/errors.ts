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

/**
 * The wallet or its whole workspace is paused (kill switch, ADR 0039): no new risk. Since Agents 3
 * (ADR 0042) cancels, reduce-only orders and withdrawals back to the wallet still pass.
 */
export class WalletPausedError extends SignerError {
  readonly code = 'WALLET_PAUSED';
}

/** The stored key is not a recovery phrase, so there are no words to confirm. */
export class NotAPhraseError extends SignerError {
  readonly code = 'NOT_A_PHRASE';
}

/**
 * A venue action the signer will not sign: malformed, for another network than the one it signs
 * for, or not what its purpose allows.
 */
export class ActionRefusedError extends SignerError {
  readonly code = 'ACTION_REFUSED';
}

/** An order that opens risk outside any active mandate of the wallet (ADR 0042). */
export class MandateRefusedError extends SignerError {
  readonly code = 'MANDATE_REFUSED';
}

/** Over a cap of the platform (per order, per wallet per day, per minute): no mandate goes beyond them. */
export class PlatformLimitError extends SignerError {
  readonly code = 'PLATFORM_LIMIT';
}

/** The wallet has no trading key on this venue yet: it has to be created and approved first. */
export class NoTradingKeyError extends SignerError {
  readonly code = 'NO_TRADING_KEY';
}

/** The phrase of our own deposit addresses is missing, or nobody proved to have saved it (ADR 0063). */
export class DepositsNotReadyError extends SignerError {
  readonly code = 'DEPOSITS_NOT_READY';
}

/** Swaps through our own addresses are paused: only refunds and what they need still pass. */
export class DepositsPausedError extends SignerError {
  readonly code = 'DEPOSITS_PAUSED';
}

/** The phrase of the deposit addresses is confirmed: replacing it would lose what is on them. */
export class PhraseExistsError extends SignerError {
  readonly code = 'PHRASE_EXISTS';
}

export class TicketNotFoundError extends SignerError {
  readonly code = 'TICKET_NOT_FOUND';
}

/** A ticket with this id was opened with other terms: they never change. */
export class TicketExistsError extends SignerError {
  readonly code = 'TICKET_EXISTS';
}

/** Terms that cannot be a ticket, or a transaction that is not what its ticket allows. */
export class TicketRefusedError extends SignerError {
  readonly code = 'TICKET_REFUSED';
}

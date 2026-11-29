/**
 * Base class of every error raised by domain logic. `code` is stable and machine-readable,
 * so API and UI can react to it without parsing messages.
 */
export abstract class DomainError extends Error {
  abstract readonly code: string;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

export class InvalidIdentifierError extends DomainError {
  readonly code = 'INVALID_IDENTIFIER';
}

export class InvalidAmountError extends DomainError {
  readonly code = 'INVALID_AMOUNT';
}

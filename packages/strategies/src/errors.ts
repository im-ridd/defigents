import { DomainError } from '@defigents/core';

/** A strategy names an indicator the registry does not have. */
export class UnknownIndicatorError extends DomainError {
  readonly code = 'UNKNOWN_INDICATOR';
}

/** An indicator's parameters are out of their bounds, or misspelt. */
export class InvalidIndicatorParamsError extends DomainError {
  readonly code = 'INVALID_INDICATOR_PARAMS';
}

/** Two indicators registered under the same type. */
export class DuplicateIndicatorError extends DomainError {
  readonly code = 'DUPLICATE_INDICATOR';
}

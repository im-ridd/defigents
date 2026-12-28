import { DomainError } from '@defigents/core';

/** A deck file, or the candles of one of its questions, are not what they should be. */
export class InvalidDeckError extends DomainError {
  readonly code = 'INVALID_DECK';
}

/** The answer cannot be taken as it is: an impossible order, no reason, too long a wait. */
export class InvalidEyeAnswerError extends DomainError {
  readonly code = 'INVALID_EYE_ANSWER';
}

/** The page shows a question that moved on elsewhere: on another device, or in another tab. */
export class StaleQuestionError extends DomainError {
  readonly code = 'STALE_QUESTION';
  constructor(message = 'This question has moved on, perhaps on another device: reload the page') {
    super(message);
  }
}

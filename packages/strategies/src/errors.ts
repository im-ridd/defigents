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

/** A strategy definition is malformed, or refers to indicators, outputs or timeframes it does not have. */
export class InvalidStrategyError extends DomainError {
  readonly code = 'INVALID_STRATEGY';
}

/** The parameters a user chose for a bot are outside what the strategy exposes. */
export class InvalidBotParamsError extends DomainError {
  readonly code = 'INVALID_BOT_PARAMS';
}

/** An event the step cannot take: a bar out of order or off the timeframe's grid. */
export class StrategyEventError extends DomainError {
  readonly code = 'STRATEGY_EVENT';
}

/** A backtest cannot run as asked: a period out of order, or no candles in it. */
export class InvalidBacktestError extends DomainError {
  readonly code = 'INVALID_BACKTEST';
}

/** A funding trial cannot start as asked (ADR 0045). */
export class InvalidFundingTrialError extends DomainError {
  readonly code = 'INVALID_FUNDING_TRIAL';
}

/** A points plan cannot start as asked (ADR 0047). */
export class InvalidPointsPlanError extends DomainError {
  readonly code = 'INVALID_POINTS_PLAN';
}

/** A basket of coins cannot start as asked (ADR 0048). */
export class InvalidCoinBasketError extends DomainError {
  readonly code = 'INVALID_COIN_BASKET';
}

/** A trial of Ichimoku cannot start as asked (ADR 0059). */
export class InvalidIchimokuTrialError extends DomainError {
  readonly code = 'INVALID_ICHIMOKU_TRIAL';
}

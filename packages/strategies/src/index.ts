export * from './errors.ts';
export * from './indicators/index.ts';
export {
  conditionSchema,
  MAX_FOR_BARS,
  operandSchema,
  type Condition,
  type MarketReadings,
  type Operand,
  type RegimeOf,
  type Series,
} from './conditions/condition.ts';
export { botParamsSchema, defaultSides, parseBotParams, sideChoices, type BotParams } from './definition/params.ts';
export {
  RISK_LEVELS,
  SIDE_CHOICES,
  strategyDefinitionSchema,
  type RiskLevel,
  type SideChoice,
  type StrategyDefinition,
  type StrategyDefinitionInput,
} from './definition/schema.ts';
export {
  candleStart,
  isHigherTimeframe,
  TIMEFRAMES,
  timeframeMs,
  timeframeSchema,
  type Timeframe,
} from './definition/timeframe.ts';
export { compileStrategy, type CompiledStrategy } from './strategy/compile.ts';
export {
  ENTRY_BLOCK_TEXT,
  type BotAccount,
  type EntryBlock,
  type PositionSide,
  type Signals,
  type StepResult,
  type StrategyEvent,
  type StrategyIntent,
} from './strategy/events.ts';
export { strategyPlan, type PlannedEntry, type StrategyPlan } from './strategy/plan.ts';
export { bindStrategy, type BotSetup, type BotStrategy, type StrategyState } from './strategy/step.ts';
export {
  costModelSchema,
  HYPERLIQUID_BASE_COSTS,
  PACIFICA_BASE_COSTS,
  slippageBps,
  venueCosts,
  type CostModel,
} from './backtest/costs.ts';
export { BTC_SWINGS, BtcSwings, SWINGS_STATES, type SwingsPoint, type SwingsState } from './market/btc-swings.ts';
export { readingsAt, type DailyReadings } from './market/readings.ts';
export { MAX_PRICE_GAP_BPS, priceGapRefusal, SIGNAL_VENUE, signalMarket } from './strategy/signals.ts';
export { PHASES, type BacktestCandle, type BacktestHistory, type Phase } from './backtest/history.ts';
export {
  sharpeRatio,
  sortinoRatio,
  type CurvePoint,
  type Metrics,
  type PhaseMetrics,
  type TradeStats,
} from './backtest/metrics.ts';
export { liquidationPrice, protectiveStop, type ExitReason, type ProtectedPosition } from './backtest/position.ts';
export {
  runBacktest,
  splitPeriod,
  type BacktestPeriod,
  type BacktestReport,
  type BacktestRequest,
  type DataReport,
  type SegmentReport,
} from './backtest/run.ts';
export { simulate, type BacktestTrade, type BarRecord, type SimulationResult } from './backtest/simulator.ts';
export { catalogStrategy, STRATEGY_CATALOG, strategyTitle } from './catalog/index.ts';
export {
  MIN_RUN_DAYS,
  nextStep,
  sameDefinition,
  startModes,
  startRefusal,
  STRATEGY_STAGES,
  type RunEvidence,
  type RunMode,
  type StageEvidence,
  type StageStep,
  type StartContext,
  type StrategyStage,
} from './lifecycle/stage.ts';
export type { FillAt, IntentOutcome } from './backtest/execution.ts';
export type { BotTrade, LedgerState } from './backtest/ledger.ts';
export type { SimPosition } from './backtest/position.ts';
export {
  newPaperState,
  PaperBook,
  pointCandle,
  type FundingAccrual,
  type PaperSetup,
  type PaperState,
} from './paper/paper-book.ts';
export {
  newPaperBot,
  PaperBot,
  type BarInput,
  type BarOutcome,
  type ExecuteOutcome,
  type PaperBotSetup,
  type PaperBotState,
} from './paper/paper-bot.ts';
export {
  bookEquity,
  bookSize,
  liveBook,
  LiveBot,
  newLiveBot,
  tradeOf,
  type LiveBook,
  type LiveBotSetup,
  type LiveBotState,
  type LiveFacts,
  type TradeLabels,
} from './live/live-bot.ts';
export {
  BOT_MANDATE,
  botLeverage,
  botMandate,
  entrySides,
  MANDATE_NOTICE_TEXT,
  mandateNotice,
  mandateNotional,
  mandateRefusal,
  orderBound,
  type BotMandateInput,
  type MandateNotice,
  type MandateUse,
} from './live/mandate.ts';
export {
  FUNDING_CAPITAL,
  FUNDING_OBJECTIVES,
  FUNDING_RULES,
  FUNDING_THRESHOLDS,
  FUNDING_VENUES,
  FUNDING_VENUE_TERMS,
  TRIAL_VENUES,
  fundingTrialConfigSchema,
  parseFundingTrialConfig,
  type FundingObjective,
  type FundingTrialConfig,
  type FundingVenue,
} from './funding/config.ts';
export {
  knownAverages,
  priceGap,
  quoteKey,
  type FundingAverage,
  type FundingCandidate,
  type FundingPair,
} from './funding/pairs.ts';
export {
  FundingBook,
  legsOf,
  type FundingAccount,
  type FundingBookState,
  type FundingLeg,
  type FundingPosition,
  type PairBooks,
} from './funding/book.ts';
export {
  LIMIT_RULES,
  limitSummary,
  postPair,
  settlePair,
  tapeStart,
  type LimitOutcome,
  type LimitProbe,
  type LimitSummary,
  type PostedPair,
} from './funding/limit.ts';
export {
  type FundingClosing,
  type FundingEvent,
  type FundingEventKind,
  type HeldPairs,
  type HeldPairsState,
  type Quotes,
} from './funding/held.ts';
export { FundingTrial, newFundingTrial, type FundingTrialState } from './funding/trial.ts';
export {
  CAMPAIGN_VENUES,
  checkPlanPeriod,
  OPPOSITE_VENUES,
  parsePointsPlanConfig,
  PLAN_MONEY,
  PLAN_RULES,
  planCapital,
  planEnd,
  planLeg,
  planVenues,
  POINTS_PLAN,
  type CampaignVenue,
  type PointsPlanConfig,
} from './funding/plan-config.ts';
export { pairKey } from './funding/plan-search.ts';
export {
  PointsPlan,
  pointsPlanState,
  type PlanChoice,
  type PlanEnding,
  type PlanLook,
  type PlanProgress,
  type PointsPlanState,
  type SavedPointsPlan,
} from './funding/plan.ts';
export {
  BASKET_CAPITAL,
  BASKET_RULES,
  COIN_BASKET,
  firstReviewOf,
  isBasketCoin,
  mondayOf,
  parseCoinBasketConfig,
  type CoinBasketConfig,
} from './basket/config.ts';
export {
  byVolume,
  candleDays,
  profileOf,
  rankCoins,
  signalHours,
  signalOf,
  type BasketSide,
  type CoinProfile,
  type FundingSignal,
  type RankedCoin,
  type ScoredCoin,
} from './basket/ranking.ts';
export {
  BasketAccount,
  resultOfPosition,
  valueOfPosition,
  type BasketAccountState,
  type BasketPosition,
  type BasketResult,
} from './basket/account.ts';
export {
  HeldCoins,
  type BasketEvent,
  type BasketEventKind,
  type BasketQuotes,
  type BasketRate,
  type HeldCoinsState,
} from './basket/held.ts';
export {
  CoinBasket,
  newCoinBasket,
  stopPriceOf,
  type BasketReading,
  type BasketTarget,
  type CoinBasketState,
} from './basket/basket.ts';
export {
  ICHIMOKU,
  ICHIMOKU_CAPITAL,
  ICHIMOKU_RULES,
  firstNightOf,
  ichimokuCandleDays,
  parseIchimokuConfig,
  type IchimokuConfig,
} from './ichimoku/config.ts';
export {
  viewCoins,
  type CoinView,
  type DailyCandles,
  type IchimokuCondition,
  type IchimokuSide,
} from './ichimoku/conditions.ts';
export {
  IchimokuTrial,
  newIchimokuTrial,
  safetyStopOf,
  type DailyReading,
  type IchimokuState,
} from './ichimoku/trial.ts';
export {
  IDEA_RULES,
  IDEA_SIGNALS,
  roundTripCost,
  type IdeaSignal,
  type IdeaPast,
  type IdeaSignalRules,
  type IdeaSource,
} from './ideas/config.ts';
export {
  followIdea,
  IDEA_ENDINGS,
  resultOf,
  startOf,
  type FollowedIdea,
  type IdeaCandle,
  type IdeaEnding,
  type IdeaPlan,
  type IdeaProgress,
  type IdeaResult,
} from './ideas/idea.ts';
export { RANGE_BREAK, rangeBreaks, type RangeBreak } from './ideas/range-break.ts';
export { lookForIdeas, withBtcDay, type IdeaFacts, type IdeaLook, type NewIdea } from './ideas/signals.ts';
export { decideBy, hasMovedAway, IDEA_CHOICES, type IdeaChoice } from './ideas/decision.ts';
export {
  IDEA_VERDICT,
  ideaRecord,
  type EndedIdea,
  type IdeaGroup,
  type IdeaRecord,
  type IdeaVerdict,
} from './ideas/record.ts';
export { ideaPast, ideaWords, onTenDollars, type IdeaToTell, type IdeaWords } from './ideas/words.ts';

export {
  consumeBootstrapToken,
  consumeDeviceLink,
  createBootstrapToken,
  deviceLinkOwner,
  isBootstrapTokenValid,
  redeemRecoveryCode,
  resolveSession,
  type ResolvedSession,
} from './auth-lookups.ts';
export { recordAudit, verifyAuditChain, type AuditEvent, type AuditRecord } from './audit.ts';
export {
  createDatabase,
  type Database,
  type DatabaseHandle,
  type DatabaseOptions,
  type Transaction,
} from './client.ts';
export { InvalidContextError, withTenant, withUser, type TenantContext } from './context.ts';
export { databaseError, type DatabaseErrorInfo } from './errors.ts';
export {
  createInvite,
  inviteAllowed,
  listInvites,
  MAX_PENDING_INVITES,
  revokeInvite,
  type InviteRecord,
} from './invites.ts';
export { enableAppLogin, MIGRATIONS_FOLDER, runMigrations } from './migrate.ts';
export {
  addMarketMetrics,
  listWalletRefs,
  poolsDueForLinks,
  recordMarketMetrics,
  recordPrices,
  replaceIncentiveCampaigns,
  replaceProtocols,
  replaceYieldPools,
  savePoolLinks,
  upsertAssets,
  upsertPriceCandles,
  type AssetRecord,
  type CampaignRecord,
  type CandleRecord,
  type MarketMetricRecord,
  type PoolLinkRecord,
  type PriceRecord,
  type ProtocolRecord,
  type WalletRef,
  type YieldPoolRecord,
} from './reference-data.ts';
export * as schema from './schema/index.ts';
export {
  recordCandidateError,
  recordEvmError,
  recordEvmMoves,
  recordPerpMoves,
  recordPositioning,
  recordTrackerError,
  replaceCandidatePositions,
  replaceSmartMoneyList,
  replaceTraderCandidates,
  saveCandidateAnalysis,
  savePerpAccount,
  savePerpCurves,
  saveTrackedBalances,
  saveTrackedChains,
  trackedFollowed,
  type CandidateAnalysisRecord,
  type CandidatePositionRecord,
  type EvmMoveRecord,
  type PerpMoveRecord,
  type PerpPositionRecord,
  type PositioningRecord,
  type SmartMoneyListRecord,
  type TrackedBalanceRecord,
  type TraderCandidateRecord,
} from './smart-money.ts';
export { tenantBalanceSnapshots } from './views.ts';
export {
  marketFiguresBetween,
  marketSumsBetween,
  positioningBetween,
  recordMarketSignals,
  signalObservations,
  type MarketFigureRow,
  type MarketSignalRecord,
  type MarketSumRow,
  type PositioningSidesRow,
  type SignalObservationRow,
} from './market.ts';

import {
  agentOperationsResponse,
  agentOperationView,
  agentsStatusResponse,
  createdManagedWalletResponse,
  exportedManagedWalletResponse,
  managedWalletsResponse,
  managedWalletView,
  operatorSignerResponse,
  transferQuoteResponse,
  swapOrderResponse,
  swapOrdersResponse,
  swapQuoteResponse,
  swapTokensResponse,
  venueAccountResponse,
  venueCandlesResponse,
  venueMarketsResponse,
  placedOrderResponse,
  tradeHistoryResponse,
  tradeOrdersResponse,
  flattenAllResponse,
  flattenResponse,
  liquidationGuardResponse,
  withdrawalAddressesResponse,
  withdrawalAddressView,
  type AddWithdrawalAddressBody,
  type AgentOperationsResponse,
  type AgentOperationView,
  type AgentsStatusResponse,
  type ChangeSignerPassphraseBody,
  type FlattenAllResponse,
  type FlattenResponse,
  type LiquidationGuardBody,
  type LiquidationGuardResponse,
  type ConfirmManagedWalletBody,
  type CreatedManagedWalletResponse,
  type CreateManagedWalletBody,
  type ImportManagedWalletBody,
  type ManagedWalletsResponse,
  type ManagedWalletView,
  type OperatorSignerResponse,
  type TransferBody,
  type PlaceSwapBody,
  type PlaceSwapOrderBody,
  type SwapOrderView,
  type SwapOrdersResponse,
  type SwapQuoteBody,
  type SwapQuoteResponse,
  type SwapTokensResponse,
  type TransferQuoteResponse,
  type UpdateManagedWalletBody,
  type VenueAccountResponse,
  type VenueClassTransferBody,
  type VenueCandlesRange,
  type VenueCandlesResponse,
  type VenueMarketsResponse,
  type PlacedOrderResponse,
  type ClosePositionBody,
  type PlaceOrderBody,
  type ProtectPositionBody,
  type TradeHistoryResponse,
  type TradeOrdersResponse,
  type WithdrawalAddressesResponse,
  type WithdrawalAddressView,
  airdropAlertsResponse,
  airdropCardResponse,
  airdropCandidateResponse,
  airdropCandidatesResponse,
  airdropProposalGroupResponse,
  airdropProposalsResponse,
  airdropSavedResponse,
  airdropsResponse,
  type AirdropAlertsResponse,
  type AirdropApproveBody,
  type AirdropCardBody,
  type AirdropLogoBody,
  type AirdropPostBody,
  type AirdropDismissBody,
  type AirdropCandidateBody,
  type AirdropCandidateResponse,
  type AirdropCandidatesResponse,
  type AirdropMergeBody,
  type AirdropProposalGroupResponse,
  type AirdropProposalsResponse,
  type AirdropCardResponse,
  type AirdropSavedResponse,
  type AirdropsResponse,
  type AirdropTrackingBody,
  type AirdropUpdateBody,
  discoverResponse,
  followedListResponse,
  followedWalletView,
  movesResponse,
  positioningCoinResponse,
  positioningResponse,
  marketResponse,
  storiesResponse,
  traderResponse,
  type DiscoverQuery,
  type DiscoverResponse,
  type FollowBody,
  type FollowedListResponse,
  type FollowedWalletView,
  type MovesQuery,
  type MovesResponse,
  type PositioningCoinResponse,
  type PositioningResponse,
  type MarketResponse,
  type StoriesQuery,
  type StoriesResponse,
  type TraderResponse,
  type UpdateFollowedBody,
  compositionResponse,
  feesResponse,
  operatorScansResponse,
  operatorSystemResponse,
  operatorBackupsResponse,
  operatorBacktestsResponse,
  backtestLaunchResponse,
  backtestRunResponse,
  fundingTrialResponse,
  fundingTrialSummary,
  operatorFundingOrdersResponse,
  operatorFundingTrialsResponse,
  operatorPointsPlansResponse,
  pointsPlanResponse,
  pointsPlanSummary,
  coinBasketResponse,
  coinBasketSummary,
  operatorCoinBasketsResponse,
  operatorStrategiesResponse,
  strategyCatalogResponse,
  operatorStrategy,
  type OperatorStrategiesResponse,
  type StrategyCatalogResponse,
  type OperatorStrategy,
  type StrategyStage,
  botChartResponse,
  botDetailResponse,
  botsResponse,
  botView,
  type BotChartResponse,
  type BotDetailResponse,
  type BotsResponse,
  type BotView,
  type StartBotBody,
  type BacktestLaunchBody,
  type BacktestRunResponse,
  type FundingTrialResponse,
  type FundingTrialSummary,
  type OperatorFundingOrdersResponse,
  type OperatorFundingTrialsResponse,
  type StartFundingTrialBody,
  type OperatorPointsPlansResponse,
  type PointsPlanResponse,
  type PointsPlanSummary,
  type StartPointsPlanBody,
  type CoinBasketResponse,
  type CoinBasketSummary,
  type OperatorCoinBasketsResponse,
  type StartCoinBasketBody,
  type OperatorBacktestsResponse,
  backupDownloadResponse,
  type OperatorBackupsResponse,
  type OperatorSystemResponse,
  type OperatorScansResponse,
  pnlResponse,
  type AnalyticsQuery,
  type CompositionResponse,
  type FeesResponse,
  type PnlResponse,
  activityNetworksResponse,
  activityResponse,
  detectWalletResponse,
  type ActivityNetworksQuery,
  type ActivityNetworksResponse,
  type ActivityQuery,
  type ActivityResponse,
  earnResponse,
  positionsResponse,
  yieldSuggestionsResponse,
  manualEntriesResponse,
  exchangeAccountsResponse,
  exchangeAccountView,
  type AddExchangeAccountBody,
  type ExchangeAccountsResponse,
  type ExchangeAccountView,
  exploreResponse,
  protocolPreferencesResponse,
  refreshResponse,
  type RefreshBody,
  type RefreshResponse,
  type ProtocolChoice,
  type ProtocolPreferencesResponse,
  historyResponse,
  priceHistoryResponse,
  type PriceHistoryQuery,
  type PriceHistoryResponse,
  portfolioResponse,
  walletListResponse,
  walletSummary,
  type AddWalletBody,
  type DetectWalletResponse,
  type EarnQuery,
  type EarnResponse,
  type PositionsQuery,
  type YieldSuggestionsQuery,
  type AddManualEntryBody,
  type ManualEntriesResponse,
  type ExploreQuery,
  type ExploreResponse,
  type YieldSuggestionsResponse,
  type PositionsResponse,
  type HistoryQuery,
  type HistoryResponse,
  type PortfolioQuery,
  type PortfolioResponse,
  type UpdateWalletBody,
  type WalletListResponse,
  type WalletSummary,
  auditResponse,
  ceremonyStart,
  createInviteResponse,
  deviceLinkResponse,
  type DeviceLinkResponse,
  telegramLinkResponse,
  telegramResponse,
  type AlertCategoryName,
  type TelegramLinkResponse,
  type TelegramResponse,
  invitesResponse,
  type CreateInviteResponse,
  type InvitesResponse,
  errorBody,
  meResponse,
  passkeySummary,
  reauthResponse,
  recoveryCodesResponse,
  securityResponse,
  type AuditResponse,
  type CeremonyStart,
  type MeResponse,
  type PasskeySummary,
  type SecurityResponse,
} from '@defigents/api-contract';
import { z } from 'zod';

/** Error returned by the API, with its stable `code` and a message ready for the user. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

const ok = z.object({ ok: z.literal(true) });

async function request<T extends z.ZodType>(
  method: Method,
  path: string,
  schema: T,
  body?: unknown,
): Promise<z.infer<T>> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Server unreachable: check your connection');
  }
  const json: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const parsed = errorBody.safeParse(json);
    if (parsed.success) throw new ApiError(response.status, parsed.data.error.code, parsed.data.error.message);
    throw new ApiError(response.status, 'UNKNOWN', 'Unexpected response from the server');
  }
  // The server is trusted, but a mismatch here means client and API are out of sync.
  return schema.parse(json);
}

/** Query values as strings, dropping the undefined ones. */
function toStrings(query: Readonly<Record<string, unknown>>): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(query).map(([k, v]) => [k, typeof v === 'string' || typeof v === 'number' ? String(v) : undefined]),
  );
}

/** Query string of the defined values only. */
function queryString(query: Readonly<Record<string, string | undefined>>): string {
  const defined = Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined);
  return new URLSearchParams(defined).toString();
}

/** Typed client of the DeFiGents API (same origin, session cookie). */
export const api = {
  me: (): Promise<MeResponse> => request('GET', '/me', meResponse),
  security: (): Promise<SecurityResponse> => request('GET', '/security', securityResponse),
  audit: (tenantId: string, before?: string): Promise<AuditResponse> => {
    const query = before === undefined ? '' : '?' + new URLSearchParams({ before }).toString();
    return request('GET', `/tenants/${tenantId}/audit${query}`, auditResponse);
  },

  setupOptions: (input: { token: string; displayName: string; workspaceName: string }): Promise<CeremonyStart> =>
    request('POST', '/auth/setup/options', ceremonyStart, input),
  setupVerify: (flowId: string, credential: unknown): Promise<string[]> =>
    request('POST', '/auth/setup/verify', recoveryCodesResponse, { flowId, credential }).then((r) => r.recoveryCodes),

  deviceLinkOptions: (token: string): Promise<CeremonyStart> =>
    request('POST', '/auth/device-link/options', ceremonyStart, { token }),
  deviceLinkVerify: (flowId: string, name: string, credential: unknown): Promise<unknown> =>
    request('POST', '/auth/device-link/verify', ok, { flowId, name, credential }),

  loginOptions: (): Promise<CeremonyStart> => request('POST', '/auth/login/options', ceremonyStart),
  loginVerify: (flowId: string, credential: unknown): Promise<unknown> =>
    request('POST', '/auth/login/verify', ok, { flowId, credential }),
  recoveryLogin: (code: string): Promise<unknown> => request('POST', '/auth/recovery', ok, { code }),
  logout: (): Promise<unknown> => request('POST', '/auth/logout', ok),

  reauthOptions: (): Promise<CeremonyStart> => request('POST', '/auth/reauth/options', ceremonyStart),
  reauthVerify: (flowId: string, credential: unknown): Promise<string> =>
    request('POST', '/auth/reauth/verify', reauthResponse, { flowId, credential }).then((r) => r.reauthUntil),

  addPasskeyOptions: (): Promise<CeremonyStart> => request('POST', '/security/passkeys/options', ceremonyStart),
  addPasskeyVerify: (flowId: string, name: string, credential: unknown): Promise<PasskeySummary> =>
    request('POST', '/security/passkeys/verify', passkeySummary, { flowId, name, credential }),
  removePasskey: (id: string): Promise<unknown> =>
    request('DELETE', `/security/passkeys/${encodeURIComponent(id)}`, ok),
  regenerateRecoveryCodes: (): Promise<string[]> =>
    request('POST', '/security/recovery-codes', recoveryCodesResponse).then((r) => r.recoveryCodes),
  revokeSession: (id: string): Promise<unknown> => request('DELETE', `/security/sessions/${id}`, ok),

  createDeviceLink: (): Promise<DeviceLinkResponse> => request('POST', '/security/device-links', deviceLinkResponse),

  telegram: (): Promise<TelegramResponse> => request('GET', '/security/telegram', telegramResponse),
  createTelegramLink: (): Promise<TelegramLinkResponse> =>
    request('POST', '/security/telegram/link', telegramLinkResponse),
  unlinkTelegram: (): Promise<unknown> => request('DELETE', '/security/telegram', ok),
  setTelegramMuted: (muted: AlertCategoryName[]): Promise<unknown> =>
    request('PUT', '/security/telegram/muted', ok, { muted }),

  invites: (): Promise<InvitesResponse> => request('GET', '/invites', invitesResponse),
  createInvite: (note: string): Promise<CreateInviteResponse> =>
    request('POST', '/invites', createInviteResponse, note === '' ? {} : { note }),
  revokeInvite: (id: string): Promise<unknown> => request('DELETE', `/invites/${id}`, ok),

  activity: (tenantId: string, query: ActivityQuery): Promise<ActivityResponse> =>
    request('GET', `/tenants/${tenantId}/activity?${queryString(toStrings(query))}`, activityResponse),
  activityNetworks: (tenantId: string, query: ActivityNetworksQuery): Promise<ActivityNetworksResponse> =>
    request('GET', `/tenants/${tenantId}/activity/networks?${queryString(toStrings(query))}`, activityNetworksResponse),

  wallets: (tenantId: string): Promise<WalletListResponse> =>
    request('GET', `/tenants/${tenantId}/wallets`, walletListResponse),
  detectWallet: (tenantId: string, address: string): Promise<DetectWalletResponse> =>
    request('POST', `/tenants/${tenantId}/wallets/detect`, detectWalletResponse, { address }),
  addWallet: (tenantId: string, body: AddWalletBody): Promise<WalletSummary> =>
    request('POST', `/tenants/${tenantId}/wallets`, walletSummary, body),
  updateWallet: (tenantId: string, walletId: string, body: UpdateWalletBody): Promise<WalletSummary> =>
    request('PATCH', `/tenants/${tenantId}/wallets/${walletId}`, walletSummary, body),
  refresh: (tenantId: string, body: RefreshBody): Promise<RefreshResponse> =>
    request('POST', `/tenants/${tenantId}/refresh`, refreshResponse, body),
  manualEntries: (tenantId: string): Promise<ManualEntriesResponse> =>
    request('GET', `/tenants/${tenantId}/manual-entries`, manualEntriesResponse),
  addManualEntry: (tenantId: string, body: AddManualEntryBody): Promise<unknown> =>
    request('POST', `/tenants/${tenantId}/manual-entries`, ok, body),
  removeManualEntry: (tenantId: string, entryId: string): Promise<unknown> =>
    request('DELETE', `/tenants/${tenantId}/manual-entries/${encodeURIComponent(entryId)}`, ok),
  exchangeAccounts: (tenantId: string): Promise<ExchangeAccountsResponse> =>
    request('GET', `/tenants/${tenantId}/exchange-accounts`, exchangeAccountsResponse),
  addExchangeAccount: (tenantId: string, body: AddExchangeAccountBody): Promise<ExchangeAccountView> =>
    request('POST', `/tenants/${tenantId}/exchange-accounts`, exchangeAccountView, body),
  removeExchangeAccount: (tenantId: string, accountId: string): Promise<unknown> =>
    request('DELETE', `/tenants/${tenantId}/exchange-accounts/${encodeURIComponent(accountId)}`, ok),
  removeWallet: (tenantId: string, walletId: string): Promise<unknown> =>
    request('DELETE', `/tenants/${tenantId}/wallets/${walletId}`, ok),
  portfolio: (tenantId: string, query: PortfolioQuery): Promise<PortfolioResponse> =>
    request('GET', `/tenants/${tenantId}/portfolio?${queryString(query)}`, portfolioResponse),
  pnl: (tenantId: string, query: AnalyticsQuery): Promise<PnlResponse> =>
    request('GET', `/tenants/${tenantId}/analytics/pnl?${queryString(toStrings(query))}`, pnlResponse),
  composition: (tenantId: string, query: AnalyticsQuery): Promise<CompositionResponse> =>
    request('GET', `/tenants/${tenantId}/analytics/composition?${queryString(toStrings(query))}`, compositionResponse),
  operatorScans: (): Promise<OperatorScansResponse> => request('GET', '/operator/scans', operatorScansResponse),
  operatorSystem: (): Promise<OperatorSystemResponse> => request('GET', '/operator/system', operatorSystemResponse),
  operatorBackups: (): Promise<OperatorBackupsResponse> => request('GET', '/operator/backups', operatorBackupsResponse),
  operatorBacktests: (): Promise<OperatorBacktestsResponse> =>
    request('GET', '/operator/backtests', operatorBacktestsResponse),
  launchBacktest: (body: BacktestLaunchBody): Promise<string> =>
    request('POST', '/operator/backtests', backtestLaunchResponse, body).then((r) => r.runId),
  backtestRun: (id: string): Promise<BacktestRunResponse> =>
    request('GET', `/operator/backtests/${id}`, backtestRunResponse),
  /** The simulated funding bots (Agents 5-1): no real money, so no passkey. */
  fundingTrials: (): Promise<OperatorFundingTrialsResponse> =>
    request('GET', '/operator/funding-trials', operatorFundingTrialsResponse),
  fundingOrders: (): Promise<OperatorFundingOrdersResponse> =>
    request('GET', '/operator/funding-orders', operatorFundingOrdersResponse),
  fundingTrial: (id: string): Promise<FundingTrialResponse> =>
    request('GET', `/operator/funding-trials/${id}`, fundingTrialResponse),
  startFundingTrial: (body: StartFundingTrialBody): Promise<FundingTrialSummary> =>
    request('POST', '/operator/funding-trials', fundingTrialSummary, body),
  stopFundingTrial: (id: string): Promise<FundingTrialSummary> =>
    request('POST', `/operator/funding-trials/${id}/stop`, fundingTrialSummary, {}),
  /** The simulated points plans (Agents 6-1): no real money here either. */
  pointsPlans: (): Promise<OperatorPointsPlansResponse> =>
    request('GET', '/operator/points-plans', operatorPointsPlansResponse),
  pointsPlan: (id: string): Promise<PointsPlanResponse> =>
    request('GET', `/operator/points-plans/${id}`, pointsPlanResponse),
  startPointsPlan: (body: StartPointsPlanBody): Promise<PointsPlanSummary> =>
    request('POST', '/operator/points-plans', pointsPlanSummary, body),
  stopPointsPlan: (id: string): Promise<PointsPlanSummary> =>
    request('POST', `/operator/points-plans/${id}/stop`, pointsPlanSummary, {}),
  /** The simulated baskets of coins (Agents 7): the same. */
  coinBaskets: (): Promise<OperatorCoinBasketsResponse> =>
    request('GET', '/operator/coin-baskets', operatorCoinBasketsResponse),
  coinBasket: (id: string): Promise<CoinBasketResponse> =>
    request('GET', `/operator/coin-baskets/${id}`, coinBasketResponse),
  startCoinBasket: (body: StartCoinBasketBody): Promise<CoinBasketSummary> =>
    request('POST', '/operator/coin-baskets', coinBasketSummary, body),
  stopCoinBasket: (id: string): Promise<CoinBasketSummary> =>
    request('POST', `/operator/coin-baskets/${id}/stop`, coinBasketSummary, {}),
  operatorStrategies: (): Promise<OperatorStrategiesResponse> =>
    request('GET', '/operator/strategies', operatorStrategiesResponse),
  /** Moves a version to its next stage; publishing needs a fresh passkey check (`withReauth`). */
  advanceStrategy: (id: string, version: number, to: StrategyStage): Promise<OperatorStrategy> =>
    request('POST', `/operator/strategies/${id}/${String(version)}/advance`, operatorStrategy, { to }),
  retireStrategy: (id: string, version: number): Promise<OperatorStrategy> =>
    request('POST', `/operator/strategies/${id}/${String(version)}/retire`, operatorStrategy, {}),
  saveStrategyResults: (id: string, version: number): Promise<OperatorStrategy> =>
    request('POST', `/operator/strategies/${id}/${String(version)}/results`, operatorStrategy, {}),
  /** Where to download a backup file from: needs a fresh passkey check (`withReauth`). */
  backupDownloadUrl: (name: string): Promise<string> =>
    request('POST', '/operator/backups/download', backupDownloadResponse, { name }).then((r) => r.url),
  fees: (tenantId: string, query: AnalyticsQuery): Promise<FeesResponse> =>
    request('GET', `/tenants/${tenantId}/analytics/fees?${queryString(toStrings(query))}`, feesResponse),
  positions: (tenantId: string, query: PositionsQuery): Promise<PositionsResponse> =>
    request('GET', `/tenants/${tenantId}/positions?${queryString(toStrings(query))}`, positionsResponse),
  yieldSuggestions: (tenantId: string, query: YieldSuggestionsQuery): Promise<YieldSuggestionsResponse> =>
    request('GET', `/tenants/${tenantId}/earn/suggestions?${queryString(toStrings(query))}`, yieldSuggestionsResponse),
  explore: (tenantId: string, query: ExploreQuery): Promise<ExploreResponse> =>
    request('GET', `/tenants/${tenantId}/earn/explore?${queryString(toStrings(query))}`, exploreResponse),
  protocolPreferences: (tenantId: string): Promise<ProtocolPreferencesResponse> =>
    request('GET', `/tenants/${tenantId}/earn/protocol-preferences`, protocolPreferencesResponse),
  setProtocolPreference: (tenantId: string, protocol: string, choice: ProtocolChoice): Promise<unknown> =>
    request('PUT', `/tenants/${tenantId}/earn/protocol-preferences/${encodeURIComponent(protocol)}`, ok, { choice }),
  removeProtocolPreference: (tenantId: string, protocol: string): Promise<unknown> =>
    request('DELETE', `/tenants/${tenantId}/earn/protocol-preferences/${encodeURIComponent(protocol)}`, ok),

  earn: (tenantId: string, query: EarnQuery): Promise<EarnResponse> =>
    request('GET', `/tenants/${tenantId}/earn?${queryString(toStrings(query))}`, earnResponse),

  discover: (tenantId: string, query: DiscoverQuery): Promise<DiscoverResponse> =>
    request('GET', `/tenants/${tenantId}/smart-money/discover?${queryString(toStrings(query))}`, discoverResponse),
  followed: (tenantId: string): Promise<FollowedListResponse> =>
    request('GET', `/tenants/${tenantId}/smart-money/followed`, followedListResponse),
  follow: (tenantId: string, body: FollowBody): Promise<FollowedWalletView> =>
    request('POST', `/tenants/${tenantId}/smart-money/followed`, followedWalletView, body),
  updateFollowed: (tenantId: string, followedId: string, body: UpdateFollowedBody): Promise<FollowedWalletView> =>
    request('PATCH', `/tenants/${tenantId}/smart-money/followed/${followedId}`, followedWalletView, body),
  unfollow: (tenantId: string, followedId: string): Promise<unknown> =>
    request('DELETE', `/tenants/${tenantId}/smart-money/followed/${followedId}`, ok),
  moves: (tenantId: string, query: MovesQuery): Promise<MovesResponse> =>
    request('GET', `/tenants/${tenantId}/smart-money/moves?${queryString(toStrings(query))}`, movesResponse),
  stories: (tenantId: string, query: StoriesQuery): Promise<StoriesResponse> =>
    request('GET', `/tenants/${tenantId}/smart-money/stories?${queryString(toStrings(query))}`, storiesResponse),
  positioning: (tenantId: string): Promise<PositioningResponse> =>
    request('GET', `/tenants/${tenantId}/smart-money/positioning`, positioningResponse),
  positioningCoin: (tenantId: string, coin: string): Promise<PositioningCoinResponse> =>
    request(
      'GET',
      `/tenants/${tenantId}/smart-money/positioning/coin?${queryString({ coin })}`,
      positioningCoinResponse,
    ),
  market: (tenantId: string): Promise<MarketResponse> =>
    request('GET', `/tenants/${tenantId}/smart-money/market`, marketResponse),
  trader: (tenantId: string, address: string): Promise<TraderResponse> =>
    request('GET', `/tenants/${tenantId}/smart-money/traders/${encodeURIComponent(address)}`, traderResponse),

  airdrops: (tenantId: string): Promise<AirdropsResponse> =>
    request('GET', `/tenants/${tenantId}/airdrops`, airdropsResponse),
  airdropAlerts: (tenantId: string): Promise<AirdropAlertsResponse> =>
    request('GET', `/tenants/${tenantId}/airdrops/alerts`, airdropAlertsResponse),
  dismissAirdropAlert: (tenantId: string, key: string): Promise<unknown> =>
    request('POST', `/tenants/${tenantId}/airdrops/alerts/dismiss`, ok, { key }),
  airdrop: (tenantId: string, projectId: string): Promise<AirdropCardResponse> =>
    request('GET', `/tenants/${tenantId}/airdrops/${projectId}`, airdropCardResponse),
  trackAirdrop: (tenantId: string, projectId: string, body: AirdropTrackingBody): Promise<unknown> =>
    request('PUT', `/tenants/${tenantId}/airdrops/${projectId}/tracking`, ok, body),
  noteAirdropPoints: (tenantId: string, projectId: string, points: string): Promise<unknown> =>
    request('POST', `/tenants/${tenantId}/airdrops/${projectId}/points`, ok, { points }),
  untrackAirdrop: (tenantId: string, projectId: string): Promise<unknown> =>
    request('DELETE', `/tenants/${tenantId}/airdrops/${projectId}/tracking`, ok),
  createAirdrop: (body: AirdropCardBody): Promise<AirdropSavedResponse> =>
    request('POST', '/operator/airdrops', airdropSavedResponse, body),
  updateAirdrop: (projectId: string, body: AirdropCardBody): Promise<AirdropSavedResponse> =>
    request('PUT', `/operator/airdrops/${projectId}`, airdropSavedResponse, body),
  deleteAirdrop: (projectId: string): Promise<unknown> => request('DELETE', `/operator/airdrops/${projectId}`, ok),
  publishAirdrop: (projectId: string, published: boolean): Promise<unknown> =>
    request('POST', `/operator/airdrops/${projectId}/publish`, ok, { published }),
  setAirdropLogo: (projectId: string, body: AirdropLogoBody): Promise<unknown> =>
    request('PUT', `/operator/airdrops/${projectId}/logo`, ok, body),
  deleteAirdropLogo: (projectId: string): Promise<unknown> =>
    request('DELETE', `/operator/airdrops/${projectId}/logo`, ok),
  addAirdropUpdate: (projectId: string, body: AirdropUpdateBody): Promise<AirdropSavedResponse> =>
    request('POST', `/operator/airdrops/${projectId}/updates`, airdropSavedResponse, body),
  deleteAirdropUpdate: (projectId: string, updateId: string): Promise<unknown> =>
    request('DELETE', `/operator/airdrops/${projectId}/updates/${updateId}`, ok),
  airdropProposals: (): Promise<AirdropProposalsResponse> =>
    request('GET', '/operator/airdrop-proposals', airdropProposalsResponse),
  airdropProposalGroup: (proposalId: string): Promise<AirdropProposalGroupResponse> =>
    request('GET', `/operator/airdrop-proposals/${proposalId}`, airdropProposalGroupResponse),
  approveAirdropProposal: (proposalId: string, body: AirdropApproveBody): Promise<AirdropSavedResponse> =>
    request('POST', `/operator/airdrop-proposals/${proposalId}/approve`, airdropSavedResponse, body),
  dismissAirdropProposals: (proposalId: string, body: AirdropDismissBody): Promise<unknown> =>
    request('POST', `/operator/airdrop-proposals/${proposalId}/dismiss`, ok, body),
  addAirdropPost: (body: AirdropPostBody): Promise<unknown> => request('POST', '/operator/airdrop-posts', ok, body),
  airdropCandidates: (): Promise<AirdropCandidatesResponse> =>
    request('GET', '/operator/airdrop-candidates', airdropCandidatesResponse),
  airdropCandidate: (candidateId: string): Promise<AirdropCandidateResponse> =>
    request('GET', `/operator/airdrop-candidates/${candidateId}`, airdropCandidateResponse),
  updateAirdropCandidate: (candidateId: string, body: AirdropCandidateBody): Promise<unknown> =>
    request('PATCH', `/operator/airdrop-candidates/${candidateId}`, ok, body),
  mergeAirdropCandidate: (candidateId: string, body: AirdropMergeBody): Promise<unknown> =>
    request('POST', `/operator/airdrop-candidates/${candidateId}/merge`, ok, body),

  agents: (tenantId: string): Promise<AgentsStatusResponse> =>
    request('GET', `/tenants/${tenantId}/agents`, agentsStatusResponse),
  activateAgents: (tenantId: string, noticeVersion: number): Promise<AgentsStatusResponse> =>
    request('POST', `/tenants/${tenantId}/agents/activate`, agentsStatusResponse, { noticeVersion }),
  managedWallets: (tenantId: string): Promise<ManagedWalletsResponse> =>
    request('GET', `/tenants/${tenantId}/agents/wallets`, managedWalletsResponse),
  createManagedWallet: (tenantId: string, body: CreateManagedWalletBody): Promise<CreatedManagedWalletResponse> =>
    request('POST', `/tenants/${tenantId}/agents/wallets`, createdManagedWalletResponse, body),
  importManagedWallet: (tenantId: string, body: ImportManagedWalletBody): Promise<ManagedWalletView> =>
    request('POST', `/tenants/${tenantId}/agents/wallets/import`, managedWalletView, body),
  confirmManagedWallet: (
    tenantId: string,
    walletId: string,
    body: ConfirmManagedWalletBody,
  ): Promise<ManagedWalletView> =>
    request('POST', `/tenants/${tenantId}/agents/wallets/${walletId}/confirm`, managedWalletView, body),
  exportManagedWallet: (tenantId: string, walletId: string): Promise<string> =>
    request('POST', `/tenants/${tenantId}/agents/wallets/${walletId}/export`, exportedManagedWalletResponse).then(
      (r) => r.secret,
    ),
  updateManagedWallet: (
    tenantId: string,
    walletId: string,
    body: UpdateManagedWalletBody,
  ): Promise<ManagedWalletView> =>
    request('PATCH', `/tenants/${tenantId}/agents/wallets/${walletId}`, managedWalletView, body),
  removeManagedWallet: (tenantId: string, walletId: string): Promise<unknown> =>
    request('DELETE', `/tenants/${tenantId}/agents/wallets/${walletId}`, ok),
  /** "Pause all" of the workspace, or its undo (which needs a fresh passkey check). */
  setAgentsPaused: (tenantId: string, paused: boolean): Promise<AgentsStatusResponse> =>
    request('POST', `/tenants/${tenantId}/agents/${paused ? 'pause' : 'resume'}`, agentsStatusResponse),
  setManagedWalletPaused: (tenantId: string, walletId: string, paused: boolean): Promise<ManagedWalletView> =>
    request(
      'POST',
      `/tenants/${tenantId}/agents/wallets/${walletId}/${paused ? 'pause' : 'resume'}`,
      managedWalletView,
    ),
  withdrawalAddresses: (tenantId: string): Promise<WithdrawalAddressesResponse> =>
    request('GET', `/tenants/${tenantId}/agents/addresses`, withdrawalAddressesResponse),
  addWithdrawalAddress: (tenantId: string, body: AddWithdrawalAddressBody): Promise<WithdrawalAddressView> =>
    request('POST', `/tenants/${tenantId}/agents/addresses`, withdrawalAddressView, body),
  removeWithdrawalAddress: (tenantId: string, addressId: string): Promise<unknown> =>
    request('DELETE', `/tenants/${tenantId}/agents/addresses/${addressId}`, ok),
  /** What a send would cost now, read on the chain (nothing is signed). */
  transferQuote: (tenantId: string, walletId: string, body: TransferBody): Promise<TransferQuoteResponse> =>
    request('POST', `/tenants/${tenantId}/agents/wallets/${walletId}/transfers/quote`, transferQuoteResponse, body),
  /** A send from a managed wallet: needs a fresh passkey check (`withReauth`). */
  sendTransfer: (tenantId: string, walletId: string, body: TransferBody): Promise<AgentOperationView> =>
    request('POST', `/tenants/${tenantId}/agents/wallets/${walletId}/transfers`, agentOperationView, body),
  /** The wallet's account on Hyperliquid (Agents 3-5), read now through the worker. */
  hyperliquidAccount: (tenantId: string, walletId: string): Promise<VenueAccountResponse> =>
    request('GET', `/tenants/${tenantId}/agents/wallets/${walletId}/venues/hyperliquid`, venueAccountResponse),
  /** A new trading key, approved on the venue: needs a fresh passkey check (`withReauth`). */
  enableHyperliquidTrading: (tenantId: string, walletId: string): Promise<unknown> =>
    request('POST', `/tenants/${tenantId}/agents/wallets/${walletId}/venues/hyperliquid/trading`, ok),
  /** USDC base units to the venue's bridge on Arbitrum (`withReauth`). */
  depositToHyperliquid: (tenantId: string, walletId: string, amount: string): Promise<AgentOperationView> =>
    request('POST', `/tenants/${tenantId}/agents/wallets/${walletId}/venues/hyperliquid/deposits`, agentOperationView, {
      amount,
    }),
  /** USDC base units back to the wallet on Arbitrum (`withReauth`). */
  withdrawFromHyperliquid: (tenantId: string, walletId: string, amount: string): Promise<AgentOperationView> =>
    request(
      'POST',
      `/tenants/${tenantId}/agents/wallets/${walletId}/venues/hyperliquid/withdrawals`,
      agentOperationView,
      { amount },
    ),
  /** USDC between spot and perp in the same Hyperliquid account (Agents 3-7c): no passkey. */
  moveOnHyperliquid: (tenantId: string, walletId: string, body: VenueClassTransferBody): Promise<unknown> =>
    request('POST', `/tenants/${tenantId}/agents/wallets/${walletId}/venues/hyperliquid/class-transfers`, ok, body),
  /** The markets to trade on Hyperliquid, with their rules and marks (Agents 3-6b). */
  hyperliquidMarkets: (tenantId: string, walletId: string): Promise<VenueMarketsResponse> =>
    request('GET', `/tenants/${tenantId}/agents/wallets/${walletId}/venues/hyperliquid/markets`, venueMarketsResponse),
  /** A market's candles for the trade ticket's chart (3-10c). */
  hyperliquidCandles: (
    tenantId: string,
    walletId: string,
    market: string,
    range: VenueCandlesRange,
  ): Promise<VenueCandlesResponse> =>
    request(
      'GET',
      `/tenants/${tenantId}/agents/wallets/${walletId}/venues/hyperliquid/candles?${new URLSearchParams({ market, range }).toString()}`,
      venueCandlesResponse,
    ),
  hyperliquidOrders: (tenantId: string, walletId: string): Promise<TradeOrdersResponse> =>
    request('GET', `/tenants/${tenantId}/agents/wallets/${walletId}/venues/hyperliquid/orders`, tradeOrdersResponse),
  /** Its closed positions on Hyperliquid, rebuilt from the fills (3-10e). */
  hyperliquidHistory: (tenantId: string, walletId: string): Promise<TradeHistoryResponse> =>
    request('GET', `/tenants/${tenantId}/agents/wallets/${walletId}/venues/hyperliquid/history`, tradeHistoryResponse),
  /** A new order, with its take profit and stop: needs a fresh passkey check (`withReauth`). */
  placeHyperliquidOrder: (tenantId: string, walletId: string, body: PlaceOrderBody): Promise<PlacedOrderResponse> =>
    request(
      'POST',
      `/tenants/${tenantId}/agents/wallets/${walletId}/venues/hyperliquid/orders`,
      placedOrderResponse,
      body,
    ),
  /** Closes a position at the market, whole or a share of it: it only reduces risk, no passkey. */
  closeHyperliquidPosition: (
    tenantId: string,
    walletId: string,
    body: ClosePositionBody,
  ): Promise<PlacedOrderResponse> =>
    request(
      'POST',
      `/tenants/${tenantId}/agents/wallets/${walletId}/venues/hyperliquid/positions/close`,
      placedOrderResponse,
      body,
    ),
  /** Exits added to a position already open (Agents 3-7a): no passkey, they only reduce it. */
  protectHyperliquidPosition: (
    tenantId: string,
    walletId: string,
    body: ProtectPositionBody,
  ): Promise<PlacedOrderResponse> =>
    request(
      'POST',
      `/tenants/${tenantId}/agents/wallets/${walletId}/venues/hyperliquid/positions/protect`,
      placedOrderResponse,
      body,
    ),
  cancelHyperliquidOrder: (tenantId: string, walletId: string, orderId: string): Promise<unknown> =>
    request(
      'POST',
      `/tenants/${tenantId}/agents/wallets/${walletId}/venues/hyperliquid/orders/${orderId}/cancel`,
      ok,
      {},
    ),
  /** Cancels every order of the wallet and closes every position at the market (Agents 3-7b): no passkey. */
  flattenHyperliquid: (tenantId: string, walletId: string): Promise<FlattenResponse> =>
    request('POST', `/tenants/${tenantId}/agents/wallets/${walletId}/venues/hyperliquid/flatten`, flattenResponse, {}),
  /** Pauses Agents and flattens every wallet: no passkey. */
  flattenAll: (tenantId: string): Promise<FlattenAllResponse> =>
    request('POST', `/tenants/${tenantId}/agents/flatten`, flattenAllResponse, {}),
  /** The workspace's bots, the strategies it may start and its managed wallets (Agents 4-6, 4-7). */
  bots: (tenantId: string): Promise<BotsResponse> => request('GET', `/tenants/${tenantId}/agents/bots`, botsResponse),
  /** The catalog: the strategies the workspace may start, with their results (Agents 4-9). */
  strategies: (tenantId: string): Promise<StrategyCatalogResponse> =>
    request('GET', `/tenants/${tenantId}/agents/strategies`, strategyCatalogResponse),
  /** Starts a bot: in paper no passkey, it moves no funds; live with the passkey (its mandate, Agents 4-7). */
  startBot: (tenantId: string, body: StartBotBody): Promise<BotView> =>
    request('POST', `/tenants/${tenantId}/agents/bots`, botView, body),
  bot: (tenantId: string, botId: string): Promise<BotDetailResponse> =>
    request('GET', `/tenants/${tenantId}/agents/bots/${botId}`, botDetailResponse),
  botChart: (tenantId: string, botId: string): Promise<BotChartResponse> =>
    request('GET', `/tenants/${tenantId}/agents/bots/${botId}/chart`, botChartResponse),
  /** The kill switch: a live bot's position closes at the market, or stays with its exits. */
  stopBot: (tenantId: string, botId: string, closePosition = false): Promise<BotView> =>
    request('POST', `/tenants/${tenantId}/agents/bots/${botId}/stop`, botView, { closePosition }),
  pauseBot: (tenantId: string, botId: string): Promise<BotView> =>
    request('POST', `/tenants/${tenantId}/agents/bots/${botId}/pause`, botView, {}),
  /** A live bot resumes with the passkey and a new mandate. */
  resumeBot: (tenantId: string, botId: string): Promise<BotView> =>
    request('POST', `/tenants/${tenantId}/agents/bots/${botId}/resume`, botView, {}),
  /** A new mandate for a live bot, with the passkey. */
  renewBot: (tenantId: string, botId: string): Promise<BotView> =>
    request('POST', `/tenants/${tenantId}/agents/bots/${botId}/renew`, botView, {}),
  hyperliquidGuard: (tenantId: string, walletId: string): Promise<LiquidationGuardResponse> =>
    request(
      'GET',
      `/tenants/${tenantId}/agents/wallets/${walletId}/venues/hyperliquid/guard`,
      liquidationGuardResponse,
    ),
  /** Protecting less (off, later, smaller) needs a fresh passkey check; protecting more does not. */
  setHyperliquidGuard: (
    tenantId: string,
    walletId: string,
    body: LiquidationGuardBody,
  ): Promise<LiquidationGuardResponse> =>
    request(
      'PUT',
      `/tenants/${tenantId}/agents/wallets/${walletId}/venues/hyperliquid/guard`,
      liquidationGuardResponse,
      body,
    ),
  /** What can be bought on each chain a route serves (Agents 3-8c). */
  swapTokens: (tenantId: string): Promise<SwapTokensResponse> =>
    request('GET', `/tenants/${tenantId}/agents/swaps/tokens`, swapTokensResponse),
  /** The best route now, read by the worker: nothing is signed. */
  swapQuote: (tenantId: string, walletId: string, body: SwapQuoteBody): Promise<SwapQuoteResponse> =>
    request('POST', `/tenants/${tenantId}/agents/wallets/${walletId}/swaps/quote`, swapQuoteResponse, body),
  /** A swap of a managed wallet: needs a fresh passkey check (`withReauth`). */
  placeSwap: async (tenantId: string, walletId: string, body: PlaceSwapBody): Promise<SwapOrderView> =>
    (await request('POST', `/tenants/${tenantId}/agents/wallets/${walletId}/swaps`, swapOrderResponse, body)).swap,
  /** A synthetic order (limit, take profit, stop loss) the engine fires when its price is reached: needs a passkey. */
  placeSwapOrder: async (tenantId: string, walletId: string, body: PlaceSwapOrderBody): Promise<SwapOrderView> =>
    (await request('POST', `/tenants/${tenantId}/agents/wallets/${walletId}/swaps/orders`, swapOrderResponse, body))
      .swap,
  swaps: (tenantId: string, walletId: string): Promise<SwapOrdersResponse> =>
    request('GET', `/tenants/${tenantId}/agents/wallets/${walletId}/swaps`, swapOrdersResponse),
  /** Stops a swap that has not reached the chain yet (it reduces risk: no passkey). */
  cancelSwap: async (tenantId: string, walletId: string, swapId: string): Promise<SwapOrderView> =>
    (await request('POST', `/tenants/${tenantId}/agents/wallets/${walletId}/swaps/${swapId}/cancel`, swapOrderResponse))
      .swap,
  agentOperations: (tenantId: string): Promise<AgentOperationsResponse> =>
    request('GET', `/tenants/${tenantId}/agents/operations`, agentOperationsResponse),
  operatorSigner: (): Promise<OperatorSignerResponse> => request('GET', '/operator/signer', operatorSignerResponse),
  initializeSigner: (passphrase: string): Promise<OperatorSignerResponse> =>
    request('POST', '/operator/signer/initialize', operatorSignerResponse, { passphrase }),
  unlockSigner: (passphrase: string): Promise<OperatorSignerResponse> =>
    request('POST', '/operator/signer/unlock', operatorSignerResponse, { passphrase }),
  lockSigner: (): Promise<OperatorSignerResponse> =>
    request('POST', '/operator/signer/lock', operatorSignerResponse, {}),
  changeSignerPassphrase: (body: ChangeSignerPassphraseBody): Promise<OperatorSignerResponse> =>
    request('POST', '/operator/signer/passphrase', operatorSignerResponse, body),

  history: (tenantId: string, query: HistoryQuery): Promise<HistoryResponse> =>
    request('GET', `/tenants/${tenantId}/portfolio/history?${queryString(query)}`, historyResponse),
  priceHistory: (tenantId: string, query: PriceHistoryQuery): Promise<PriceHistoryResponse> =>
    request('GET', `/tenants/${tenantId}/prices/history?${queryString(query)}`, priceHistoryResponse),
};

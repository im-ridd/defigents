'use client';

import {
  agentOperationView,
  flattenResponse,
  liquidationGuardResponse,
  placedOrderResponse,
  tradeHistoryResponse,
  tradeOrdersResponse,
  venueAccountResponse,
  venueCandlesResponse,
  venueMarketsResponse,
  type AccountVenueSlug,
  type AgentOperationView,
  type ClosePositionBody,
  type FlattenResponse,
  type LiquidationGuardBody,
  type LiquidationGuardResponse,
  type PlacedOrderResponse,
  type PlaceOrderBody,
  type ProtectPositionBody,
  type TradeHistoryResponse,
  type TradeOrdersResponse,
  type VenueAccountResponse,
  type VenueCandlesRange,
  type VenueCandlesResponse,
  type VenueClassTransferBody,
  type VenueMarketsResponse,
} from '@defigents/api-contract';
import { useMemo } from 'react';
import { ok, request } from './api.ts';
import { cacheKey } from './use-api-data.ts';

/**
 * What a managed wallet can ask of its account on a venue (Agents 3, ADR 0049). Moving USDC between
 * spot and perp needs a venue that keeps the two apart (`PerpVenue.spotBalance`).
 */
export interface VenueApi {
  /** The cache key of one of its reads, the same for every component that shows it. */
  key: (read: 'account' | 'markets' | 'orders' | 'history' | 'guard') => string;
  /** The account, read now through the worker. */
  account: () => Promise<VenueAccountResponse>;
  /** A new trading key, approved on the venue: needs a fresh passkey check (`withReauth`). */
  enableTrading: () => Promise<unknown>;
  /** Takes the trading key away, where the venue can (`PerpVenue.keyRemovable`): no passkey. */
  disableTrading: () => Promise<unknown>;
  /** USDC base units to the venue's bridge or program (`withReauth`). */
  deposit: (amount: string) => Promise<AgentOperationView>;
  /** USDC base units back to the wallet (`withReauth`). */
  withdraw: (amount: string) => Promise<AgentOperationView>;
  /** USDC between spot and perp in the same account (Agents 3-7c): no passkey. */
  move: (body: VenueClassTransferBody) => Promise<unknown>;
  /** The markets to trade, with their rules and marks (Agents 3-6b). */
  markets: () => Promise<VenueMarketsResponse>;
  /** A market's candles for the trade ticket's chart (3-10c). */
  candles: (market: string, range: VenueCandlesRange) => Promise<VenueCandlesResponse>;
  orders: () => Promise<TradeOrdersResponse>;
  /** Its closed positions, rebuilt from the fills (3-10e). */
  history: () => Promise<TradeHistoryResponse>;
  /** A new order, with its take profit and stop: needs a fresh passkey check (`withReauth`). */
  place: (body: PlaceOrderBody) => Promise<PlacedOrderResponse>;
  /** Closes a position, whole or a share of it, at the market or at a limit: it only reduces risk, no passkey. */
  close: (body: ClosePositionBody) => Promise<PlacedOrderResponse>;
  /** Exits added to a position already open (Agents 3-7a): no passkey, they only reduce it. */
  protect: (body: ProtectPositionBody) => Promise<PlacedOrderResponse>;
  cancel: (orderId: string) => Promise<unknown>;
  /** Another price for a waiting order (Agents 8-4d): the API asks for the passkey when it opens a position. */
  reprice: (orderId: string, price: string) => Promise<PlacedOrderResponse>;
  /** Cancels every order of the wallet and closes every position at the market (Agents 3-7b): no passkey. */
  flatten: () => Promise<FlattenResponse>;
  guard: () => Promise<LiquidationGuardResponse>;
  /** Protecting less (off, later, smaller) needs a fresh passkey check; protecting more does not. */
  setGuard: (body: LiquidationGuardBody) => Promise<LiquidationGuardResponse>;
}

export function venueApi(tenantId: string, walletId: string, venue: AccountVenueSlug): VenueApi {
  const base = `/tenants/${tenantId}/agents/wallets/${walletId}/venues/${venue}`;
  return {
    key: (read) => cacheKey(`venue-${read}`, venue, tenantId, walletId),
    account: () => request('GET', base, venueAccountResponse),
    enableTrading: () => request('POST', `${base}/trading`, ok),
    disableTrading: () => request('DELETE', `${base}/trading`, ok),
    deposit: (amount) => request('POST', `${base}/deposits`, agentOperationView, { amount }),
    withdraw: (amount) => request('POST', `${base}/withdrawals`, agentOperationView, { amount }),
    move: (body) => request('POST', `${base}/class-transfers`, ok, body),
    markets: () => request('GET', `${base}/markets`, venueMarketsResponse),
    candles: (market, range) =>
      request('GET', `${base}/candles?${new URLSearchParams({ market, range }).toString()}`, venueCandlesResponse),
    orders: () => request('GET', `${base}/orders`, tradeOrdersResponse),
    history: () => request('GET', `${base}/history`, tradeHistoryResponse),
    place: (body) => request('POST', `${base}/orders`, placedOrderResponse, body),
    close: (body) => request('POST', `${base}/positions/close`, placedOrderResponse, body),
    protect: (body) => request('POST', `${base}/positions/protect`, placedOrderResponse, body),
    cancel: (orderId) => request('POST', `${base}/orders/${orderId}/cancel`, ok, {}),
    reprice: (orderId, price) => request('POST', `${base}/orders/${orderId}/move`, placedOrderResponse, { price }),
    flatten: () => request('POST', `${base}/flatten`, flattenResponse, {}),
    guard: () => request('GET', `${base}/guard`, liquidationGuardResponse),
    setGuard: (body) => request('PUT', `${base}/guard`, liquidationGuardResponse, body),
  };
}

/** The same calls for as long as the wallet and the venue stay the same: `useApiData` can take them. */
export function useVenueApi(tenantId: string, walletId: string, venue: AccountVenueSlug): VenueApi {
  return useMemo(() => venueApi(tenantId, walletId, venue), [tenantId, walletId, venue]);
}

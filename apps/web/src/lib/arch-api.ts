'use client';

import {
  agentOperationView,
  archAccountResponse,
  archDepositAddressesResponse,
  type AgentOperationView,
  type ArchAccountResponse,
  type ArchDepositAddressesResponse,
  type ArchDepositBody,
  type ArchWithdrawalBody,
} from '@defigents/api-contract';
import { useMemo } from 'react';
import { ok, request } from './api.ts';
import { cacheKey } from './use-api-data.ts';

/** What a managed wallet can ask about its money on Arch (Agents 9-6a, ADR 0060). */
export interface ArchApi {
  /** The cache key of the account. */
  readonly key: string;
  readonly account: () => Promise<ArchAccountResponse>;
  /** Makes the wallet's account there, or asks once more for its ARCH (`withReauth`). */
  readonly enable: () => Promise<unknown>;
  /** Where to send USDC, asked of Arch's bridge now. */
  readonly depositAddresses: () => Promise<ArchDepositAddressesResponse>;
  /** USDC from the wallet to its deposit address, once usable in the address book (`withReauth`). */
  readonly deposit: (body: ArchDepositBody) => Promise<AgentOperationView>;
  /** USDC out of Arch (`withReauth`). */
  readonly withdraw: (body: ArchWithdrawalBody) => Promise<AgentOperationView>;
}

/** The same calls for as long as the wallet stays the same: `useApiData` can take them. */
export function useArchApi(tenantId: string, walletId: string): ArchApi {
  return useMemo(() => {
    const base = `/tenants/${tenantId}/agents/wallets/${walletId}/arch`;
    return {
      key: cacheKey('arch-account', tenantId, walletId),
      account: () => request('GET', base, archAccountResponse),
      enable: () => request('POST', `${base}/enable`, ok, {}),
      depositAddresses: () => request('POST', `${base}/deposit-addresses`, archDepositAddressesResponse, {}),
      deposit: (body) => request('POST', `${base}/deposits`, agentOperationView, body),
      withdraw: (body) => request('POST', `${base}/withdrawals`, agentOperationView, body),
    };
  }, [tenantId, walletId]);
}

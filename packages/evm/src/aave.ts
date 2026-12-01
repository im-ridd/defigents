import {
  amount,
  type BalanceRequest,
  type ChainId,
  type Position,
  type PositionHealth,
  type PositionProvider,
  type PositionReport,
} from '@defigents/core';
import { jsonRpc, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { findEvmChain } from './chains.ts';
import type { RpcUrlResolver } from './rpc.ts';

/**
 * Aave v3 Pool contracts per EVM chain id (checked 2026-12-01: each answers `ADDRESSES_PROVIDER()`
 * and `getUserAccountData`).
 */
export const AAVE_V3_POOLS: Readonly<Record<number, string>> = {
  1: '0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2',
  10: '0x794a61358d6845594f94dc1db02a252b5b4814ad',
  56: '0x6807dc923806fe8fd134338eabca509979a7e0cb',
  100: '0xb50201558b00496a145fe76f7424749556e326d8',
  137: '0x794a61358d6845594f94dc1db02a252b5b4814ad',
  146: '0x5362dbb1e601abf3a4c14c22ffeda64042e5eaa3',
  324: '0x78e30497a3c7527d953c6b1e3541b021a98ac43c',
  8453: '0xa238dd80c259a72e81d7e4664a9801593f98d1c5',
  42161: '0x794a61358d6845594f94dc1db02a252b5b4814ad',
  43114: '0x794a61358d6845594f94dc1db02a252b5b4814ad',
  59144: '0xc47b8c00b0f69a36fa203ffeac0334874574a8ac',
  534352: '0x11fcfe756c05ad438e312a7fd934381537d3cffe',
};

/** `getUserAccountData(address)`. */
const GET_USER_ACCOUNT_DATA = '0xbf92857c';
/** Aave counts values in its base currency, USD with 8 decimals; the health factor has 18. */
const BASE_DECIMALS = 8;
const WAD_DECIMALS = 18;
const MAX_UINT = 2n ** 256n - 1n;

const Hex = z.string().regex(/^0x[0-9a-fA-F]{384}$/);

/** Health of an Aave v3 account from `getUserAccountData`: six 32-byte words. */
export function decodeAccountData(hex: string): PositionHealth {
  const word = (i: number): bigint => BigInt(`0x${hex.slice(2 + i * 64, 2 + (i + 1) * 64)}`);
  const factor = word(5);
  return {
    collateralUsd: amount(word(0), BASE_DECIMALS),
    debtUsd: amount(word(1), BASE_DECIMALS),
    // Without debt the factor is the largest uint256: no liquidation possible.
    factor: factor === MAX_UINT ? undefined : amount(factor, WAD_DECIMALS),
  };
}

export interface AaveHealthOptions {
  /** The provider that finds the positions (Zerion). */
  readonly inner: PositionProvider;
  readonly http: HttpClient;
  readonly url: RpcUrlResolver;
}

/**
 * Adds the health of Aave v3 positions, read on chain (Fase 3, block 3c): the provider that finds
 * the positions may be an indexer, the health factor comes from the Pool itself. A failed read
 * leaves the position without it.
 */
export class AaveHealth implements PositionProvider {
  readonly id: string;
  readonly #options: AaveHealthOptions;

  constructor(options: AaveHealthOptions) {
    this.id = `${options.inner.id}+aave-health`;
    this.#options = options;
  }

  supportsChain(chain: ChainId): boolean {
    return this.#options.inner.supportsChain(chain);
  }

  async getPositions(request: BalanceRequest): Promise<PositionReport> {
    const report = await this.#options.inner.getPositions(request);
    const positions: Position[] = [];
    for (const position of report.positions) {
      const health = position.protocol.startsWith('aave-v3')
        ? await this.#health(position.chainId, request.wallet.address)
        : undefined;
      positions.push(health ? { ...position, health } : position);
    }
    return { ...report, positions };
  }

  async #health(chainId: ChainId, owner: string): Promise<PositionHealth | undefined> {
    const chain = findEvmChain(chainId);
    const pool = chain ? AAVE_V3_POOLS[chain.evmId] : undefined;
    const url = chain ? this.#options.url(chain) : undefined;
    if (!pool || !url) return undefined;
    const data = `${GET_USER_ACCOUNT_DATA}${owner.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
    try {
      const parsed = Hex.safeParse(await jsonRpc(this.#options.http, url, 'eth_call', [{ to: pool, data }, 'latest']));
      return parsed.success ? decodeAccountData(parsed.data) : undefined;
    } catch {
      return undefined;
    }
  }
}

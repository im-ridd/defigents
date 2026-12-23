import {
  amount,
  type BalanceRequest,
  type ChainFailure,
  type ChainId,
  type Position,
  type PositionLine,
  type PositionProvider,
  type PositionReport,
} from '@defigents/core';
import { failureReason, jsonRpc, ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { SOL, SOL_DECIMALS, SOLANA_MAINNET } from './chain.ts';

export const STAKE_PROGRAM = 'Stake11111111111111111111111111111111111111';
/** Offset of the withdraw authority in a stake account: whoever can take the SOL out owns them. */
const WITHDRAWER_OFFSET = 44;
/** `deactivationEpoch` of a stake never deactivated. */
const NEVER = '18446744073709551615';

/** Lamports can exceed 2^53: with `preciseIntegers` they arrive as bigint. */
const Integer = z.union([z.number().int().nonnegative(), z.bigint().nonnegative()]);
const Epoch = z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative()]).transform(String);

const StakeAccountsSchema = z.array(
  z.object({
    pubkey: z.string(),
    account: z.object({
      lamports: Integer,
      data: z.object({
        parsed: z.object({
          type: z.string(),
          info: z.object({
            stake: z
              .object({
                delegation: z.object({ voter: z.string(), activationEpoch: Epoch, deactivationEpoch: Epoch }),
              })
              .nullish(),
          }),
        }),
      }),
    }),
  }),
);
const EpochInfoSchema = z.object({ epoch: z.number().int().nonnegative() });

export type StakeState = 'active' | 'activating' | 'deactivating' | 'inactive';

export interface StakeAccount {
  readonly pubkey: string;
  readonly lamports: bigint;
  /** Vote account of the validator, null for an account never delegated. */
  readonly voter: string | null;
  readonly state: StakeState;
}

function stateOf(
  delegation: { activationEpoch: string; deactivationEpoch: string } | undefined,
  epoch: number,
): StakeState {
  if (!delegation) return 'inactive';
  const current = BigInt(epoch);
  if (delegation.deactivationEpoch !== NEVER) {
    return BigInt(delegation.deactivationEpoch) >= current ? 'deactivating' : 'inactive';
  }
  return BigInt(delegation.activationEpoch) >= current ? 'activating' : 'active';
}

/**
 * Stake accounts a wallet can withdraw from (ADR 0026), read from the stake program. Their SOL are
 * the wallet's: counted in its balance and shown as a staking position.
 */
export class SolanaStakes {
  readonly #http: HttpClient;
  readonly #url: string;

  constructor(http: HttpClient, url: string) {
    this.#http = http;
    this.#url = url;
  }

  get service(): string {
    return this.#http.service;
  }

  async accounts(owner: string): Promise<StakeAccount[]> {
    const raw = await jsonRpc(this.#http, this.#url, 'getProgramAccounts', [
      STAKE_PROGRAM,
      {
        encoding: 'jsonParsed',
        commitment: 'confirmed',
        filters: [{ memcmp: { offset: WITHDRAWER_OFFSET, bytes: owner } }],
      },
    ]);
    const parsed = StakeAccountsSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', 'stake accounts');
    if (parsed.data.length === 0) return [];
    const info = EpochInfoSchema.safeParse(await jsonRpc(this.#http, this.#url, 'getEpochInfo', []));
    if (!info.success) throw new ProviderError(this.#http.service, 'invalid-response', 'epoch info');
    return parsed.data.map((a) => {
      const delegation = a.account.data.parsed.info.stake?.delegation;
      return {
        pubkey: a.pubkey,
        lamports: BigInt(a.account.lamports),
        voter: delegation?.voter ?? null,
        state: stateOf(delegation, info.data.epoch),
      };
    });
  }

  /** All the SOL in the wallet's stake accounts. */
  async lamports(owner: string): Promise<bigint> {
    return (await this.accounts(owner)).reduce((t, a) => t + a.lamports, 0n);
  }
}

export interface SolanaPositionsOptions {
  readonly id: string;
  readonly stakes: SolanaStakes;
}

/**
 * Native staking as an Earn position (ADR 0026): SOL staked with validators (activating ones too),
 * SOL being unstaked or ready to withdraw, the validators' vote accounts as counterparties.
 * Rewards are added to the stake accounts every epoch: they are already in the amounts.
 */
export class SolanaPositions implements PositionProvider {
  readonly id: string;
  readonly protocols = ['solana-staking'] as const;
  readonly #stakes: SolanaStakes;

  constructor(options: SolanaPositionsOptions) {
    this.id = options.id;
    this.#stakes = options.stakes;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === SOLANA_MAINNET;
  }

  async getPositions(request: BalanceRequest): Promise<PositionReport> {
    const failed: ChainFailure[] = request.chains
      .filter((c) => c !== SOLANA_MAINNET || request.wallet.namespace !== 'solana')
      .map((chainId) => ({ chainId, reason: `${this.id}: chain or wallet not supported` }));
    if (failed.length === request.chains.length) return { positions: [], covered: [], failed };
    try {
      const accounts = await this.#stakes.accounts(request.wallet.address);
      const position = accounts.length > 0 ? staking(accounts) : undefined;
      return { positions: position ? [position] : [], covered: [SOLANA_MAINNET], failed };
    } catch (error) {
      return {
        positions: [],
        covered: [],
        failed: [...failed, { chainId: SOLANA_MAINNET, reason: failureReason(error) }],
      };
    }
  }
}

function staking(accounts: readonly StakeAccount[]): Position {
  const sum = (items: readonly StakeAccount[]): bigint => items.reduce((t, a) => t + a.lamports, 0n);
  const earning = accounts.filter((a) => a.state === 'active' || a.state === 'activating');
  const leaving = accounts.filter((a) => a.state === 'deactivating' || a.state === 'inactive');
  const line = (role: PositionLine['role'], raw: bigint): PositionLine => ({
    role,
    assetId: SOL,
    amount: amount(raw, SOL_DECIMALS),
  });
  const byVoter = new Map<string, bigint>();
  for (const a of earning) if (a.voter) byVoter.set(a.voter, (byVoter.get(a.voter) ?? 0n) + a.lamports);
  return {
    chainId: SOLANA_MAINNET,
    key: 'staking',
    kind: 'staking',
    protocol: 'solana-staking',
    label: 'SOL staking',
    lines: [line('staked', sum(earning)), line('unstaking', sum(leaving))].filter(
      (l) => l.role === 'staked' || l.amount.raw > 0n,
    ),
    entries: [...byVoter]
      .toSorted(([, a], [, b]) => (b > a ? 1 : -1))
      .map(([voter, raw]) => ({ name: voter, assetId: SOL, amount: amount(raw, SOL_DECIMALS) })),
  };
}

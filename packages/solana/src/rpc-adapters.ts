import {
  amount,
  type ActivityReport,
  type ActivityRequest,
  type AssetInfo,
  type Balance,
  type BalanceProvider,
  type BalanceReport,
  type BalanceRequest,
  type ChainActivityProvider,
  type ChainFailure,
  type ChainId,
  type Provenance,
} from '@defigents/core';
import { failureReason, jsonRpc, ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { SOL, SOL_DECIMALS, SOLANA_MAINNET, splToken, TOKEN_PROGRAMS } from './chain.ts';
import { SolanaStakes } from './stake.ts';

/**
 * Lamports arrive as JSON numbers. Large balances exceed 2^53 (an exchange wallet holds 9.3M SOL),
 * so the HttpClient must use `preciseIntegers`: they then arrive as bigint. Unsafe numbers are refused.
 */
const BalanceSchema = z.object({ value: z.union([z.number().int().nonnegative(), z.bigint().nonnegative()]) });

const TokenAccountsSchema = z.object({
  value: z.array(
    z.object({
      account: z.object({
        data: z.object({
          parsed: z.object({
            info: z.object({
              mint: z.string(),
              tokenAmount: z.object({ amount: z.string().regex(/^\d+$/), decimals: z.number().int().min(0).max(255) }),
            }),
          }),
        }),
      }),
    }),
  ),
});

const SignaturesSchema = z.array(z.object({ signature: z.string() }));

export interface SolanaRpcOptions {
  /** Adapter id, e.g. `helius-rpc` or `solana-rpc`: one adapter per RPC service. */
  readonly id: string;
  /** Must be created with `preciseIntegers: true` (see BalanceSchema). */
  readonly http: HttpClient;
  readonly url: string;
  readonly clock?: Clock | undefined;
}

function lamports(service: string, raw: unknown): bigint {
  const parsed = BalanceSchema.safeParse(raw);
  if (!parsed.success) throw new ProviderError(service, 'invalid-response', 'saldo SOL non valido o non esatto');
  return BigInt(parsed.data.value);
}

abstract class SolanaRpcAdapter {
  readonly id: string;
  protected readonly options: SolanaRpcOptions;
  protected readonly clock: Clock;

  constructor(options: SolanaRpcOptions) {
    this.id = options.id;
    this.options = options;
    this.clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === SOLANA_MAINNET;
  }

  protected call(method: string, params: unknown): Promise<unknown> {
    return jsonRpc(this.options.http, this.options.url, method, params);
  }

  protected nativeBalance(owner: string): Promise<bigint> {
    return this.call('getBalance', [owner, { commitment: 'confirmed' }]).then((raw) =>
      lamports(this.options.http.service, raw),
    );
  }

  /** Splits the request into the Solana chain (read) and anything else (failed), with a safe reason. */
  protected scope(request: { wallet: { namespace: string }; chains: readonly ChainId[] }): {
    read: boolean;
    failed: ChainFailure[];
  } {
    const failed = request.chains
      .filter((c) => c !== SOLANA_MAINNET || request.wallet.namespace !== 'solana')
      .map((chainId) => ({ chainId, reason: `${this.id}: chain o wallet non supportati` }));
    return { read: failed.length < request.chains.length, failed };
  }
}

/**
 * SOL and SPL balances read straight from a Solana RPC node (the "truth", ADR 0005): native via
 * getBalance plus the SOL of the wallet's stake accounts (ADR 0026), tokens via
 * getTokenAccountsByOwner for both token programs (amounts are exact strings).
 */
export class SolanaRpcBalances extends SolanaRpcAdapter implements BalanceProvider {
  readonly #stakes = new SolanaStakes(this.options.http, this.options.url);

  async getBalances(request: BalanceRequest): Promise<BalanceReport> {
    const { read, failed } = this.scope(request);
    if (!read) return { balances: [], assets: [], covered: [], failed };
    try {
      const { balances, assets } = await this.#read(request.wallet.address);
      return { balances, assets, covered: [SOLANA_MAINNET], failed };
    } catch (error) {
      return {
        balances: [],
        assets: [],
        covered: [],
        failed: [...failed, { chainId: SOLANA_MAINNET, reason: failureReason(error) }],
      };
    }
  }

  async #read(owner: string): Promise<{ balances: Balance[]; assets: AssetInfo[] }> {
    const provenance: Provenance = { source: this.id, fetchedAt: new Date(this.clock.now()) };
    const native = (await this.nativeBalance(owner)) + (await this.#stakes.lamports(owner));
    const byMint = new Map<string, { raw: bigint; decimals: number }>();
    for (const programId of TOKEN_PROGRAMS) {
      const raw = await this.call('getTokenAccountsByOwner', [owner, { programId }, { encoding: 'jsonParsed' }]);
      const parsed = TokenAccountsSchema.safeParse(raw);
      if (!parsed.success)
        throw new ProviderError(this.options.http.service, 'invalid-response', 'conti token non validi');
      for (const entry of parsed.data.value) {
        const info = entry.account.data.parsed.info;
        // A wallet may hold several accounts of the same mint: they add up.
        const previous = byMint.get(info.mint)?.raw ?? 0n;
        byMint.set(info.mint, { raw: previous + BigInt(info.tokenAmount.amount), decimals: info.tokenAmount.decimals });
      }
    }
    const balances: Balance[] = [];
    const assets: AssetInfo[] = [];
    if (native > 0n)
      balances.push({ chainId: SOLANA_MAINNET, assetId: SOL, amount: amount(native, SOL_DECIMALS), provenance });
    for (const [mint, holding] of byMint) {
      if (holding.raw === 0n) continue;
      const id = splToken(mint);
      balances.push({
        chainId: SOLANA_MAINNET,
        assetId: id,
        amount: amount(holding.raw, holding.decimals),
        provenance,
      });
      assets.push({ assetId: id, decimals: holding.decimals, provenance });
    }
    return { balances, assets };
  }
}

/** A Solana wallet is active when it holds SOL or has at least one transaction. */
export class SolanaRpcActivity extends SolanaRpcAdapter implements ChainActivityProvider {
  async getActivity(request: ActivityRequest): Promise<ActivityReport> {
    const { read, failed } = this.scope(request);
    if (!read) return { active: [], checked: [], failed };
    try {
      const owner = request.wallet.address;
      const active = (await this.nativeBalance(owner)) > 0n || (await this.#hasSignatures(owner));
      return { active: active ? [SOLANA_MAINNET] : [], checked: [SOLANA_MAINNET], failed };
    } catch (error) {
      return {
        active: [],
        checked: [],
        failed: [...failed, { chainId: SOLANA_MAINNET, reason: failureReason(error) }],
      };
    }
  }

  async #hasSignatures(owner: string): Promise<boolean> {
    const parsed = SignaturesSchema.safeParse(await this.call('getSignaturesForAddress', [owner, { limit: 1 }]));
    if (!parsed.success) throw new ProviderError(this.options.http.service, 'invalid-response', 'firme non valide');
    return parsed.data.length > 0;
  }
}

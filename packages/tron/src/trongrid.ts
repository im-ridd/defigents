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
import { failureReason, ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { TRON_MAINNET, TRONGRID_API, trc20Token, TRX, TRX_DECIMALS, TRX_LOGO } from './chain.ts';

/** Sun amounts arrive as JSON numbers: the HttpClient must use `preciseIntegers` (bigint beyond 2^53). */
export const Sun = z.union([z.number().int().nonnegative(), z.bigint().nonnegative()]);

const AccountSchema = z.looseObject({
  balance: Sun.nullish(),
  trc20: z.array(z.record(z.string(), z.string().regex(/^\d+$/))).nullish(),
  /** Stake 2.0: staked TRX (still owned) and TRX being unstaked. */
  frozenV2: z.array(z.object({ amount: Sun.nullish() })).nullish(),
  unfrozenV2: z.array(z.object({ unfreeze_amount: Sun.nullish() })).nullish(),
  /** Stake 1.0 (legacy). */
  frozen: z.array(z.object({ frozen_balance: Sun.nullish() })).nullish(),
  account_resource: z
    .object({ frozen_balance_for_energy: z.object({ frozen_balance: Sun.nullish() }).nullish() })
    .nullish(),
});
const AccountsSchema = z.object({ data: z.array(AccountSchema) });
const ConstantSchema = z.object({ constant_result: z.array(z.string().regex(/^[0-9a-fA-F]*$/)).nullish() });

type Account = z.infer<typeof AccountSchema>;

/** Decimals of well-known tokens, so the most common ones never cost a contract call. */
const KNOWN_DECIMALS: Readonly<Record<string, number>> = {
  TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t: 6, // USDT
  TEkxiTehnzSmSe2XqrBj4w32RUN966rdz8: 6, // USDC
  TNUC9Qb1rRpS5CbWLmNMxXBjyFoydXjWFR: 6, // WTRX
};
/** Contract calls for unknown decimals per run: spam-heavy wallets converge over several runs. */
const MAX_DECIMAL_LOOKUPS = 50;

const sum = (values: readonly (number | bigint | null | undefined)[]): bigint =>
  values.reduce<bigint>((total, v) => total + (v === null || v === undefined ? 0n : BigInt(v)), 0n);

/** TRX owned by the account: liquid, staked (v1 and v2) and being unstaked. */
export function ownedSun(account: Account): bigint {
  return (
    sum([account.balance]) +
    sum((account.frozenV2 ?? []).map((f) => f.amount)) +
    sum((account.unfrozenV2 ?? []).map((u) => u.unfreeze_amount)) +
    sum((account.frozen ?? []).map((f) => f.frozen_balance)) +
    sum([account.account_resource?.frozen_balance_for_energy?.frozen_balance])
  );
}

export interface TronGridOptions {
  /** Optional: TronGrid works without a key at a lower rate limit. */
  readonly apiKey?: string | undefined;
  /** Must be created with `preciseIntegers: true`. */
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

abstract class TronGridAdapter {
  readonly id = 'trongrid';
  protected readonly options: TronGridOptions;
  protected readonly clock: Clock;

  constructor(options: TronGridOptions) {
    this.options = options;
    this.clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === TRON_MAINNET;
  }

  protected headers(): Record<string, string> {
    return this.options.apiKey ? { 'TRON-PRO-API-KEY': this.options.apiKey } : {};
  }

  protected scope(request: { wallet: { namespace: string }; chains: readonly ChainId[] }): {
    read: boolean;
    failed: ChainFailure[];
  } {
    const failed = request.chains
      .filter((c) => c !== TRON_MAINNET || request.wallet.namespace !== 'tron')
      .map((chainId) => ({ chainId, reason: `${this.id}: chain o wallet non supportati` }));
    return { read: failed.length < request.chains.length, failed };
  }

  /** The account, or `undefined` when it was never activated on chain. */
  protected async account(address: string): Promise<Account | undefined> {
    const raw = await this.options.http.json({
      url: `${TRONGRID_API}/v1/accounts/${encodeURIComponent(address)}`,
      headers: this.headers(),
    });
    const parsed = AccountsSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.options.http.service, 'invalid-response', 'account non valido');
    return parsed.data.data[0];
  }
}

/** TRX (liquid + staked) and TRC-20 balances from TronGrid. */
export class TronGridBalances extends TronGridAdapter implements BalanceProvider {
  /** Token decimals learnt so far (they never change). */
  readonly #decimals = new Map<string, number>(Object.entries(KNOWN_DECIMALS));

  async getBalances(request: BalanceRequest): Promise<BalanceReport> {
    const { read, failed } = this.scope(request);
    if (!read) return { balances: [], assets: [], covered: [], failed };
    try {
      const result = await this.#read(request.wallet.address);
      if (result.missingDecimals > 0) {
        // Storing a partial snapshot would show the missing tokens as sold: keep the previous one.
        const reason = `${this.id}: decimali ancora da leggere per ${result.missingDecimals} token`;
        return { balances: [], assets: [], covered: [], failed: [...failed, { chainId: TRON_MAINNET, reason }] };
      }
      return { balances: result.balances, assets: result.assets, covered: [TRON_MAINNET], failed };
    } catch (error) {
      return {
        balances: [],
        assets: [],
        covered: [],
        failed: [...failed, { chainId: TRON_MAINNET, reason: failureReason(error) }],
      };
    }
  }

  async #read(address: string): Promise<{ balances: Balance[]; assets: AssetInfo[]; missingDecimals: number }> {
    const account = await this.account(address);
    const out = { balances: [] as Balance[], assets: [] as AssetInfo[], missingDecimals: 0 };
    if (!account) return out;
    const provenance: Provenance = { source: this.id, fetchedAt: new Date(this.clock.now()) };
    const trx = ownedSun(account);
    if (trx > 0n) {
      out.balances.push({ chainId: TRON_MAINNET, assetId: TRX, amount: amount(trx, TRX_DECIMALS), provenance });
      out.assets.push({ assetId: TRX, decimals: TRX_DECIMALS, logoUrl: TRX_LOGO, provenance });
    }
    const tokens = (account.trc20 ?? []).flatMap((entry) => Object.entries(entry));
    let lookups = 0;
    for (const [contract, raw] of tokens) {
      if (BigInt(raw) === 0n) continue;
      if (!this.#decimals.has(contract) && lookups < MAX_DECIMAL_LOOKUPS) {
        lookups += 1;
        await this.#learnDecimals(address, contract);
      }
      const decimals = this.#decimals.get(contract);
      if (decimals === undefined) {
        out.missingDecimals += 1;
        continue;
      }
      const id = trc20Token(contract);
      out.balances.push({ chainId: TRON_MAINNET, assetId: id, amount: amount(BigInt(raw), decimals), provenance });
      out.assets.push({ assetId: id, decimals, provenance });
    }
    return out;
  }

  /** `decimals()` through a constant contract call. Tokens that do not answer are left unknown. */
  async #learnDecimals(owner: string, contract: string): Promise<void> {
    const raw = await this.options.http.json({
      url: `${TRONGRID_API}/wallet/triggerconstantcontract`,
      method: 'POST',
      headers: this.headers(),
      body: { owner_address: owner, contract_address: contract, function_selector: 'decimals()', visible: true },
    });
    const hex = ConstantSchema.safeParse(raw).data?.constant_result?.[0];
    if (hex === undefined || hex.length === 0) return;
    const value = BigInt(`0x${hex}`);
    if (value <= 255n) this.#decimals.set(contract, Number(value));
  }
}

/** A Tron address is active once it has been activated on chain (it then has an account). */
export class TronGridActivity extends TronGridAdapter implements ChainActivityProvider {
  async getActivity(request: ActivityRequest): Promise<ActivityReport> {
    const { read, failed } = this.scope(request);
    if (!read) return { active: [], checked: [], failed };
    try {
      const account = await this.account(request.wallet.address);
      return { active: account ? [TRON_MAINNET] : [], checked: [TRON_MAINNET], failed };
    } catch (error) {
      return { active: [], checked: [], failed: [...failed, { chainId: TRON_MAINNET, reason: failureReason(error) }] };
    }
  }
}

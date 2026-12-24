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
  type Position,
  type PositionLine,
  type PositionProvider,
  type PositionReport,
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
  frozenV2: z.array(z.object({ amount: Sun.nullish(), type: z.string().nullish() })).nullish(),
  unfrozenV2: z
    .array(z.object({ unfreeze_amount: Sun.nullish(), unfreeze_expire_time: z.number().int().nullish() }))
    .nullish(),
  /** Votes for Super Representatives: one vote per staked TRX. */
  votes: z.array(z.object({ vote_address: z.string(), vote_count: z.number().int().nonnegative() })).nullish(),
  /** Stake 1.0 (legacy). */
  frozen: z.array(z.object({ frozen_balance: Sun.nullish() })).nullish(),
  account_resource: z
    .object({ frozen_balance_for_energy: z.object({ frozen_balance: Sun.nullish() }).nullish() })
    .nullish(),
});
const AccountsSchema = z.object({ data: z.array(AccountSchema) });
const RewardSchema = z.object({ reward: Sun.nullish() });
const WitnessesSchema = z.object({ witnesses: z.array(z.object({ address: z.string(), url: z.string().nullish() })) });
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

export interface TronGridAccess {
  /** Optional: TronGrid works without a key at a lower rate limit. */
  readonly apiKey?: string | undefined;
  /** Must be created with `preciseIntegers: true`. */
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

const keyHeader = ({ apiKey }: TronGridAccess): Record<string, string> =>
  apiKey ? { 'TRON-PRO-API-KEY': apiKey } : {};

/** A snapshot reads an account for its balances and, right after, for its staking position. */
const SAME_ACCOUNT_MS = 10_000;

/**
 * Accounts from TronGrid. Two in the same second are more than it allows (see TRONGRID_GATE), so
 * the last one read is given again for a few seconds to the adapters that share this reader.
 */
export class TronGridAccounts {
  readonly #access: TronGridAccess;
  readonly #clock: Clock;
  #last: { readonly address: string; readonly at: number; readonly account: Account | undefined } | undefined;

  constructor(access: TronGridAccess) {
    this.#access = access;
    this.#clock = access.clock ?? systemClock;
  }

  /** The account, or `undefined` when it was never activated on chain. */
  async read(address: string): Promise<Account | undefined> {
    const last = this.#last;
    if (last?.address === address && this.#clock.now() - last.at < SAME_ACCOUNT_MS) return last.account;
    const { http } = this.#access;
    const raw = await http.json({
      url: `${TRONGRID_API}/v1/accounts/${encodeURIComponent(address)}`,
      headers: keyHeader(this.#access),
    });
    const parsed = AccountsSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(http.service, 'invalid-response', 'invalid account');
    const account = parsed.data.data[0];
    this.#last = { address, at: this.#clock.now(), account };
    return account;
  }
}

export interface TronGridOptions extends TronGridAccess {
  /** One for all the adapters of a process; without it each adapter asks on its own. */
  readonly accounts?: TronGridAccounts | undefined;
}

abstract class TronGridAdapter {
  readonly id = 'trongrid';
  protected readonly options: TronGridOptions;
  protected readonly clock: Clock;
  protected readonly accounts: TronGridAccounts;

  constructor(options: TronGridOptions) {
    this.options = options;
    this.clock = options.clock ?? systemClock;
    this.accounts = options.accounts ?? new TronGridAccounts(options);
  }

  supportsChain(chain: ChainId): boolean {
    return chain === TRON_MAINNET;
  }

  protected headers(): Record<string, string> {
    return keyHeader(this.options);
  }

  protected scope(request: { wallet: { namespace: string }; chains: readonly ChainId[] }): {
    read: boolean;
    failed: ChainFailure[];
  } {
    const failed = request.chains
      .filter((c) => c !== TRON_MAINNET || request.wallet.namespace !== 'tron')
      .map((chainId) => ({ chainId, reason: `${this.id}: chain or wallet not supported` }));
    return { read: failed.length < request.chains.length, failed };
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
        const reason = `${this.id}: decimals still to read for ${result.missingDecimals} tokens`;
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
    const account = await this.accounts.read(address);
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
      const account = await this.accounts.read(request.wallet.address);
      return { active: account ? [TRON_MAINNET] : [], checked: [TRON_MAINNET], failed };
    } catch (error) {
      return { active: [], checked: [], failed: [...failed, { chainId: TRON_MAINNET, reason: failureReason(error) }] };
    }
  }
}

/** The list of Super Representatives changes slowly: read once an hour for every wallet. */
const WITNESSES_TTL_MS = 3_600_000;

/** "https://www.binance.com/" → "binance.com": how Super Representatives are known. */
export function witnessName(url: string | null | undefined, address: string): string {
  let name = (url ?? '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '');
  while (name.endsWith('/')) name = name.slice(0, -1);
  return name === '' ? address : name;
}

/**
 * TRX staking (Stake 2.0) as an Earn position (ADR 0026): staked TRX, TRX being unstaked with the
 * day the first is free, voting rewards to claim, and the Super Representatives voted for. The
 * staked TRX are already in the balance (ADR 0010); the rewards join it when claimed.
 */
export class TronGridPositions extends TronGridAdapter implements PositionProvider {
  #witnesses: { at: number; names: Promise<Map<string, string>> } | undefined;

  async getPositions(request: BalanceRequest): Promise<PositionReport> {
    const { read, failed } = this.scope(request);
    if (!read) return { positions: [], covered: [], failed };
    try {
      const position = await this.#staking(request.wallet.address);
      return { positions: position ? [position] : [], covered: [TRON_MAINNET], failed };
    } catch (error) {
      return {
        positions: [],
        covered: [],
        failed: [...failed, { chainId: TRON_MAINNET, reason: failureReason(error) }],
      };
    }
  }

  async #staking(address: string): Promise<Position | undefined> {
    const account = await this.accounts.read(address);
    if (!account) return undefined;
    const staked =
      sum((account.frozenV2 ?? []).map((f) => f.amount)) +
      sum((account.frozen ?? []).map((f) => f.frozen_balance)) +
      sum([account.account_resource?.frozen_balance_for_energy?.frozen_balance]);
    const unstaking = account.unfrozenV2 ?? [];
    const leaving = sum(unstaking.map((u) => u.unfreeze_amount));
    if (staked === 0n && leaving === 0n) return undefined;
    const reward = await this.#reward(address);
    const votes = account.votes ?? [];
    const names = votes.length > 0 ? await this.#names() : new Map<string, string>();
    const line = (role: PositionLine['role'], raw: bigint): PositionLine => ({
      role,
      assetId: TRX,
      amount: amount(raw, TRX_DECIMALS),
    });
    const lines = [line('staked', staked), line('unclaimed', reward), line('unstaking', leaving)];
    const first = unstaking
      .filter((u) => typeof u.unfreeze_expire_time === 'number')
      .toSorted((a, b) => (a.unfreeze_expire_time ?? 0) - (b.unfreeze_expire_time ?? 0))[0];
    return {
      chainId: TRON_MAINNET,
      key: 'staking',
      kind: 'staking',
      protocol: 'tron-staking',
      label: 'TRX staking',
      lines: lines.filter((l) => l.role === 'staked' || l.amount.raw > 0n),
      entries: votes
        .toSorted((a, b) => b.vote_count - a.vote_count)
        .map((v) => ({
          name: names.get(v.vote_address) ?? v.vote_address,
          assetId: TRX,
          // One vote per TRX staked.
          amount: amount(BigInt(v.vote_count) * 10n ** BigInt(TRX_DECIMALS), TRX_DECIMALS),
        })),
      next: first
        ? {
            at: new Date(first.unfreeze_expire_time ?? 0),
            assetId: TRX,
            amount: amount(sum([first.unfreeze_amount]), TRX_DECIMALS),
          }
        : undefined,
    };
  }

  async #reward(address: string): Promise<bigint> {
    const raw = await this.options.http.json({
      url: `${TRONGRID_API}/wallet/getReward`,
      method: 'POST',
      headers: this.headers(),
      body: { address, visible: true },
    });
    const parsed = RewardSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.options.http.service, 'invalid-response', 'reward');
    return sum([parsed.data.reward]);
  }

  #names(): Promise<Map<string, string>> {
    const now = this.clock.now();
    if (this.#witnesses && now - this.#witnesses.at < WITNESSES_TTL_MS) return this.#witnesses.names;
    const names = this.#readNames();
    this.#witnesses = { at: now, names };
    names.catch(() => {
      this.#witnesses = undefined;
    });
    return names;
  }

  async #readNames(): Promise<Map<string, string>> {
    const raw = await this.options.http.json({
      url: `${TRONGRID_API}/wallet/listwitnesses?visible=true`,
      headers: this.headers(),
    });
    const parsed = WitnessesSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.options.http.service, 'invalid-response', 'witnesses');
    return new Map(parsed.data.witnesses.map((w) => [w.address, witnessName(w.url, w.address)]));
  }
}

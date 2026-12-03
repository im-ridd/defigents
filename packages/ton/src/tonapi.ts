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
  type NameResolver,
  type Provenance,
} from '@defigents/core';
import { failureReason, ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { jettonToken, TON, TON_DECIMALS, TON_LOGO, TON_MAINNET, TONAPI_URL, tonRawAddress } from './chain.ts';
import { TonStaking } from './staking.ts';

/** Nanotons arrive as JSON numbers (the supply exceeds 2^53): the HttpClient must use `preciseIntegers`. */
const Nano = z.union([z.number().int().nonnegative(), z.bigint().nonnegative()]);

const AccountSchema = z.object({ balance: Nano, status: z.string() });

const JettonsSchema = z.object({
  balances: z.array(
    z.object({
      balance: z.string().regex(/^\d+$/),
      jetton: z.object({
        address: z.string(),
        name: z.string().nullish(),
        symbol: z.string().nullish(),
        decimals: z.number().int().min(0).max(255),
        image: z.string().nullish(),
        /** TonAPI's own verdict: `whitelist`, `none` or `blacklist`. */
        verification: z.string().nullish(),
      }),
    }),
  ),
});

/** TonAPI's verdict as our spam flag: blacklisted = spam, whitelisted = not spam, otherwise no opinion. */
function spamOf(verification: string | null | undefined): boolean | undefined {
  if (verification === 'blacklist') return true;
  return verification === 'whitelist' ? false : undefined;
}

export interface TonApiOptions {
  /** Optional: TonAPI works without a key at 1 request/s. */
  readonly apiKey?: string | undefined;
  /** Must be created with `preciseIntegers: true`. */
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

abstract class TonApiAdapter {
  readonly id = 'tonapi';
  protected readonly options: TonApiOptions;
  protected readonly clock: Clock;

  constructor(options: TonApiOptions) {
    this.options = options;
    this.clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === TON_MAINNET;
  }

  protected scope(request: { wallet: { namespace: string }; chains: readonly ChainId[] }): {
    read: boolean;
    failed: ChainFailure[];
  } {
    const failed = request.chains
      .filter((c) => c !== TON_MAINNET || request.wallet.namespace !== 'ton')
      .map((chainId) => ({ chainId, reason: `${this.id}: chain o wallet non supportati` }));
    return { read: failed.length < request.chains.length, failed };
  }

  protected async get(path: string): Promise<unknown> {
    const headers: Record<string, string> = this.options.apiKey
      ? { authorization: `Bearer ${this.options.apiKey}` }
      : {};
    return this.options.http.json({ url: `${TONAPI_URL}${path}`, headers });
  }

  protected async account(address: string): Promise<z.infer<typeof AccountSchema>> {
    const parsed = AccountSchema.safeParse(
      await this.get(`/v2/accounts/${encodeURIComponent(tonRawAddress(address))}`),
    );
    if (!parsed.success) throw new ProviderError(this.options.http.service, 'invalid-response', 'account non valido');
    return parsed.data;
  }
}

/** TON and jetton balances from TonAPI, with names, logos and TonAPI's spam verdict. */
export class TonApiBalances extends TonApiAdapter implements BalanceProvider {
  /** TON in nominator pools are the wallet's (ADR 0026): added to its own. */
  readonly #staking = new TonStaking(this.options);

  async getBalances(request: BalanceRequest): Promise<BalanceReport> {
    const { read, failed } = this.scope(request);
    if (!read) return { balances: [], assets: [], covered: [], failed };
    try {
      const { balances, assets } = await this.#read(request.wallet.address);
      return { balances, assets, covered: [TON_MAINNET], failed };
    } catch (error) {
      return {
        balances: [],
        assets: [],
        covered: [],
        failed: [...failed, { chainId: TON_MAINNET, reason: failureReason(error) }],
      };
    }
  }

  async #read(address: string): Promise<{ balances: Balance[]; assets: AssetInfo[] }> {
    const provenance: Provenance = { source: this.id, fetchedAt: new Date(this.clock.now()) };
    const account = await this.account(address);
    const balances: Balance[] = [];
    const assets: AssetInfo[] = [];
    const nano = BigInt(account.balance) + (await this.#staking.nano(address));
    if (nano > 0n) {
      balances.push({ chainId: TON_MAINNET, assetId: TON, amount: amount(nano, TON_DECIMALS), provenance });
      assets.push({ assetId: TON, decimals: TON_DECIMALS, logoUrl: TON_LOGO, provenance });
    }
    const raw = await this.get(`/v2/accounts/${encodeURIComponent(tonRawAddress(address))}/jettons`);
    const parsed = JettonsSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.options.http.service, 'invalid-response', 'jetton non validi');
    for (const entry of parsed.data.balances) {
      const id = jettonToken(entry.jetton.address);
      const value = BigInt(entry.balance);
      if (id === undefined || value === 0n) continue;
      const jetton = entry.jetton;
      balances.push({ chainId: TON_MAINNET, assetId: id, amount: amount(value, jetton.decimals), provenance });
      assets.push({
        assetId: id,
        decimals: jetton.decimals,
        symbol: jetton.symbol ?? undefined,
        name: jetton.name ?? undefined,
        logoUrl: jetton.image ?? undefined,
        spam: spamOf(jetton.verification),
        provenance,
      });
    }
    return { balances, assets };
  }
}

/** A TON account is active once it exists on chain (deployed, or at least funded). */
export class TonApiActivity extends TonApiAdapter implements ChainActivityProvider {
  async getActivity(request: ActivityRequest): Promise<ActivityReport> {
    const { read, failed } = this.scope(request);
    if (!read) return { active: [], checked: [], failed };
    try {
      const account = await this.account(request.wallet.address);
      const active = account.status !== 'nonexist' || BigInt(account.balance) > 0n;
      return { active: active ? [TON_MAINNET] : [], checked: [TON_MAINNET], failed };
    } catch (error) {
      return { active: [], checked: [], failed: [...failed, { chainId: TON_MAINNET, reason: failureReason(error) }] };
    }
  }
}

const DnsSchema = z.object({ wallet: z.object({ address: z.string() }).nullish() });
const TON_NAME = /^(?:[a-z0-9-]+\.)+(?:ton|t\.me)$/;

/**
 * TON DNS (`.ton`, `.t.me`) to the wallet the name points to, through TonAPI (ADR 0016).
 * Returns the raw address (`0:<hex>`); callers normalise it like any pasted TON address.
 */
export class TonDnsResolver extends TonApiAdapter implements NameResolver {
  readonly namespace = 'ton';

  supportsName(name: string): boolean {
    return TON_NAME.test(name.trim().toLowerCase());
  }

  async resolve(name: string): Promise<string | undefined> {
    const domain = name.trim().toLowerCase();
    if (!this.supportsName(domain)) return undefined;
    let raw: unknown;
    try {
      raw = await this.get(`/v2/dns/${encodeURIComponent(domain)}/resolve`);
    } catch (error) {
      // TonAPI answers 404 for names nobody registered.
      if (error instanceof ProviderError && error.kind === 'rejected' && /\bHTTP 404\b/.test(error.message)) {
        return undefined;
      }
      throw error;
    }
    const parsed = DnsSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.options.http.service, 'invalid-response', 'TON DNS answer');
    return parsed.data.wallet?.address;
  }
}

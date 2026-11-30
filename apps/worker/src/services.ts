import { AlchemyPortfolioBalances, ZerionBalances } from '@defigents/adapters-portfolio';
import { CoinGeckoPrices, DefiLlamaPrices } from '@defigents/adapters-prices';
import type {
  AssetId,
  BalanceProvider,
  ChainActivityProvider,
  ChainId,
  PriceProvider,
  WalletAddress,
} from '@defigents/core';
import {
  alchemyRpcUrl,
  drpcUrl,
  EVM_CHAINS,
  EvmRpcActivity,
  EvmRpcBalances,
  type RpcUrlResolver,
} from '@defigents/evm';
import {
  ActivityRouter,
  BalanceRouter,
  DEFAULT_GATE_POLICY,
  GateRegistry,
  HttpClient,
  isJsonRpcRateLimit,
  PriceRouter,
  ProviderRegistry,
  systemClock,
  type Clock,
  type FetchFn,
  type GatePolicy,
  type QuotaStore,
} from '@defigents/providers';
import type { WorkerConfig } from './config.ts';
import type { PortfolioServices } from './jobs/portfolio-jobs.ts';

/** Registry order per capability (ADR 0005). Adapters without a key are simply absent. */
export const BALANCE_ORDER = ['alchemy-portfolio', 'zerion', 'alchemy-rpc', 'drpc'];
export const ACTIVITY_ORDER = ['alchemy-rpc', 'drpc'];
export const PRICE_ORDER = ['defillama', 'coingecko'];

const PRICE_TTL_MS = 5 * 60_000;
const PRICE_MISS_TTL_MS = 6 * 3_600_000;
export const KNOWN_TOKENS_PER_CHAIN = 300;

export interface ServiceDependencies {
  readonly quotaStore: QuotaStore;
  /** Non-spam ERC-20 tokens known on a chain: what the RPC fallback reads. */
  readonly knownTokens: (chain: ChainId) => Promise<readonly AssetId[]>;
  readonly clock?: Clock | undefined;
  /** Injected in tests; defaults to the global fetch. */
  readonly fetch?: FetchFn | undefined;
}

function gatePolicies(config: WorkerConfig): Record<string, GatePolicy> {
  return {
    alchemy: { ...DEFAULT_GATE_POLICY, minIntervalMs: config.alchemyMinIntervalMs },
    drpc: { ...DEFAULT_GATE_POLICY, minIntervalMs: 100 },
    zerion: { ...DEFAULT_GATE_POLICY, minIntervalMs: 1100, quota: { perDay: config.zerionCallsPerDay } },
    defillama: { ...DEFAULT_GATE_POLICY, minIntervalMs: 200 },
    coingecko: { ...DEFAULT_GATE_POLICY, minIntervalMs: 2100, quota: { perMonth: config.coingeckoCallsPerMonth } },
  };
}

function only(order: readonly string[], adapters: readonly { id: string }[]): string[] {
  const available = new Set(adapters.map((a) => a.id));
  return order.filter((id) => available.has(id));
}

/** Composition root of the capability routers: the only place that knows concrete adapters. */
export function buildServices(config: WorkerConfig, deps: ServiceDependencies): PortfolioServices {
  const clock = deps.clock ?? systemClock;
  const gates = new GateRegistry(gatePolicies(config), { clock, quotaStore: deps.quotaStore });
  const http = (service: string, rpc = false): HttpClient =>
    new HttpClient(gates.gate(service), { fetch: deps.fetch, detectRateLimit: rpc ? isJsonRpcRateLimit : undefined });
  const tokenHints = (_wallet: WalletAddress, chain: ChainId) => deps.knownTokens(chain);

  const rpc: { id: string; service: string; url: RpcUrlResolver }[] = [];
  if (config.keys.alchemy) rpc.push({ id: 'alchemy-rpc', service: 'alchemy', url: alchemyRpcUrl(config.keys.alchemy) });
  if (config.keys.drpc) rpc.push({ id: 'drpc', service: 'drpc', url: drpcUrl(config.keys.drpc) });

  const balanceAdapters: BalanceProvider[] = rpc.map(
    (r) => new EvmRpcBalances({ id: r.id, http: http(r.service, true), url: r.url, tokenHints, clock }),
  );
  if (config.keys.alchemy) {
    balanceAdapters.push(new AlchemyPortfolioBalances({ apiKey: config.keys.alchemy, http: http('alchemy'), clock }));
  }
  if (config.keys.zerion) {
    balanceAdapters.push(new ZerionBalances({ apiKey: config.keys.zerion, http: http('zerion'), clock }));
  }
  const activityAdapters: ChainActivityProvider[] = rpc.map(
    (r) => new EvmRpcActivity({ id: r.id, http: http(r.service, true), url: r.url, clock }),
  );
  const priceAdapters: PriceProvider[] = [new DefiLlamaPrices({ http: http('defillama'), clock })];
  if (config.keys.coingecko) {
    priceAdapters.push(new CoinGeckoPrices({ apiKey: config.keys.coingecko, http: http('coingecko'), clock }));
  }

  const evmChains = EVM_CHAINS.map((c) => c.chainId);
  return {
    familyChains: (namespace) => (namespace === 'eip155' ? evmChains : []),
    balances: new BalanceRouter(
      new ProviderRegistry('balances', balanceAdapters, { order: only(BALANCE_ORDER, balanceAdapters) }),
    ),
    activity: new ActivityRouter(
      new ProviderRegistry('activity', activityAdapters, { order: only(ACTIVITY_ORDER, activityAdapters) }),
    ),
    prices: new PriceRouter(
      new ProviderRegistry('prices', priceAdapters, { order: only(PRICE_ORDER, priceAdapters) }),
      {
        ttlMs: PRICE_TTL_MS,
        missTtlMs: PRICE_MISS_TTL_MS,
        clock,
      },
    ),
  };
}

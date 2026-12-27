import {
  DEFAULT_GATE_POLICY,
  HttpClient,
  isJsonRpcRateLimit,
  ProviderGate,
  systemClock,
  type Clock,
  type FetchFn,
} from '@defigents/providers';
import {
  ARCH_ANSWERED_STATUSES,
  ARCH_BRIDGE_ANSWERED_STATUSES,
  ArchBridge,
  ArchChain,
  ArchExchange,
  ArchExplorer,
  ArchCandles,
  ArchMarkets,
  ArchMoneyService,
  ArchOrders,
  ArchVenue,
  ArchVenueAccounts,
} from './index.ts';

/** Arch as the tests and the recording of the fixtures use it: every service over one `fetch`. */
export function archOf(
  fetch: FetchFn,
  clock: Clock = systemClock,
): {
  readonly money: ArchMoneyService;
  readonly accounts: ArchVenueAccounts;
  readonly venue: ArchVenue;
  readonly candles: ArchCandles;
} {
  const http = (name: string, answeredStatuses: readonly number[] = []): HttpClient =>
    new HttpClient(new ProviderGate(name, { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }, { clock }), {
      fetch,
      answeredStatuses,
      preciseIntegers: true,
      detectRateLimit: isJsonRpcRateLimit,
    });
  const exchange = new ArchExchange(http('arch', ARCH_ANSWERED_STATUSES));
  const chain = new ArchChain({ http: http('arch-rpc'), clock });
  const bridge = new ArchBridge(http('arch-bridge', ARCH_BRIDGE_ANSWERED_STATUSES));
  const money = new ArchMoneyService({ id: 'arch-money', exchange, chain, bridge });
  const explorer = new ArchExplorer(http('arch-explorer'));
  const markets = new ArchMarkets(exchange, clock);
  const orders = new ArchOrders(http('arch-orders', ARCH_ANSWERED_STATUSES));
  return {
    money,
    accounts: new ArchVenueAccounts({ id: 'arch-accounts', exchange, markets, money, explorer }),
    venue: new ArchVenue({ id: 'arch-venue', exchange, markets, orders }),
    candles: new ArchCandles({ id: 'arch-candles', exchange, markets }),
  };
}

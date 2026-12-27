import { parseAssetId } from '@defigents/core';
import type {
  BroadcastTransferData,
  BroadcastTransferResult,
  PrepareTransferData,
  PrepareTransferResult,
  PrepareVenueMoveData,
  ReadVenueAccountData,
  ReadVenueAccountResult,
  ReadVenueCandlesData,
  ReadVenueCandlesResult,
  ReadVenueMarketsData,
  ReadVenueMarketsResult,
  VenueMarketResult,
  SubmitVenueActionData,
  SubmitVenueActionResult,
} from '@defigents/jobs';
import type { TransferNetwork } from '../../src/agents/transfer-network.ts';
import type { VenueGateway } from '../../src/agents/venue-gateway.ts';
import { TransfersUnavailableError, VenueUnavailableError } from '../../src/errors.ts';

/** Base units a "max" resolves to in the fake. */
export const FAKE_MAX = '999';

/**
 * The chains as the API reaches them, in memory: a transfer is "built" as the JSON of what it pays
 * (the fake signer reads it back), broadcasts and follow-ups are recorded. Never a real transaction.
 */
export class FakeTransferNetwork implements TransferNetwork {
  readonly prepared: PrepareTransferData[] = [];
  readonly broadcasts: BroadcastTransferData[] = [];
  readonly tracked: string[] = [];
  /** Overrides the answer to `prepare` (a refusal, or `down` for an outage). */
  prepareAnswer: PrepareTransferResult | 'down' | undefined;
  /** Overrides the answer to `broadcast` (`unknown`: no answer in time). */
  broadcastAnswer: BroadcastTransferResult | 'unknown' | undefined;
  /** Makes the "transaction" pay someone else than asked, as a compromised worker would. */
  payInstead: string | undefined;

  prepare(data: PrepareTransferData): Promise<PrepareTransferResult> {
    this.prepared.push(data);
    if (this.prepareAnswer === 'down') return Promise.reject(new TransfersUnavailableError());
    if (this.prepareAnswer) return Promise.resolve(this.prepareAnswer);
    const parts = parseAssetId(data.asset);
    const amount = data.amount === 'max' ? FAKE_MAX : data.amount;
    let token: string | null = null;
    if (parts.assetNamespace !== 'slip44') {
      token = parts.assetNamespace === 'erc20' ? parts.assetReference.toLowerCase() : parts.assetReference;
    }
    const transaction = JSON.stringify({ to: this.payInstead ?? data.to, token, amount });
    return Promise.resolve({ status: 'ready', amount, fee: '21', maxFee: '42', transaction });
  }

  readonly moves: PrepareVenueMoveData[] = [];

  /** A call to a venue's program: the "transaction" says what it does there. */
  prepareVenueMove(data: PrepareVenueMoveData): Promise<PrepareTransferResult> {
    this.moves.push(data);
    if (this.prepareAnswer === 'down') return Promise.reject(new TransfersUnavailableError());
    if (this.prepareAnswer) return Promise.resolve(this.prepareAnswer);
    const { move, venue, account } = data;
    const amount = move.kind === 'trading-key' ? '0' : move.amount;
    const to = move.kind === 'trading-key' ? `${account} ${move.address ?? 'nobody'}` : venue;
    const transaction = JSON.stringify({ to, token: null, amount });
    return Promise.resolve({ status: 'ready', amount, fee: '21', maxFee: '42', transaction });
  }

  broadcast(data: BroadcastTransferData): Promise<BroadcastTransferResult | undefined> {
    this.broadcasts.push(data);
    if (this.broadcastAnswer === 'unknown') return Promise.resolve(undefined);
    return Promise.resolve(this.broadcastAnswer ?? { status: 'sent', hash: 'from-the-node' });
  }

  track(_tenantId: string, operationId: string): Promise<void> {
    this.tracked.push(operationId);
    return Promise.resolve();
  }
}

/**
 * The venues as the API reaches them through the worker, in memory: an account per address, and the
 * signed actions posted. An approved trading key shows up among the account's API wallets, but on
 * Pacifica, which tells them only to the account itself.
 */
/** The market is the venue's: its id starts with the venue's. */
const isOn = (venue: string, { asset }: { readonly asset: string }): boolean => asset.startsWith(`${venue}/`);

export class FakeVenueGateway implements VenueGateway {
  readonly submitted: SubmitVenueActionData[] = [];
  readonly reads: ReadVenueAccountData[] = [];
  /** Withdrawals the worker was asked to follow until they are paid. */
  readonly followed: string[] = [];
  /** What each account holds as margin. */
  marginUsed = '50.5';
  /** Overrides the answer to `submit` (`unknown`: no answer in time). */
  submitAnswer: SubmitVenueActionResult | 'unknown' | undefined;
  /** The type of action the venue refuses; the others go through. */
  refusedType: string | undefined;
  /** The account read is down. */
  down = false;
  readonly #agents = new Map<string, { address: string; validUntil: number | null }>();
  readonly marketReads: ReadVenueMarketsData[] = [];
  /**
   * The markets each venue lists: on Hyperliquid BTC as it describes it and a market without a price,
   * on Pacifica SOL and a stock, which is only closed there.
   */
  listed: VenueMarketResult[] = [
    {
      asset: 'venue:hyperliquid/perp:BTC',
      symbol: 'BTC',
      venueRef: '0',
      kind: 'perp',
      lot: '0.00001',
      price: { kind: 'significant', figures: 5, maxDecimals: 1 },
      minNotional: '10',
      maxLeverage: 40,
      mark: '100000',
    },
    {
      asset: 'venue:hyperliquid/perp:QUIET',
      symbol: 'QUIET',
      venueRef: '7',
      kind: 'perp',
      lot: '1',
      price: { kind: 'significant', figures: 5, maxDecimals: 6 },
      minNotional: '10',
      maxLeverage: 3,
      mark: null,
    },
    {
      asset: 'venue:pacifica/perp:SOL',
      symbol: 'SOL',
      venueRef: 'SOL',
      kind: 'perp',
      lot: '0.01',
      price: { kind: 'tick', tick: '0.01' },
      minNotional: '10',
      maxLeverage: 20,
      mark: '100',
    },
    {
      asset: 'venue:pacifica/perp:NVDA',
      symbol: 'NVDA',
      venueRef: 'NVDA',
      kind: 'perp',
      lot: '0.001',
      price: { kind: 'tick', tick: '0.01' },
      minNotional: '10',
      maxLeverage: 10,
      closeOnly: 'Only coins are traded on Pacifica from here',
      mark: '200',
    },
    {
      asset: 'venue:imperial/perp:ZEC',
      symbol: 'ZEC',
      venueRef: 'ZEC',
      kind: 'perp',
      lot: '0.001',
      price: { kind: 'tick', tick: '0.001' },
      minNotional: '15',
      maxLeverage: 49,
      mark: '800',
    },
    {
      asset: 'venue:arch/perp:BTC',
      symbol: 'BTC',
      venueRef: '0:1000000',
      kind: 'perp',
      lot: '0.000001',
      price: { kind: 'tick', tick: '1' },
      minNotional: '1',
      maxLeverage: 40,
      mark: '50000',
    },
  ];

  markets(data: ReadVenueMarketsData): Promise<ReadVenueMarketsResult> {
    if (this.down)
      return Promise.reject(new VenueUnavailableError('Hyperliquid cannot be reached right now: try again later'));
    this.marketReads.push(data);
    return Promise.resolve({ markets: this.listed.filter((m) => isOn(data.venue, m)) });
  }

  readonly candleReads: ReadVenueCandlesData[] = [];

  candles(data: ReadVenueCandlesData): Promise<ReadVenueCandlesResult> {
    if (this.down)
      return Promise.reject(new VenueUnavailableError('Hyperliquid cannot be reached right now: try again later'));
    this.candleReads.push(data);
    const step = (data.to - data.from) / 2;
    return Promise.resolve({
      candles: [
        { start: data.from, open: '99000', high: '100500', low: '98800', close: '100000' },
        { start: data.from + step, open: '100000', high: '101000', low: '99500', close: '100800' },
      ],
    });
  }

  /** The account's equity and its spot USDC. */
  equity = '250.5';
  spotQuote = '0';
  /** The positions of the account on each venue: a long on Hyperliquid's BTC. */
  positions: ReadVenueAccountResult['positions'] = [
    {
      asset: 'venue:hyperliquid/perp:BTC',
      side: 'long',
      size: '0.002',
      entryPrice: '95000',
      value: '190',
      unrealizedPnl: '-1.5',
      leverage: '3',
      liquidationPrice: '70000',
    },
  ];

  account(data: ReadVenueAccountData): Promise<ReadVenueAccountResult> {
    this.reads.push(data);
    if (this.down)
      return Promise.reject(new VenueUnavailableError('Hyperliquid cannot be reached right now: try again later'));
    const agent = this.#agents.get(data.account);
    return Promise.resolve({
      equity: this.equity,
      withdrawable: '200',
      marginUsed: this.marginUsed,
      spotQuote: this.spotQuote,
      positions: this.positions.filter((p) => isOn(data.venue, p)),
      tradingKeys: data.venue === 'venue:pacifica' ? null : this.#listed(agent),
    });
  }

  #listed(agent: { address: string; validUntil: number | null } | undefined) {
    return agent ? [{ name: 'defigents', ...agent }] : [];
  }

  /** The key a transaction of the wallet named (Imperial), or none. */
  register(transaction: string): void {
    const [account = '', address = ''] = (JSON.parse(transaction) as { to: string }).to.split(' ');
    if (address === 'nobody') this.#agents.delete(account);
    else this.approve(account, address);
  }

  /** The approval of a trading key lands on the account it was signed for. */
  approve(account: string, address: string, validUntil: number | null = null): void {
    this.#agents.set(account, { address, validUntil });
  }

  followWithdrawal(_tenantId: string, operationId: string): Promise<void> {
    this.followed.push(operationId);
    return this.down ? Promise.reject(new Error('no queue')) : Promise.resolve();
  }

  submit(data: SubmitVenueActionData): Promise<SubmitVenueActionResult | undefined> {
    this.submitted.push(data);
    if (this.submitAnswer === 'unknown') return Promise.resolve(undefined);
    if (this.refusedType !== undefined && data.action.type === this.refusedType) {
      return Promise.resolve({ status: 'refused', message: 'the venue refused this step' });
    }
    return Promise.resolve(this.submitAnswer ?? { status: 'accepted' });
  }
}

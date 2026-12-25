import {
  VenueRefusedError,
  type AssetId,
  type VenueAccountOverview,
  type VenueAccounts,
  type VenueAdapter,
  type VenueCandles,
} from '@defigents/core';
import {
  readVenueAccountData,
  readVenueCandlesData,
  readVenueMarketsData,
  submitVenueActionData,
  type ReadVenueAccountResult,
  type ReadVenueCandlesResult,
  type ReadVenueMarketsResult,
  type SubmitVenueActionResult,
} from '@defigents/jobs';

/**
 * Accounts of managed wallets on venues (Agents 3-5), on the worker's side: it reads the account and
 * posts what the signer signed for it (a trading key's approval, a withdrawal). It never signs.
 */

function accountsFor(accounts: readonly VenueAccounts[], venue: string, network: string): VenueAccounts {
  const found = accounts.find((a) => a.venue === venue && a.network === network);
  if (!found) throw new Error(`no account adapter for ${venue} on ${network}`);
  return found;
}

/** A refusal is the answer; an outage fails the job (the API then cannot say whether it went out). */
export async function submitVenueAction(
  accounts: readonly VenueAccounts[],
  data: unknown,
): Promise<SubmitVenueActionResult> {
  const { venue, network, ...signed } = submitVenueActionData.parse(data);
  try {
    await accountsFor(accounts, venue, network).submitAccountAction(signed);
    return { status: 'accepted' };
  } catch (error) {
    if (error instanceof VenueRefusedError) return { status: 'refused', message: error.message.slice(0, 300) };
    throw error;
  }
}

function keysResult(keys: VenueAccountOverview['tradingKeys']): ReadVenueAccountResult['tradingKeys'] {
  return keys?.map((k) => ({ name: k.name, address: k.address, validUntil: k.validUntil?.getTime() ?? null })) ?? null;
}

export async function readVenueAccount(
  accounts: readonly VenueAccounts[],
  data: unknown,
): Promise<ReadVenueAccountResult> {
  const request = readVenueAccountData.parse(data);
  const overview = await accountsFor(accounts, request.venue, request.network).overview(request.account);
  return {
    equity: overview.equity,
    withdrawable: overview.withdrawable,
    marginUsed: overview.marginUsed,
    spotQuote: overview.spotQuote,
    positions: overview.positions.map((p) => ({
      asset: p.market,
      side: p.side,
      size: p.size,
      entryPrice: p.entryPrice,
      value: p.value,
      unrealizedPnl: p.unrealizedPnl,
      leverage: p.leverage === null ? null : String(p.leverage),
      liquidationPrice: p.liquidationPrice,
    })),
    tradingKeys: keysResult(overview.tradingKeys),
  };
}

/** A venue's markets with their marks, read now (Agents 3-6b): the API prices a manual order with them. */
export async function readVenueMarkets(
  venues: readonly Pick<VenueAdapter, 'venue' | 'network' | 'instruments' | 'marks'>[],
  data: unknown,
): Promise<ReadVenueMarketsResult> {
  const request = readVenueMarketsData.parse(data);
  const venue = venues.find((v) => v.venue === request.venue && v.network === request.network);
  if (!venue) throw new Error(`no venue adapter for ${request.venue} on ${request.network}`);
  const [instruments, marks] = await Promise.all([venue.instruments(), venue.marks()]);
  const byMarket = new Map(marks.map((m) => [m.market, m.price]));
  return {
    markets: instruments.map((i) => ({
      asset: i.market,
      symbol: i.symbol,
      venueRef: i.venueRef,
      kind: i.kind,
      lot: i.lot,
      price: i.price,
      minNotional: i.minNotional,
      maxLeverage: i.maxLeverage,
      ...(i.closeOnly === undefined ? {} : { closeOnly: i.closeOnly }),
      mark: byMarket.get(i.market) ?? null,
    })),
  };
}

/** A market's candles (Agents 3-10c): the chart of the trade ticket. */
export async function readVenueCandles(
  sources: readonly VenueCandles[],
  data: unknown,
): Promise<ReadVenueCandlesResult> {
  const request = readVenueCandlesData.parse(data);
  const source = sources.find((s) => s.venue === request.venue && s.network === request.network);
  if (!source) throw new Error(`no candles for ${request.venue} on ${request.network}`);
  const candles = await source.candles({
    market: request.market as AssetId,
    interval: request.interval,
    from: new Date(request.from),
    to: new Date(request.to),
  });
  return {
    candles: candles.map((c) => ({
      start: c.start.getTime(),
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    })),
  };
}

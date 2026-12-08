import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { scopeNamer, type Liquidation } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type SocketLike } from '@defigents/providers';
import { parsePreciseJson, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BinanceLiquidations,
  binanceLiquidations,
  BybitLiquidations,
  bybitLiquidations,
  okxContracts,
  OkxLiquidations,
  okxLiquidations,
} from './liquidations.ts';

const fixtures = resolve(import.meta.dirname, '../fixtures');
const messages = JSON.parse(readFileSync(resolve(fixtures, 'liquidation-messages.json'), 'utf8')) as Record<
  'binance' | 'bybit' | 'okx',
  string[]
>;
const exchanges = (file: string): RecordedExchange[] =>
  (parsePreciseJson(readFileSync(resolve(fixtures, `${file}.json`), 'utf8')) as { exchanges: RecordedExchange[] })
    .exchanges;
const http = (file: string): HttpClient =>
  new HttpClient(new ProviderGate(file, DEFAULT_GATE_POLICY), { fetch: replayFetch(exchanges(file)) });

const scope = { coins: ['BTC', 'ETH', 'HYPE', 'kPEPE'] };
const name = scopeNamer(scope);
const brief = (ls: readonly Liquidation[]) => ls.map((l) => [l.venue, l.coin, l.side, l.usd]);

describe('liquidation messages', () => {
  it('reads Binance forced orders: a forced sale closes a long, in USD at the average price', () => {
    // The perpetuals paid in USDT only: 1000PEPEUSDC is left out, as from open interest.
    expect(brief(messages.binance.flatMap((m) => binanceLiquidations(m, name)))).toEqual([
      ['binance', 'BTC', 'long', '139.68'],
      ['binance', 'BTC', 'long', '186.06'],
      ['binance', 'BTC', 'short', '39297.75'],
      ['binance', 'kPEPE', 'long', '13.94'],
      ['binance', 'HYPE', 'long', '6.19'],
    ]);
    expect(binanceLiquidations(messages.binance[0] ?? '', scopeNamer({ coins: ['ETH'] }))).toEqual([]);
    expect(binanceLiquidations('not json', name)).toEqual([]);
  });

  it('reads Bybit liquidations: "Buy" is a long closed; answers to subscriptions and pings are not', () => {
    const all = messages.bybit.flatMap((m) => bybitLiquidations(m, name));
    expect(brief(all)).toEqual([
      ['bybit', 'HYPE', 'long', '97.85'],
      ['bybit', 'HYPE', 'long', '112.32'],
      ['bybit', 'HYPE', 'long', '25.12'],
      ['bybit', 'ETH', 'short', '72.2'],
      ['bybit', 'ETH', 'short', '260.03'],
    ]);
    expect(all[0]?.atMs).toBe(1796604351962);
  });

  it('reads OKX liquidations in contracts, sized from its list of swaps', async () => {
    const contracts = await okxContracts(http('okx-instruments'));
    // The swaps paid in USDT only, as their open interest: not those paid in the coin or in USDC.
    expect(contracts.get('BTC-USDT-SWAP')).toEqual({ base: 'BTC', size: '0.01' });
    expect(contracts.has('BTC-USD-SWAP')).toBe(false);
    expect(contracts.has('BTC-USDC-SWAP')).toBe(false);
    const all = messages.okx.flatMap((m) => okxLiquidations(m, name, contracts));
    expect(brief(all)).toEqual([
      // 0.22 contracts of 0.01 BTC at 44766.2.
      ['okx', 'BTC', 'long', '98.49'],
      ['okx', 'BTC', 'long', '532.55'],
      ['okx', 'BTC', 'long', '88.54'],
      ['okx', 'BTC', 'short', '7363'],
      ['okx', 'kPEPE', 'short', '16.06'],
      ['okx', 'HYPE', 'short', '304.27'],
    ]);
    // A swap missing from the list is left out.
    expect(okxLiquidations(messages.okx[1] ?? '', name, new Map())).toEqual([]);
  });
});

type Listener = (event: { data: unknown }) => void;
class FakeSocket implements SocketLike {
  readonly sent: string[] = [];
  readonly #listeners = new Map<string, Listener[]>();
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.emit('close');
  }
  addEventListener(type: string, listener: Listener): void {
    this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
  }
  emit(type: string, data?: unknown): void {
    for (const listener of this.#listeners.get(type) ?? []) listener({ data });
  }
}

describe('liquidation streams', () => {
  let sockets: FakeSocket[];
  const connect = (): FakeSocket => {
    const socket = new FakeSocket();
    sockets.push(socket);
    return socket;
  };
  const listen = (stream: { listen: BinanceLiquidations['listen'] }) => {
    const got: Liquidation[] = [];
    const stop = stream.listen({ liquidations: (batch) => got.push(...batch), scope: () => scope });
    return { got, stop };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    sockets = [];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('Binance: one stream of every coin, nothing to subscribe', () => {
    const { got, stop } = listen(new BinanceLiquidations({ connect }));
    sockets[0]?.emit('open');
    for (const m of messages.binance) sockets[0]?.emit('message', m);
    expect(sockets[0]?.sent).toEqual([]);
    expect(got).toHaveLength(5);
    stop();
  });

  it('Bybit: subscribes to the coins read that it lists, ten at a time', async () => {
    const { got, stop } = listen(new BybitLiquidations({ http: http('bybit-open-interest'), connect }));
    sockets[0]?.emit('open');
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets[0]?.sent.map((s) => JSON.parse(s) as unknown)).toEqual([
      {
        op: 'subscribe',
        args: [
          'allLiquidation.1000PEPEUSDT',
          'allLiquidation.BTCUSDT',
          'allLiquidation.ETHUSDT',
          'allLiquidation.HYPEUSDT',
        ],
      },
    ]);
    for (const m of messages.bybit) sockets[0]?.emit('message', m);
    expect(got).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sockets[0]?.sent.at(-1)).toBe('{"op":"ping"}');
    stop();
  });

  it('OKX: reads the sizes of the swaps, then subscribes to the channel of every swap', async () => {
    const { got, stop } = listen(new OkxLiquidations({ http: http('okx-instruments'), connect }));
    sockets[0]?.emit('open');
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets[0]?.sent).toEqual([
      '{"op":"subscribe","args":[{"channel":"liquidation-orders","instType":"SWAP"}]}',
    ]);
    for (const m of messages.okx) sockets[0]?.emit('message', m);
    expect(got).toHaveLength(6);
    stop();
  });
});

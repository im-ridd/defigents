import { DEFAULT_GATE_POLICY, HttpClient, ProviderError, ProviderGate, type FetchFn } from '@defigents/providers';
import { ManualClock, replayFetch } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { HyperliquidApi } from './api.ts';
import { HyperliquidExchange } from './exchange.ts';
import { WeightBudget } from './weight.ts';

const signed = {
  action: { type: 'withdraw3', amount: '25.5' },
  nonce: 1_797_336_000_000,
  signature: { r: `0x${'1'.repeat(64)}`, s: `0x${'2'.repeat(64)}`, v: 27 },
  expiresAfter: null,
};
const TESTNET = 'https://api.hyperliquid-testnet.xyz/exchange';

function exchange(fetch: FetchFn): HyperliquidExchange {
  const gate = new ProviderGate(
    'hyperliquid-exchange',
    { ...DEFAULT_GATE_POLICY, maxAttempts: 1 },
    {
      clock: new ManualClock(),
    },
  );
  return new HyperliquidExchange({ http: new HttpClient(gate, { fetch }), network: 'testnet' });
}

/** What goes on the wire: no `expiresAfter` when the action has none. */
const posted = (action: typeof signed | (Omit<typeof signed, 'expiresAfter'> & { expiresAfter: number })): object => {
  const { expiresAfter, ...rest } = action;
  return expiresAfter === null ? rest : { ...rest, expiresAfter };
};

const answer = (body: unknown, request: object = posted(signed)): FetchFn =>
  replayFetch([{ request: { method: 'POST', url: TESTNET, body: request }, response: { status: 200, body } }]);

describe('HyperliquidExchange', () => {
  it('posts the signed action to the network it was made for and reads the answer', async () => {
    expect(await exchange(answer({ status: 'ok', response: { type: 'default' } })).submit(signed)).toEqual({
      status: 'ok',
      response: { type: 'default' },
    });
    const later = { ...signed, expiresAfter: 1_797_336_060_000 };
    expect(
      await exchange(answer({ status: 'ok', response: { type: 'default' } }, posted(later))).submit(later),
    ).toMatchObject({
      status: 'ok',
    });
  });

  it('tells a refusal from an outage', async () => {
    const refused = await exchange(answer({ status: 'err', response: 'Insufficient balance for withdrawal' })).submit(
      signed,
    );
    expect(refused).toEqual({ status: 'err', message: 'Insufficient balance for withdrawal' });
    await expect(exchange(answer({ unexpected: true })).submit(signed)).rejects.toBeInstanceOf(ProviderError);
    const down: FetchFn = () => Promise.resolve(new Response('', { status: 502 }));
    await expect(exchange(down).submit(signed)).rejects.toBeInstanceOf(ProviderError);
  });

  it('reads the testnet when asked to', async () => {
    const gate = new ProviderGate('hyperliquid', DEFAULT_GATE_POLICY, { clock: new ManualClock() });
    const fetch = replayFetch([
      {
        request: {
          method: 'POST',
          url: 'https://api.hyperliquid-testnet.xyz/info',
          body: { type: 'clearinghouseState', user: '0x6edfb6dd1d1069336bbf6304f51d6f3d8aec6bb5' },
        },
        response: {
          status: 200,
          body: {
            marginSummary: { accountValue: '100.0', totalMarginUsed: '0.0' },
            withdrawable: '100.0',
            assetPositions: [],
          },
        },
      },
    ]);
    const api = new HyperliquidApi({
      info: new HttpClient(gate, { fetch }),
      stats: new HttpClient(gate, { fetch }),
      budget: new WeightBudget(1200, new ManualClock()),
      network: 'testnet',
    });
    expect(await api.clearinghouse('0x6edfb6dd1d1069336bbf6304f51d6f3d8aec6bb5')).toMatchObject({
      withdrawable: '100',
    });
  });
});

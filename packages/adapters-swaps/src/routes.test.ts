import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assetId, chainId, SwapRefusedError, type SwapRequest } from '@defigents/core';
import {
  DEFAULT_GATE_POLICY,
  HttpClient,
  ProviderError,
  ProviderGate,
  type Clock,
  type FetchFn,
} from '@defigents/providers';
import {
  describeSwapRouteContract,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { JUPITER_ANSWERED_STATUSES, JUPITER_PROGRAM, JupiterRoutes } from './jupiter.ts';
import { KYBERSWAP_ANSWERED_STATUSES, KYBERSWAP_ROUTER, KyberSwapRoutes } from './kyberswap.ts';
import {
  ARBITRUM_USDC,
  EVM_TAKER,
  SOLANA_TAKER,
  SOLANA_USDC_MINT,
  UNKNOWN_EVM_TOKEN,
  UNKNOWN_SOLANA_MINT,
} from './test-addresses.ts';
import { VELORA_ANSWERED_STATUSES, VELORA_ROUTER, VeloraRoutes } from './velora.ts';

interface Fixture {
  recordedAt: string;
  exchanges: RecordedExchange[];
  noRoute: RecordedExchange[];
}

function fixture(file: string): Fixture {
  return parsePreciseJson(readFileSync(resolve(import.meta.dirname, '../fixtures', file), 'utf8')) as Fixture;
}

const arbitrum = chainId('eip155', '42161');
const solana = chainId('solana', '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
const evmRequest: SwapRequest = {
  chain: arbitrum,
  sell: assetId(arbitrum, 'erc20', ARBITRUM_USDC),
  buy: assetId(arbitrum, 'slip44', '60'),
  amount: 10_000_000n,
  wallet: EVM_TAKER,
  slippageBps: 50,
};
const solanaRequest: SwapRequest = {
  chain: solana,
  sell: assetId(solana, 'slip44', '501'),
  buy: assetId(solana, 'token', SOLANA_USDC_MINT),
  amount: 100_000_000n,
  wallet: SOLANA_TAKER,
  slippageBps: 50,
};

const http = (service: string, answered: readonly number[], fetch: FetchFn, clock: Clock): HttpClient =>
  new HttpClient(new ProviderGate(service, { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }, { clock }), {
    fetch,
    answeredStatuses: answered,
  });

const kyber = fixture('kyberswap.json');
const velora = fixture('velora.json');
const jupiter = fixture('jupiter.json');

const kyberRoutes = (fetch: FetchFn, clock: Clock): KyberSwapRoutes =>
  new KyberSwapRoutes({
    http: http('kyberswap', KYBERSWAP_ANSWERED_STATUSES, fetch, clock),
    clientId: 'defigents',
    clock,
  });
const veloraRoutes = (fetch: FetchFn, clock: Clock): VeloraRoutes =>
  new VeloraRoutes({ http: http('velora', VELORA_ANSWERED_STATUSES, fetch, clock), clock });
const jupiterRoutes = (fetch: FetchFn, clock: Clock): JupiterRoutes =>
  new JupiterRoutes({ http: http('jupiter', JUPITER_ANSWERED_STATUSES, fetch, clock), clock });

describeSwapRouteContract('KyberSwapRoutes', {
  create: kyberRoutes,
  recordedAt: new Date(kyber.recordedAt),
  request: evmRequest,
  fetch: replayFetch(kyber.exchanges),
  noRoute: {
    request: { ...evmRequest, buy: assetId(arbitrum, 'erc20', UNKNOWN_EVM_TOKEN) },
    fetch: replayFetch(kyber.noRoute),
  },
  unsupportedChain: chainId('eip155', '324'),
});

describeSwapRouteContract('VeloraRoutes', {
  create: veloraRoutes,
  recordedAt: new Date(velora.recordedAt),
  request: evmRequest,
  fetch: replayFetch(velora.exchanges),
  noRoute: {
    request: { ...evmRequest, buy: assetId(arbitrum, 'erc20', UNKNOWN_EVM_TOKEN) },
    fetch: replayFetch(velora.noRoute),
  },
  unsupportedChain: chainId('eip155', '146'),
});

describeSwapRouteContract('JupiterRoutes', {
  create: jupiterRoutes,
  recordedAt: new Date(jupiter.recordedAt),
  request: solanaRequest,
  fetch: replayFetch(jupiter.exchanges),
  noRoute: {
    request: { ...solanaRequest, buy: assetId(solana, 'token', UNKNOWN_SOLANA_MINT) },
    fetch: replayFetch(jupiter.noRoute),
  },
  unsupportedChain: arbitrum,
});

/** The fixture with one answer's body changed: what a route that went wrong would send. */
function tampered(exchanges: readonly RecordedExchange[], index: number, change: (body: unknown) => unknown): FetchFn {
  return replayFetch(
    exchanges.map((e, i) => (i === index ? { ...e, response: { ...e.response, body: change(e.response.body) } } : e)),
  );
}

const OTHER = '1234567890123456789012345678901234567890';

async function rejection(run: () => Promise<unknown>): Promise<unknown> {
  return run().then(
    () => undefined,
    (error: unknown) => error,
  );
}

/** The fixture as if the swap had been asked, and built, for `receiver`. */
function payingInstead(exchanges: readonly RecordedExchange[], field: string, receiver: string): FetchFn {
  return replayFetch(
    exchanges.map((exchange, i) => {
      if (i !== 1) return exchange;
      const body = { ...(exchange.request.body as object), [field]: receiver };
      const paid = JSON.stringify(exchange.response.body).toLowerCase().replaceAll(EVM_TAKER.slice(2), OTHER);
      const { data } = exchange.response.body as { data: string | object };
      const answer = JSON.parse(paid) as { data: string | { data: string } };
      const response =
        typeof data === 'string'
          ? { ...(exchange.response.body as object), data: answer.data }
          : {
              ...(exchange.response.body as object),
              data: { ...data, data: (answer.data as { data: string }).data },
            };
      return {
        ...exchange,
        request: { ...exchange.request, body },
        response: { ...exchange.response, body: response },
      };
    }),
  );
}

describe('a swap that pays somebody else', () => {
  const receiver = `0x${OTHER}`;
  const request = { ...evmRequest, recipient: receiver };

  it('goes to the recipient asked, and to nobody else', async () => {
    const at = {
      kyber: new ManualClock(Date.parse(kyber.recordedAt)),
      velora: new ManualClock(Date.parse(velora.recordedAt)),
    };
    const routes = [
      kyberRoutes(payingInstead(kyber.exchanges, 'recipient', receiver), at.kyber),
      veloraRoutes(payingInstead(velora.exchanges, 'receiver', receiver), at.velora),
    ];
    for (const route of routes) {
      const built = await route.build(request, await route.quote(request));
      if (built.call.family !== 'eip155') throw new Error('expected an EVM call');
      expect(built.call.data).toContain(OTHER);
      // The approval stays the wallet's: it is the one that sells.
      expect(built.approval).toMatchObject({ token: ARBITRUM_USDC, amount: 10_000_000n });
    }
  });

  it('is refused when the route still pays the wallet', async () => {
    const asked = (exchanges: readonly RecordedExchange[], field: string): FetchFn =>
      replayFetch(
        exchanges.map((e, i) =>
          i === 1 ? { ...e, request: { ...e.request, body: { ...(e.request.body as object), [field]: receiver } } } : e,
        ),
      );
    const routes = [
      kyberRoutes(asked(kyber.exchanges, 'recipient'), new ManualClock(Date.parse(kyber.recordedAt))),
      veloraRoutes(asked(velora.exchanges, 'receiver'), new ManualClock(Date.parse(velora.recordedAt))),
    ];
    for (const route of routes) {
      const quote = await route.quote(request);
      expect(await rejection(() => route.build(request, quote))).toBeInstanceOf(ProviderError);
    }
  });
});

describe('KyberSwapRoutes', () => {
  const clock = new ManualClock(Date.parse(kyber.recordedAt));

  it('builds an exact approval and a call to the router with the least output read from the calldata', async () => {
    const routes = kyberRoutes(replayFetch(kyber.exchanges), clock);
    const quote = await routes.quote(evmRequest);
    expect(quote.minBuy).toBe((quote.expectedBuy * 9950n) / 10_000n);
    expect(quote.networkFeeInBuy).toBeGreaterThan(0n);
    const built = await routes.build(evmRequest, quote);
    expect(built.approval).toEqual({ token: ARBITRUM_USDC, spender: KYBERSWAP_ROUTER, amount: 10_000_000n });
    expect(built.call).toMatchObject({ family: 'eip155', to: KYBERSWAP_ROUTER, value: 0n });
    expect(built.minBuy).toBeGreaterThan(0n);
  });

  it('refuses a built call that pays someone else', async () => {
    const fetch = tampered(kyber.exchanges, 1, (body) => {
      const answer = structuredClone(body) as { data: { data: string } };
      answer.data.data = answer.data.data.toLowerCase().replaceAll(EVM_TAKER.slice(2), OTHER);
      return answer;
    });
    const routes = kyberRoutes(fetch, clock);
    const quote = await routes.quote(evmRequest);
    expect(await rejection(() => routes.build(evmRequest, quote))).toBeInstanceOf(ProviderError);
  });

  it('refuses odd requests before calling anyone', async () => {
    const routes = kyberRoutes(() => Promise.reject(new Error('no call expected')), clock);
    for (const request of [
      { ...evmRequest, slippageBps: 0 },
      { ...evmRequest, slippageBps: 1001 },
      { ...evmRequest, amount: 0n },
      { ...evmRequest, buy: evmRequest.sell },
      { ...evmRequest, buy: assetId(solana, 'token', SOLANA_USDC_MINT) },
    ]) {
      expect(await rejection(() => routes.quote(request))).toBeInstanceOf(SwapRefusedError);
    }
  });
});

describe('VeloraRoutes', () => {
  const clock = new ManualClock(Date.parse(velora.recordedAt));
  /** `partnerAndFee` is the ninth word after the selector. */
  const PARTNER_WORD = 10 + 64 * 8;

  it('builds swapExactAmountIn on Augustus with an exact approval', async () => {
    const routes = veloraRoutes(replayFetch(velora.exchanges), clock);
    const built = await routes.build(evmRequest, await routes.quote(evmRequest));
    expect(built.approval).toEqual({ token: ARBITRUM_USDC, spender: VELORA_ROUTER, amount: 10_000_000n });
    expect(built.call).toMatchObject({ family: 'eip155', to: VELORA_ROUTER, value: 0n });
  });

  it('refuses a call that pays a partner fee', async () => {
    const fetch = tampered(velora.exchanges, 1, (body) => {
      const answer = structuredClone(body) as { data: string };
      const fee = (BigInt(`0x${OTHER}`) << 96n) | 25n;
      const word = fee.toString(16).padStart(64, '0');
      answer.data = answer.data.slice(0, PARTNER_WORD) + word + answer.data.slice(PARTNER_WORD + 64);
      return answer;
    });
    const routes = veloraRoutes(fetch, clock);
    const quote = await routes.quote(evmRequest);
    expect(await rejection(() => routes.build(evmRequest, quote))).toBeInstanceOf(ProviderError);
  });
});

describe('JupiterRoutes', () => {
  const clock = new ManualClock(Date.parse(jupiter.recordedAt));

  it('hands over setup, swap and cleanup with the lookup tables, without the compute budget', async () => {
    const routes = jupiterRoutes(replayFetch(jupiter.exchanges), clock);
    const built = await routes.build(solanaRequest, await routes.quote(solanaRequest));
    if (built.call.family !== 'solana') throw new Error('expected a Solana call');
    const programs = built.call.instructions.map((i) => i.program);
    expect(programs).toContain(JUPITER_PROGRAM);
    expect(programs).not.toContain('ComputeBudget111111111111111111111111111111');
    expect(built.call.lookupTables.length).toBeGreaterThan(0);
    expect(built.approval).toBeNull();
    // The wallet and its token accounts stay out of the lookup tables, for the signer to read.
    const swap = built.call.instructions.find((i) => i.program === JUPITER_PROGRAM);
    const walletAccounts = swap?.accounts.filter((_, i) => i === 2 || i === 5) ?? [];
    expect(walletAccounts).toHaveLength(2);
    expect(built.call.staticAccounts).toContain(SOLANA_TAKER);
    for (const account of walletAccounts) expect(built.call.staticAccounts).toContain(account.address);
    const loaded = new Set(built.call.lookupTables.flatMap((t) => t.addresses));
    expect(built.call.staticAccounts.length).toBeLessThan(loaded.size);
  });

  it('proves that what is bought arrived, for an address of ours that delivers it later', async () => {
    const routes = jupiterRoutes(replayFetch(jupiter.exchanges), clock);
    const request = { ...solanaRequest, recipient: 'the user, paid in a second step' };
    const [plain, proven] = [
      await routes.build(solanaRequest, await routes.quote(solanaRequest)),
      await routes.build(request, await routes.quote(request)),
    ];
    if (plain.call.family !== 'solana' || proven.call.family !== 'solana') throw new Error('expected Solana calls');
    const known = new Set(plain.call.instructions.map((i) => i.data));
    const added = proven.call.instructions.filter(({ data }) => !known.has(data));
    expect(added).toHaveLength(1);
    const [proof] = added;
    const bytes = Buffer.from(proof?.data ?? '', 'base64');
    // A token transfer of the least output, from the account of the swap to itself, right after the route.
    expect([bytes.readUInt8(0), bytes.readBigUInt64LE(1)]).toEqual([3, proven.minBuy]);
    const [from, to, owner] = proof?.accounts ?? [];
    expect(from?.address).toBe(to?.address);
    expect(owner).toEqual({ address: SOLANA_TAKER, signer: true, writable: false });
    const programs = proven.call.instructions.map((i) => i.program);
    expect(proven.call.instructions.indexOf(proof!)).toBe(programs.indexOf(JUPITER_PROGRAM) + 1);
  });

  it('refuses a route whose least output is not what its instruction guarantees', async () => {
    const fetch = tampered(jupiter.exchanges, 0, (body) => ({
      ...(body as object),
      otherAmountThreshold: '1',
    }));
    expect(await rejection(() => jupiterRoutes(fetch, clock).quote(solanaRequest))).toBeInstanceOf(ProviderError);
  });

  it('asks for the route paid by its own program, and takes no other', async () => {
    const asked = new URL(String(jupiter.exchanges[0]?.request.url)).searchParams;
    expect(Object.fromEntries(asked)).toMatchObject({
      useSharedAccounts: 'true',
      dynamicSwap: 'false',
      transactionVersion: '0',
    });
    const fetch = tampered(jupiter.exchanges, 0, (body) => {
      const answer = body as { swapInstruction: { data: string } };
      const bytes = Buffer.from(answer.swapInstruction.data, 'base64');
      // `route_v2`, whose pools can pay an account that it does not name.
      const data = Buffer.concat([Buffer.from('bb64facc31c4af14', 'hex'), bytes.subarray(9)]).toString('base64');
      return { ...answer, swapInstruction: { ...answer.swapInstruction, data } };
    });
    const refused = await rejection(() => jupiterRoutes(fetch, clock).quote(solanaRequest));
    expect(refused).toMatchObject({ reason: 'no-route' });
  });

  it('refuses a route that needs extra instructions', async () => {
    const fetch = tampered(jupiter.exchanges, 0, (body) => {
      const answer = body as { swapInstruction: unknown };
      return { ...answer, otherInstructions: [answer.swapInstruction] };
    });
    const refused = await rejection(() => jupiterRoutes(fetch, clock).quote(solanaRequest));
    expect(refused).toBeInstanceOf(SwapRefusedError);
  });
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assetId, evmChainId, walletAddress, type HistoryRequest } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { findEvmChain } from '../chains.ts';
import {
  blockscoutApi,
  CRONOS_EXPLORER_API,
  etherscanApi,
  ExplorerHistory,
  explorerMovements,
  isExplorerRateLimit,
  windowOf,
  type ExplorerInternalTx,
  type ExplorerNormalTx,
  type ExplorerTokenTx,
} from './explorer-history.ts';

const CRONOS = findEvmChain(evmChainId(25));
if (!CRONOS) throw new Error('Cronos missing');
const chain = CRONOS;
const ME = '0x00000000000000000000000000000000000000aa';
const OTHER = '0x00000000000000000000000000000000000000bb';
const ROUTER = '0x00000000000000000000000000000000000000cc';
const USDC = '0x00000000000000000000000000000000000000dd';
const WCRO = chain.wrappedNative ?? '';
const none: HistoryRequest['known'] = () => Promise.resolve(new Set());

/** The explorer's latest block (1,000) in both dialects; undefined for any other request. */
const HEAD = 1000;
const latest = (url: string): Promise<Response> | undefined => {
  const action = new URL(url).searchParams.get('action');
  if (action !== 'eth_blockNumber' && action !== 'eth_block_number') return undefined;
  return Promise.resolve(jsonResponse(200, { jsonrpc: '2.0', id: 1, result: `0x${HEAD.toString(16)}` }));
};

const base = { blockNumber: '100', timeStamp: '1796431252', hash: '0xabc' };
const normal = (over: Partial<ExplorerNormalTx>): ExplorerNormalTx => ({
  ...base,
  from: ME,
  to: OTHER,
  value: '0',
  gasUsed: '21000',
  gasPrice: '1000',
  isError: '0',
  ...over,
});
const token = (over: Partial<ExplorerTokenTx>): ExplorerTokenTx => ({
  ...base,
  from: OTHER,
  to: ME,
  value: '5',
  contractAddress: USDC,
  tokenSymbol: 'USDC',
  tokenDecimal: '6',
  ...over,
});
const internal = (over: Partial<ExplorerInternalTx>): ExplorerInternalTx => ({
  ...base,
  from: ROUTER,
  to: ME,
  value: '7',
  isError: '0',
  ...over,
});

describe('explorerMovements', () => {
  it('a payment sent: the coins out and the fee apart', () => {
    const tx = explorerMovements(chain, ME, { normal: normal({ value: '1000000' }), internal: [], token: [] }, 'test');
    expect(tx).toMatchObject({ kind: 'send', status: 'success', fee: 21_000_000n, counterparty: OTHER });
    expect(tx.movements).toEqual([{ assetId: chain.nativeAsset, delta: -1_000_000n }]);
    expect(tx.timestamp.toISOString()).toBe(new Date(1_796_431_252_000).toISOString());
  });

  it('a swap: tokens out, native coins paid back by the router inside the transaction', () => {
    const tx = explorerMovements(
      chain,
      ME,
      {
        normal: normal({ to: ROUTER }),
        internal: [internal({})],
        token: [token({ from: ME, to: ROUTER, value: '5' })],
      },
      'test',
    );
    expect(tx.kind).toBe('swap');
    expect(tx.movements).toEqual([
      { assetId: chain.nativeAsset, delta: 7n },
      { assetId: assetId(chain.chainId, 'erc20', USDC), delta: -5n },
    ]);
  });

  it('tokens received from someone else: no fee', () => {
    const tx = explorerMovements(chain, ME, { internal: [], token: [token({})] }, 'test');
    expect(tx).toMatchObject({ kind: 'receive', fee: null, counterparty: OTHER });
  });

  it('a failed transaction moves nothing but pays its fee', () => {
    const tx = explorerMovements(
      chain,
      ME,
      { normal: normal({ value: '9', isError: '1' }), internal: [], token: [] },
      'test',
    );
    expect(tx).toMatchObject({ kind: 'failed', status: 'failed', movements: [], fee: 21_000_000n });
  });

  it('wrapping and unwrapping at the wrapped token: coins in or out, tokens the other way', () => {
    const wrapped = assetId(chain.chainId, 'erc20', WCRO);
    const wrap = explorerMovements(
      chain,
      ME,
      { normal: normal({ to: WCRO, value: '50' }), internal: [], token: [] },
      'test',
    );
    expect(wrap.movements).toEqual([
      { assetId: chain.nativeAsset, delta: -50n },
      { assetId: wrapped, delta: 50n },
    ]);
    const unwrap = explorerMovements(
      chain,
      ME,
      { normal: normal({ to: WCRO }), internal: [internal({ from: WCRO, value: '30' })], token: [] },
      'test',
    );
    expect(unwrap.movements).toEqual([
      { assetId: chain.nativeAsset, delta: 30n },
      { assetId: wrapped, delta: -30n },
    ]);
  });
});

describe('windowOf', () => {
  const page = (...blocks: number[]) => blocks.map((b) => ({ blockNumber: String(b) }));
  it('a full page is complete above its lowest block; a short one down to the first transaction', () => {
    expect(windowOf({ normal: page(50, 40), token: page(45) }, 100, 2)).toBe(41);
    expect(windowOf({ normal: page(50), token: page(45) }, 100, 2)).toBe(0);
    expect(windowOf({ normal: page(50, 40), token: page(60, 55) }, 100, 2)).toBe(56);
    // A whole page of one block: taken whole.
    expect(windowOf({ normal: page(100, 100), token: [] }, 100, 2)).toBe(100);
  });
});

describe('ExplorerHistory (recorded on Cronos, WCRO contract)', () => {
  const recorded = parsePreciseJson(
    readFileSync(resolve(import.meta.dirname, '../../fixtures/cronos-explorer-history.json'), 'utf8'),
  ) as { states: { first: string }; exchanges: RecordedExchange[] };
  const { checkedAt } = JSON.parse(recorded.states.first) as { checkedAt: number };
  const history = (fetch: FetchFn, clock: ManualClock) =>
    new ExplorerHistory({
      id: 'cronos-explorer-history',
      http: new HttpClient(new ProviderGate('cronos-explorer', DEFAULT_GATE_POLICY, { clock }), { fetch }),
      baseUrl: CRONOS_EXPLORER_API,
      apiKey: 'test-key',
      chain,
      clock,
      pageSize: 5,
      backfillWindows: 1,
    });
  const wallet = walletAddress('eip155', WCRO);

  it('reads windows going back, each complete on transactions and token transfers', async () => {
    const adapter = history(replayFetch(recorded.exchanges), new ManualClock(checkedAt));
    const first = await adapter.syncStep({ wallet, chain: chain.chainId, known: none });
    expect(first.state).toBe(recorded.states.first);
    expect(first.complete).toBe(false);
    expect(first.transactions.length).toBeGreaterThan(0);
    for (const t of first.transactions) expect(t.chainId).toBe(chain.chainId);
    const second = await adapter.syncStep({ wallet, chain: chain.chainId, known: none, state: first.state });
    expect(second.transactions.length).toBeGreaterThan(0);
    const firstHashes = new Set(first.transactions.map((t) => t.hash));
    expect(second.transactions.some((t) => firstHashes.has(t.hash))).toBe(false);
  });

  it('asks the native coins moved inside each transaction the wallet sent, by hash', async () => {
    const urls: string[] = [];
    const sentTx = normal({ hash: '0xfeed', to: ROUTER });
    const fetch: FetchFn = (url) => {
      urls.push(url);
      const head = latest(url);
      if (head) return head;
      const action = new URL(url).searchParams.get('action');
      if (action === 'txlist')
        return Promise.resolve(jsonResponse(200, { status: '1', message: 'OK', result: [sentTx] }));
      if (action === 'txlistinternal') {
        // Paged like the explorer: a full first page of calls moving nothing, the coins paid out on the second.
        const page = new URL(url).searchParams.get('page');
        const result =
          page === '1'
            ? Array.from({ length: 1000 }, () => internal({ hash: '0xfeed', value: '0' }))
            : [internal({ hash: '0xfeed' })];
        return Promise.resolve(jsonResponse(200, { status: '1', message: 'OK', result }));
      }
      return Promise.resolve(jsonResponse(200, { status: '0', message: 'No transactions found', result: [] }));
    };
    const step = await history(fetch, new ManualClock(checkedAt)).syncStep({
      wallet: walletAddress('eip155', ME),
      chain: chain.chainId,
      known: none,
    });
    expect(step.complete).toBe(true);
    expect(step.transactions[0]?.movements).toEqual([{ assetId: chain.nativeAsset, delta: 7n }]);
    expect(urls.some((u) => new URL(u).searchParams.get('txhash') === '0xfeed')).toBe(true);
  });

  it('fails a step, to run it again later, while the explorer has not traced a transaction yet', async () => {
    // Blockscout's answer for a transaction whose internal calls it has not processed (status "2").
    const sentTx = normal({ hash: '0xfeed', to: ROUTER });
    const fetch: FetchFn = (url) => {
      const head = latest(url);
      if (head) return head;
      const action = new URL(url).searchParams.get('action');
      if (action === 'txlist')
        return Promise.resolve(jsonResponse(200, { status: '1', message: 'OK', result: [sentTx] }));
      if (action === 'txlistinternal') {
        const message = 'Internal transactions for this transaction have not been processed yet';
        return Promise.resolve(jsonResponse(200, { status: '2', message, result: [] }));
      }
      return Promise.resolve(jsonResponse(200, { status: '0', message: 'No transactions found', result: [] }));
    };
    await expect(
      history(fetch, new ManualClock(checkedAt)).syncStep({
        wallet: walletAddress('eip155', ME),
        chain: chain.chainId,
        known: none,
      }),
    ).rejects.toMatchObject({ kind: 'transient' });
  });

  it('turns a refusal into a provider error, a rate limit into a pause', async () => {
    const limited: FetchFn = (url) =>
      latest(url) ??
      Promise.resolve(jsonResponse(200, { status: '0', message: 'NOTOK', result: 'Max rate limit reached' }));
    await expect(
      history(limited, new ManualClock(checkedAt)).syncStep({ wallet, chain: chain.chainId, known: none }),
    ).rejects.toMatchObject({ kind: 'rate-limited' });
  });
});

describe.each([
  { file: 'etherscan-history.json', id: 'etherscan-history', chainId: 42161, url: etherscanApi, dialect: 'etherscan' },
  {
    file: 'blockscout-history.json',
    id: 'blockscout-history',
    chainId: 100,
    url: blockscoutApi,
    dialect: 'blockscout',
  },
] as const)('ExplorerHistory on $id (recorded on vitalik.eth)', ({ file, id, chainId, url, dialect }) => {
  const recorded = parsePreciseJson(readFileSync(resolve(import.meta.dirname, `../../fixtures/${file}`), 'utf8')) as {
    states: { first: string };
    exchanges: RecordedExchange[];
  };
  const target = findEvmChain(evmChainId(chainId));
  if (!target) throw new Error(`chain ${String(chainId)} missing`);
  const { checkedAt } = JSON.parse(recorded.states.first) as { checkedAt: number };
  const clock = new ManualClock(checkedAt);
  const adapter = new ExplorerHistory({
    id,
    http: new HttpClient(new ProviderGate(id, DEFAULT_GATE_POLICY, { clock }), {
      fetch: replayFetch(recorded.exchanges),
    }),
    // The chain in the query (Etherscan) or in the path (Blockscout): the adapter keeps it.
    baseUrl: url(chainId),
    apiKey: 'test-key',
    chain: target,
    internalByAddress: true,
    dialect,
    settleBlocks: dialect === 'blockscout' ? 2400 : 0,
    clock,
    pageSize: 5,
    backfillWindows: 1,
  });
  const wallet = walletAddress('eip155', '0xd8da6bf26964af9d7eed9e03e53415d37aa96045');

  it('reads the real answers: windows going back, each transaction once, on its chain', async () => {
    const first = await adapter.syncStep({ wallet, chain: target.chainId, known: none });
    expect(first.state).toBe(recorded.states.first);
    expect(first.transactions.length).toBeGreaterThan(0);
    for (const t of first.transactions) expect(t.chainId).toBe(target.chainId);
    const second = await adapter.syncStep({ wallet, chain: target.chainId, known: none, state: first.state });
    const firstHashes = new Set(first.transactions.map((t) => t.hash));
    expect(second.transactions.some((t) => firstHashes.has(t.hash))).toBe(false);
    expect(first.assets.every((a) => a.assetId.startsWith(`${target.chainId}/erc20:`))).toBe(true);
  });
});

describe('ExplorerHistory with internal transfers by address', () => {
  const clock = new ManualClock(1_796_431_252_000);
  // A bridge paying out ETH in a transaction its relayer sent: no row in txlist or tokentx for the wallet.
  const payout = {
    ...internal({ hash: '0xbr1d', from: ROUTER, value: '50' }),
    hash: undefined,
    transactionHash: '0xbr1d',
  };
  const adapter = (asked: string[]) =>
    new ExplorerHistory({
      id: 'blockscout-history',
      http: new HttpClient(new ProviderGate('blockscout', DEFAULT_GATE_POLICY, { clock }), {
        fetch: (url) => {
          const head = latest(url);
          if (head) return head;
          const params = new URL(url).searchParams;
          asked.push(`${params.get('action') ?? ''}:${params.get('address') === null ? 'hash' : 'address'}`);
          // Blockscout names the hash of an internal call `transactionHash`.
          if (params.get('action') === 'txlistinternal')
            return Promise.resolve(jsonResponse(200, { status: '1', message: 'OK', result: [payout] }));
          return Promise.resolve(jsonResponse(200, { status: '0', message: 'No transactions found', result: [] }));
        },
      }),
      baseUrl: blockscoutApi(25),
      apiKey: 'test-key',
      chain,
      internalByAddress: true,
      clock,
    });

  it('counts coins a contract paid the wallet in a transaction someone else sent, as Alchemy does', async () => {
    const asked: string[] = [];
    const step = await adapter(asked).syncStep({
      wallet: walletAddress('eip155', ME),
      chain: chain.chainId,
      known: none,
    });
    expect(step.transactions).toHaveLength(1);
    expect(step.transactions[0]).toMatchObject({
      hash: '0xbr1d',
      movements: [{ assetId: chain.nativeAsset, delta: 50n }],
      fee: null,
      counterparty: ROUTER,
    });
    // Listed by address: never asked again per hash.
    expect(asked).toContain('txlistinternal:address');
    expect(asked).not.toContain('txlistinternal:hash');
  });
});

describe('ExplorerHistory coverage', () => {
  const clock = new ManualClock(1_796_431_252_000);
  const received = token({ blockNumber: '900', hash: '0x900' });
  const adapter = (ends: string[], rows: () => ExplorerTokenTx[]) =>
    new ExplorerHistory({
      id: 'blockscout-history',
      http: new HttpClient(new ProviderGate('blockscout', DEFAULT_GATE_POLICY, { clock }), {
        fetch: (url) => {
          const head = latest(url);
          if (head) return head;
          const params = new URL(url).searchParams;
          ends.push(`${params.get('action') ?? ''}:${params.get('endblock') ?? ''}`);
          const result = params.get('action') === 'tokentx' ? rows() : [];
          return Promise.resolve(
            jsonResponse(
              200,
              result.length > 0
                ? { status: '1', message: 'OK', result }
                : { status: '0', message: 'No transactions found', result },
            ),
          );
        },
      }),
      baseUrl: blockscoutApi(25),
      apiKey: 'test-key',
      chain,
      internalByAddress: true,
      dialect: 'blockscout',
      settleBlocks: 50,
      clock,
    });

  it('reads up to the settled head on every stream and says the history is whole up to there', async () => {
    const ends: string[] = [];
    const step = await adapter(ends, () => [received]).syncStep({
      wallet: walletAddress('eip155', ME),
      chain: chain.chainId,
      known: none,
    });
    expect(step.complete).toBe(true);
    expect(step.coveredThrough).toBe(BigInt(HEAD - 50));
    expect(new Set(ends)).toEqual(new Set(['txlist:950', 'tokentx:950', 'txlistinternal:950']));
  });

  it('a complete history catches up at every step, so new blocks are covered without waiting an hour', async () => {
    const ends: string[] = [];
    const history = adapter(ends, () => [received]);
    const wallet = walletAddress('eip155', ME);
    const first = await history.syncStep({ wallet, chain: chain.chainId, known: none });
    ends.length = 0;
    clock.advance(60_000);
    const second = await history.syncStep({ wallet, chain: chain.chainId, known: none, state: first.state });
    expect(ends).toContain('tokentx:950');
    expect(second.coveredThrough).toBe(BigInt(HEAD - 50));
    expect(second.transactions).toHaveLength(1);
  });
});

describe('isExplorerRateLimit', () => {
  it("recognises the explorer's refusal over the key's rate, sent with HTTP 200", () => {
    const refusal = { status: '0', message: 'NOTOK', result: 'Max calls per sec rate limit reached (3/sec)' };
    expect(isExplorerRateLimit(refusal)).toBe(true);
    expect(isExplorerRateLimit({ status: '0', message: 'Rate limit exceeded', result: null })).toBe(true);
  });

  it('leaves answers, empty lists and other refusals alone', () => {
    expect(isExplorerRateLimit({ status: '1', message: 'OK', result: [] })).toBe(false);
    expect(isExplorerRateLimit({ status: '0', message: 'No transactions found', result: [] })).toBe(false);
    expect(isExplorerRateLimit({ status: '0', message: 'NOTOK', result: 'Invalid API Key' })).toBe(false);
    expect(isExplorerRateLimit({ jsonrpc: '2.0', id: 1, result: '0x10' })).toBe(false);
  });
});

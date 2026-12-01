import { walletAddress, type HistoryRequest } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import { describe, expect, it } from 'vitest';
import { GrapheneNode } from './accounts.ts';
import { HIVE, STEEM, type GrapheneChain } from './chains.ts';
import { GrapheneHistory } from './history.ts';

const ME = 'alice';
const OP_IDS: Readonly<Record<string, number>> = { vote: 0, transfer: 2 };

type Op = [string, Record<string, unknown>];
const vote: Op = ['vote', { voter: ME }];
const received: Op = ['transfer', { from: 'bob', to: ME, amount: '1.000 STEEM', memo: '' }];
const sent: Op = ['transfer', { from: ME, to: 'carol', amount: '2.000 STEEM', memo: '' }];

function matches(type: string, low: string | undefined): boolean {
  if (low === undefined) return true;
  return (BigInt(low) & (1n << BigInt(OP_IDS[type] ?? 63))) !== 0n;
}

function reply(body: unknown): Promise<Response> {
  return Promise.resolve(
    new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, ...(body as object) }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  );
}

/** A node that pages like the real ones: Steem asserts `limit <= start` and returns limit + 1. */
function simulatedNode(chain: GrapheneChain, ops: Op[]): GrapheneNode {
  const fetch: FetchFn = (_url, init) => {
    const request = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as {
      params: [string, number, number, string?];
    };
    const [, start, limit, low] = request.params;
    const { limitIsSpan } = chain.history;
    if (start >= 0 && limit > (limitIsSpan ? start : start + 1)) {
      return reply({ error: { code: -32003, message: 'start must be greater than limit' } });
    }
    const wanted = limitIsSpan ? limit + 1 : limit;
    const result: unknown[] = [];
    for (let index = start < 0 ? ops.length - 1 : start; index >= 0 && result.length < wanted; index--) {
      const op = ops[index] ?? vote;
      if (!matches(op[0], low)) continue;
      const trx = index.toString(16).padStart(40, 'a');
      result.unshift([index, { trx_id: trx, block: 1000 + index, timestamp: '2024-01-01T00:00:00', op }]);
    }
    return reply({ result });
  };
  const gate = new ProviderGate('node', { ...DEFAULT_GATE_POLICY, minIntervalMs: 0 });
  return new GrapheneNode(new HttpClient(gate, { fetch }), 'https://node.invalid');
}

const none: HistoryRequest['known'] = () => Promise.resolve(new Set<string>());

describe.each([STEEM, HIVE])('GrapheneHistory paging on $family', (chain) => {
  const wallet = walletAddress(chain.family, ME);
  const ops: Op[] = [vote, received, vote, sent, vote, vote, received];

  it('reads back to the first operation without breaking the node limits', async () => {
    const history = new GrapheneHistory({
      id: 'h',
      chain,
      nodes: [simulatedNode(chain, ops)],
      pageSize: 2,
      pagesPerStep: 20,
    });
    const step = await history.syncStep({ wallet, chain: chain.chainId, known: none });
    expect(step.complete).toBe(true);
    expect(step.transactions.map((t) => t.movements[0]?.delta)).toEqual(expect.arrayContaining([1000n, -2000n, 1000n]));
    expect(step.transactions).toHaveLength(3);
  });

  it('catches up with every new operation, however many pages they take', async () => {
    const live = [...ops];
    const history = new GrapheneHistory({ id: 'h', chain, nodes: [simulatedNode(chain, live)], pageSize: 2 });
    const first = await history.syncStep({ wallet, chain: chain.chainId, known: none });
    live.push(received, vote, vote, sent, vote, vote, vote);
    const next = await history.syncStep({ wallet, chain: chain.chainId, known: none, state: first.state });
    expect(next.transactions.map((t) => t.movements[0]?.delta)).toEqual([1000n, -2000n]);
    expect(next.complete).toBe(true);
  });
});

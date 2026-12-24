import {
  chainId,
  walletAddress,
  type ChainId,
  type Position,
  type PositionProvider,
  type PositionReport,
} from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { positionRouter } from './position-router.ts';

const SOLANA = chainId('solana', '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
const BASE = chainId('eip155', '8453');
const COSMOS = chainId('cosmos', 'cosmoshub-4');
const wallet = walletAddress('solana', 'vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg');

const position = (chain: ChainId, protocol: string): Position => ({
  chainId: chain,
  key: protocol,
  kind: 'lending',
  protocol,
  label: protocol,
  lines: [],
  entries: [],
});
const provider = (id: string, chain: ChainId, works: boolean, protocols?: string[]): PositionProvider => ({
  id,
  ...(protocols ? { protocols } : {}),
  supportsChain: (c) => c === chain,
  getPositions: (): Promise<PositionReport> =>
    Promise.resolve(
      works
        ? { positions: [position(chain, id)], covered: [chain], failed: [] }
        : { positions: [], covered: [], failed: [{ chainId: chain, reason: `${id} down` }] },
    ),
});
const route = (providers: PositionProvider[], chains = [SOLANA, BASE]) =>
  positionRouter(providers).getPositions(wallet, chains);

describe('positionRouter', () => {
  it('puts together what every provider of a chain reads', async () => {
    const report = await route([
      provider('stake', SOLANA, true, ['solana-staking']),
      provider('kamino', SOLANA, true, ['kamino-lend']),
      provider('zerion', BASE, true),
    ]);
    expect(report.positions.map((p) => p.protocol)).toEqual(['stake', 'kamino', 'zerion']);
    expect(report.covered).toEqual([SOLANA, BASE]);
    expect(report.unread).toEqual([]);
  });

  it('reads a whole chain from its first provider only: another node gives the same positions again', async () => {
    const node = (id: string): PositionProvider => ({ ...provider('cosmos-staking', COSMOS, true), id });
    const report = await route([node('first'), node('second'), provider('loans', COSMOS, true, ['loans'])], [COSMOS]);
    expect(report.positions.map((p) => p.key)).toEqual(['cosmos-staking', 'loans']);
    expect(report.covered).toEqual([COSMOS]);
  });

  it('names the protocols of the provider that failed, when another read the chain', async () => {
    const report = await route([
      provider('stake', SOLANA, true, ['solana-staking']),
      provider('kamino', SOLANA, false, ['kamino-lend', 'kamino-earn']),
    ]);
    expect(report.positions.map((p) => p.protocol)).toEqual(['stake']);
    expect(report.covered).toEqual([SOLANA]);
    expect(report.unread).toEqual(['kamino-lend', 'kamino-earn']);
    expect(report.failed).toEqual([{ chainId: SOLANA, reason: 'kamino down' }]);
  });

  it('leaves a chain unread when no provider read it, or a failed one does not name its protocols', async () => {
    expect((await route([provider('kamino', SOLANA, false, ['kamino-lend'])])).covered).toEqual([]);
    const unnamed = await route([provider('stake', SOLANA, true, ['solana-staking']), provider('x', SOLANA, false)]);
    expect(unnamed).toMatchObject({ covered: [], positions: [], unread: [] });
  });
});

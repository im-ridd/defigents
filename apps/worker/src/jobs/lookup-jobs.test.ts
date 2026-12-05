import {
  decimal,
  HYPERLIQUID,
  perpAssetId,
  type AccountDirectory,
  type NameResolver,
  type PerpAccountReader,
} from '@defigents/core';
import { traderAccountResult } from '@defigents/jobs';
import { describe, expect, it } from 'vitest';
import { accountsExist, resolveName, traderAccount, type LookupServices } from './lookup-jobs.ts';

function resolver(id: string, suffix: string, answer: () => Promise<string | undefined>): NameResolver {
  return { id, namespace: 'eip155', supportsName: (name) => name.endsWith(suffix), resolve: answer };
}

function directory(namespace: string, answer: () => Promise<boolean>): AccountDirectory {
  return { id: `${namespace}-nodes`, namespace, exists: answer };
}

const failing = (): Promise<never> => Promise.reject(new Error('outage'));

describe('resolveName', () => {
  it('asks only the resolvers of that name service; none means unsupported', async () => {
    const services: LookupServices = {
      names: [resolver('ens', '.eth', () => Promise.resolve('0xabc'))],
      directories: [],
    };
    expect(await resolveName(services, 'vitalik.eth')).toEqual({
      status: 'resolved',
      namespace: 'eip155',
      address: '0xabc',
    });
    expect(await resolveName(services, 'alice.crypto')).toEqual({ status: 'unsupported' });
  });

  it('falls back to the next resolver on a failure, and trusts a "not found"', async () => {
    const services: LookupServices = {
      names: [
        resolver('a', '.eth', failing),
        resolver('b', '.eth', () => Promise.resolve(undefined)),
        resolver('c', '.eth', () => Promise.resolve('0xnever')),
      ],
      directories: [],
    };
    expect(await resolveName(services, 'nobody.eth')).toEqual({ status: 'not-found' });
  });

  it('fails when every resolver fails: "could not check" is not "not found"', async () => {
    const services: LookupServices = { names: [resolver('a', '.eth', failing)], directories: [] };
    await expect(resolveName(services, 'vitalik.eth')).rejects.toThrow('outage');
  });
});

describe('accountsExist', () => {
  it('answers per chain, with null where no node answered', async () => {
    const services: LookupServices = {
      names: [],
      directories: [directory('steem', () => Promise.resolve(true)), directory('hive', failing)],
    };
    expect(await accountsExist(services, 'someone')).toEqual({ exists: { steem: true, hive: null } });
  });
});

describe('traderAccount', () => {
  const address = '0x' + 'a'.repeat(40);
  const point = (ms: number, value: string, pnl: string) => ({
    time: new Date(ms),
    accountValue: decimal(value),
    pnl: decimal(pnl),
  });
  const reader: PerpAccountReader = {
    id: 'fake',
    venue: HYPERLIQUID,
    account: (trader) =>
      Promise.resolve({
        venue: HYPERLIQUID,
        address: trader,
        accountValue: decimal('1000.5'),
        positions: [
          {
            asset: perpAssetId(HYPERLIQUID, 'ETH'),
            side: 'short',
            size: decimal('2'),
            entryPrice: undefined,
            value: decimal('6000'),
            unrealizedPnl: decimal('-12.5'),
            leverage: 5,
            liquidationPrice: decimal('3900'),
          },
        ],
        provenance: { source: 'fake', fetchedAt: new Date(0) },
      }),
    fills: () => Promise.reject(new Error('not used')),
    curves: () =>
      Promise.resolve({
        day: [],
        week: [point(1000, '900', '0'), point(2000, '1000.5', '100.5')],
        month: [],
        allTime: [],
      }),
  };

  it('reads positions and curves in the stored shape', async () => {
    const result = await traderAccount({ names: [], directories: [], perpAccounts: reader }, address);
    expect(result).toEqual({
      accountValue: '1000.5',
      positions: [
        {
          asset: perpAssetId(HYPERLIQUID, 'ETH'),
          side: 'short',
          size: '2',
          entryPrice: null,
          value: '6000',
          unrealizedPnl: '-12.5',
          leverage: '5',
          liquidationPrice: '3900',
        },
      ],
      curves: {
        day: [],
        week: [
          [1000, '900', '0'],
          [2000, '1000.5', '100.5'],
        ],
        month: [],
        allTime: [],
      },
    });
    expect(traderAccountResult.parse(result)).toEqual(result);
  });

  it('fails without a reader', async () => {
    await expect(traderAccount({ names: [], directories: [] }, address)).rejects.toThrow('no perp account reader');
  });
});

import type { AccountDirectory, NameResolver } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { accountsExist, resolveName, type LookupServices } from './lookup-jobs.ts';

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

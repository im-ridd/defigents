import { describe, expect, it } from 'vitest';
import { MemoryFlowStore, parseFlow, type Flow } from './flows.ts';

const login: Flow = { kind: 'login', challenge: 'c'.repeat(43) };

describe('MemoryFlowStore', () => {
  it('returns a flow once', async () => {
    const store = new MemoryFlowStore();
    await store.save('a', login, 60);
    expect(await store.take('a')).toEqual(login);
    expect(await store.take('a')).toBeUndefined();
  });

  it('forgets expired flows', async () => {
    let now = 0;
    const store = new MemoryFlowStore(() => now);
    await store.save('a', login, 60);
    now = 60_000;
    expect(await store.take('a')).toBeUndefined();
  });
});

describe('parseFlow', () => {
  it('treats corrupted or unexpected data as missing', () => {
    expect(parseFlow(null)).toBeUndefined();
    expect(parseFlow('{not json')).toBeUndefined();
    expect(parseFlow(JSON.stringify({ kind: 'reauth', challenge: 'c'.repeat(43) }))).toBeUndefined();
    expect(parseFlow(JSON.stringify(login))).toEqual(login);
  });
});

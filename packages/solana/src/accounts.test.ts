import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import { jsonResponse, ManualClock } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { nftPositionAddress, SolanaAccounts } from './accounts.ts';
import { TOKEN_PROGRAMS } from './chain.ts';
import { testNode, type TestChain } from './test-node.ts';
import { PUBLIC_SOLANA_WALLET as OWNER } from './test-wallet.ts';

const PROGRAM = 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
/** Valid addresses nobody has. */
const address = (last: string): string => `${'1'.repeat(31)}${last}`;
const NFT = address('2');

function reader(chain: TestChain, clock = new ManualClock()) {
  const { fetch, calls } = testNode(chain);
  return { accounts: withFetch(fetch, clock), calls, clock };
}
function withFetch(fetch: FetchFn, clock = new ManualClock()): SolanaAccounts {
  const gate = new ProviderGate('solana', { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }, { clock });
  return new SolanaAccounts({
    http: new HttpClient(gate, { fetch, preciseIntegers: true }),
    url: 'https://node',
    clock,
  });
}

describe('SolanaAccounts', () => {
  it('adds up the accounts of the same token in both programs and leaves the empty ones out', async () => {
    const { accounts } = reader({
      tokens: [
        { mint: USDC, amount: '1500000', decimals: 6 },
        { mint: address('3'), amount: '0', decimals: 6 },
        { mint: USDC, amount: '18446744073709551615', decimals: 6 },
      ],
      tokens2022: [{ mint: NFT, amount: '1', decimals: 0 }],
    });
    expect(await accounts.holdings(OWNER)).toEqual([
      { mint: USDC, raw: 18446744073711051615n, decimals: 6 },
      { mint: NFT, raw: 1n, decimals: 0 },
    ]);
  });

  it('remembers the last wallet for a minute', async () => {
    const { accounts, calls, clock } = reader({ tokens: [{ mint: USDC, amount: '1', decimals: 6 }] });
    await accounts.holdings(OWNER);
    await accounts.holdings(OWNER);
    expect(calls).toHaveLength(TOKEN_PROGRAMS.length);
    await accounts.holdings(USDC);
    expect(calls).toHaveLength(2 * TOKEN_PROGRAMS.length);
    clock.advance(60_000);
    await accounts.holdings(USDC);
    expect(calls).toHaveLength(3 * TOKEN_PROGRAMS.length);
  });

  it('reads a long list a hundred accounts at a time, only the ones of the program asked', async () => {
    const data = Uint8Array.of(7);
    const { accounts, calls } = reader({
      accounts: new Map([
        ['a149', { owner: PROGRAM, data }],
        ['a3', { owner: 'another', data }],
      ]),
    });
    const read = await accounts.read(
      PROGRAM,
      Array.from({ length: 150 }, (_, i) => `a${String(i)}`),
    );
    expect(calls.map((c) => (c.params[0] as string[]).length)).toEqual([100, 50]);
    expect(read).toHaveLength(150);
    expect(read.flatMap((found, i) => (found ? [[i, found]] : []))).toEqual([[149, data]]);
  });

  it('finds the positions held as NFTs', async () => {
    const data = Uint8Array.of(1, 2, 3);
    const position = nftPositionAddress(NFT, PROGRAM);
    const { accounts, calls } = reader({
      // A position, a picture, two shares of something, a token.
      tokens: [
        { mint: NFT, amount: '1', decimals: 0 },
        { mint: address('3'), amount: '1', decimals: 0 },
        { mint: address('4'), amount: '2', decimals: 0 },
        { mint: USDC, amount: '1', decimals: 6 },
      ],
      accounts: new Map([[position, { owner: PROGRAM, data }]]),
    });
    expect(await accounts.nftPositions(OWNER, PROGRAM)).toEqual([{ mint: NFT, address: position, data }]);
    expect(calls.at(-1)?.params[0]).toHaveLength(2);
  });

  it('reads nothing more for a wallet without NFTs', async () => {
    const { accounts, calls } = reader({ tokens: [{ mint: USDC, amount: '1', decimals: 6 }] });
    expect(await accounts.nftPositions(OWNER, PROGRAM)).toEqual([]);
    expect(calls).toHaveLength(TOKEN_PROGRAMS.length);
  });

  it('reads the decimals of a token from its mint account', async () => {
    const data = new Uint8Array(82);
    data[44] = 6;
    const { accounts } = reader({ accounts: new Map([[USDC, { owner: TOKEN_PROGRAMS[0], data }]]) });
    expect(await accounts.decimals([USDC])).toEqual(new Map([[USDC, 6]]));
    // Better no answer than an amount with the comma in the wrong place.
    await expect(accounts.decimals([USDC, NFT])).rejects.toMatchObject({ kind: 'invalid-response' });
  });

  it.each([
    ['fewer accounts than asked', { value: [] }],
    ['an unknown shape', { nothing: true }],
  ])('refuses %s', async (_name, result) => {
    const accounts = withFetch(() => Promise.resolve(jsonResponse(200, { jsonrpc: '2.0', id: 1, result })));
    await expect(accounts.read(PROGRAM, [USDC])).rejects.toMatchObject({ kind: 'invalid-response' });
  });
});

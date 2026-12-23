import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { formatUnits, walletAddress, type Position, type PositionProvider } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import { jsonResponse, ManualClock, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { SOL, SOLANA_MAINNET, splToken } from '@defigents/solana';
import { describe, expect, it } from 'vitest';
import { JupiterLendPositions } from './jupiter-lend.ts';
import { KAMINO_BASE_URL, KaminoPositions } from './kamino.ts';

const fixture = (name: string): RecordedExchange[] =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, `../fixtures/${name}.json`), 'utf8')) as RecordedExchange[];
const loans = fixture('kamino-loans');
const vaults = fixture('kamino-vaults');
const lend = fixture('jupiter-lend');

const http = (fetch: FetchFn) =>
  new HttpClient(new ProviderGate('test', { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }, { clock: new ManualClock() }), {
    fetch,
  });
const kamino = (fetch: FetchFn) => new KaminoPositions({ http: http(fetch), clock: new ManualClock() });
const jupiter = (fetch: FetchFn) => new JupiterLendPositions({ http: http(fetch), clock: new ManualClock() });
/** An address of Solana's documentation; the fixtures come from other wallets, made anonymous. */
const wallet = walletAddress('solana', 'vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg');
const read = (provider: PositionProvider) => provider.getPositions({ wallet, chains: [SOLANA_MAINNET] });

const USDC = splToken('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const linesOf = (position: Position | undefined) =>
  position?.lines.map((l) => [l.role, l.assetId, Number(formatUnits(l.amount)).toFixed(2), l.apr]);

describe('KaminoPositions', () => {
  it('reads deposits and Multiply loans with the rates of their market and their health (recorded)', async () => {
    const report = await read(kamino(replayFetch(loans)));
    expect(report.failed).toEqual([]);
    expect(report.covered).toEqual([SOLANA_MAINNET]);
    expect(report.positions.map((p) => p.label)).toEqual(['Kamino Lend', 'Kamino Multiply', 'Kamino Multiply']);
    const [deposit, multiply] = report.positions;
    expect(linesOf(deposit)).toEqual([['supplied', SOL, '1.04', '3.66']]);
    // Nothing owed: it cannot be liquidated.
    expect(deposit?.health?.factor).toBeUndefined();
    expect(multiply?.lines.map((l) => l.role)).toEqual(['supplied', 'borrowed']);
    expect(Number(multiply?.lines[1]?.apr)).toBeGreaterThan(0);
    expect(Number(multiply?.apr)).toBeGreaterThan(0);
    const factor = multiply?.health?.factor;
    expect(factor && Number(formatUnits(factor))).toBeCloseTo(1.06, 2);
    expect(report.assets?.map((a) => a.symbol)).toEqual(['SOL', 'PSOL', 'JLP', 'PYUSD']);
  });

  it('reads Earn vaults and liquidity vaults (recorded)', async () => {
    const [vault, liquidity] = (await read(kamino(replayFetch(vaults)))).positions;
    expect(vault).toMatchObject({ kind: 'lending', protocol: 'kamino-earn', label: 'Kamino Plume x Re7 USDC' });
    // The vault's interest and the rewards of its farm.
    expect(linesOf(vault)).toEqual([['supplied', USDC, '1133.77', '7.54']]);
    expect(liquidity).toMatchObject({ kind: 'liquidity', protocol: 'kamino-liquidity', label: 'Kamino KMNO-USDC' });
    expect(liquidity?.lines).toHaveLength(2);
  });

  const empty = (over: object) => ({
    sections: {},
    ...{ lending: [], multiply: [], leverage: [], liquidity: [], earn: [], privateCredit: [], staking: [] },
    withdrawTickets: [],
    ...over,
  });

  it('shows staking and the withdrawals still in the queue', async () => {
    const mint = 'KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS';
    const ticket = (tokenMint: string | null, amount: string | null) => ({
      ticket: 't',
      tokenMint,
      symbol: 'X',
      amount,
    });
    const answer = empty({
      staking: [{ mint, symbol: 'KMNO', farm: 'f', amount: '5' }],
      withdrawTickets: [ticket(mint, '2.5'), ticket(null, null)],
    });
    const { positions } = await read(kamino(() => Promise.resolve(jsonResponse(200, answer))));
    expect(positions.map((p) => [p.label, linesOf(p)])).toEqual([
      ['Kamino KMNO staking', [['staked', splToken(mint), '5.00', undefined]]],
      ['Kamino withdrawals in queue', [['unstaking', splToken(mint), '2.50', undefined]]],
    ]);
  });

  it('shows the positions without rates when the market does not answer', async () => {
    const replay = replayFetch(loans);
    const report = await read(
      kamino((url, init) =>
        url.startsWith(`${KAMINO_BASE_URL}/portfolio`) ? replay(url, init) : Promise.resolve(jsonResponse(404, {})),
      ),
    );
    expect(report.positions).toHaveLength(3);
    expect(report.positions.flatMap((p) => p.lines).every((l) => l.apr === undefined)).toBe(true);
  });

  it('does not take a section that failed to load for an empty one', async () => {
    const answer = empty({ sections: { lending: { errors: [{ code: 'x' }] }, withdrawTickets: { errors: [] } } });
    const report = await read(kamino(() => Promise.resolve(jsonResponse(200, answer))));
    expect(report).toMatchObject({ covered: [], positions: [] });
    expect(report.failed).toHaveLength(1);
  });
});

describe('JupiterLendPositions', () => {
  it('reads the deposits of Earn as one position and each open loan as its own (recorded)', async () => {
    const report = await read(jupiter(replayFetch(lend)));
    expect(report.failed).toEqual([]);
    const [earn, loan] = report.positions;
    expect(earn).toMatchObject({ key: 'jupiter-lend/earn', kind: 'lending', label: 'Jupiter Lend Earn' });
    expect(linesOf(earn)?.[0]).toEqual(['supplied', USDC, '438064.33', '4.13']);
    expect(loan?.label).toBe('Jupiter Lend SOL/USDC');
    expect(linesOf(loan)).toEqual([
      ['supplied', SOL, '8.89', '3.54'],
      ['borrowed', USDC, '408.46', '4.91'],
    ]);
    // 85% of about 521 dollars of SOL, over about 408 owed.
    const factor = loan?.health?.factor;
    expect(factor && Number(formatUnits(factor))).toBeCloseTo(1.08, 2);
    // The closed loans of the wallet are left out.
    expect(report.positions).toHaveLength(5);
    expect(new Set(report.positions.map((p) => p.key)).size).toBe(5);
    expect(report.assets?.find((a) => a.assetId === SOL)).toMatchObject({ decimals: 9, symbol: 'SOL' });
  });
});

describe.each([
  ['Kamino', kamino],
  ['Jupiter Lend', jupiter],
])('%s, when it cannot read', (_name, create) => {
  it.each([
    ['a server error', () => Promise.resolve(jsonResponse(503, {}))],
    ['an unknown answer', () => Promise.resolve(jsonResponse(200, { nothing: true }))],
  ])('fails cleanly on %s', async (_label, fetch) => {
    const report = await read(create(fetch));
    expect(report).toMatchObject({ covered: [], positions: [] });
    expect(report.failed).toHaveLength(1);
  });

  it('refuses the wallets of other chains without a call', async () => {
    const provider = create(() => Promise.reject(new Error('not expected')));
    const report = await provider.getPositions({ wallet: walletAddress('steem', 'alice'), chains: [SOLANA_MAINNET] });
    expect(report.covered).toEqual([]);
    expect(report.failed).toHaveLength(1);
  });
});

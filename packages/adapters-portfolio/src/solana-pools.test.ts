import { formatUnits, type PositionReport } from '@defigents/core';
import type { FetchFn } from '@defigents/providers';
import { jsonResponse, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { SOL, SOLANA_MAINNET } from '@defigents/solana';
import { describe, expect, it } from 'vitest';
import { METEORA_DLMM_URL, MeteoraPositions } from './meteora.ts';
import { ORCA_API_URL, OrcaPositions } from './orca.ts';
import { RAYDIUM_API_URL, RaydiumPositions } from './raydium.ts';
import { accounts, fixture, http, read } from './test-solana.ts';

const dlmm = fixture('meteora');
const whirlpools = fixture('orca');
const ranges = fixture('raydium-ranges');
const shares = fixture('raydium-shares');

const meteora = (fetch: FetchFn) => new MeteoraPositions({ http: http(fetch) });
const orca = (fetch: FetchFn) => new OrcaPositions({ accounts: accounts(fetch), http: http(fetch) });
const raydium = (fetch: FetchFn) => new RaydiumPositions({ accounts: accounts(fetch), http: http(fetch) });

/** Each position as text: its label and its lines, with the names the report gives to the tokens. */
function shown(report: PositionReport): string[][] {
  const symbols = new Map(report.assets?.map((a) => [a.assetId, a.symbol]));
  return report.positions.map((p) => [
    p.label,
    ...p.lines.map(({ role, amount, assetId, apr }) =>
      [role, formatUnits(amount), symbols.get(assetId), apr === undefined ? [] : `at ${apr}%`].flat().join(' '),
    ),
  ]);
}

/** The recorded answers, except where the test gives its own. */
const replayExcept = (exchanges: readonly RecordedExchange[], start: string, answer: () => Response): FetchFn => {
  const replay = replayFetch(exchanges);
  return (url, init) => (url.startsWith(start) ? Promise.resolve(answer()) : replay(url, init));
};

describe('MeteoraPositions', () => {
  it('makes one position of each pool, with the rate of what is in range (recorded)', async () => {
    const report = await read(meteora(replayFetch(dlmm)));
    expect(report.failed).toEqual([]);
    expect(report.covered).toEqual([SOLANA_MAINNET]);
    expect(shown(report)).toEqual([
      [
        'Meteora HYPE-USDC (4 of 5 out of range)',
        'supplied 0.447976612 HYPE at 178.63%',
        'supplied 68.78565 USDC at 178.63%',
        'supplied 99.997072 USDC at 0%',
        'supplied 3.614538041 HYPE at 0%',
        'unclaimed 0.216847822 HYPE',
        'unclaimed 14.746284 USDC',
      ],
      ['Meteora SOL-USDC (out of range)', 'supplied 1.597769119 SOL at 0%'],
      [
        'Meteora HYPE-USDC (out of range)',
        'supplied 0.532780388 HYPE at 0%',
        'unclaimed 0.024714583 HYPE',
        'unclaimed 2.292625 USDC',
      ],
    ]);
    expect(new Set(report.positions.map((p) => p.key)).size).toBe(3);
    expect(report.positions.every((p) => p.kind === 'liquidity' && p.protocol === 'meteora-dlmm')).toBe(true);
  });

  it('reads the next pages too', async () => {
    const pages: string[] = [];
    const report = await read(
      meteora((url) => {
        pages.push(url.slice(METEORA_DLMM_URL.length));
        return Promise.resolve(jsonResponse(200, { hasNext: pages.length < 3, pools: [] }));
      }),
    );
    expect(report.positions).toEqual([]);
    expect(pages.map((page) => new URLSearchParams(page.split('?')[1]).get('page'))).toEqual(['1', '2', '3']);
  });

  it('does not trust an answer that never ends', async () => {
    const report = await read(meteora(() => Promise.resolve(jsonResponse(200, { hasNext: true, pools: [] }))));
    expect(report).toMatchObject({ covered: [], positions: [] });
    expect(report.failed).toHaveLength(1);
  });
});

describe('OrcaPositions', () => {
  // The amounts are the ones Orca's own library (@orca-so/whirlpools-core) gives on the same accounts.
  it('computes from the chain what each position holds and can collect (recorded)', async () => {
    const report = await read(orca(replayFetch(whirlpools)));
    expect(report.failed).toEqual([]);
    expect(shown(report)).toEqual([
      [
        'Orca SOL-DFX (1 of 2 out of range)',
        'supplied 0.000000218 SOL at 0%',
        'supplied 6.937238 DFX at 0%',
        'supplied 1000 DFX at 0%',
        'unclaimed 0.000338 DFX',
      ],
      [
        'Orca SOL-POKT',
        'supplied 3.514503238 SOL at 93.77%',
        'supplied 93625.084388 POKT at 93.77%',
        'unclaimed 0.569964049 SOL',
        // The fees and the pool's reward, paid in the same token.
        'unclaimed 21146.675998 POKT',
      ],
      [
        'Orca USDC-eHYUSD',
        'supplied 103.577891 USDC at 45.95%',
        'supplied 173.089701 eHYUSD at 45.95%',
        'unclaimed 33.027008 USDC',
        'unclaimed 100.869971 eHYUSD',
      ],
      [
        'Orca hyUSD-USDC',
        'supplied 26.124862 hyUSD at 5.04%',
        'supplied 274.056868 USDC at 5.04%',
        'unclaimed 0.16991 hyUSD',
        'unclaimed 0.128659 USDC',
      ],
    ]);
    expect(report.assets?.find((a) => a.assetId === SOL)).toMatchObject({ symbol: 'SOL', name: 'Solana', decimals: 9 });
  });

  it('shows the positions without names and rates when the API does not answer', async () => {
    const report = await read(orca(replayExcept(whirlpools, ORCA_API_URL, () => jsonResponse(503, {}))));
    expect(report.failed).toEqual([]);
    expect(report.positions.map((p) => p.label)).toEqual([
      'Orca pool (1 of 2 out of range)',
      'Orca pool',
      'Orca pool',
      'Orca pool',
    ]);
    const lines = report.positions.flatMap((p) => p.lines);
    // Out of range nothing is earned, whatever the pool pays.
    expect(lines.filter((l) => l.role === 'supplied').map((l) => l.apr)).toContain('0');
    expect(lines.filter((l) => l.apr === undefined)).toHaveLength(lines.length - 1);
    expect(report.assets?.every((a) => a.decimals !== undefined)).toBe(true);
  });

  it('keeps the names of the other pools when one is described in a way it does not know', async () => {
    const pools = whirlpools.at(-1)?.response.body as { data: { address: string }[] };
    const data = pools.data.map((pool, i) => (i === 0 ? { address: pool.address } : pool));
    const report = await read(orca(replayExcept(whirlpools, ORCA_API_URL, () => jsonResponse(200, { data }))));
    expect(report.positions.filter((p) => p.label === 'Orca pool')).toHaveLength(1);
  });
});

describe('RaydiumPositions', () => {
  it('reads a position with a price range, with the part of the fees left to it (recorded)', async () => {
    const report = await read(raydium(replayFetch(ranges)));
    expect(report.failed).toEqual([]);
    expect(shown(report)).toEqual([
      [
        'Raydium SOL-USDC',
        // 44.31% a year for the whole pool, 16% of it to Raydium.
        'supplied 231.84856708 SOL at 37.22%',
        'supplied 7161.183105 USDC at 37.22%',
        'unclaimed 1.021205043 SOL',
        'unclaimed 59.880069 USDC',
      ],
    ]);
  });

  it('reads the shares of the full-range pools among the tokens of the wallet (recorded)', async () => {
    const report = await read(raydium(replayFetch(shares)));
    expect(report.failed).toEqual([]);
    expect(shown(report)).toEqual([
      ['Raydium SOL-FLY (out of range)', 'supplied 637056999.999999665 FLY at 0%'],
      ['Raydium SOL-FLY', 'supplied 16.426064470911 SOL at 63.33%', 'supplied 25494835.828673405274 FLY at 63.33%'],
      ['Raydium SOL-USDC', 'supplied 0.858170469101 SOL at 23.63%', 'supplied 50.786681767751 USDC at 23.63%'],
    ]);
  });

  it('fails when it cannot tell which tokens are shares: they would seem gone', async () => {
    const report = await read(raydium(replayExcept(shares, RAYDIUM_API_URL, () => jsonResponse(503, {}))));
    expect(report).toMatchObject({ covered: [], positions: [] });
    expect(report.failed).toHaveLength(1);
  });
});

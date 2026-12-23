import { decimal, type PerpBook, type PerpQuote } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { PairBooks } from './book.ts';
import { parseFundingTrialConfig, takerFeeOf, type FundingObjective, type FundingVenue } from './config.ts';
import { fundingCandidates, knownAverages, quoteKey, type FundingAverage, type FundingCandidate } from './pairs.ts';
import { FundingTrial, newFundingTrial, type FundingTrialState } from './trial.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 11, 23, 16, 20);
const A_YEAR = 8760;

const quote = (venue: FundingVenue, coin: string, mark: string, volume24h = '5000000'): PerpQuote => ({
  venue,
  coin,
  mark: decimal(mark),
  funding: decimal('0.00001'),
  volume24h: decimal(volume24h),
});
const quotesOf = (...list: PerpQuote[]) => new Map(list.map((q) => [quoteKey(q.venue, q.coin), q]));
const average = (venue: FundingVenue, coin: string, yearly: number, hours = 168): FundingAverage => ({
  venue,
  coin,
  rate: yearly / A_YEAR,
  hours,
});
const bookAt = (bid: string, ask: string, size = '1000'): PerpBook => ({
  bids: [{ price: decimal(bid), size: decimal(size) }],
  asks: [{ price: decimal(ask), size: decimal(size) }],
});
const booksAt = (price: string): PairBooks => ({ short: bookAt(price, price), long: bookAt(price, price) });

function trialOf(objective: FundingObjective = 'income', venues: FundingVenue[] = ['hyperliquid', 'pacifica']) {
  const config = parseFundingTrialConfig({ objective, capital: '1000', venues });
  const state = newFundingTrial(config, START);
  return { config, state, trial: new FundingTrial(state, config) };
}

const PAIR: FundingCandidate = {
  coin: 'SOL',
  short: 'pacifica',
  long: 'hyperliquid',
  spread: 0.5,
  net: 0.45,
  pointsLegs: 1,
};
const SOL = quotesOf(quote('hyperliquid', 'SOL', '100'), quote('pacifica', 'SOL', '100'));

function openSol() {
  const setup = trialOf();
  const size = setup.trial.sizeFor(PAIR, SOL);
  if (size === null) throw new Error('no room');
  expect(setup.trial.open(PAIR, size, booksAt('100'), START).kind).toBe('opened');
  const [position] = setup.trial.book.positions;
  if (position === undefined) throw new Error('not opened');
  return { ...setup, size, position };
}

describe('what the operator chooses', () => {
  it.each([
    ['one venue', { objective: 'income', capital: '1000', venues: ['aster'] }],
    ['a venue twice', { objective: 'income', capital: '1000', venues: ['aster', 'aster'] }],
    ['an unknown venue', { objective: 'income', capital: '1000', venues: ['aster', 'ftx'] }],
    ['too little capital', { objective: 'income', capital: '50', venues: ['aster', 'lighter'] }],
    ['points where there are none', { objective: 'points', capital: '1000', venues: ['hyperliquid', 'lighter'] }],
  ])('refuses %s', (_name, input) => {
    expect(() => parseFundingTrialConfig(input)).toThrow(expect.objectContaining({ code: 'INVALID_FUNDING_TRIAL' }));
  });
});

describe('what the venues charge', () => {
  it('has the coins Aster charges more for', () => {
    expect(takerFeeOf('aster', 'SOL')).toBe('0.0004');
    expect(takerFeeOf('aster', 'MEME')).toBe('0.001');
    expect(takerFeeOf('lighter', 'MEME')).toBe('0');
  });
});

describe('which pairs are worth holding', () => {
  const venues: FundingVenue[] = ['hyperliquid', 'pacifica', 'lighter'];
  const search = (averages: FundingAverage[], quotes: ReadonlyMap<string, PerpQuote>, objective: FundingObjective) =>
    fundingCandidates({ objective, venues, averages: knownAverages(averages), quotes });

  it('goes short where the funding is high and long where it is low, best first', () => {
    const quotes = quotesOf(...venues.map((v) => quote(v, 'SOL', '100')));
    const averages = [
      average('hyperliquid', 'SOL', 0.05),
      average('pacifica', 'SOL', 0.6),
      average('lighter', 'SOL', 0),
    ];
    const found = search(averages, quotes, 'income');
    expect(found.map((c) => [c.short, c.long])).toEqual([
      ['pacifica', 'lighter'],
      ['pacifica', 'hyperliquid'],
    ]);
    expect(found[0]?.spread).toBeCloseTo(0.6);
    // Pacifica's fee in and out, spread over two weeks.
    expect(found[0]?.net).toBeCloseTo(0.6 - 0.0008 * (365 / 14));
  });

  it.each([
    ['a dead market with another price', quote('pacifica', 'SOL', '30'), 0.6, 168],
    ['a market nobody trades', quote('pacifica', 'SOL', '100', '1000'), 0.6, 168],
    ['a difference too large to be healthy', quote('pacifica', 'SOL', '100'), 7, 168],
    ['a venue known for too few hours', quote('pacifica', 'SOL', '100'), 0.6, 71],
    ['a difference the fees eat', quote('pacifica', 'SOL', '100'), 0.12, 168],
  ])('leaves out %s', (_name, pacifica, yearly, hours) => {
    const quotes = quotesOf(quote('hyperliquid', 'SOL', '100'), pacifica);
    const averages = [average('hyperliquid', 'SOL', 0), average('pacifica', 'SOL', yearly, hours)];
    expect(search(averages, quotes, 'income')).toEqual([]);
  });

  it('for points, takes a smaller difference but always a venue that gives them', () => {
    const quotes = quotesOf(...venues.map((v) => quote(v, 'SOL', '100')));
    const averages = [
      average('hyperliquid', 'SOL', 0),
      average('pacifica', 'SOL', 0.07),
      average('lighter', 'SOL', 0.3),
    ];
    expect(search(averages, quotes, 'points').map((c) => [c.short, c.long])).toEqual([
      ['lighter', 'pacifica'],
      ['pacifica', 'hyperliquid'],
    ]);
  });
});

describe('a funding trial', () => {
  it('opens the same coins on both legs, and pays both fees', () => {
    const { trial, size, state } = openSol();
    // 80% of 1,000 over five slots.
    expect(size).toBe('1.6');
    expect(state.book.accounts.pacifica?.cash).toBe('499.936');
    expect(state.book.accounts.hyperliquid?.cash).toBe('499.928');
    expect(trial.book.equity()).toBe('999.864');
    expect(state.book.accounts.pacifica?.volume).toBe('160');
  });

  it('receives the difference in funding, hour by hour, and nothing for hours before it opened', () => {
    const { trial, state } = openSol();
    const paid = (venue: FundingVenue) => decimal(venue === 'pacifica' ? '0.0001' : '-0.00005');
    trial.payFunding(paid, SOL, START + 10 * 60_000);
    expect(state.book.accounts.pacifica?.funding).toBe('0');
    trial.payFunding(paid, SOL, START + 2 * HOUR);
    // Two hours ended (at 17:00 and 18:00): 160 × 0.0001 to the short, 160 × 0.00005 to the long.
    expect(state.book.accounts.pacifica?.funding).toBe('0.032');
    expect(state.book.accounts.hyperliquid?.funding).toBe('0.016');
    expect(state.book.accounts.pacifica?.positionHours).toBe('320');
    trial.payFunding(paid, SOL, START + 2 * HOUR);
    expect(state.book.accounts.pacifica?.funding).toBe('0.032');
  });

  it('pays an hour that was not read at the current rate, and says so', () => {
    const { trial, state } = openSol();
    trial.payFunding(() => undefined, SOL, START + HOUR);
    expect(state.estimatedHours).toBe(2);
    expect(state.book.accounts.pacifica?.funding).toBe('0.0016');
    expect(state.book.accounts.hyperliquid?.funding).toBe('-0.0016');
  });

  it('does not move with the price when both legs do', () => {
    const { trial } = openSol();
    trial.follow(quotesOf(quote('hyperliquid', 'SOL', '130'), quote('pacifica', 'SOL', '130')));
    expect(trial.book.equity()).toBe('999.864');
    expect(trial.book.equityOn('pacifica')).toBe('451.936');
  });

  it('closes with what the prices, the funding and the fees left', () => {
    const { trial, state, position } = openSol();
    const event = trial.close(
      { position, reason: 'spread' },
      { short: bookAt('99', '101'), long: bookAt('102', '103') },
    );
    expect(event.kind).toBe('closed');
    // Short bought back at 101 (-1.6), long sold at 102 (+3.2), fees of four orders.
    expect(event.details).toMatchObject({ price: '1.6', fees: '0.27408', net: '1.32592' });
    expect(trial.book.positions).toEqual([]);
    expect(trial.book.equity()).toBe('1001.32592');
    expect(state.book.closed.count).toBe(1);
  });

  it('does not open what the order book makes too dear, nor in a thin one', () => {
    const { trial } = trialOf();
    const wide = { short: bookAt('99', '101'), long: bookAt('99', '101') };
    expect(trial.open(PAIR, decimal('1.6'), wide, START).kind).toBe('skipped');
    const thin = { short: bookAt('100', '100', '1'), long: bookAt('100', '100', '1') };
    expect(trial.open(PAIR, decimal('1.6'), thin, START).message).toContain('too thin');
    expect(trial.book.positions).toEqual([]);
  });

  it('keeps a position it cannot close, but settles a delisted one at its last prices', () => {
    const { trial, position } = openSol();
    expect(trial.close({ position, reason: 'spread' }, undefined).kind).toBe('error');
    expect(trial.book.positions).toHaveLength(1);
    expect(trial.close({ position, reason: 'delisted' }, undefined).kind).toBe('closed');
  });

  it('has no room for the same coin twice, nor on a venue without free margin', () => {
    const { trial } = openSol();
    expect(trial.sizeFor(PAIR, SOL)).toBeNull();
    const crowded = trialOf('income', ['hyperliquid', 'pacifica', 'extended', 'lighter', 'aster']);
    // 200 USDC a venue, 80 of margin a leg: two legs fit, a third does not.
    const coins = ['AAA', 'BBB', 'CCC'];
    const quotes = quotesOf(...coins.flatMap((c) => [quote('hyperliquid', c, '100'), quote('pacifica', c, '100')]));
    const sizes = coins.map((coin) => {
      const pair = { ...PAIR, coin };
      const size = crowded.trial.sizeFor(pair, quotes);
      if (size !== null) crowded.trial.open(pair, size, booksAt('100'), START);
      return size;
    });
    expect(sizes).toEqual(['1.6', '1.6', null]);
  });

  it('tops up the venue the price drained, then closes what it cannot hold', () => {
    const config = parseFundingTrialConfig({
      objective: 'income',
      capital: '1000',
      venues: ['hyperliquid', 'pacifica'],
    });
    const state = newFundingTrial(config, START);
    const trial = new FundingTrial(state, config);
    for (const coin of ['AAA', 'BBB', 'CCC', 'DDD', 'EEE']) {
      trial.open({ ...PAIR, coin }, decimal('1.6'), booksAt('100'), START);
    }
    const all = (mark: string) =>
      quotesOf(
        ...['AAA', 'BBB', 'CCC', 'DDD', 'EEE'].flatMap((c) => [
          quote('hyperliquid', c, mark),
          quote('pacifica', c, mark),
        ]),
      );
    trial.follow(all('128'));
    // The shorts lost 224 of 500: 276 left for 1,024 of positions, still enough.
    expect(trial.topUp()).toEqual([]);
    trial.follow(all('140'));
    const before = Number(trial.book.equity());
    const [moved, ...others] = trial.topUp();
    expect(others).toEqual([]);
    expect(moved?.message).toContain('from Hyperliquid to Pacifica');
    expect(Number(trial.book.equity())).toBeCloseTo(before - 1);
    expect(trial.unsafe(all('140'), new Set(config.venues))).toEqual([]);
    // Nothing moved in time: too little is left on the short side.
    trial.follow(all('200'));
    expect(trial.unsafe(all('200'), new Set(config.venues)).map((c) => c.reason)).toContain('margin');
  });

  it('leaves a pair whose prices came apart, or whose market closed, but not a venue that did not answer', () => {
    const { trial, config } = openSol();
    const apart = quotesOf(quote('hyperliquid', 'SOL', '100'), quote('pacifica', 'SOL', '107'));
    trial.follow(apart);
    expect(trial.unsafe(apart, new Set(config.venues)).map((c) => c.reason)).toEqual(['gap']);
    trial.follow(SOL);
    const onlyHyperliquid = quotesOf(quote('hyperliquid', 'SOL', '100'));
    expect(trial.unsafe(onlyHyperliquid, new Set(config.venues)).map((c) => c.reason)).toEqual(['delisted']);
    expect(trial.unsafe(onlyHyperliquid, new Set(['hyperliquid']))).toEqual([]);
  });

  it('leaves a pair whose difference shrank, once a day', () => {
    const { trial } = openSol();
    const now = (pacifica: number) =>
      knownAverages([average('hyperliquid', 'SOL', 0), average('pacifica', 'SOL', pacifica)]);
    expect(trial.faded(now(0.05))).toEqual([]);
    expect(trial.faded(now(0.02)).map((c) => c.reason)).toEqual(['spread']);
    expect(trial.faded(knownAverages([]))).toEqual([]);
    expect(trial.isReviewDue(START)).toBe(true);
    trial.review(now(0.5), SOL, START);
    expect(trial.isReviewDue(START + HOUR)).toBe(false);
    expect(trial.isReviewDue(START + DAY)).toBe(true);
  });

  it('goes on from its saved state', () => {
    const { trial, state, config } = openSol();
    const restored = new FundingTrial(JSON.parse(JSON.stringify(state)) as FundingTrialState, config);
    const later = START + 5 * HOUR;
    const paid = () => decimal('0.0002');
    trial.payFunding(paid, SOL, later);
    restored.payFunding(paid, SOL, later);
    expect(restored.book.equity()).toBe(trial.book.equity());
    expect(restored.result()).toBe('-0.136');
  });
});

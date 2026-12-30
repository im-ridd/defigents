import { describe, expect, it } from 'vitest';
import {
  cautionsOf,
  endsLine,
  heldText,
  rewardPart,
  riskLabel,
  stepFirst,
  stepShort,
  tokensLabel,
} from './pool-view.ts';

describe('a pool in words', () => {
  it('names the risk, or the trust given to the protocol, and counts every caution', () => {
    expect(riskLabel({ tier: 'blue-chip', trusted: false })).toBe('Blue chip');
    expect(riskLabel({ tier: 'emerging', trusted: true })).toBe('Trusted by you');
    expect(cautionsOf({ rateNotes: ['Young pool'], warnings: ['Hacked'] })).toEqual(['Young pool', 'Hacked']);
  });

  it('names the coins to deposit once each', () => {
    expect(tokensLabel({ poolTokens: ['USDC', 'WETH', 'USDC'], tokenSymbol: 'USDC' })).toBe('USDC + WETH');
    expect(tokensLabel({ poolTokens: ['USDC'], tokenSymbol: 'USDC' })).toBe('USDC');
    expect(tokensLabel({ poolTokens: [], tokenSymbol: null }, 'ETH')).toBe('ETH');
    expect(tokensLabel({ poolTokens: [], tokenSymbol: null })).toBe('?');
  });

  it('tells the part paid in reward tokens, when there is one', () => {
    expect(rewardPart({ apyReward: '4.43', rewardSymbols: ['BOLD', 'CRV'] })).toBe('4.43% in BOLD, CRV');
    expect(rewardPart({ apyReward: '1', rewardSymbols: [] })).toBe('1% in reward tokens');
    expect(rewardPart({ apyReward: '0', rewardSymbols: ['CRV'] })).toBeNull();
    expect(rewardPart({ apyReward: null, rewardSymbols: [] })).toBeNull();
  });

  it('tells what to do first, and what the idea is measured on', () => {
    const idea = {
      heldChainNames: ['Base', 'Ink'],
      symbol: 'USDC',
      tokenSymbol: 'USDS',
      chainName: 'Base',
      heldAmount: '90',
    };
    const [near, bridge, swap] = [
      { ...idea, distance: 'same-network' as const },
      { ...idea, distance: 'other-network' as const },
      { ...idea, distance: 'similar-coin' as const },
    ];
    expect([near, bridge, swap].map(stepFirst)).toEqual([null, 'Bridge from Base, Ink', 'Swap USDC to USDS']);
    expect([near, bridge, swap].map(stepShort)).toEqual([null, 'needs a bridge', 'needs a swap']);
    expect([near, bridge].map(heldText)).toEqual(['90 USDC on Base', '90 USDC']);
  });

  it('says when a campaign ends', () => {
    const now = Date.parse('2026-12-30T12:00:00Z');
    expect(endsLine(null, now)).toBe('No end date');
    expect(endsLine('2026-12-31T06:00:00Z', now)).toBe('Ends within a day');
    expect(endsLine('2027-01-04T06:00:00Z', now)).toBe('Ends in 5 days');
    expect(endsLine('2027-07-24T12:00:00Z', now)).toBe('Until Jul 24, 2027');
  });
});

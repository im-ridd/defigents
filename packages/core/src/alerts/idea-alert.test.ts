import { describe, expect, it } from 'vitest';
import { renderAlert } from './alerts.ts';
import type { TradeIdeaAlert } from './idea-alert.ts';

const ID = '7d1f3a52-5c39-4a0e-9d9d-0f2f0a4f4a11';
const data: TradeIdeaAlert['data'] = {
  id: ID,
  headline: 'ETH broke out of its range',
  side: 'short',
  lines: ['Closed at 2,985.', 'For: volume 2 times the usual'],
  hours: 4,
  last: false,
};

describe('the message of a trade idea', () => {
  it('says what it is, how long it is good for, and opens its page', () => {
    expect(renderAlert({ kind: 'ideas.new', data }, 'https://app.example')).toBe(
      [
        '<b>📉 ETH broke out of its range · short idea</b>',
        'Closed at 2,985.',
        'For: volume 2 times the usual',
        'Good for 4 hours. Nothing is ordered: you decide.',
        `<a href="https://app.example/agents/lab/ideas?id=${ID}">Open DeFiGents</a>`,
      ].join('\n'),
    );
  });

  it('says when it is the last of the day', () => {
    const text = renderAlert({ kind: 'ideas.new', data: { ...data, side: 'long', hours: 1, last: true } });
    expect(text).toContain('📈');
    expect(text).toContain('Good for 1 hour.');
    expect(text).toContain('The last message of today');
  });
});

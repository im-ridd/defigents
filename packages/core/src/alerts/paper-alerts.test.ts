import { describe, expect, it } from 'vitest';
import { renderAlert } from './alerts.ts';

describe('paper alerts', () => {
  it('tell what a simulated bot did, and that no funds moved', () => {
    const data = {
      stage: 'opened',
      wallet: 'Bot <1>',
      strategy: 'Trend following v1',
      market: 'BTC',
      venue: 'Pacifica',
      text: 'Opened a long of 0.01 at 50000',
    } as const;
    expect(renderAlert({ kind: 'paper.bot', data }, 'https://app.example')).toBe(
      '<b>🧪 Paper bot opened a position</b>\n' +
        'Opened a long of 0.01 at 50000.\n' +
        'Trend following v1 on BTC, Pacifica prices, wallet Bot &lt;1&gt;. No real funds.\n' +
        '<a href="https://app.example/agents?tab=lab">Open DeFiGents</a>',
    );
  });

  it('gather one step of a trial, and say how much is left out', () => {
    const data = { trial: 'Crowded coins', lines: ['Opened A & B', 'Closed C: +1.2 USDC'], more: 3 };
    expect(renderAlert({ kind: 'paper.trial', data }, 'https://app.example')).toBe(
      '<b>🧪 Lab, Crowded coins</b>\n' +
        '• Opened A &amp; B\n' +
        '• Closed C: +1.2 USDC\n' +
        'And 3 more in the Lab.\n' +
        '<a href="https://app.example/agents?tab=lab">Open DeFiGents</a>',
    );
    expect(renderAlert({ kind: 'paper.trial', data: { ...data, more: 0 } })).not.toContain('more in the Lab');
  });
});

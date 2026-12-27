import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import { renderAlert } from './alerts.ts';
import { exitText, shownPrice, type TradingEndedAlert, type TradingPositionAlert } from './trading-alerts.ts';

const WHERE = { wallet: 'Perp <1>', venue: 'Pacifica', market: 'BTC' } as const;

const POSITION: TradingPositionAlert['data'] = {
  ...WHERE,
  change: 'opened',
  side: 'long',
  size: '0.0002',
  price: '49790',
  left: '0.0002',
  net: null,
  leverage: 10,
  cause: 'market',
  bot: null,
  filling: null,
};
const position = (data: Partial<TradingPositionAlert['data']>): string[] =>
  renderAlert({ kind: 'agents.trading.position', data: { ...POSITION, ...data } }).split('\n');

const ENDED: TradingEndedAlert['data'] = {
  ...WHERE,
  outcome: 'rejected',
  what: 'limit',
  closes: false,
  side: 'buy',
  size: '0.0002',
  filled: '0',
  reason: 'not enough <margin>',
  bot: null,
};
const ended = (data: Partial<TradingEndedAlert['data']>): string[] =>
  renderAlert({ kind: 'agents.trading.ended', data: { ...ENDED, ...data } }).split('\n');

describe('an order placed', () => {
  const data = {
    ...WHERE,
    side: 'sell',
    size: '0.001',
    notional: '99',
    limitPrice: null,
    leverage: null,
    moved: false,
    exits: [],
  } as const;

  it('is told so that one nobody placed is noticed', () => {
    expect(renderAlert({ kind: 'agents.trading.order', data })).toBe(
      '<b>📝 New order: sell 0.001 BTC, at the market</b>\n' +
        'Wallet Perp &lt;1&gt; on Pacifica, worth up to 99 USDC. If it was not you, pause Agents.',
    );
  });

  it('lists its price, its leverage and its exits', () => {
    const exits = [
      { what: 'stop', size: '0.0005', how: 'at 101000' },
      { what: 'take-profit', size: '0.001', how: 'at 95000' },
    ] as const;
    const text = renderAlert({
      kind: 'agents.trading.order',
      data: { ...data, limitPrice: '99000', leverage: 5, exits },
    });
    expect(text).toBe(
      '<b>📝 New order: sell 0.001 BTC, limit 99000</b>\n' +
        'Wallet Perp &lt;1&gt; on Pacifica, worth up to 99 USDC, 5x. If it was not you, pause Agents.\n' +
        '• Stop loss: 0.0005 BTC at 101000\n' +
        '• Take profit: 0.001 BTC at 95000',
    );
  });

  it('is told as moved when it takes the place of a waiting one', () => {
    const text = renderAlert({ kind: 'agents.trading.order', data: { ...data, limitPrice: '98000', moved: true } });
    expect(text.split('\n')[0]).toBe('<b>✏️ Order moved: sell 0.001 BTC, limit 98000</b>');
  });
});

describe('exits changed by hand', () => {
  it.each([
    ['added', '🛡 Exits set on BTC'],
    ['moved', '✏️ Exit moved on BTC'],
    ['removed', '⚠️ Exits taken off BTC'],
  ] as const)('are told: %s', (stage, headline) => {
    const text = renderAlert({
      kind: 'agents.trading.exits',
      data: { ...WHERE, stage, exits: [{ what: 'limit', size: '0.0001', how: 'at 52000' }] },
    });
    expect(text).toBe(
      `<b>${headline}</b>\nWallet Perp &lt;1&gt; on Pacifica. If it was not you, pause Agents.\n` +
        '• Limit close: 0.0001 BTC at 52000',
    );
  });
});

describe('a position', () => {
  it('opened: what was bought, at what price, and with what', () => {
    expect(position({})).toEqual([
      '<b>📈 Long BTC opened</b>',
      'Market order: 0.0002 BTC at 49790, 10x. Wallet Perp &lt;1&gt; on Pacifica.',
    ]);
    expect(position({ side: 'short' })[0]).toBe('<b>📉 Short BTC opened</b>');
  });

  it('grown: what is held now', () => {
    expect(position({ change: 'increased', left: '0.0004' })).toEqual([
      '<b>➕ Long BTC increased</b>',
      'Market order: 0.0002 BTC at 49790, 10x. Wallet Perp &lt;1&gt; on Pacifica.',
      'Now 0.0004 BTC.',
    ]);
  });

  it('reduced: the result of the part closed', () => {
    const lines = position({ change: 'reduced', size: '0.0001', left: '0.0001', net: '0.6149', cause: 'take-profit' });
    expect(lines).toEqual([
      '<b>➖ Long BTC reduced: +0.61 USDC</b>',
      'Take profit: 0.0001 BTC at 49790. Wallet Perp &lt;1&gt; on Pacifica.',
      '0.0001 BTC left. The result is of the part closed, after its fees.',
    ]);
  });

  it('closed: the result of the whole position, with its sign', () => {
    const lost = position({ change: 'closed', left: '0', net: '-0.2049', cause: 'stop' });
    expect(lost).toEqual([
      '<b>🔻 Long BTC closed: −0.2 USDC</b>',
      'Stop loss: 0.0002 BTC at 49790. Wallet Perp &lt;1&gt; on Pacifica.',
      'The result is of the whole position, fees and funding included.',
    ]);
    expect(position({ change: 'closed', left: '0', net: '12.5' })[0]).toBe('<b>✅ Long BTC closed: +12.5 USDC</b>');
    expect(position({ change: 'closed', left: '0', net: '-0.00831' })[0]).toContain('−0.0083 USDC');
  });

  it('turned the other way: both the new one and the result of the old one', () => {
    const lines = position({ change: 'reversed', side: 'short', net: '-1.5' });
    expect(lines[0]).toBe('<b>🔄 BTC turned short</b>');
    expect(lines[2]).toBe('Now 0.0002 BTC. The position before ended at −1.5 USDC.');
  });

  it('names the bot, and says when the order is still being filled', () => {
    const lines = position({ bot: 'Trend following v1', filling: { filled: '0.0002', size: '0.001' } });
    expect(lines[1]).toContain('Bot Trend following v1, market order: 0.0002 BTC');
    expect(lines[2]).toBe('Still filling: 0.0002 of 0.001 so far.');
  });

  it.each([
    ['liquidation', 'Liquidated by the venue'],
    ['adl', 'Reduced by the venue (auto-deleveraging)'],
    ['trailing', 'Trailing stop'],
    ['guard', 'Liquidation guard'],
  ] as const)('says when it was the %s', (cause, words) => {
    expect(position({ change: 'closed', left: '0', net: '-1', cause })[1]).toContain(`${words}: 0.0002 BTC`);
  });
});

describe('an order that ended without filling', () => {
  it('says why', () => {
    expect(ended({})).toEqual([
      '<b>❌ Limit order on BTC rejected</b>',
      'Buy 0.0002 BTC, wallet Perp &lt;1&gt; on Pacifica: not enough &lt;margin&gt;.',
    ]);
  });

  it('warns when it was an exit, and says what had filled', () => {
    const lines = ended({ outcome: 'cancelled', what: 'stop', closes: true, filled: '0.0001', reason: null });
    expect(lines).toEqual([
      '<b>🚫 Stop loss on BTC cancelled</b>',
      'Buy 0.0002 BTC, wallet Perp &lt;1&gt; on Pacifica.',
      '0.0001 BTC had filled before.',
      'It would have closed the position, or part of it: check it.',
    ]);
  });

  it('names the bot it belonged to', () => {
    expect(ended({ outcome: 'expired', bot: 'Breakout v1' })[0]).toBe(
      '<b>⌛ Limit order of bot Breakout v1 on BTC expired</b>',
    );
  });
});

describe('USDC between a wallet and a venue', () => {
  const data = {
    wallet: 'Perp',
    venue: 'Pacifica',
    amount: '5',
    symbol: 'USDC',
    network: 'Solana',
    direction: 'deposit',
    stage: 'arrived',
  } as const;
  const move = (change: object): string => renderAlert({ kind: 'agents.venue.move', data: { ...data, ...change } });

  it('is told when it arrives, on either side', () => {
    expect(move({})).toBe('<b>✅ 5 USDC credited on Pacifica</b>\nDeposit from wallet Perp, through Solana.');
    expect(move({ direction: 'withdraw' })).toBe(
      '<b>✅ 5 USDC arrived from Pacifica</b>\nWithdrawal of wallet Perp, on Solana.',
    );
  });

  it('is told once when it is late', () => {
    expect(move({ stage: 'late' }).split('\n')[0]).toBe('<b>⏳ 5 USDC to Pacifica not arrived yet</b>');
    expect(move({ stage: 'late', direction: 'withdraw' })).toContain('5 USDC from Pacifica not arrived yet');
  });

  it('is told when the bridge gave it back', () => {
    expect(move({ stage: 'returned', direction: 'withdraw', venue: 'Arch' })).toBe(
      '<b>↩️ 5 USDC from Arch came back</b>\n' +
        'Wallet Perp: the withdrawal to Solana was not paid, and the money is still on Arch.',
    );
  });
});

describe('exitText', () => {
  it('says where or when an exit acts', () => {
    const price = decimal('49551');
    expect(exitText({ kind: 'limit', price, timeInForce: 'gtc' })).toBe('at 49551');
    expect(exitText({ kind: 'trigger', trigger: 'stop', triggerPrice: price, worstPrice: price })).toBe('at 49551');
    expect(exitText({ kind: 'trailing', distance: { unit: 'bps', value: 250 }, activationPrice: null })).toBe(
      '2.5% behind the best price',
    );
    expect(
      exitText({ kind: 'trailing', distance: { unit: 'price', value: decimal('300') }, activationPrice: price }),
    ).toBe('300 USDC behind the best price, from 49551');
    expect(exitText({ kind: 'breakeven', afterGainBps: 100, offsetBps: 5 })).toBe('once it gains 1%');
    expect(exitText({ kind: 'time-exit', at: new Date('2026-12-27T10:00:00Z') })).toBe('on 2026-12-27 10:00 UTC');
    expect(exitText({ kind: 'market', worstPrice: price })).toBe('at the market');
  });
});

describe('shownPrice', () => {
  it('drops the digits nobody reads', () => {
    expect(shownPrice(decimal('49790.12345678'))).toBe('49790.12');
    expect(shownPrice(decimal('0.0000123456789'))).toBe('0.00001234');
    expect(shownPrice(decimal('49790'))).toBe('49790');
  });
});

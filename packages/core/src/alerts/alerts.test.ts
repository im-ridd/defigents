import { describe, expect, it } from 'vitest';
import { ALERT_KINDS, alertCategory, renderAlert } from './alerts.ts';
import { parseChatCommand } from './chat.ts';
import { escapeHtml } from './html.ts';

describe('renderAlert', () => {
  it('writes a finished transfer with its facts escaped', () => {
    const text = renderAlert({
      kind: 'agents.transfer.finished',
      data: { outcome: 'confirmed', wallet: 'Farm <1>', amount: '0.5', symbol: 'ETH', network: 'Arbitrum' },
    });
    expect(text).toBe('<b>✅ Transfer confirmed</b>\n0.5 ETH from Farm &lt;1&gt; on Arbitrum');
  });

  it('links to the page of the fact when the app address is known', () => {
    const text = renderAlert({ kind: 'operator.signer.locked', data: { state: 'locked' } }, 'https://app.example');
    expect(text.split('\n').at(-1)).toBe('<a href="https://app.example/admin">Open DeFiGents</a>');
  });

  it('says what was paused or resumed, and where it was asked from', () => {
    const all = renderAlert({
      kind: 'agents.pause.changed',
      data: { paused: true, workspace: 'Home & Co', wallet: null, channel: 'telegram' },
    });
    expect(all).toBe('<b>⏸ Agents paused</b>\nIn Home &amp; Co from Telegram.');
    const one = renderAlert({
      kind: 'agents.pause.changed',
      data: { paused: false, workspace: 'Home', wallet: 'Farm <1>', channel: 'app' },
    });
    expect(one).toBe('<b>▶️ Wallet Farm &lt;1&gt; resumed</b>\nIn Home.');
  });

  it('tells of trading the app did not do, and where to look', () => {
    const text = renderAlert({
      kind: 'agents.trading.foreign',
      data: { wallet: 'Perp <1>', venue: 'Hyperliquid', orders: 2, trades: 1 },
    });
    expect(text).toBe(
      '<b>🚨 Wallet Perp &lt;1&gt; was paused: someone else trades with it</b>\n' +
        'On Hyperliquid: 2 orders and 1 trades the app did not place. Check where its keys are.',
    );
  });

  it('tells of an order nobody answered for, and what to look at before going on', () => {
    const text = renderAlert({
      kind: 'agents.trading.unanswered',
      data: { wallet: 'Perp', venue: 'Pacifica', market: 'BTC', side: 'buy', size: '0.0002' },
    });
    expect(text).toBe(
      '<b>🚨 Wallet Perp was paused: an order had no answer</b>\n' +
        'Pacifica never answered to: buy 0.0002 BTC, and does not list it. ' +
        "Look at the wallet's orders and positions on Pacifica before you resume it.",
    );
  });

  it('tells how a flatten ended', () => {
    const done = renderAlert({
      kind: 'agents.trading.flatten',
      data: { wallet: 'Perp', venue: 'Hyperliquid', outcome: 'done', closed: 2, reason: null },
    });
    expect(done).toBe('<b>🧯 Wallet Perp is flat</b>\nOn Hyperliquid: orders cancelled, 2 positions closed.');
    const failed = renderAlert({
      kind: 'agents.trading.flatten',
      data: { wallet: 'Perp', venue: 'Hyperliquid', outcome: 'failed', closed: 0, reason: 'the signer is <locked>' },
    });
    expect(failed).toContain('On Hyperliquid: the signer is &lt;locked&gt;. Check the wallet');
  });

  it('warns of a liquidation near, then of the guard reducing', () => {
    const data = {
      wallet: 'Perp',
      venue: 'Hyperliquid',
      market: 'BTC',
      side: 'long',
      distance: '8',
      liquidationPrice: '92000',
      reduced: null,
    } as const;
    expect(renderAlert({ kind: 'agents.trading.liquidation', data })).toBe(
      '<b>⚠️ Long BTC of wallet Perp is near liquidation</b>\n' +
        'On Hyperliquid: 8% from the liquidation price (92000).',
    );
    const reduced = renderAlert({ kind: 'agents.trading.liquidation', data: { ...data, reduced: '0.0025' } });
    expect(reduced.split('\n')[0]).toBe('<b>🛟 Long BTC of wallet Perp: the guard is closing 0.0025 BTC</b>');
  });

  it('tells that a stop closed nothing, and that the app does it', () => {
    const position = { wallet: 'Perp', venue: 'Imperial', market: 'ZEC', side: 'long', size: '0.024' } as const;
    const data = { ...position, trigger: '700', again: false };
    expect(renderAlert({ kind: 'agents.trading.stop-missed', data })).toBe(
      '<b>🛟 Long ZEC of wallet Perp: the stop did not close it</b>\n' +
        'On Imperial: the price passed the stop at 700. The app is closing 0.024 ZEC at market.',
    );
    const again = renderAlert({ kind: 'agents.trading.stop-missed', data: { ...data, again: true } });
    expect(again).toContain('is still open past its stop');
  });

  it('tells that a trading key is about to run out', () => {
    const data = { wallet: 'Perp', venue: 'Arch', validUntil: 'Jan 26, 2027', reason: 'the signer is <locked>' };
    const text = renderAlert({ kind: 'agents.trading.key', data });
    expect(text).toContain('<b>⚠️ Wallet Perp: its trading key on Arch was not renewed</b>');
    expect(text).toContain('the signer is &lt;locked&gt;. It is good until Jan 26, 2027');
  });

  it('tells what happened to a live bot, with the reason when there is one', () => {
    const data = { stage: 'mandate', wallet: 'Bot', strategy: 'Trend following v1', market: 'BTC' } as const;
    expect(renderAlert({ kind: 'agents.bot', data: { ...data, reason: 'It expires in 6 days.' } })).toBe(
      '<b>🔏 Bot mandate to renew</b>\nTrend following v1 on BTC, wallet Bot. It expires in 6 days.',
    );
    const started = renderAlert({ kind: 'agents.bot', data: { ...data, stage: 'started', reason: null } });
    expect(started).toBe('<b>🤖 Bot started</b>\nTrend following v1 on BTC, wallet Bot.');
    const retired = renderAlert({ kind: 'agents.bot', data: { ...data, stage: 'retired', reason: 'It goes on.' } });
    expect(retired).toContain('<b>🗄 Bot on a retired strategy</b>');
  });

  it('tells a swap when it is placed and when it ends', () => {
    const data = {
      stage: 'placed',
      wallet: 'Spot',
      network: 'Arbitrum One',
      sold: '100',
      sellSymbol: 'USDC',
      minimum: '0.03',
      buySymbol: 'ETH',
      reason: null,
    } as const;
    expect(renderAlert({ kind: 'agents.trading.swap', data })).toBe(
      '<b>🔁 New swap</b>\n' +
        '100 USDC for at least 0.03 ETH, wallet Spot on Arbitrum One. If you did not place it, pause Agents.',
    );
    const failed = renderAlert({
      kind: 'agents.trading.swap',
      data: { ...data, stage: 'failed', reason: 'the price moved past <the worst>' },
    });
    expect(failed.split('\n')[1]).toBe(
      '100 USDC for at least 0.03 ETH, wallet Spot on Arbitrum One: the price moved past &lt;the worst&gt;.',
    );
  });

  it('tells a synthetic swap order in words: armed, reached, reached without a route', () => {
    const data = {
      stage: 'placed',
      wallet: 'Spot',
      network: 'Arbitrum One',
      sold: '0.1',
      sellSymbol: 'ETH',
      minimum: '298.5',
      buySymbol: 'USDC',
      reason: null,
      order: { kind: 'stop-loss', pricedSymbol: 'ETH', otherSymbol: 'USDC', trigger: '3000', seen: null },
    } as const;
    expect(renderAlert({ kind: 'agents.trading.swap', data })).toBe(
      '<b>🎯 New stop loss</b>\n' +
        '0.1 ETH for at least 298.5 USDC when 1 ETH ≤ 3000 USDC, wallet Spot on Arbitrum One. ' +
        'If you did not place it, pause Agents.',
    );
    const reached = { ...data, stage: 'triggered', order: { ...data.order, seen: '2999.5' } } as const;
    expect(renderAlert({ kind: 'agents.trading.swap', data: reached })).toBe(
      '<b>🎯 Stop loss reached</b>\n' +
        '1 ETH = 2999.5 USDC: swapping 0.1 ETH for at least 298.5 USDC, wallet Spot on Arbitrum One.',
    );
    const missed = renderAlert({ kind: 'agents.trading.swap', data: { ...data, stage: 'missed' } });
    expect(missed.split('\n')[0]).toBe('<b>⏸ Stop loss reached, not swapped</b>');
    expect(renderAlert({ kind: 'agents.trading.swap', data: { ...data, stage: 'cancelled' } })).toBe(
      '<b>🚫 Stop loss cancelled</b>\n' +
        '0.1 ETH for at least 298.5 USDC when 1 ETH ≤ 3000 USDC, wallet Spot on Arbitrum One. ' +
        'If it was not you, pause Agents.',
    );
    const sell = { ...data, order: { ...data.order, kind: 'limit-sell', trigger: '4000' } } as const;
    expect(renderAlert({ kind: 'agents.trading.swap', data: sell })).toContain('when 1 ETH ≥ 4000 USDC');
  });

  it('tells the operator what to do with the signer', () => {
    const unreachable = renderAlert({ kind: 'operator.signer.locked', data: { state: 'unreachable' } });
    expect(unreachable.split('\n')[0]).toBe('<b>🔌 The signer does not answer</b>');
    const fresh = renderAlert({ kind: 'operator.signer.locked', data: { state: 'uninitialized' } });
    expect(fresh).toContain('Choose it on the admin page.');
  });

  it('says how many times a job failed and why', () => {
    const text = renderAlert({
      kind: 'operator.job.failing',
      data: { job: 'snapshot', queue: 'portfolio', failures: 3, error: 'a & b' },
    });
    expect(text).toBe('<b>⚠️ Job snapshot failed 3 times in a row</b>\nQueue portfolio: a &amp; b');
  });

  it('names the budget period of a provider', () => {
    const text = renderAlert({
      kind: 'operator.provider.quota',
      data: { provider: 'zerion', period: 'day', used: 250, limit: 250 },
    });
    expect(text).toBe('<b>⛽ zerion used its daily budget</b>\n250 of 250 calls.');
  });

  it('names the swap provider left out, and leads to the Swap page', () => {
    const quoting = { kind: 'operator.swap.paused', data: { provider: 'near-intents', opening: false } } as const;
    const text = renderAlert(quoting, 'https://app.example');
    expect(text).toContain('<b>⏸️ NEAR Intents left out of the swaps</b>\nIt did not answer 3 times in a row.');
    expect(text).toContain('https://app.example/swap');
    const opening = renderAlert({ ...quoting, data: { provider: 'relay', opening: true } });
    expect(opening).toContain('It could not open a swap 3 times in a row.');
  });

  it('says how old the last backup is, or that there is none', () => {
    const late = renderAlert({ kind: 'operator.backup.stale', data: { lastAt: '2026-12-16T03:15:00Z', hours: 30 } });
    expect(late).toContain('The last database backup is 30 hours old');
    const none = renderAlert({ kind: 'operator.backup.stale', data: { lastAt: null, hours: null } });
    expect(none).toContain('No database backup on the server');
  });
});

describe('alertCategory', () => {
  it('is the first segment of the kind', () => {
    expect(alertCategory('agents.transfer.finished')).toBe('agents');
    expect(alertCategory('operator.signer.locked')).toBe('operator');
    expect(alertCategory('paper.trial')).toBe('paper');
  });

  it('is known for every kind', () => {
    const categories = new Set(ALERT_KINDS.map((kind) => kind.split('.')[0]));
    expect(categories).toEqual(new Set(['agents', 'ideas', 'operator', 'paper', 'swap']));
  });
});

describe('escapeHtml', () => {
  it('escapes the three characters of Telegram HTML', () => {
    expect(escapeHtml('<a & b>')).toBe('&lt;a &amp; b&gt;');
  });
});

describe('parseChatCommand', () => {
  it('reads a start with its link code', () => {
    expect(parseChatCommand('/start abcdefghijklmnop_-12')).toEqual({ name: 'start', code: 'abcdefghijklmnop_-12' });
  });

  it('drops a start parameter that is not a link code', () => {
    expect(parseChatCommand('/start short')).toEqual({ name: 'start', code: undefined });
    expect(parseChatCommand('/start')).toEqual({ name: 'start', code: undefined });
  });

  it('reads the simple commands, also addressed to the bot and in capitals', () => {
    expect(parseChatCommand('/status')).toEqual({ name: 'status' });
    expect(parseChatCommand('/PAUSE@DefiGentsBot')).toEqual({ name: 'pause' });
    expect(parseChatCommand(' /stop ')).toEqual({ name: 'stop' });
  });

  it('ignores plain text and unknown commands', () => {
    expect(parseChatCommand('hello')).toBeUndefined();
    expect(parseChatCommand('/unlock')).toBeUndefined();
    expect(parseChatCommand('/resume')).toBeUndefined();
  });
});

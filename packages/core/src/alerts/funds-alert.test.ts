import { describe, expect, it } from 'vitest';
import { renderAlert } from './alerts.ts';

const data = { wallet: 'Trading <1>', network: 'Arbitrum One', amounts: ['10 USDC'] } as const;

describe('funds moved without the app', () => {
  it('tells what a managed wallet received', () => {
    expect(renderAlert({ kind: 'agents.wallet.funds', data: { ...data, direction: 'in' } })).toBe(
      '<b>📥 10 USDC received</b>\nWallet Trading &lt;1&gt; on Arbitrum One.',
    );
  });

  it('warns of what left it, whatever the tokens', () => {
    const amounts = ['10 USDC', '0.1 ETH'];
    const text = renderAlert({ kind: 'agents.wallet.funds', data: { ...data, amounts, direction: 'out' } });
    expect(text).toContain('🚨 10 USDC and 0.1 ETH left a wallet of yours');
    expect(text).toContain('did not send. If it was not you, pause Agents');
  });
});

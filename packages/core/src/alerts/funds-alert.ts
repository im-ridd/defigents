import { escapeHtml } from './html.ts';

/**
 * Funds of a managed wallet that moved on-chain without the app (ADR 0055): received from somewhere,
 * or gone in a transaction it did not send. What the app itself moves has alerts of its own.
 */
export interface WalletFundsAlert {
  readonly kind: 'agents.wallet.funds';
  readonly data: {
    readonly direction: 'in' | 'out';
    readonly wallet: string;
    readonly network: string;
    /** `10 USDC`, exact and in whole units, one for each token that moved that way. */
    readonly amounts: readonly string[];
  };
}

export function fundsLines({ direction, wallet, network, amounts }: WalletFundsAlert['data']): readonly string[] {
  const what = escapeHtml(amounts.join(' and '));
  const where = escapeHtml(`Wallet ${wallet} on ${network}`);
  if (direction === 'in') return [`<b>📥 ${what} received</b>`, `${where}.`];
  return [
    `<b>🚨 ${what} left a wallet of yours</b>`,
    `${where}, in a transaction this app did not send. If it was not you, pause Agents and check where its keys are.`,
  ];
}

import type { DepositSwapNews, DepositSwapTrouble } from '../deposit-swaps/progress.ts';
import { escapeHtml } from './html.ts';

/** A swap with a deposit address moved on (ADR 0056). Amounts and names only: never an address. */
export interface DepositSwapAlert {
  readonly kind: 'swap.progress';
  readonly data: {
    /** `late`: the deposit was seen long ago, and nothing came of it yet. */
    readonly news: DepositSwapNews | 'late';
    /** `NEAR Intents`. */
    readonly service: string;
    /** With their coins and networks: `0.02 BTC on Bitcoin`. */
    readonly sent: string;
    readonly promised: string;
    /** `0.6218 ETH`, once known. */
    readonly arrived: string | null;
    readonly refunded: string | null;
    readonly trouble: DepositSwapTrouble | null;
  };
}

const HEADLINES: Readonly<Record<DepositSwapAlert['data']['news'], string>> = {
  received: '📥 Swap: your deposit was seen',
  incomplete: '⚠️ Swap: less than agreed arrived',
  refunding: '↩️ Swap not done: the refund is on its way',
  delivered: '✅ Swap delivered',
  refunded: '↩️ Swap refunded',
  failed: '🚨 Swap stopped: write to the service',
  late: '⏳ Swap slower than expected',
};

/** Why it did not go through, as the end of a message. */
export const DEPOSIT_SWAP_TROUBLE_TEXT: Readonly<Record<DepositSwapTrouble, string>> = {
  'price-moved': 'The price moved too much before it was swapped.',
  'wrong-amount': 'The amount that arrived was not the one agreed.',
  'wrong-coin': 'Another coin, or another network, was used for the deposit.',
  'too-late': 'The deposit arrived too late.',
  blocked: 'The service stopped it for a check.',
  'refund-stuck': 'The service could not send the refund by itself.',
  other: 'The service gave no clear reason.',
};

function what({ news, sent, promised, arrived, refunded }: DepositSwapAlert['data']): string {
  const e = escapeHtml;
  switch (news) {
    case 'received':
      return `${e(sent)}, for about ${e(promised)}.`;
    case 'incomplete':
      return `Agreed: ${e(sent)}. What arrived goes back to your refund address, it can take a few days.`;
    case 'delivered':
      return arrived === null ? `${e(sent)}, for about ${e(promised)}.` : `${e(arrived)} arrived, for ${e(sent)}.`;
    case 'refunded':
      return `${refunded === null ? e(sent) : e(refunded)} went back to your refund address.`;
    case 'refunding':
    case 'failed':
    case 'late':
      return `${e(sent)}, for about ${e(promised)}.`;
  }
}

const NEXT_STEP: Readonly<Partial<Record<DepositSwapAlert['data']['news'], string>>> = {
  failed: 'Its reference is on the Swap page.',
  late: 'It may still arrive by itself. If it does not, write to the service with the reference on the Swap page.',
};

export function depositSwapLines(data: DepositSwapAlert['data']): readonly string[] {
  const { news, service, promised, arrived, trouble } = data;
  const compared = news === 'delivered' && arrived !== null ? [`Promised: about ${escapeHtml(promised)}.`] : [];
  const why = trouble === null || news === 'delivered' ? [] : [DEPOSIT_SWAP_TROUBLE_TEXT[trouble]];
  const next = NEXT_STEP[news] ?? '';
  return [
    `<b>${HEADLINES[news]}</b>`,
    what(data),
    ...compared,
    ...why,
    `Service: ${escapeHtml(service)}. ${next}`.trimEnd(),
  ];
}

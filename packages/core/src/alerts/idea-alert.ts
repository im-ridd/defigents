import { escapeHtml } from './html.ts';

/** A trade the app suggests and a person decides on (Agents 14, ADR 0064): nothing is ordered. */
export interface TradeIdeaAlert {
  readonly kind: 'ideas.new';
  readonly data: {
    /** Of the idea: the message opens its page. */
    readonly id: string;
    /** `ETH broke out of its range`. */
    readonly headline: string;
    readonly side: 'long' | 'short';
    /** The price, the plan, what speaks for and against it: one line each. */
    readonly lines: readonly string[];
    /** How long there is to decide. */
    readonly hours: number;
    /** Today's messages are used up: the next ideas are only in the app. */
    readonly last: boolean;
  };
}

export const ideaPath = (id: string): string => `/agents/lab/ideas?id=${encodeURIComponent(id)}`;

export function ideaLines({ headline, side, lines, hours, last }: TradeIdeaAlert['data']): readonly string[] {
  const time = hours === 1 ? '1 hour' : `${String(hours)} hours`;
  return [
    `<b>${side === 'long' ? '📈' : '📉'} ${escapeHtml(headline)} · ${side} idea</b>`,
    ...lines.map(escapeHtml),
    `Good for ${time}. Nothing is ordered: you decide.`,
    ...(last ? ['The last message of today: other ideas are only in the Lab.'] : []),
  ];
}

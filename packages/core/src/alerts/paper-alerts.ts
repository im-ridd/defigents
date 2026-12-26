import { escapeHtml } from './html.ts';

/**
 * What the simulated bots and the trials of the Lab do (ADR 0055): no funds move, so they are a
 * category of their own, that can be switched off alone.
 */

export type PaperBotStage = 'opened' | 'closed' | 'blocked' | 'stopped' | 'error' | 'retired';

/** A paper bot traded, or can no longer. */
export interface PaperBotAlert {
  readonly kind: 'paper.bot';
  readonly data: {
    readonly stage: PaperBotStage;
    readonly wallet: string;
    /** `Trend following v1`. */
    readonly strategy: string;
    /** `BTC`. */
    readonly market: string;
    readonly venue: string;
    /** What it did, or why, in words. */
    readonly text: string;
  };
}

/** One step of a trial of the Lab, with what it traded; only the platform's account hears of it. */
export interface PaperTrialAlert {
  readonly kind: 'paper.trial';
  readonly data: {
    /** `Crowded coins`. */
    readonly trial: string;
    /** What it did, one line each, the most important first. */
    readonly lines: readonly string[];
    /** How many more lines the page of the trial has. */
    readonly more: number;
  };
}

export type PaperAlert = PaperBotAlert | PaperTrialAlert;

const HEADLINES: Readonly<Record<PaperBotStage, string>> = {
  opened: '🧪 Paper bot opened a position',
  closed: '🧪 Paper bot closed a position',
  blocked: '🧪 Paper bot opens nothing new',
  stopped: '🧪 Paper bot stopped',
  error: '🧪 Paper bot in trouble',
  retired: '🧪 Paper bot on a retired strategy',
};

export function paperLines(alert: PaperAlert): readonly string[] {
  if (alert.kind === 'paper.bot') {
    const { stage, wallet, strategy, market, venue, text } = alert.data;
    return [
      `<b>${HEADLINES[stage]}</b>`,
      escapeHtml(`${text}.`),
      escapeHtml(`${strategy} on ${market}, ${venue} prices, wallet ${wallet}. No real funds.`),
    ];
  }
  const { trial, lines, more } = alert.data;
  return [
    `<b>🧪 Lab, ${escapeHtml(trial)}</b>`,
    ...lines.map((line) => escapeHtml(`• ${line}`)),
    ...(more > 0 ? [`And ${String(more)} more in the Lab.`] : []),
  ];
}

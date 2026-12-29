import type { TradeIdeaAlert } from '@defigents/core';
import { raiseOperatorAlert, type Transaction } from '@defigents/db';
import { decideBy, ideaWords, type IdeaToTell } from '@defigents/strategies';

/** What a new trade idea says on Telegram (Agents 14): a few a day at most, the others wait in the Lab. */

/** More than this would push to trade too much. */
const MOST_A_DAY = 5;
const HOUR_MS = 3_600_000;
/** Past the end of the day its messages are counted in. */
const COUNTED_S = 2 * 86_400;

export function ideaAlert(id: string, idea: IdeaToTell, last: boolean): TradeIdeaAlert {
  const { headline, what, inFavour, against, plan, past } = ideaWords(idea);
  const {
    signal,
    plan: { side, at },
  } = idea;
  const reasons = [
    ...(inFavour.length === 0 ? [] : [`For: ${inFavour.join(' · ')}`]),
    ...(against.length === 0 ? [] : [`Against: ${against.join(' · ')}`]),
  ];
  const hours = Math.round((decideBy(signal, at) - at) / HOUR_MS);
  const lines = [what, ...reasons, `In the past: ${past}`, plan];
  return { kind: 'ideas.new', data: { id, headline, side, lines, hours, last } };
}

/** Tells the platform's own account of an idea, unless today's messages are used up. */
export async function tellIdea(tx: Transaction, id: string, idea: IdeaToTell): Promise<void> {
  const day = new Date(idea.plan.at).toISOString().slice(0, 10);
  for (let message = 1; message <= MOST_A_DAY; message += 1) {
    const once = { dedupKey: `idea:${day}:${String(message)}`, cooldownSeconds: COUNTED_S };
    // Zero when that message of the day was already sent.
    if ((await raiseOperatorAlert(tx, ideaAlert(id, idea, message === MOST_A_DAY), once)) > 0) return;
  }
}

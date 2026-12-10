import { airdropCardBody, airdropLogoBody, airdropUpdateBody, type AirdropCardBody } from '@defigents/api-contract';
import { z } from 'zod';

/**
 * A card written by the curator with Claude after a research (A8, ADR 0038), loaded by the
 * `airdrop-card` command: the card, its logo, the timeline lines to add and the radar's candidate it
 * was written from (A8c), closed on the card.
 */
export const cardImport = z.object({
  card: airdropCardBody,
  candidateId: z.uuid().nullable().default(null),
  logo: airdropLogoBody.nullable().default(null),
  updates: z
    .array(airdropUpdateBody.extend({ postedAt: z.iso.datetime({ offset: true }) }))
    .max(50)
    .default([]),
});
export type CardImport = z.infer<typeof cardImport>;

export interface ExistingContents {
  readonly tasks: readonly { id: string; title: string }[];
  readonly updates: readonly { text: string; sourceUrl: string | null }[];
}

const key = (text: string): string => text.trim().toLowerCase();

/**
 * The card to save over an existing one: a task with the title of one of its tasks keeps that
 * task's id, so what the workspaces checked stays checked; the others are new.
 */
export function withTaskIds(card: AirdropCardBody, existing: ExistingContents): AirdropCardBody {
  const ids = new Map(existing.tasks.map((t) => [key(t.title), t.id]));
  return {
    ...card,
    tasks: card.tasks.map((task) => {
      const id = ids.get(key(task.title));
      return id === undefined ? task : { ...task, id };
    }),
  };
}

/** The timeline lines the card does not have yet: the same post, or the same text, counts as had. */
export function newUpdates(updates: CardImport['updates'], existing: ExistingContents): CardImport['updates'] {
  const sources = new Set(existing.updates.flatMap((u) => (u.sourceUrl === null ? [] : [u.sourceUrl])));
  const texts = new Set(existing.updates.map((u) => key(u.text)));
  return updates.filter((u) => !(u.sourceUrl !== null && sources.has(u.sourceUrl)) && !texts.has(key(u.text)));
}

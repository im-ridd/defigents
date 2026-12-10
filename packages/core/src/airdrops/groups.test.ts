import { describe, expect, it } from 'vitest';
import { groupProposals, type GroupableProposal } from './groups.ts';

const SOURCE = 'telegram:channel';

const item = (
  id: string,
  postId: number,
  name: string,
  extra: Partial<GroupableProposal> = {},
): GroupableProposal & { id: string } => ({
  id,
  projectId: null,
  name,
  links: [],
  source: SOURCE,
  postId,
  replyTo: null,
  ...extra,
});

const ids = (groups: { items: readonly { id: string }[] }[]): string[][] =>
  groups.map((group) => group.items.map((i) => i.id));

describe('airdrop proposal groups', () => {
  it('puts the posts about one new project together, however its name is written', () => {
    const groups = groupProposals(
      [
        item('a', 1, 'Pacifica'),
        item('b', 2, 'Imperial'),
        item('c', 3, 'PACIFICA Exchange'),
        item('d', 4, 'Variational Omni', { links: ['https://omni.variational.io'] }),
        item('e', 5, 'Variational', { links: ['https://variational.io/?ref=1'] }),
      ],
      [],
    );
    expect(ids(groups)).toEqual([['a', 'c'], ['b'], ['d', 'e']]);
    expect(groups.every((group) => group.cardId === null)).toBe(true);
  });

  it('puts a reply with the post it answers when each is about one project', () => {
    const groups = groupProposals(
      [item('a', 10, 'Imperial'), item('b', 11, 'Imperial perps', { replyTo: 10 }), item('c', 12, 'Other')],
      [],
    );
    expect(ids(groups)).toEqual([['a', 'b'], ['c']]);
  });

  it('keeps apart the projects of a post about several', () => {
    const groups = groupProposals(
      [item('a', 20, 'Alpha'), item('b', 20, 'Beta'), item('c', 21, 'Gamma', { replyTo: 20 })],
      [],
    );
    expect(ids(groups)).toEqual([['a'], ['b'], ['c']]);
  });

  it('groups by card: the one the worker matched, or one made since for the same project', () => {
    const cards = [{ id: 'card-var', name: 'Variational', links: ['https://variational.io'] }];
    const groups = groupProposals(
      [
        item('a', 30, 'Variational Omni', { projectId: 'card-var' }),
        item('b', 31, 'Variational'),
        item('c', 32, 'Variational Omni', { links: ['https://omni.variational.io'] }),
        item('d', 33, 'Gone', { projectId: 'deleted-card' }),
      ],
      cards,
    );
    expect(groups.map((group) => [group.cardId, group.items.map((i) => i.id)])).toEqual([
      ['card-var', ['a', 'b', 'c']],
      [null, ['d']],
    ]);
  });
});

import { describe, expect, it } from 'vitest';
import { FRONT_PAGE_STORIES, frontPage, type FrontPageStory } from './front-page.ts';

const NOW = new Date('2026-12-29T20:00:00Z');
const story = (id: string, extra: Partial<FrontPageStory> = {}, hoursAgo = 1): FrontPageStory => ({
  id,
  reach: 'crypto',
  importance: 2,
  sources: 1,
  lastPostedAt: new Date(NOW.getTime() - hoursAgo * 3_600_000),
  hasImage: false,
  ...extra,
});
const ids = (stories: readonly FrontPageStory[]): string[] => frontPage(stories, NOW).map((s) => s.id);

describe('frontPage', () => {
  it('puts the important, the told by many, the pictured and the recent first', () => {
    expect(ids([story('plain'), story('important', { importance: 3 })])).toEqual(['important', 'plain']);
    expect(ids([story('plain'), story('told', { sources: 2 })])).toEqual(['told', 'plain']);
    expect(ids([story('plain'), story('pictured', { hasImage: true })])).toEqual(['pictured', 'plain']);
    expect(ids([story('old', {}, 12), story('new')])).toEqual(['new', 'old']);
  });

  it('lets a fresh story pass an important one of the day before', () => {
    expect(ids([story('yesterday', { importance: 3 }, 30), story('fresh')])).toEqual(['fresh', 'yesterday']);
  });

  it('holds five stories, one at most from outside crypto, none older than two days', () => {
    const world = ['w1', 'w2', 'w3'].map((id) => story(id, { reach: 'world', importance: 3 }));
    const crypto = ['c1', 'c2', 'c3', 'c4'].map((id) => story(id));
    const chosen = ids([...crypto, ...world, story('gone', { importance: 3 }, 49)]);
    expect(chosen).toEqual(['w1', 'c1', 'c2', 'c3', 'c4']);
    expect(chosen).toHaveLength(FRONT_PAGE_STORIES);
  });

  it('gives the main place to a story with a picture', () => {
    const told = story('told', { importance: 3 });
    expect(ids([told, story('pictured', { hasImage: true, importance: 1 }), story('plain')])).toEqual([
      'pictured',
      'told',
      'plain',
    ]);
  });

  it('is empty without news', () => {
    expect(frontPage([], NOW)).toEqual([]);
  });
});

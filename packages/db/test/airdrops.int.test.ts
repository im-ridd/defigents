import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  adoptAirdropProposals,
  airdropCandidateRefs,
  airdropCardsOfPost,
  airdropFactTargets,
  airdropOrphanProposals,
  newestAirdropPost,
  pendingAirdropPosts,
  recordAirdropPosts,
  recordAirdropReadingFailure,
  saveAirdropFacts,
  saveAirdropReading,
  type AirdropFactsRecord,
  type AirdropPostRecord,
} from '../src/airdrops.ts';
import type { DatabaseHandle } from '../src/client.ts';
import { withUser } from '../src/context.ts';
import { airdropCandidates, airdropFacts, airdropPosts, airdropProposals } from '../src/schema/index.ts';
import { appDatabase, expectDbRefusal, ownerClient } from './helpers.ts';

const INSUFFICIENT_PRIVILEGE = '42501';

let handle: DatabaseHandle;

beforeAll(() => {
  handle = appDatabase();
});

afterAll(async () => {
  await handle.close();
});

/** A source of its own for each test, so the tests share no posts. */
function newSource(): string {
  return `telegram:test_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
}

function post(id: number, text = `Post ${id}`, replyTo: number | null = null): AirdropPostRecord {
  return {
    id,
    postedAt: new Date(Date.UTC(2026, 10, 1, 0, id)),
    text,
    url: `https://t.me/example/${id}`,
    replyTo,
  };
}

async function postRow(source: string, id: number) {
  const [row] = await handle.db
    .select()
    .from(airdropPosts)
    .where(and(eq(airdropPosts.source, source), eq(airdropPosts.postId, id)));
  return row;
}

describe('airdrop posts', () => {
  it('stores new posts once, and those without text as skipped', async () => {
    const source = newSource();
    expect(await recordAirdropPosts(handle.db, source, [post(1), post(2, '  ')])).toBe(2);
    expect(await recordAirdropPosts(handle.db, source, [post(1), post(3)])).toBe(1);
    expect((await postRow(source, 1))?.state).toBe('pending');
    expect((await postRow(source, 2))?.state).toBe('skipped');
    expect(await newestAirdropPost(handle.db, source)).toBe(3);
    expect(await newestAirdropPost(handle.db, newSource())).toBeNull();
  });

  it('leaves out malformed sources, posts and links', async () => {
    expect(await recordAirdropPosts(handle.db, 'manual', [post(1)])).toBe(0);
    const source = newSource();
    const future = { ...post(1), postedAt: new Date(Date.now() + 86_400_000) };
    const plainLink = { ...post(2), url: 't.me/example/2' };
    expect(await recordAirdropPosts(handle.db, source, [future, plainLink, { ...post(3), id: 0 }])).toBe(0);
  });

  it('lists the pending posts oldest first', async () => {
    const source = newSource();
    await recordAirdropPosts(handle.db, source, [post(5), post(4), post(6, '')]);
    const pending = (await pendingAirdropPosts(handle.db, 1000)).filter((p) => p.source === source);
    expect(pending.map((p) => p.id)).toEqual([4, 5]);
  });

  it('cannot be written directly by the app role', async () => {
    await expectDbRefusal(
      handle.db.insert(airdropPosts).values({ ...post(1), source: newSource(), postId: 1, state: 'pending' }),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
  });
});

describe('airdrop readings', () => {
  it('saves a reading once, with its proposals', async () => {
    const source = newSource();
    await recordAirdropPosts(handle.db, source, [post(1)]);
    const reading = {
      kind: 'new_airdrop',
      summary: 'A new perp DEX.',
      proposals: [
        { projectId: null, candidateId: null, name: 'Example Perp', project: { name: 'Example Perp' } },
        { projectId: randomUUID(), candidateId: null, name: 'Gone card', project: { name: 'Gone card' } },
      ],
    };
    expect(await saveAirdropReading(handle.db, source, 1, reading)).toBe(2);
    expect(await saveAirdropReading(handle.db, source, 1, reading)).toBeNull();
    const row = await postRow(source, 1);
    expect(row).toMatchObject({ state: 'read', kind: 'new_airdrop', summary: 'A new perp DEX.' });
    const proposals = await handle.db.select().from(airdropProposals).where(eq(airdropProposals.source, source));
    expect(proposals.map((p) => [p.name, p.projectId, p.state])).toEqual(
      expect.arrayContaining([
        ['Example Perp', null, 'open'],
        ['Gone card', null, 'open'],
      ]),
    );
    // Neither has a card: each is the first signal of a new candidate of the radar (A8c).
    expect(new Set(proposals.map((p) => p.candidateId)).size).toBe(2);
    expect(proposals.every((p) => p.candidateId !== null)).toBe(true);
  });

  it('adds the signals of a project to its candidate, and adopts the proposals from before the radar', async () => {
    const source = newSource();
    await recordAirdropPosts(handle.db, source, [post(1, 'Alpha https://alpha.example'), post(2), post(3)]);
    const name = `Alpha ${randomUUID().slice(0, 8)}`;
    const first = { projectId: null, candidateId: null, name, project: { name, links: ['https://alpha.example'] } };
    await saveAirdropReading(handle.db, source, 1, { kind: 'new_airdrop', summary: 's', proposals: [first] });
    const candidate = (await airdropCandidateRefs(handle.db)).find((c) => c.name === name);
    expect(candidate?.links).toEqual(['https://alpha.example']);
    const again = { ...first, candidateId: candidate?.id ?? null };
    await saveAirdropReading(handle.db, source, 2, { kind: 'airdrop_update', summary: 's', proposals: [again] });
    const signals = await handle.db
      .select()
      .from(airdropProposals)
      .where(eq(airdropProposals.candidateId, candidate?.id ?? ''));
    expect(signals).toHaveLength(2);

    // A proposal stored before the radar, as the worker finds it.
    const owner = await ownerClient();
    try {
      await owner.query(`UPDATE airdrop_posts SET state = 'read' WHERE source = $1 AND post_id = 3`, [source]);
      await owner.query(
        `INSERT INTO airdrop_proposals (source, post_id, name, project) VALUES ($1, 3, 'Old one', '{}')`,
        [source],
      );
    } finally {
      await owner.end();
    }
    const orphans = (await airdropOrphanProposals(handle.db)).filter((o) => o.source === source);
    expect(orphans.map((o) => o.name)).toEqual(['Old one']);
    const ids = orphans.map((o) => o.id);
    const adopted = await adoptAirdropProposals(handle.db, ids, null, 'Old one');
    expect(adopted).not.toBeNull();
    expect(await adoptAirdropProposals(handle.db, ids, null, 'Old one')).toBeNull();
    const [row] = await handle.db
      .select()
      .from(airdropCandidates)
      .where(eq(airdropCandidates.id, adopted ?? ''));
    expect(row).toMatchObject({ name: 'Old one', state: 'new', note: '' });
  });

  it('gives up on a post after the attempts allowed', async () => {
    const source = newSource();
    await recordAirdropPosts(handle.db, source, [post(1)]);
    await recordAirdropReadingFailure(handle.db, source, 1, 'rate limited', 2);
    expect(await postRow(source, 1)).toMatchObject({ state: 'pending', attempts: 1, lastError: 'rate limited' });
    await recordAirdropReadingFailure(handle.db, source, 1, 'rate limited again', 2);
    expect(await postRow(source, 1)).toMatchObject({ state: 'failed', attempts: 2 });
  });

  it('finds the cards a post is about', async () => {
    const source = newSource();
    await recordAirdropPosts(handle.db, source, [post(1)]);
    const owner = await ownerClient();
    try {
      const name = `Card ${randomUUID().slice(0, 8)}`;
      const card = await owner.query<{ id: string }>(
        `INSERT INTO airdrop_projects (name, category, status, source_url) VALUES ($1, 'other', 'farming', $2) RETURNING id`,
        [name, post(1).url],
      );
      const id = card.rows[0]?.id;
      expect(await airdropCardsOfPost(handle.db, source, 1)).toEqual([id]);
      expect(await airdropCardsOfPost(handle.db, source, 2)).toEqual([]);
      await owner.query('DELETE FROM airdrop_projects WHERE id = $1', [id]);
    } finally {
      await owner.end();
    }
  });
});

describe('operator functions', () => {
  it('answer nothing to an account that is not the platform own', async () => {
    const userId = randomUUID();
    const result = await withUser(handle.db, userId, (tx) =>
      tx.execute<{ added: number | null; decided: boolean }>(
        sql`select app.airdrop_add_post('text', null) as added,
                   app.airdrop_decide_proposal(${randomUUID()}, 'approved', null) as decided`,
      ),
    );
    expect(result.rows[0]).toEqual({ added: null, decided: false });
  });
});

describe('airdrop facts', () => {
  const facts: AirdropFactsRecord = {
    defillamaSlug: 'example-perp',
    defillamaName: 'Example Perp',
    matchedBy: 'name',
    tvlUsd: '20390860.5',
    tvlChange30d: '-12.5',
    firstTvlAt: new Date('2026-10-01T00:00:00Z'),
    raises: [
      {
        at: '2026-05-20T00:00:00.000Z',
        round: 'Seed',
        amountUsd: '1500000',
        valuationUsd: null,
        leadInvestors: ['Fund Alpha'],
        otherInvestors: [],
      },
    ],
    hacks: [],
    coingeckoId: null,
    tokenSymbol: null,
    tokenPriceUsd: null,
    marketCapUsd: null,
  };

  it('replaces and forgets the facts of a card, which the app role only reads', async () => {
    const owner = await ownerClient();
    try {
      const name = `Facts ${randomUUID().slice(0, 8)}`;
      const card = await owner.query<{ id: string }>(
        `INSERT INTO airdrop_projects (name, category, status, defillama_slug) VALUES ($1, 'perp_dex', 'farming', 'example-perp') RETURNING id`,
        [name],
      );
      const id = card.rows[0]?.id ?? '';
      expect((await airdropFactTargets(handle.db)).find((t) => t.id === id)).toEqual({
        id,
        name,
        defillamaSlug: 'example-perp',
        coingeckoId: null,
      });
      expect(await saveAirdropFacts(handle.db, id, facts)).toBe(true);
      expect(await saveAirdropFacts(handle.db, id, { ...facts, tvlUsd: '1', coingeckoId: 'example' })).toBe(true);
      const [row] = await handle.db.select().from(airdropFacts).where(eq(airdropFacts.projectId, id));
      expect(row).toMatchObject({ tvlUsd: '1', tvlChange30d: '-12.5', coingeckoId: 'example', matchedBy: 'name' });
      expect(row?.raises[0]?.leadInvestors).toEqual(['Fund Alpha']);
      expect(await saveAirdropFacts(handle.db, id, null)).toBe(true);
      expect(await handle.db.select().from(airdropFacts).where(eq(airdropFacts.projectId, id))).toEqual([]);
      expect(await saveAirdropFacts(handle.db, randomUUID(), facts)).toBe(false);
      await expectDbRefusal(
        handle.db.insert(airdropFacts).values({ projectId: id }),
        /permission denied/,
        INSUFFICIENT_PRIVILEGE,
      );
      await owner.query('DELETE FROM airdrop_projects WHERE id = $1', [id]);
    } finally {
      await owner.end();
    }
  });
});

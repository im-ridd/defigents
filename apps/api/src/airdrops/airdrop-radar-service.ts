import {
  candidateState,
  type AirdropCandidateBody,
  type AirdropCandidateResponse,
  type AirdropCandidatesResponse,
  type AirdropCandidateSummary,
  type AirdropMergeBody,
  type AirdropMergeTarget,
  type CandidateState,
  type ProposedProject,
} from '@defigents/api-contract';
import { projectKey, similarNames } from '@defigents/core';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import { kindOf, MANUAL_SOURCE, projectOf } from './airdrop-inbox-service.ts';
import type { AirdropRadarRepository, CandidateRow, NamedRow, SignalRow } from './airdrop-radar-repository.ts';

export interface AirdropRadarDeps {
  readonly radar: AirdropRadarRepository;
  /** Whether the account is the platform's own (ADR 0031). */
  readonly isCurator: (userId: string) => Promise<boolean>;
}

function stateOf(state: string): CandidateState {
  const parsed = candidateState.safeParse(state);
  return parsed.success ? parsed.data : 'new';
}

/** The newest value the posts give, newest post last; null when none does. */
function newest<T>(projects: readonly ProposedProject[], pick: (project: ProposedProject) => T | null): T | null {
  for (let i = projects.length - 1; i >= 0; i--) {
    const project = projects[i];
    const value = project ? pick(project) : null;
    if (value !== null) return value;
  }
  return null;
}

/**
 * A candidate as the radar lists it, from its posts (oldest first): when it was named, what the
 * newest post says, and how many posts came after the operator last decided on it.
 */
export function candidateSummary(
  candidate: CandidateRow,
  signals: readonly SignalRow[],
  similarTo: string | null,
): AirdropCandidateSummary {
  const projects = signals.map(projectOf);
  const first = signals[0];
  const last = signals.at(-1);
  return {
    id: candidate.id,
    name: candidate.name,
    state: stateOf(candidate.state),
    stateAt: candidate.stateAt.toISOString(),
    note: candidate.note,
    projectId: candidate.projectId,
    posts: signals.length,
    newPosts: signals.filter((signal) => signal.postedAt > candidate.stateAt).length,
    firstPostedAt: (first?.postedAt ?? candidate.createdAt).toISOString(),
    lastPostedAt: (last?.postedAt ?? candidate.createdAt).toISOString(),
    kind: last ? kindOf(last.kind) : null,
    summary: last?.summary ?? null,
    status: newest(projects, (project) => project.status),
    category: newest(projects, (project) => (project.category === 'other' ? null : project.category)),
    why: newest(projects, (project) => (project.why.trim() === '' ? null : project.why)),
    pasted: signals.some((signal) => signal.source === MANUAL_SOURCE),
    similarTo,
  };
}

/** Two names that are, or may be, the same project (the same key, or A7's similar names). */
const alike = (a: string, b: string): boolean => projectKey(a) === projectKey(b) || similarNames(a, b);

/** A card, else another open candidate, whose name looks like the candidate's (A7's hint). */
function similarTo(
  candidate: CandidateRow,
  others: readonly CandidateRow[],
  cards: readonly NamedRow[],
): string | null {
  const looksLike = (other: NamedRow): boolean => alike(candidate.name, other.name);
  const card = cards.find(looksLike);
  if (card) return card.name;
  return others.find((other) => other.id !== candidate.id && other.state !== 'card' && looksLike(other))?.name ?? null;
}

/** Where a candidate can be merged: similar names first, then candidates and cards by name. */
export function mergeTargets(
  name: string,
  candidates: readonly NamedRow[],
  cards: readonly NamedRow[],
): AirdropMergeTarget[] {
  const targets = [
    ...candidates.map((c) => ({ kind: 'candidate' as const, id: c.id, name: c.name })),
    ...cards.map((c) => ({ kind: 'card' as const, id: c.id, name: c.name })),
  ].map((target) => ({ ...target, similar: alike(name, target.name) }));
  return targets.sort((a, b) => Number(b.similar) - Number(a.similar) || a.name.localeCompare(b.name));
}

/**
 * The radar (Fase 2 A8c, ADR 0038): the projects the channel names as opportunities, without a card,
 * for the platform's own account to decide on. Anyone else finds nothing.
 */
export class AirdropRadarService {
  readonly #deps: AirdropRadarDeps;

  constructor(deps: AirdropRadarDeps) {
    this.#deps = deps;
  }

  async #curator(session: SessionContext): Promise<string> {
    if (!(await this.#deps.isCurator(session.userId))) throw new NotFoundError('Not found');
    return session.userId;
  }

  async list(session: SessionContext): Promise<AirdropCandidatesResponse> {
    const read = await this.#deps.radar.radar(await this.#curator(session));
    const signals = new Map<string, SignalRow[]>();
    for (const signal of read.signals) {
      const own = signals.get(signal.candidateId) ?? [];
      own.push(signal);
      signals.set(signal.candidateId, own);
    }
    const candidates = read.candidates.map((candidate) =>
      candidateSummary(candidate, signals.get(candidate.id) ?? [], similarTo(candidate, read.candidates, read.cards)),
    );
    return { candidates: candidates.toSorted((a, b) => b.lastPostedAt.localeCompare(a.lastPostedAt)) };
  }

  async candidate(session: SessionContext, id: string): Promise<AirdropCandidateResponse> {
    const read = await this.#deps.radar.candidate(await this.#curator(session), id);
    if (!read) throw new NotFoundError('Candidate not found');
    const { candidate, signals } = read;
    return {
      ...candidateSummary(candidate, signals, similarTo(candidate, read.candidates, read.cards)),
      signals: signals.toReversed().map((signal) => ({
        id: signal.id,
        kind: kindOf(signal.kind),
        summary: signal.summary,
        postedAt: signal.postedAt.toISOString(),
        source: signal.source,
        project: projectOf(signal),
        postText: signal.postText,
        postUrl: signal.postUrl,
      })),
      targets: mergeTargets(candidate.name, read.candidates, read.cards),
    };
  }

  async update(session: SessionContext, id: string, body: AirdropCandidateBody): Promise<void> {
    const userId = await this.#curator(session);
    if (!(await this.#deps.radar.update(userId, id, body.state ?? null, body.note ?? null))) {
      throw new NotFoundError('Candidate not found');
    }
  }

  async merge(session: SessionContext, id: string, body: AirdropMergeBody): Promise<void> {
    const userId = await this.#curator(session);
    const into = body.into === 'card' ? { candidate: null, card: body.id } : { candidate: body.id, card: null };
    if (!(await this.#deps.radar.merge(userId, id, into))) throw new NotFoundError('Candidate not found');
  }
}

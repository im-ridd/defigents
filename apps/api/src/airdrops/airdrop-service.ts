import type {
  AirdropCardBody,
  AirdropCardResponse,
  AirdropsResponse,
  AirdropSummary,
  AirdropTrackingBody,
  AirdropUpdateBody,
  MembershipRole,
} from '@defigents/api-contract';
import type { TenantContext } from '@defigents/db';
import type { SessionContext } from '../auth/session.ts';
import { ForbiddenError, NotFoundError } from '../errors.ts';
import type {
  AirdropRepository,
  CardRecord,
  ProjectRow,
  TaskRow,
  TrackingInput,
  TrackingRecord,
  TrackingRow,
} from './airdrop-repository.ts';
import {
  activityView,
  byUrgency,
  costView,
  countDone,
  factsView,
  isTaskDone,
  keptIds,
  mergeTasksDone,
  nextDeadline,
  sortedDeadlines,
  tradingView,
  type FeePrices,
} from './airdrop-views.ts';

export interface AirdropDeps {
  readonly airdrops: AirdropRepository;
  readonly membershipRole: (userId: string, tenantId: string) => Promise<MembershipRole | undefined>;
  readonly now?: () => Date;
  /** Asks the worker to read the cards' facts now (A3); absent = next round (every 6 hours). */
  readonly refreshFacts?: (() => Promise<void>) | undefined;
  /** Asks the worker to read the wallets' trading on the venues now (A5); absent = next round (hourly). */
  readonly refreshVenues?: (() => Promise<void>) | undefined;
  /** Decimals and day prices of the fee assets (A4); absent = the fees count as unpriced. */
  readonly feePrices?: ((assetIds: readonly string[]) => Promise<FeePrices>) | undefined;
}

const NO_PRICES: FeePrices = { decimals: new Map(), priceAt: () => undefined };

/** The later of two moments, if any. */
function latest(a: Date | undefined, b: Date | null | undefined): Date | undefined {
  if (b === null || b === undefined) return a;
  return a === undefined || b > a ? b : a;
}

const WRITERS = new Set<MembershipRole>(['owner', 'admin']);

function summary(
  project: ProjectRow,
  tasks: readonly TaskRow[],
  tracking: TrackingRow | undefined,
  now: Date,
  lastActivity: Date | undefined,
) {
  return {
    id: project.id,
    name: project.name,
    ticker: project.ticker,
    category: project.category,
    status: project.status,
    chains: [...project.chains],
    raisedUsd: project.raisedUsd,
    cost: project.cost,
    nextDeadline: nextDeadline(project.deadlines, now),
    tasks: tasks.length,
    tasksDone: tracking ? countDone(tasks, tracking.tasksDone, now) : 0,
    tracking: tracking?.state ?? null,
    lastActivityAt: lastActivity ?? null,
    updatedAt: project.updatedAt,
  };
}

const toView = (s: ReturnType<typeof summary>): AirdropSummary => ({
  ...s,
  lastActivityAt: s.lastActivityAt?.toISOString() ?? null,
  updatedAt: s.updatedAt.toISOString(),
});

/** The card as the curation function takes it. */
export function cardRecord(body: AirdropCardBody): CardRecord {
  return {
    name: body.name,
    ticker: body.ticker,
    category: body.category,
    status: body.status,
    chains: [...new Set(body.chains)],
    raised_usd: body.raisedUsd,
    backers: [...new Set(body.backers)],
    cost: body.cost,
    why: body.why,
    links: body.links,
    deadlines: sortedDeadlines(body.deadlines),
    source_url: body.sourceUrl,
    defillama_slug: body.defillama,
    coingecko_id: body.coingecko,
    contracts: [...new Set(body.contracts)],
    venue: body.venue ?? null,
    tasks: body.tasks,
  };
}

/**
 * Airdrops (Fase 2, ADR 0037): the catalog shared by every workspace, what each workspace does about
 * a card (any member reads, owners and admins change), and the curation of the catalog by the
 * platform's own account (anyone else finds nothing).
 */
export class AirdropService {
  readonly #deps: AirdropDeps;
  readonly #now: () => Date;

  constructor(deps: AirdropDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async #access(session: SessionContext, tenantId: string, write: boolean): Promise<TenantContext> {
    const role = await this.#deps.membershipRole(session.userId, tenantId);
    if (role === undefined) throw new NotFoundError('Workspace not found');
    if (write && !WRITERS.has(role)) throw new ForbiddenError('Only owners and admins can change what is tracked');
    return { tenantId, userId: session.userId };
  }

  async list(session: SessionContext, tenantId: string): Promise<AirdropsResponse> {
    const ctx = await this.#access(session, tenantId, false);
    const read = await this.#deps.airdrops.catalog(ctx);
    const now = this.#now();
    const tasks = Map.groupBy(read.tasks, (t) => t.projectId);
    const tracking = new Map(read.tracking.map((t) => [t.projectId, t]));
    const projects = read.projects
      .map((p) => summary(p, tasks.get(p.id) ?? [], tracking.get(p.id), now, read.lastActivity.get(p.id)))
      .toSorted(byUrgency)
      .map(toView);
    return { projects };
  }

  async card(session: SessionContext, tenantId: string, projectId: string): Promise<AirdropCardResponse> {
    const ctx = await this.#access(session, tenantId, false);
    const now = this.#now();
    const read = await this.#deps.airdrops.card(ctx, projectId, now);
    if (!read) throw new NotFoundError('Airdrop not found');
    const { project, tasks, tracking, activity } = read;
    const feeAssets = [...new Set(activity.map((row) => row.feeAssetId))];
    const prices = feeAssets.length > 0 && this.#deps.feePrices ? await this.#deps.feePrices(feeAssets) : NO_PRICES;
    const doneAt = (id: string): Date | undefined => {
      const at = tracking?.tasksDone[id];
      return at === undefined ? undefined : new Date(at);
    };
    const onChain = project.contracts.length > 0 ? activityView(activity, prices, tracking?.spentUsd ?? null) : null;
    const trading = project.venue !== null && read.trading ? tradingView(project.venue, read.trading) : null;
    return {
      ...toView(summary(project, tasks, tracking, now, latest(activity.at(-1)?.ts, read.trading?.totals.lastAt))),
      backers: [...project.backers],
      why: project.why,
      links: [...project.links],
      deadlines: sortedDeadlines(project.deadlines),
      sourceUrl: project.sourceUrl,
      defillama: project.defillamaSlug,
      coingecko: project.coingeckoId,
      facts: read.facts ? factsView(read.facts) : null,
      contracts: [...project.contracts],
      activity: onChain,
      venue: project.venue,
      trading,
      costs: tracking
        ? costView([onChain?.feesUsd ?? null, trading?.feesUsd ?? null, tracking.spentUsd], tracking.points)
        : null,
      taskList: tasks.map((t) => ({
        id: t.id,
        title: t.title,
        url: t.url,
        repeat: t.repeat,
        done: isTaskDone(t.repeat, doneAt(t.id), now),
      })),
      updates: read.updates.map((u) => ({ ...u, postedAt: u.postedAt.toISOString() })),
      mine: tracking
        ? {
            state: tracking.state,
            walletIds: keptIds(tracking.walletIds, read.walletIds),
            spentUsd: tracking.spentUsd,
            points: tracking.points,
            notes: tracking.notes,
            updatedAt: tracking.updatedAt.toISOString(),
          }
        : null,
      createdAt: project.createdAt.toISOString(),
    };
  }

  async track(session: SessionContext, tenantId: string, projectId: string, body: AirdropTrackingBody): Promise<void> {
    const ctx = await this.#access(session, tenantId, true);
    const now = this.#now();
    const build = ({ tasks, previous, walletIds }: TrackingInput): TrackingRecord => ({
      state: body.state,
      walletIds: keptIds(body.walletIds, walletIds),
      tasksDone: mergeTasksDone(tasks, previous?.tasksDone ?? {}, body.tasksDone, now),
      spentUsd: body.spentUsd,
      points: body.points ?? null,
      notes: body.notes === null || body.notes === '' ? null : body.notes,
    });
    const saved = await this.#deps.airdrops.saveTracking(ctx, projectId, build);
    if (saved === undefined) throw new NotFoundError('Airdrop not found');
    if (saved.venue !== null && body.state !== 'skipped') await this.#deps.refreshVenues?.();
  }

  async untrack(session: SessionContext, tenantId: string, projectId: string): Promise<void> {
    const ctx = await this.#access(session, tenantId, true);
    if (!(await this.#deps.airdrops.removeTracking(ctx, projectId))) throw new NotFoundError('Not tracked');
  }

  async #curator(session: SessionContext): Promise<string> {
    if (!(await this.#deps.airdrops.isCurator(session.userId))) throw new NotFoundError('Not found');
    return session.userId;
  }

  async createCard(session: SessionContext, body: AirdropCardBody): Promise<{ id: string }> {
    const userId = await this.#curator(session);
    const id = await this.#deps.airdrops.saveCard(userId, undefined, cardRecord(body));
    if (id === undefined) throw new NotFoundError('Not found');
    await this.#deps.refreshFacts?.();
    return { id };
  }

  async updateCard(session: SessionContext, projectId: string, body: AirdropCardBody): Promise<{ id: string }> {
    const userId = await this.#curator(session);
    const id = await this.#deps.airdrops.saveCard(userId, projectId, cardRecord(body));
    if (id === undefined) throw new NotFoundError('Airdrop not found');
    await this.#deps.refreshFacts?.();
    return { id };
  }

  async deleteCard(session: SessionContext, projectId: string): Promise<void> {
    const userId = await this.#curator(session);
    if (!(await this.#deps.airdrops.deleteCard(userId, projectId))) throw new NotFoundError('Airdrop not found');
  }

  async addUpdate(session: SessionContext, projectId: string, body: AirdropUpdateBody): Promise<{ id: string }> {
    const userId = await this.#curator(session);
    const id = await this.#deps.airdrops.addUpdate(userId, projectId, {
      postedAt: body.postedAt === undefined ? this.#now() : new Date(body.postedAt),
      text: body.text,
      sourceUrl: body.sourceUrl,
    });
    if (id === undefined) throw new NotFoundError('Airdrop not found');
    return { id };
  }

  async deleteUpdate(session: SessionContext, projectId: string, updateId: string): Promise<void> {
    const userId = await this.#curator(session);
    if (!(await this.#deps.airdrops.deleteUpdate(userId, projectId, updateId))) {
      throw new NotFoundError('Update not found');
    }
  }
}

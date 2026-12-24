import type {
  AirdropCardBody,
  AirdropCardResponse,
  AirdropLink,
  AirdropLogoBody,
  AirdropsResponse,
  AirdropSummary,
  AirdropTrackingBody,
  AirdropUpdateBody,
  MembershipRole,
} from '@defigents/api-contract';
import type { TenantContext } from '@defigents/db';
import type { SessionContext } from '../auth/session.ts';
import { ForbiddenError, NotFoundError } from '../errors.ts';
import { farmingView, farmLog, taskLogChanges } from './airdrop-farming.ts';
import { logoBytes } from './airdrop-logo.ts';
import type {
  AirdropRepository,
  CardRecord,
  FarmedRow,
  LogoRow,
  ProjectRow,
  StoredLink,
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
  utcDay,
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
  /** Asks the worker to read the points of the programs read by address now (A10); absent = next round. */
  readonly refreshPoints?: (() => Promise<void>) | undefined;
  /** Decimals and day prices of the fees (A4), each at its moment; absent = the fees count as unpriced. */
  readonly feePrices?:
    ((fees: readonly { readonly feeAssetId: string; readonly ts: Date }[]) => Promise<FeePrices>) | undefined;
}

const NO_PRICES: FeePrices = { decimals: new Map(), priceAt: () => undefined };
const DAY_MS = 86_400_000;
/** The days farmed a card shows. */
const LOG_SHOWN = 60;
const NOT_FARMED: FarmedRow = {
  pointsDay: null,
  pointsWeekAgo: null,
  pointsRead: false,
  notedDay: null,
  taskDay: null,
};

/** The later of two days, if any. */
const laterDay = (a: string | null, b: string | null): string | null => (a === null || (b !== null && b > a) ? b : a);

/** The later of two moments, if any. */
function latest(a: Date | undefined, b: Date | null | undefined): Date | undefined {
  if (b === null || b === undefined) return a;
  return a === undefined || b > a ? b : a;
}

const WRITERS = new Set<MembershipRole>(['owner', 'admin']);

interface SummaryInput {
  readonly tasks: readonly TaskRow[];
  readonly tracking: TrackingRow | undefined;
  readonly now: Date;
  readonly lastActivity: Date | undefined;
  readonly logoAt: Date | undefined;
  readonly farmed: FarmedRow;
}

function summary(project: ProjectRow, { tasks, tracking, now, lastActivity, logoAt, farmed }: SummaryInput) {
  return {
    id: project.id,
    name: project.name,
    ticker: project.ticker,
    category: project.category,
    status: project.status,
    chains: [...project.chains],
    raisedUsd: project.raisedUsd,
    cost: project.cost,
    tagline: project.tagline,
    priority: project.priority,
    published: project.published,
    logoVersion: logoAt === undefined ? null : String(logoAt.getTime()),
    nextDeadline: nextDeadline(project.deadlines, now),
    tasks: tasks.length,
    tasksDone: tracking ? countDone(tasks, tracking.tasksDone, now) : 0,
    tracking: tracking?.state ?? null,
    lastActivityAt: lastActivity ?? null,
    points: tracking?.points ?? null,
    pointsDay: farmed.pointsDay,
    pointsWeekAgo: farmed.pointsWeekAgo,
    pointsSource: project.pointsSource,
    pointsRead: farmed.pointsRead,
    lastFarmedDay: laterDay(farmed.notedDay, farmed.taskDay),
    updatedAt: project.updatedAt,
  };
}

const toView = (s: ReturnType<typeof summary>): AirdropSummary => ({
  ...s,
  lastActivityAt: s.lastActivityAt?.toISOString() ?? null,
  updatedAt: s.updatedAt.toISOString(),
});

/** What the card's own reads say the workspace farmed, as the list reads it for every card. */
function farmedOfCard(
  points: readonly { day: string; points: string; read: boolean }[],
  taskLog: readonly { day: string }[],
  now: Date,
): FarmedRow {
  const weekAgo = utcDay(new Date(now.getTime() - 7 * DAY_MS));
  return {
    pointsDay: points.at(-1)?.day ?? null,
    pointsWeekAgo: points.findLast((p) => p.day <= weekAgo)?.points ?? null,
    pointsRead: points.at(-1)?.read ?? false,
    notedDay: points.findLast((p) => !p.read)?.day ?? null,
    taskDay: taskLog.reduce<string | null>((last, row) => laterDay(last, row.day), null),
  };
}

/** Links saved before A8 have no kind. */
const withKind = (link: StoredLink): AirdropLink => ({ label: link.label, url: link.url, kind: link.kind ?? 'other' });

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
    points_source: body.pointsSource ?? null,
    tagline: body.tagline ?? null,
    priority: body.priority ?? null,
    risks: body.risks ?? [],
    requirements: [...new Set(body.requirements ?? [])],
    capital: body.capital ?? null,
    time_needed: body.timeNeeded ?? null,
    key_facts: body.keyFacts ?? [],
    reviewed_at: body.reviewedAt ?? null,
    referral: body.referral
      ? { url: body.referral.url, code: body.referral.code ?? null, benefit: body.referral.benefit ?? null }
      : null,
    published: body.published ?? null,
    tasks: body.tasks.map((task) => ({ ...task, kind: task.kind ?? 'other', trading: task.trading ?? null })),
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

  /** Whether the account sees drafts (A8): only the curator does. Asked only when there are drafts. */
  async #seesDrafts(session: SessionContext, projects: readonly ProjectRow[]): Promise<boolean> {
    return projects.some((p) => !p.published) && (await this.#deps.airdrops.isCurator(session.userId));
  }

  async list(session: SessionContext, tenantId: string): Promise<AirdropsResponse> {
    const ctx = await this.#access(session, tenantId, false);
    const now = this.#now();
    const read = await this.#deps.airdrops.catalog(ctx, utcDay(new Date(now.getTime() - 7 * DAY_MS)));
    const tasks = Map.groupBy(read.tasks, (t) => t.projectId);
    const tracking = new Map(read.tracking.map((t) => [t.projectId, t]));
    const drafts = await this.#seesDrafts(session, read.projects);
    const projects = read.projects
      .filter((p) => p.published || drafts)
      .map((p) =>
        summary(p, {
          tasks: tasks.get(p.id) ?? [],
          tracking: tracking.get(p.id),
          now,
          lastActivity: read.lastActivity.get(p.id),
          logoAt: read.logos.get(p.id),
          farmed: read.farmed.get(p.id) ?? NOT_FARMED,
        }),
      )
      .toSorted(byUrgency)
      .map(toView);
    return { projects };
  }

  async card(session: SessionContext, tenantId: string, projectId: string): Promise<AirdropCardResponse> {
    const ctx = await this.#access(session, tenantId, false);
    const now = this.#now();
    const read = await this.#deps.airdrops.card(ctx, projectId, now);
    if (!read || !(read.project.published || (await this.#seesDrafts(session, [read.project])))) {
      throw new NotFoundError('Airdrop not found');
    }
    const { project, tasks, tracking, activity } = read;
    const prices = activity.length > 0 && this.#deps.feePrices ? await this.#deps.feePrices(activity) : NO_PRICES;
    const doneAt = (id: string): Date | undefined => {
      const at = tracking?.tasksDone[id];
      return at === undefined ? undefined : new Date(at);
    };
    const onChain = project.contracts.length > 0 ? activityView(activity, prices, tracking?.spentUsd ?? null) : null;
    const trading = project.venue !== null && read.trading ? tradingView(project.venue, read.trading) : null;
    return {
      ...toView(
        summary(project, {
          tasks,
          tracking,
          now,
          lastActivity: latest(activity.at(-1)?.ts, read.trading?.totals.lastAt),
          logoAt: read.logoAt,
          farmed: farmedOfCard(read.points, read.taskLog, now),
        }),
      ),
      backers: [...project.backers],
      why: project.why,
      risks: [...project.risks],
      requirements: [...project.requirements],
      capital: project.capital,
      timeNeeded: project.timeNeeded,
      keyFacts: [...project.keyFacts],
      reviewedAt: project.reviewedAt,
      referral: project.referral,
      links: project.links.map(withKind),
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
        kind: t.kind,
        trading: t.trading,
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
            accounts: tracking.accounts.map((a) => ({ ...a })),
            updatedAt: tracking.updatedAt.toISOString(),
          }
        : null,
      pointsHistory: read.points.map((p) => ({ day: p.day, points: p.points })),
      farming: farmingView(read.farmDays),
      farmLog: farmLog(read.taskLog, read.points, LOG_SHOWN),
      createdAt: project.createdAt.toISOString(),
    };
  }

  async track(session: SessionContext, tenantId: string, projectId: string, body: AirdropTrackingBody): Promise<void> {
    const ctx = await this.#access(session, tenantId, true);
    const now = this.#now();
    const build = ({ tasks, previous, walletIds }: TrackingInput): TrackingRecord => {
      const before = previous?.tasksDone ?? {};
      const tasksDone = mergeTasksDone(tasks, before, body.tasksDone, now);
      return {
        state: body.state,
        walletIds: keptIds(body.walletIds, walletIds),
        tasksDone,
        spentUsd: body.spentUsd,
        points: body.points ?? null,
        notes: body.notes === null || body.notes === '' ? null : body.notes,
        accounts: body.accounts ?? previous?.accounts ?? [],
        log: taskLogChanges(tasks, before, tasksDone, now),
      };
    };
    const saved = await this.#deps.airdrops.saveTracking(ctx, projectId, utcDay(now), build);
    if (saved === undefined) throw new NotFoundError('Airdrop not found');
    if (body.state === 'skipped') return;
    // A card read by address has its wallets read at once (A5 venues, A10 points).
    if (saved.venue !== null) await this.#deps.refreshVenues?.();
    if (saved.pointsSource !== null) await this.#deps.refreshPoints?.();
  }

  /** Notes the workspace's points as today's (A9): from the list, without opening the card. */
  async notePoints(session: SessionContext, tenantId: string, projectId: string, points: string): Promise<void> {
    const ctx = await this.#access(session, tenantId, true);
    if (!(await this.#deps.airdrops.notePoints(ctx, projectId, utcDay(this.#now()), points))) {
      throw new NotFoundError('Airdrop not found');
    }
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

  /** Publishes a draft, or takes a card back to draft (A8). */
  async publish(session: SessionContext, projectId: string, published: boolean): Promise<void> {
    const userId = await this.#curator(session);
    if (!(await this.#deps.airdrops.publish(userId, projectId, published)))
      throw new NotFoundError('Airdrop not found');
  }

  async setLogo(session: SessionContext, projectId: string, body: AirdropLogoBody): Promise<void> {
    const userId = await this.#curator(session);
    const bytes = logoBytes(body.mime, body.data);
    if (!(await this.#deps.airdrops.setLogo(userId, projectId, body.mime, bytes))) {
      throw new NotFoundError('Airdrop not found');
    }
  }

  async deleteLogo(session: SessionContext, projectId: string): Promise<void> {
    const userId = await this.#curator(session);
    if (!(await this.#deps.airdrops.deleteLogo(userId, projectId))) throw new NotFoundError('No logo');
  }

  /** A card's logo, for any account signed in (the catalog's logos are public material). */
  async logo(projectId: string): Promise<LogoRow> {
    const logo = await this.#deps.airdrops.logo(projectId);
    if (!logo) throw new NotFoundError('No logo');
    return logo;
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

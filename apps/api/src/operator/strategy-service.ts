import type { OperatorStrategiesResponse, OperatorStrategy, StrategyStage } from '@defigents/api-contract';
import type { AuditEvent, LatestRunRow, StrategyStageChange, TenantContext } from '@defigents/db';
import { nextStep, startModes } from '@defigents/strategies';
import { startContext, type CatalogEntry, type StrategyCatalog } from '../agents/strategy-catalog.ts';
import { strategyView } from '../agents/strategy-view.ts';
import { requireRecentReauth, type SessionContext } from '../auth/session.ts';
import type { SessionPolicy } from '../config.ts';
import { NotFoundError, StrategyStageError } from '../errors.ts';
import { evidenceOf, strategyResultsOf, type RunFigures } from './strategy-results.ts';

/**
 * The life of the strategies' versions in the Bot lab (Agents 4-8, ADR 0044): the operator moves a
 * version one stage at a time when what the stage asks is there, and retires it for good.
 * Publishing opens it to every workspace, so it asks for the passkey; retiring lowers the risk and
 * does not. Anyone else finds nothing here.
 */

export interface StrategyServiceDeps {
  readonly catalog: Pick<StrategyCatalog, 'entries' | 'register'>;
  readonly figures: (ctx: TenantContext) => Promise<RunFigures[]>;
  readonly backtests: () => Promise<LatestRunRow[]>;
  /** Writes a new stage; false when the version is no longer at the stage the caller saw. */
  readonly setStage: (userId: string, change: StrategyStageChange) => Promise<boolean>;
  readonly saveResults: (userId: string, strategy: string, version: number, results: unknown) => Promise<boolean>;
  /** The workspaces the operator owns, or undefined when the user is not the operator. */
  readonly operatorWorkspaces: (userId: string) => Promise<readonly string[] | undefined>;
  /** Writes a platform event into the audit of those workspaces. */
  readonly audit: (userId: string, tenantIds: readonly string[], event: AuditEvent) => Promise<void>;
  readonly policy: SessionPolicy;
  readonly now?: () => Date;
}

export interface VersionRef {
  readonly strategy: string;
  readonly version: number;
}

const UNKNOWN = 'Strategy version not found';
const MOVED = 'This version is no longer at the stage you saw: read it again';

function operatorView(entry: CatalogEntry, figures: readonly RunFigures[], runs: LatestRunRow[]): OperatorStrategy {
  const results = strategyResultsOf(entry, figures, runs);
  const step = nextStep(entry.stage, evidenceOf(entry, results));
  return {
    ...strategyView(entry.definition),
    stage: entry.stage,
    stageSince: entry.row?.stageSince.toISOString() ?? null,
    modes: startModes(startContext(entry, true)),
    changed: entry.changed,
    results,
    savedAt: entry.row?.resultsAt?.toISOString() ?? null,
    next: step === null ? null : { to: step.to, missing: [...step.missing], warnings: [...step.warnings] },
  };
}

export class StrategyService {
  readonly #deps: StrategyServiceDeps;

  constructor(deps: StrategyServiceDeps) {
    this.#deps = deps;
  }

  async overview(session: SessionContext): Promise<OperatorStrategiesResponse> {
    const workspaces = await this.#operator(session);
    return { strategies: await this.#views(session, workspaces) };
  }

  /** Moves a version to the stage after its own, with the results it has now. */
  async advance(session: SessionContext, ref: VersionRef, to: StrategyStage): Promise<OperatorStrategy> {
    const workspaces = await this.#operator(session);
    if (to === 'published') requireRecentReauth(session, this.#deps.policy, this.#deps.now?.() ?? new Date());
    // The definition the version leaves the backtests with is the one of the repository.
    await this.#deps.catalog.register();
    const version = await this.#version(session, workspaces, ref);
    if (version.next?.to !== to) throw new StrategyStageError(MOVED);
    if (version.next.missing.length > 0) throw new StrategyStageError(version.next.missing.join('. '));
    return this.#move(session, workspaces, version, to);
  }

  /** Retires a version for good: no new bot starts with it, the engine tells the bots that run it. */
  async retire(session: SessionContext, ref: VersionRef): Promise<OperatorStrategy> {
    const workspaces = await this.#operator(session);
    await this.#deps.catalog.register();
    const version = await this.#version(session, workspaces, ref);
    if (version.stage === 'retired') return version;
    return this.#move(session, workspaces, version, 'retired');
  }

  /** Saves the version's results as they are now, for the catalog the users will see. */
  async saveResults(session: SessionContext, ref: VersionRef): Promise<OperatorStrategy> {
    const workspaces = await this.#operator(session);
    await this.#deps.catalog.register();
    const { id, version, results } = await this.#version(session, workspaces, ref);
    if (!(await this.#deps.saveResults(session.userId, id, version, results))) throw new NotFoundError(UNKNOWN);
    return this.#version(session, workspaces, ref);
  }

  async #move(
    session: SessionContext,
    workspaces: readonly string[],
    { id, version, stage, results }: OperatorStrategy,
    to: StrategyStage,
  ): Promise<OperatorStrategy> {
    const change = { strategy: id, version, from: stage, to, results };
    if (!(await this.#deps.setStage(session.userId, change))) throw new StrategyStageError(MOVED);
    await this.#deps.audit(session.userId, workspaces, {
      action: 'agents.strategy-stage',
      target: `${id}@${String(version)}`,
      data: { from: stage, to },
    });
    return this.#version(session, workspaces, { strategy: id, version });
  }

  async #version(session: SessionContext, workspaces: readonly string[], ref: VersionRef): Promise<OperatorStrategy> {
    const found = (await this.#views(session, workspaces)).find(
      (s) => s.id === ref.strategy && s.version === ref.version,
    );
    if (found === undefined) throw new NotFoundError(UNKNOWN);
    return found;
  }

  async #views(session: SessionContext, workspaces: readonly string[]): Promise<OperatorStrategy[]> {
    const { catalog, backtests, figures } = this.#deps;
    const [entries, runs, ...perWorkspace] = await Promise.all([
      catalog.entries(),
      backtests(),
      ...workspaces.map((tenantId) => figures({ tenantId, userId: session.userId })),
    ]);
    return entries.map((entry) => operatorView(entry, perWorkspace.flat(), runs));
  }

  async #operator(session: SessionContext): Promise<readonly string[]> {
    const workspaces = await this.#deps.operatorWorkspaces(session.userId);
    if (workspaces === undefined) throw new NotFoundError('Not found');
    return workspaces;
  }
}

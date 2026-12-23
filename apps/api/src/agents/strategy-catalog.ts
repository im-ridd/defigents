import type { StrategyVersionRow } from '@defigents/db';
import {
  compileStrategy,
  sameDefinition,
  startModes,
  STRATEGY_CATALOG,
  STRATEGY_STAGES,
  type RunMode,
  type StartContext,
  type StrategyDefinition,
  type StrategyStage,
} from '@defigents/strategies';
import { z } from 'zod';

/**
 * The strategies' versions (ADR 0044, Agents 4-8): the definitions come from the repository, their
 * stage from `strategy_versions`. A version the table does not know yet is a draft.
 */

export interface CatalogEntry {
  readonly definition: StrategyDefinition;
  readonly stage: StrategyStage;
  /** The definition is no longer the one frozen when the version went to paper. */
  readonly changed: boolean;
  readonly row: StrategyVersionRow | null;
}

export interface StrategyCatalogDeps {
  readonly rows: () => Promise<readonly StrategyVersionRow[]>;
  readonly register: (strategy: string, version: number, definition: unknown) => Promise<unknown>;
  /** The definitions of the repository; other ones only in tests. */
  readonly definitions?: readonly StrategyDefinition[];
}

const stageSchema = z.enum(STRATEGY_STAGES);
/** Until then the definition may still change: the table follows the repository. */
const UNFROZEN: ReadonlySet<StrategyStage> = new Set<StrategyStage>(['draft', 'backtest']);

function entryOf(definition: StrategyDefinition, row: StrategyVersionRow | undefined): CatalogEntry {
  const stage = row === undefined ? 'draft' : stageSchema.parse(row.stage);
  const saved = row?.definition ?? null;
  const changed = !UNFROZEN.has(stage) && saved !== null && !sameDefinition(saved, definition);
  return { definition, stage, changed, row: row ?? null };
}

export class StrategyCatalog {
  readonly #deps: StrategyCatalogDeps;
  readonly #definitions: readonly StrategyDefinition[];

  constructor(deps: StrategyCatalogDeps) {
    this.#deps = deps;
    this.#definitions = deps.definitions ?? STRATEGY_CATALOG.map((input) => compileStrategy(input).definition);
  }

  /** Tells the database the versions of the repository: new ones start as drafts. */
  async register(): Promise<void> {
    for (const definition of this.#definitions) {
      await this.#deps.register(definition.id, definition.version, definition);
    }
  }

  async entries(): Promise<CatalogEntry[]> {
    const rows = await this.#deps.rows();
    return this.#definitions.map((d) =>
      entryOf(
        d,
        rows.find((r) => r.strategy === d.id && r.version === d.version),
      ),
    );
  }

  async entry(id: string, version: number): Promise<CatalogEntry | undefined> {
    return findEntry(await this.entries(), id, version);
  }
}

export function findEntry(entries: readonly CatalogEntry[], id: string, version: number): CatalogEntry | undefined {
  return entries.find(({ definition }) => definition.id === id && definition.version === version);
}

export function startContext(entry: CatalogEntry, operator: boolean): StartContext {
  return { stage: entry.stage, changed: entry.changed, paperOnly: entry.definition.paperOnly, operator };
}

/** What a bot's page says of its strategy's version. */
export interface VersionStanding {
  readonly retired: boolean;
  /** The newest later version the workspace may start in the bot's mode. */
  readonly newerVersion: number | null;
}

export function versionStanding(
  entries: readonly CatalogEntry[],
  bot: { readonly strategy: string; readonly version: number; readonly mode: RunMode },
  operator: boolean,
): VersionStanding {
  const newer = entries
    .filter(({ definition }) => definition.id === bot.strategy && definition.version > bot.version)
    .filter((entry) => startModes(startContext(entry, operator)).includes(bot.mode))
    .map(({ definition }) => definition.version);
  return {
    retired: findEntry(entries, bot.strategy, bot.version)?.stage === 'retired',
    newerVersion: newer.length === 0 ? null : Math.max(...newer),
  };
}

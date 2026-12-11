import {
  sumDecimals,
  type AirdropPointSource,
  type AirdropPointsProvider,
  type DecimalString,
  type PointsReading,
} from '@defigents/core';
import type { Clock } from '@defigents/providers';

/** A card a workspace tracks whose points program is read by address, with the wallets it uses. */
export interface PointsTarget {
  readonly tenantId: string;
  readonly projectId: string;
  readonly source: AirdropPointSource;
  /** The workspace wallets used for the card, of the program's family, and its accounts on the project. */
  readonly addresses: readonly string[];
}

export interface PointsStore {
  /** Of every workspace, the cards to read. */
  targets(): Promise<PointsTarget[]>;
  /** The workspace's points on the card, read on `day` (UTC): its points now and that day's reading. */
  save(target: PointsTarget, points: DecimalString, day: string): Promise<void>;
}

export interface PointsDependencies {
  readonly programs: readonly AirdropPointsProvider[];
  readonly store: PointsStore;
  readonly clock: Clock;
}

const asError = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)));

/** The UTC day of a moment, `2026-12-11`: the day a reading is saved under. */
const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * Reads, once per run, each address of each program: workspaces that share a wallet ask once.
 * A failure is remembered as such, so every card that needs that address skips.
 */
class Readings {
  readonly #programs: ReadonlyMap<AirdropPointSource, AirdropPointsProvider>;
  readonly #done = new Map<string, Promise<PointsReading | null>>();

  constructor(programs: readonly AirdropPointsProvider[]) {
    this.#programs = new Map(programs.map((p) => [p.source, p]));
  }

  has(source: AirdropPointSource): boolean {
    return this.#programs.has(source);
  }

  of(source: AirdropPointSource, address: string): Promise<PointsReading | null> {
    const key = `${source}:${address}`;
    let reading = this.#done.get(key);
    if (reading === undefined) {
      const program = this.#programs.get(source);
      reading = program === undefined ? Promise.resolve(null) : program.points(address);
      this.#done.set(key, reading);
    }
    return reading;
  }
}

/**
 * The workspace's points on each card read by address (Fase 2 A10): the points of all the wallets it
 * uses for the card, added up, saved as today's reading. A card none of whose wallets has points
 * keeps what was noted by hand. A card with a wallet that could not be read keeps what it had; the
 * first failure then fails the job. Returns the cards saved.
 */
export async function refreshPoints(deps: PointsDependencies): Promise<number> {
  const readings = new Readings(deps.programs);
  const day = utcDay(deps.clock.now());
  let saved = 0;
  let failure: Error | undefined;
  for (const target of await deps.store.targets()) {
    if (!readings.has(target.source) || target.addresses.length === 0) continue;
    try {
      const found = (await Promise.all(target.addresses.map((a) => readings.of(target.source, a)))).filter(
        (r): r is PointsReading => r !== null,
      );
      if (found.length === 0) continue;
      await deps.store.save(target, sumDecimals(found.map((r) => r.points)), day);
      saved += 1;
    } catch (error) {
      failure ??= asError(error);
    }
  }
  if (failure !== undefined) throw failure;
  return saved;
}

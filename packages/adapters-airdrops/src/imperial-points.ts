import { amount, decimal, formatUnits, type AirdropPointsProvider, type PointsReading } from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';

export const IMPERIAL_POINTS_API = 'https://api.imperial.space/api/v1/points';

/** An Imperial account is a Solana address. */
const ACCOUNT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** Imperial counts points in millionths. */
const MICROS = 6;
/** Rows asked for a search: the address itself and, at most, a few that contain it. */
const SEARCH_LIMIT = 10;

/** An exact integer, also beyond 2^53 (the client keeps those as bigints, ADR 0009). */
const Integer = z.union([z.number().int().nonnegative(), z.bigint().nonnegative()]);

const LeaderboardSchema = z.object({
  period: z.literal('season'),
  entries: z.array(z.object({ wallet: z.string(), pointsMicros: Integer })),
});

/**
 * Imperial's points (Fase 2 A10): its public season leaderboard, searched by wallet, with no key.
 * Not a documented API but the one its site uses: the answers are checked, and a change fails the
 * reading instead of saving wrong points. A wallet whose owner chose to be anonymous is listed
 * under another name and has no points by address.
 */
export class ImperialPoints implements AirdropPointsProvider {
  readonly id = 'imperial-points';
  readonly source = 'imperial';
  readonly #http: HttpClient;

  /** `http` must be created with `preciseIntegers: true`. */
  constructor(options: { readonly http: HttpClient }) {
    this.#http = options.http;
  }

  async points(address: string): Promise<PointsReading | null> {
    if (!ACCOUNT.test(address)) return null;
    const query = new URLSearchParams({
      period: 'season',
      sort_by: 'points',
      sort_direction: 'desc',
      limit: String(SEARCH_LIMIT),
      offset: '0',
      search: address,
    });
    const parsed = LeaderboardSchema.safeParse(
      await this.#http.json({ url: `${IMPERIAL_POINTS_API}/leaderboard?${query.toString()}` }),
    );
    if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', 'points leaderboard');
    // The search matches parts of names too: only the wallet itself counts.
    const entry = parsed.data.entries.find((e) => e.wallet === address);
    return entry === undefined ? null : { points: decimal(formatUnits(amount(BigInt(entry.pointsMicros), MICROS))) };
  }
}

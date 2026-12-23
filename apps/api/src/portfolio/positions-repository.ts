import { schema, withTenant, type Database, type TenantContext } from '@defigents/db';
import { inScope, type WalletScope } from './wallet-scope.ts';
import { positionRole } from '@defigents/api-contract';
import { z } from 'zod';

const Raw = z.object({ raw: z.string().regex(/^-?\d+$/), decimals: z.number().int() });
const Units = Raw.extend({ assetId: z.string() });
const Rate = z.string().regex(/^-?\d+(\.\d+)?$/);
/** What the worker stores in `positions.data` (apps/worker postgres-store). */
export const PositionDataSchema = z.object({
  /** `apr`: what the line earns or the loan costs, when the source gives it (Kamino, Jupiter Lend). */
  lines: z.array(Units.extend({ role: positionRole, apr: Rate.optional() })),
  /** `apr`: the rate the counterparty pays, when the source gives it (TON pools). */
  entries: z.array(
    Units.extend({
      name: z.string(),
      apr: z
        .string()
        .regex(/^\d+(\.\d+)?$/)
        .optional(),
    }),
  ),
  next: Units.extend({ at: z.string() }).nullable(),
  /** The return of the whole position by its source, after its loans. */
  apr: Rate.optional(),
  health: z.object({ factor: Raw.nullable(), collateralUsd: Raw, debtUsd: Raw }).nullish(),
});
export type PositionData = z.infer<typeof PositionDataSchema>;

export interface PositionRow {
  readonly walletId: string;
  readonly chainId: string;
  readonly key: string;
  readonly kind: string;
  readonly protocol: string;
  readonly label: string;
  readonly data: PositionData;
  readonly updatedAt: Date;
}

/** Positions of the workspace (Fase 3), under RLS. Rows whose data no longer parses are skipped. */
export class PositionsRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  list(ctx: TenantContext, scope: WalletScope): Promise<PositionRow[]> {
    return withTenant(this.#db, ctx, async (tx) => {
      const rows = await tx.select().from(schema.positions).where(inScope(schema.positions.walletId, scope));
      return rows.flatMap((r) => {
        const data = PositionDataSchema.safeParse(r.data);
        if (!data.success) return [];
        const { walletId: wallet, chainId, key, kind, protocol, label, updatedAt } = r;
        return [{ walletId: wallet, chainId, key, kind, protocol, label, data: data.data, updatedAt }];
      });
    });
  }
}

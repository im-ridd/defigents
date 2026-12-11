import {
  databaseError,
  recordAudit,
  schema,
  withTenant,
  type AuditEvent,
  type Database,
  type TenantContext,
} from '@defigents/db';
import { asc, eq } from 'drizzle-orm';
import { WalletExistsError } from '../errors.ts';

const { withdrawalAddresses } = schema;
const UNIQUE_VIOLATION = '23505';

export type WithdrawalAddressRow = typeof withdrawalAddresses.$inferSelect;

export interface NewWithdrawalAddress {
  family: string;
  address: string;
  label: string;
}

/**
 * The address book of withdrawals (ADR 0039, Agents 2), through `withTenant`. The database sets
 * when an entry becomes usable (24 hours after the insert) and lets this role change only labels.
 */
export class AddressBookRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  list(ctx: TenantContext): Promise<WithdrawalAddressRow[]> {
    return withTenant(this.#db, ctx, (tx) =>
      tx
        .select()
        .from(withdrawalAddresses)
        .orderBy(asc(withdrawalAddresses.family), asc(withdrawalAddresses.label), asc(withdrawalAddresses.createdAt)),
    );
  }

  /** The same address twice in a workspace is a `WalletExistsError`. */
  async add(ctx: TenantContext, entry: NewWithdrawalAddress, event: AuditEvent): Promise<WithdrawalAddressRow> {
    try {
      return await withTenant(this.#db, ctx, async (tx) => {
        const [row] = await tx
          .insert(withdrawalAddresses)
          .values({ ...entry, tenantId: ctx.tenantId, createdBy: ctx.userId ?? null })
          .returning();
        if (!row) throw new Error('withdrawal address insert returned no row');
        await recordAudit(tx, ctx, { ...event, target: row.id });
        return row;
      });
    } catch (error) {
      if (databaseError(error)?.code === UNIQUE_VIOLATION) {
        throw new WalletExistsError('This address is already in the address book');
      }
      throw error;
    }
  }

  /** The removed entry, or undefined when it was already gone. */
  remove(ctx: TenantContext, id: string): Promise<WithdrawalAddressRow | undefined> {
    return withTenant(this.#db, ctx, async (tx) => {
      const [row] = await tx.delete(withdrawalAddresses).where(eq(withdrawalAddresses.id, id)).returning();
      if (row) {
        await recordAudit(tx, ctx, {
          action: 'withdrawal_address.removed',
          target: row.id,
          data: { family: row.family, address: row.address, label: row.label },
        });
      }
      return row;
    });
  }
}

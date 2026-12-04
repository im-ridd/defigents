import type {
  AddExchangeAccountBody,
  ExchangeAccountsResponse,
  ExchangeAccountView,
  MembershipRole,
} from '@defigents/api-contract';
import { recordAudit, schema, withTenant, type Database, type TenantContext } from '@defigents/db';
import { credentialsPlace, seal } from '@defigents/secrets';
import { and, desc, eq } from 'drizzle-orm';
import type { SessionPolicy } from '../config.ts';
import { requireRecentReauth, type SessionContext } from '../auth/session.ts';
import { ExchangesDisabledError, ForbiddenError, InvalidExchangeAccountError, NotFoundError } from '../errors.ts';

const { exchangeAccounts, wallets } = schema;
const WRITERS = new Set<MembershipRole>(['owner', 'admin']);
const HINT_LENGTH = 4;

export interface ExchangeAccountsDeps {
  readonly db: Database;
  readonly membershipRole: (userId: string, tenantId: string) => Promise<MembershipRole | undefined>;
  /** The worker's public key; undefined when exchanges are not configured on this server. */
  readonly sealKey: string | undefined;
  readonly policy: SessionPolicy;
  /** Asks the worker to check the new key's permissions (best effort, block 8a-2). */
  readonly requestCheck?: ((ref: { tenantId: string; accountId: string }) => Promise<void>) | undefined;
  readonly newId: () => string;
  readonly now?: () => Date;
}

type Row = typeof exchangeAccounts.$inferSelect;

function view(row: Row): ExchangeAccountView {
  const permissions = row.permissions as ExchangeAccountView['permissions'];
  return {
    id: row.id,
    exchange: row.exchange as ExchangeAccountView['exchange'],
    label: row.label,
    keyHint: row.keyHint,
    status: row.status as ExchangeAccountView['status'],
    statusDetail: row.statusDetail,
    permissions: permissions ?? null,
    checkedAt: row.checkedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    walletId: row.walletId,
  };
}

/**
 * Exchange accounts of a workspace (Fase 8a, ADR 0027): any member lists them, owners and admins
 * add (after a passkey check) and remove. Credentials are sealed for the worker on arrival and
 * never returned or logged.
 */
export class ExchangeAccountsService {
  readonly #deps: ExchangeAccountsDeps;
  readonly #now: () => Date;

  constructor(deps: ExchangeAccountsDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async #access(session: SessionContext, tenantId: string, write: boolean): Promise<TenantContext> {
    const role = await this.#deps.membershipRole(session.userId, tenantId);
    if (role === undefined) throw new NotFoundError('Workspace not found');
    if (write && !WRITERS.has(role)) throw new ForbiddenError('Only owners and admins can change exchange accounts');
    return { tenantId, userId: session.userId };
  }

  async list(session: SessionContext, tenantId: string): Promise<ExchangeAccountsResponse> {
    const ctx = await this.#access(session, tenantId, false);
    const rows = await withTenant(this.#deps.db, ctx, (tx) =>
      tx.select().from(exchangeAccounts).orderBy(desc(exchangeAccounts.createdAt)),
    );
    return { accounts: rows.map(view), enabled: this.#deps.sealKey !== undefined };
  }

  async add(session: SessionContext, tenantId: string, body: AddExchangeAccountBody): Promise<ExchangeAccountView> {
    const ctx = await this.#access(session, tenantId, true);
    requireRecentReauth(session, this.#deps.policy, this.#now());
    const key = this.#deps.sealKey;
    if (key === undefined) throw new ExchangesDisabledError();
    if (body.exchange === 'okx' && !body.passphrase) {
      throw new InvalidExchangeAccountError('OKX keys need the passphrase chosen when creating them');
    }
    const id = this.#deps.newId();
    const secrets = {
      apiKey: body.apiKey,
      secret: body.secret,
      ...(body.passphrase ? { passphrase: body.passphrase } : {}),
    };
    const credentials = seal(key, JSON.stringify(secrets), credentialsPlace(tenantId, id));
    const [row] = await withTenant(this.#deps.db, ctx, async (tx) => {
      const inserted = await tx
        .insert(exchangeAccounts)
        .values({
          id,
          tenantId,
          exchange: body.exchange,
          label: body.label,
          keyHint: body.apiKey.slice(-HINT_LENGTH),
          credentials,
        })
        .returning();
      // Never the key: the exchange and the label only.
      await recordAudit(tx, ctx, {
        action: 'exchange.account.added',
        target: id,
        data: { exchange: body.exchange, label: body.label },
      });
      return inserted;
    });
    if (!row) throw new Error('exchange account insert returned no row');
    await this.#deps.requestCheck?.({ tenantId, accountId: id }).catch(() => undefined);
    return view(row);
  }

  /** Removing a key lowers the risk: no passkey check. Its wallet and balances go too. */
  async remove(session: SessionContext, tenantId: string, accountId: string): Promise<void> {
    const ctx = await this.#access(session, tenantId, true);
    await withTenant(this.#deps.db, ctx, async (tx) => {
      const removed = await tx
        .delete(exchangeAccounts)
        .where(and(eq(exchangeAccounts.id, accountId), eq(exchangeAccounts.tenantId, tenantId)))
        .returning({
          id: exchangeAccounts.id,
          exchange: exchangeAccounts.exchange,
          walletId: exchangeAccounts.walletId,
        });
      const [gone] = removed;
      if (!gone) throw new NotFoundError('Exchange account not found');
      // Its balances go with it.
      if (gone.walletId) await tx.delete(wallets).where(eq(wallets.id, gone.walletId));
      await recordAudit(tx, ctx, {
        action: 'exchange.account.removed',
        target: accountId,
        data: { exchange: gone.exchange },
      });
    });
  }
}

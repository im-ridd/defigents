import {
  linkTelegramChat,
  raiseAlert,
  recordAudit,
  schema,
  telegramChatUser,
  unlinkTelegramChat,
  withTenant,
  withUser,
  type Database,
} from '@defigents/db';
import { and, count, eq } from 'drizzle-orm';
import type { ChatAccounts, PauseResult, WorkspaceAgents } from './commands.ts';

const { agentsActivations, managedWallets, memberships, tenants } = schema;

/** Owners and admins manage Agents (as in the API); viewers only see it. */
const WRITERS = new Set(['owner', 'admin']);
/** As in the API: repeated pauses within this time are told once. */
const PAUSE_ALERT_COOLDOWN_SECONDS = 60;

interface Membership {
  readonly tenantId: string;
  readonly name: string;
  readonly role: string;
}

/** The accounts behind the bot's chats, read through RLS as the user the chat is linked to. */
export class PostgresChatAccounts implements ChatAccounts {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async link(code: string, chatId: string, username: string | undefined): Promise<boolean> {
    return (await linkTelegramChat(this.#db, code, chatId, username)) !== undefined;
  }

  unlink(chatId: string): Promise<boolean> {
    return unlinkTelegramChat(this.#db, chatId);
  }

  async status(chatId: string): Promise<readonly WorkspaceAgents[] | undefined> {
    const userId = await telegramChatUser(this.#db, chatId);
    if (userId === undefined) return undefined;
    const workspaces = await this.#memberships(userId);
    return Promise.all(workspaces.map((w) => this.#agents(w)));
  }

  async pauseAll(chatId: string): Promise<PauseResult | undefined> {
    const userId = await telegramChatUser(this.#db, chatId);
    if (userId === undefined) return undefined;
    const result = { paused: [] as string[], alreadyPaused: [] as string[], notAllowed: [] as string[] };
    for (const workspace of await this.#memberships(userId)) {
      const outcome = await this.#pause(workspace, userId);
      if (outcome !== undefined) result[outcome].push(workspace.name);
    }
    return result;
  }

  #memberships(userId: string): Promise<Membership[]> {
    return withUser(this.#db, userId, (tx) =>
      tx
        .select({ tenantId: memberships.tenantId, name: tenants.name, role: memberships.role })
        .from(memberships)
        .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
        .where(eq(memberships.userId, userId))
        .orderBy(tenants.name),
    );
  }

  async #agents(workspace: Membership): Promise<WorkspaceAgents> {
    return withTenant(this.#db, { tenantId: workspace.tenantId }, async (tx) => {
      const [activation] = await tx
        .select({ pausedAt: agentsActivations.pausedAt })
        .from(agentsActivations)
        .where(eq(agentsActivations.tenantId, workspace.tenantId));
      if (activation === undefined) return { name: workspace.name, state: 'off', wallets: 0 };
      const [wallets] = await tx
        .select({ n: count() })
        .from(managedWallets)
        .where(and(eq(managedWallets.tenantId, workspace.tenantId), eq(managedWallets.state, 'active')));
      return {
        name: workspace.name,
        state: activation.pausedAt === null ? 'active' : 'paused',
        wallets: wallets?.n ?? 0,
      };
    });
  }

  /** "Pause all" in one workspace, with its audit as from the app; undefined where Agents is off. */
  async #pause(workspace: Membership, userId: string): Promise<keyof PauseResult | undefined> {
    const ctx = { tenantId: workspace.tenantId, userId };
    return withTenant(this.#db, ctx, async (tx) => {
      const [activation] = await tx
        .select({ pausedAt: agentsActivations.pausedAt })
        .from(agentsActivations)
        .where(eq(agentsActivations.tenantId, workspace.tenantId));
      if (activation === undefined) return undefined;
      if (!WRITERS.has(workspace.role)) return 'notAllowed';
      if (activation.pausedAt !== null) return 'alreadyPaused';
      await tx
        .update(agentsActivations)
        .set({ pausedAt: new Date() })
        .where(eq(agentsActivations.tenantId, workspace.tenantId));
      await recordAudit(tx, ctx, { action: 'agents.paused', data: { channel: 'telegram' } });
      // The other members hear of it as when it is done from the app (the same key, so not twice).
      await raiseAlert(
        tx,
        {
          kind: 'agents.pause.changed',
          data: { paused: true, workspace: workspace.name, wallet: null, channel: 'telegram' },
        },
        { dedupKey: `pause:${workspace.tenantId}:all:true`, cooldownSeconds: PAUSE_ALERT_COOLDOWN_SECONDS },
      );
      return 'paused';
    });
  }
}

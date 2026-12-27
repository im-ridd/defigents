import {
  AGENTS_NOTICE_VERSION,
  type ActivateAgentsBody,
  type AgentsStatusResponse,
  type ConfirmManagedWalletBody,
  type CreatedManagedWalletResponse,
  type CreateManagedWalletBody,
  type ExportedManagedWalletResponse,
  type ImportManagedWalletBody,
  type ManagedWalletsResponse,
  type ManagedWalletView,
  type MembershipRole,
  type SignerAvailability,
  type UpdateManagedWalletBody,
  type WalletGoal,
} from '@defigents/api-contract';
import type { AuditEvent, TenantContext } from '@defigents/db';
import type { SessionContext } from '../auth/session.ts';
import type { SessionPolicy } from '../config.ts';
import {
  ForbiddenError,
  NoticeOutdatedError,
  NotFoundError,
  SignerUnavailableError,
  WalletStateError,
  WrongWordsError,
} from '../errors.ts';
import type { SnapshotTrigger } from '../portfolio/snapshot-trigger.ts';
import { AGENTS_WRITERS, AgentsAccess } from './agents-access.ts';
import type { ActivatedWallet, AgentsRepository, ManagedWalletRow, WalletWithAccounts } from './agents-repository.ts';
import { SignerRequestError, type Signer, type SignerAddresses, type SignerState } from './signer-client.ts';

/** A created wallet whose phrase is not confirmed within this time is discarded with its key. */
export const PENDING_TTL_MS = 30 * 60_000;

export interface AgentsServiceDeps {
  readonly repository: AgentsRepository;
  readonly signer: Signer;
  readonly membershipRole: (userId: string, tenantId: string) => Promise<MembershipRole | undefined>;
  readonly policy: SessionPolicy;
  readonly newId: () => string;
  /** Snapshots of the read wallets an active managed wallet gets, so its balances show at once. */
  readonly trigger: SnapshotTrigger;
  readonly now?: () => Date;
}

/** Addresses only once active: nobody should send funds before the phrase is saved. */
export function managedWalletView(row: ManagedWalletRow, archAddress: string | null): ManagedWalletView {
  const active = row.state === 'active';
  return {
    id: row.id,
    name: row.name,
    goal: row.goal as WalletGoal,
    origin: row.origin as ManagedWalletView['origin'],
    state: row.state as ManagedWalletView['state'],
    evmAddress: active ? row.evmAddress : null,
    solanaAddress: active ? row.solanaAddress : null,
    archAddress: active ? archAddress : null,
    createdAt: row.createdAt.toISOString(),
    confirmedAt: row.confirmedAt?.toISOString() ?? null,
    lastExportedAt: row.lastExportedAt?.toISOString() ?? null,
    pausedAt: row.pausedAt?.toISOString() ?? null,
  };
}

/** The signer as users see it; a signer that cannot be reached or misanswers is `unavailable`. */
export async function signerState(signer: Signer): Promise<SignerState | 'unavailable'> {
  try {
    return await signer.state();
  } catch (error) {
    if (error instanceof SignerUnavailableError || error instanceof SignerRequestError) return 'unavailable';
    throw error;
  }
}

function availability(state: SignerState | 'unavailable'): SignerAvailability {
  if (state === 'unavailable') return 'unavailable';
  return state === 'unlocked' ? 'ready' : 'paused';
}

function networks(addresses: SignerAddresses): string[] {
  return [...(addresses.evm ? ['evm'] : []), ...(addresses.solana ? ['solana'] : [])];
}

/**
 * Agents of a workspace, release 1a (ADR 0040): turning it on, and managed wallets created,
 * confirmed, imported, exported, renamed. Any member sees them; owners and admins manage them, with a
 * fresh passkey check to create, import, export or change a goal. Phrases and keys only pass through.
 */
export class AgentsService {
  readonly #deps: AgentsServiceDeps;
  readonly #now: () => Date;
  readonly #access: AgentsAccess;

  constructor(deps: AgentsServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
    this.#access = new AgentsAccess({ ...deps, now: this.#now });
  }

  #member(session: SessionContext, tenantId: string): Promise<MembershipRole> {
    return this.#access.member(session, tenantId);
  }

  /** Best effort: if the queue is unreachable, the next scheduled round reads the wallets anyway. */
  async #snapshot(tenantId: string, walletIds: readonly string[]): Promise<void> {
    for (const walletId of walletIds) {
      await this.#deps.trigger.request({ tenantId, walletId }).catch(() => undefined);
    }
  }

  #manager(session: SessionContext, tenantId: string, reauth: boolean): Promise<TenantContext> {
    return this.#access.manager(session, tenantId, reauth);
  }

  async #existing(ctx: TenantContext, walletId: string): Promise<WalletWithAccounts> {
    const row = await this.#deps.repository.wallet(ctx, walletId);
    if (!row) throw new NotFoundError('Wallet not found');
    return row;
  }

  #expired(row: ManagedWalletRow): boolean {
    return row.state === 'pending' && this.#now().getTime() - row.createdAt.getTime() > PENDING_TTL_MS;
  }

  async status(session: SessionContext, tenantId: string): Promise<AgentsStatusResponse> {
    const role = await this.#member(session, tenantId);
    const [activation, state] = await Promise.all([
      this.#deps.repository.activation({ tenantId, userId: session.userId }),
      signerState(this.#deps.signer),
    ]);
    return {
      enabled: activation !== undefined,
      activatedAt: activation?.activatedAt.toISOString() ?? null,
      acceptedNotice: activation?.noticeVersion ?? null,
      currentNotice: AGENTS_NOTICE_VERSION,
      signer: availability(state),
      canManage: AGENTS_WRITERS.has(role),
      pausedAt: activation?.pausedAt?.toISOString() ?? null,
    };
  }

  async activate(session: SessionContext, tenantId: string, body: ActivateAgentsBody): Promise<AgentsStatusResponse> {
    const role = await this.#member(session, tenantId);
    if (!AGENTS_WRITERS.has(role)) throw new ForbiddenError('Only owners and admins can turn on Agents');
    if (body.noticeVersion !== AGENTS_NOTICE_VERSION) throw new NoticeOutdatedError();
    await this.#deps.repository.activate({ tenantId, userId: session.userId }, body.noticeVersion);
    return this.status(session, tenantId);
  }

  async list(session: SessionContext, tenantId: string): Promise<ManagedWalletsResponse> {
    await this.#member(session, tenantId);
    const ctx = { tenantId, userId: session.userId };
    const expiredBefore = new Date(this.#now().getTime() - PENDING_TTL_MS);
    const rows = await this.#deps.repository.wallets(ctx, expiredBefore);
    return { wallets: rows.map((row) => managedWalletView(row, row.archAddress)) };
  }

  async create(
    session: SessionContext,
    tenantId: string,
    body: CreateManagedWalletBody,
  ): Promise<CreatedManagedWalletResponse> {
    const ctx = await this.#manager(session, tenantId, true);
    const id = this.#deps.newId();
    const pending = await this.#deps.repository.insertPending(ctx, {
      id,
      name: body.name,
      goal: body.goal,
      origin: 'created',
    });
    const created = await this.#withSigner(ctx, id, () => this.#deps.signer.createWallet({ tenantId, walletId: id }));
    const { row } = await this.#deps.repository.setAddresses(ctx, id, created.addresses, undefined, [
      { action: 'managed_wallet.created', target: id, data: { name: body.name, goal: body.goal } },
    ]);
    return {
      wallet: managedWalletView(row, null),
      phrase: created.phrase,
      confirmPositions: created.confirmPositions,
      expiresAt: new Date(pending.createdAt.getTime() + PENDING_TTL_MS).toISOString(),
    };
  }

  /** Finishes a creation: no passkey here, the phrase may take longer to write down than a passkey check lasts. */
  async confirm(
    session: SessionContext,
    tenantId: string,
    walletId: string,
    body: ConfirmManagedWalletBody,
  ): Promise<ManagedWalletView> {
    const ctx = await this.#manager(session, tenantId, false);
    const row = await this.#existing(ctx, walletId);
    if (row.state !== 'pending' || row.origin !== 'created') {
      throw new WalletStateError('This wallet is not waiting for its phrase to be confirmed');
    }
    if (this.#expired(row)) {
      await this.#deps.repository.remove(ctx, walletId, [discarded(walletId, 'expired')]);
      throw new NotFoundError('This wallet expired before its phrase was confirmed: create a new one');
    }
    const matches = await this.#deps.signer.confirmWallet({ tenantId, walletId }, body.answers);
    if (!matches) throw new WrongWordsError();
    const confirmed = await this.#deps.repository.confirm(ctx, walletId, this.#now(), [
      { action: 'managed_wallet.confirmed', target: walletId },
    ]);
    if (!confirmed) throw new WalletStateError('This wallet is not waiting for its phrase to be confirmed');
    await this.#snapshot(tenantId, confirmed.walletIds);
    return managedWalletView(confirmed.row, null);
  }

  /**
   * Removes a wallet and its key. A pending one nobody can have funded goes without a passkey check;
   * an active one may hold funds that only its phrase or key can reach afterwards, so it needs one.
   */
  async remove(session: SessionContext, tenantId: string, walletId: string): Promise<void> {
    const row = await this.#existing(await this.#manager(session, tenantId, false), walletId);
    const pending = row.state === 'pending';
    if (!pending) this.#access.reauth(session);
    const event: AuditEvent = pending
      ? discarded(walletId, 'user')
      : { action: 'managed_wallet.deleted', target: walletId, data: { name: row.name, origin: row.origin } };
    const removed = await this.#deps.repository.remove({ tenantId, userId: session.userId }, walletId, [event]);
    if (!removed) throw new NotFoundError('Wallet not found');
  }

  async import(session: SessionContext, tenantId: string, body: ImportManagedWalletBody): Promise<ManagedWalletView> {
    const ctx = await this.#manager(session, tenantId, true);
    const id = this.#deps.newId();
    await this.#deps.repository.insertPending(ctx, { id, name: body.name, goal: body.goal, origin: 'imported' });
    const imported = await this.#withSigner(ctx, id, () =>
      this.#deps.signer.importWallet({ tenantId, walletId: id }, body.secret),
    );
    const event: AuditEvent = {
      action: 'managed_wallet.imported',
      target: id,
      // What kind of secret and which networks, never the secret.
      data: { name: body.name, goal: body.goal, kind: imported.kind, networks: networks(imported.addresses) },
    };
    let activated: ActivatedWallet;
    try {
      activated = await this.#deps.repository.setAddresses(ctx, id, imported.addresses, this.#now(), [event]);
    } catch (error) {
      await this.#discardQuietly(ctx, id);
      throw error;
    }
    await this.#snapshot(tenantId, activated.walletIds);
    return managedWalletView(activated.row, null);
  }

  async export(session: SessionContext, tenantId: string, walletId: string): Promise<ExportedManagedWalletResponse> {
    const ctx = await this.#manager(session, tenantId, true);
    const row = await this.#existing(ctx, walletId);
    if (row.state !== 'active') throw new WalletStateError('Confirm the phrase of this wallet before exporting it');
    const secret = await this.#deps.signer.exportWallet({ tenantId, walletId });
    // Recorded before the secret leaves: an export the audit missed never reaches the user.
    await this.#deps.repository.markExported(ctx, walletId, this.#now(), [
      { action: 'managed_wallet.exported', target: walletId },
    ]);
    return { secret };
  }

  async update(
    session: SessionContext,
    tenantId: string,
    walletId: string,
    body: UpdateManagedWalletBody,
  ): Promise<ManagedWalletView> {
    const ctx = await this.#manager(session, tenantId, false);
    const row = await this.#existing(ctx, walletId);
    const name = body.name !== undefined && body.name !== row.name ? body.name : undefined;
    const goal = body.goal !== undefined && body.goal !== row.goal ? body.goal : undefined;
    if (name === undefined && goal === undefined) return managedWalletView(row, row.archAddress);
    // A goal decides what the wallet may do once bots run: changing it is a sensitive action.
    if (goal !== undefined) this.#access.reauth(session);
    const events: AuditEvent[] = [
      ...(name === undefined ? [] : [{ action: 'managed_wallet.renamed', target: walletId, data: { name } }]),
      ...(goal === undefined
        ? []
        : [{ action: 'managed_wallet.goal_changed', target: walletId, data: { from: row.goal, to: goal } }]),
    ];
    const updated = await this.#deps.repository.update(ctx, walletId, { name, goal }, this.#now(), events);
    if (!updated) throw new NotFoundError('Wallet not found');
    return managedWalletView(updated, row.archAddress);
  }

  /**
   * Pauses or resumes one wallet (kill switch, ADR 0039): the signer signs no new risk for a paused
   * wallet. Pausing lowers the risk and needs no passkey; resuming does.
   */
  async setWalletPaused(
    session: SessionContext,
    tenantId: string,
    walletId: string,
    paused: boolean,
  ): Promise<ManagedWalletView> {
    const ctx = await this.#manager(session, tenantId, !paused);
    const row = await this.#existing(ctx, walletId);
    if ((row.pausedAt !== null) === paused) return managedWalletView(row, row.archAddress);
    const at = this.#now();
    const event: AuditEvent = { action: paused ? 'managed_wallet.paused' : 'managed_wallet.resumed', target: walletId };
    const updated = await this.#deps.repository.setWalletPaused(ctx, walletId, paused ? at : null, at, [event]);
    if (!updated) throw new NotFoundError('Wallet not found');
    return managedWalletView(updated, row.archAddress);
  }

  /** "Pause all" (ADR 0041) and its undo, with the same passkey rule as a single wallet. */
  async setAllPaused(session: SessionContext, tenantId: string, paused: boolean): Promise<AgentsStatusResponse> {
    const ctx = await this.#manager(session, tenantId, !paused);
    await this.#deps.repository.setWorkspacePaused(ctx, paused ? this.#now() : null, [
      { action: paused ? 'agents.paused' : 'agents.resumed' },
    ]);
    return this.status(session, tenantId);
  }

  /** Runs a signer call for a wallet row just inserted; when it fails the row (and any key) goes. */
  async #withSigner<T>(ctx: TenantContext, walletId: string, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      await this.#discardQuietly(ctx, walletId);
      throw error;
    }
  }

  /** Best effort, keeping the original error: a row left behind is pending and expires on its own. */
  async #discardQuietly(ctx: TenantContext, walletId: string): Promise<void> {
    await this.#deps.repository.remove(ctx, walletId, []).catch(() => false);
  }
}

function discarded(walletId: string, reason: 'expired' | 'user'): AuditEvent {
  return { action: 'managed_wallet.discarded', target: walletId, data: { reason } };
}

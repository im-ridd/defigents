import type { WalletLookResponse } from '@defigents/api-contract';
import type { TenantContext } from '@defigents/db';
import { AGENTS_JOB, lookAtWalletResult, type LookAtWalletData, type LookAtWalletResult } from '@defigents/jobs';
import type { Queue, QueueEvents } from 'bullmq';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import type { AgentsAccess } from './agents-access.ts';
import { askWorker } from './transfer-network.ts';

/** The worker's live look at a managed wallet (ADR 0052): it holds the keys of the nodes. */
export interface WalletLooker {
  /** `undefined` when the worker does not answer: the page then shows the last snapshot. */
  look(data: LookAtWalletData): Promise<LookAtWalletResult | undefined>;
}

export class QueueWalletLooker implements WalletLooker {
  readonly #queue: Queue;
  readonly #events: QueueEvents;

  constructor(queue: Queue, events: QueueEvents) {
    this.#queue = queue;
    this.#events = events;
  }

  async look(data: LookAtWalletData): Promise<LookAtWalletResult | undefined> {
    try {
      return lookAtWalletResult.parse(await askWorker(this.#queue, this.#events, AGENTS_JOB.lookAtWallet, data));
    } catch {
      return undefined;
    }
  }
}

/** Without Valkey (tests, quick local runs) nothing is live. */
export const noWalletLooker: WalletLooker = { look: () => Promise.resolve(undefined) };

export interface LiveWalletServiceDeps {
  readonly access: Pick<AgentsAccess, 'member'>;
  /** The read wallets of a managed wallet; none for one of another workspace. */
  readonly readersOf: (ctx: TenantContext, managedWalletId: string) => Promise<string[]>;
  readonly looker: WalletLooker;
  readonly now?: () => Date;
}

/** Several pages open on the same wallet share a look this recent. */
const SHARED_MS = 6000;
/** A whole reading of every network spends the providers' budget: at most one per wallet in this long. */
const FULL_EVERY_MS = 2 * 60_000;

interface Look {
  readonly at: number;
  readonly answer: Promise<WalletLookResponse>;
}

/** A managed wallet in view, for any member of its workspace (ADR 0052). */
export class LiveWalletService {
  readonly #deps: LiveWalletServiceDeps;
  readonly #now: () => Date;
  readonly #looks = new Map<string, Look>();
  /** Last whole reading of each wallet (epoch ms). */
  readonly #full = new Map<string, number>();

  constructor(deps: LiveWalletServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async look(session: SessionContext, tenantId: string, walletId: string, full: boolean): Promise<WalletLookResponse> {
    await this.#deps.access.member(session, tenantId);
    const walletIds = await this.#deps.readersOf({ tenantId, userId: session.userId }, walletId);
    if (walletIds.length === 0) throw new NotFoundError('Wallet not found');
    const now = this.#now().getTime();
    forgetBefore(this.#full, now - FULL_EVERY_MS, (at) => at);
    forgetBefore(this.#looks, now - SHARED_MS, (look) => look.at);
    const whole = full && !this.#full.has(walletId);
    const recent = this.#looks.get(walletId);
    if (recent && !whole) return recent.answer;
    if (whole) this.#full.set(walletId, now);
    const answer = this.#ask({ tenantId, walletIds, full: whole });
    this.#looks.set(walletId, { at: now, answer });
    return answer;
  }

  async #ask(data: LookAtWalletData): Promise<WalletLookResponse> {
    const result = await this.#deps.looker.look(data);
    if (!result) return { live: false, holdings: null, changed: false, pricedAt: null };
    return {
      live: result.read > 0,
      holdings: result.holdings,
      changed: result.changed,
      pricedAt: result.pricedAt === null ? null : new Date(result.pricedAt).toISOString(),
    };
  }
}

function forgetBefore<T>(kept: Map<string, T>, oldest: number, at: (value: T) => number): void {
  for (const [key, value] of kept) if (at(value) <= oldest) kept.delete(key);
}

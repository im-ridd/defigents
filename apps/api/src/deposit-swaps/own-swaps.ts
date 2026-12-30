import type {
  ConfirmOwnSwapPhraseBody,
  OwnSwapPhraseResponse,
  OwnSwapsResponse,
  OwnSwapWalletBody,
} from '@defigents/api-contract';
import {
  addDecimals,
  compareDecimals,
  decimal,
  DEPOSIT_SWAP_COINS,
  depositSwapCoin,
  OWN_SWAP_LIFE_MS,
  OWN_SWAP_CHAINS,
  OWN_SWAP_SHOWN_MS,
  OWN_SWAP_WATCHED_MS,
  ownSwapCoin,
  type ChainId,
  type DecimalString,
} from '@defigents/core';
import type { AuditEvent } from '@defigents/db';
import { requireRecentReauth, type SessionContext } from '../auth/session.ts';
import type { SessionPolicy } from '../config.ts';
import {
  InvalidWalletError,
  NotFoundError,
  PlatformLimitError,
  SignerRefusedError,
  SwapRefusedError,
} from '../errors.ts';
import { canReceive } from './addresses.ts';
import type { DepositSwapRepository } from './deposit-swap-repository.ts';
import type { OwnSwapGasReader } from './own-swap-gas.ts';
import type { DepositSwapSigner, OwnDepositsStatus, SwapTicketTerms } from './own-swap-signer.ts';

/**
 * The swaps through deposit addresses of ours (ADR 0063) as the API sees them: whether one can be opened now, its
 * address, and the operator's panel. The API never signs, and never sees a key but the phrase on its one way out.
 */

export interface OwnSwapsDeps {
  readonly signer: DepositSwapSigner;
  readonly gas: OwnSwapGasReader;
  readonly repository: Pick<DepositSwapRepository, 'coins' | 'feeWallets' | 'chooseFeeWallet' | 'kept'>;
  /** The workspaces of the platform's own account; undefined for anybody else. */
  readonly operatorWorkspaces: (userId: string) => Promise<readonly string[] | undefined>;
  readonly audit: (userId: string, tenantIds: readonly string[], event: AuditEvent) => Promise<void>;
  readonly policy: SessionPolicy;
  readonly now?: () => Date;
}

/** An address just made, and until when it is good. */
export interface OpenedTicket {
  readonly depositAddress: string;
  readonly depositBefore: Date;
  readonly expiresAt: Date;
  readonly watchUntil: Date;
}

/** Any address of its networks can hold it. */
const FAMILY_COIN = { evm: DEPOSIT_SWAP_COINS.ethArbitrum.asset, solana: DEPOSIT_SWAP_COINS.sol.asset } as const;

/** A quote is asked again every few seconds, and nothing of this changes that fast. */
const STATUS_MS = 10_000;

const stateOf = ({ phrase, paused, gasWallet }: OwnDepositsStatus): OwnSwapsResponse['state'] => {
  if (phrase !== 'confirmed') return phrase;
  if (gasWallet === null) return 'locked';
  return paused ? 'paused' : 'ready';
};

export class OwnSwapsService {
  readonly #deps: OwnSwapsDeps;
  readonly #now: () => Date;
  #known: { readonly at: number; readonly status: OwnDepositsStatus | undefined } | undefined;

  constructor(deps: OwnSwapsDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  /** Undefined when the signer does not answer. */
  async #status(): Promise<OwnDepositsStatus | undefined> {
    const now = this.#now().getTime();
    if (this.#known === undefined || now - this.#known.at >= STATUS_MS) {
      const status = await this.#deps.signer.depositsStatus().catch(() => undefined);
      this.#known = { at: now, status };
    }
    return this.#known.status;
  }

  /** Whether the deposits of a new swap can come to an address of ours now. */
  async ready(): Promise<boolean> {
    const status = await this.#status();
    return status !== undefined && stateOf(status) === 'ready';
  }

  /** Whether a swap worth `value` dollars could be opened now; one that nobody can value cannot. */
  async takes(value: DecimalString | undefined): Promise<boolean> {
    if (value === undefined) return false;
    const status = await this.#status();
    if (status === undefined || stateOf(status) !== 'ready') return false;
    const { perSwap, perDay, swappedToday } = status.limits;
    return (
      compareDecimals(value, decimal(perSwap)) <= 0 &&
      compareDecimals(addDecimals(decimal(swappedToday), value), decimal(perDay)) <= 0
    );
  }

  /** A new address for this swap alone. The signer holds the terms against its own limits and prices. */
  async open(terms: Omit<SwapTicketTerms, 'expiresAt'>): Promise<OpenedTicket> {
    const now = this.#now().getTime();
    const expiresAt = new Date(now + OWN_SWAP_LIFE_MS);
    try {
      const depositAddress = await this.#deps.signer.openTicket({ ...terms, expiresAt });
      return {
        depositAddress,
        depositBefore: new Date(now + OWN_SWAP_SHOWN_MS),
        expiresAt,
        watchUntil: new Date(now + OWN_SWAP_WATCHED_MS),
      };
    } catch (error) {
      if (error instanceof PlatformLimitError) {
        throw new SwapRefusedError(
          'This route is over its limit, or cannot value these coins right now: try a smaller amount, or again later',
        );
      }
      if (error instanceof SignerRefusedError) {
        throw new SwapRefusedError('This route cannot pay one of these addresses: use an address of your own wallet');
      }
      throw error;
    }
  }

  async #operator(session: SessionContext, reauth: boolean): Promise<readonly string[]> {
    const workspaces = await this.#deps.operatorWorkspaces(session.userId);
    if (workspaces === undefined) throw new NotFoundError('Not found');
    if (reauth) requireRecentReauth(session, this.#deps.policy, this.#now());
    return workspaces;
  }

  async panel(session: SessionContext): Promise<OwnSwapsResponse> {
    await this.#operator(session, false);
    this.#known = undefined;
    const [status, wallets, kept] = await Promise.all([
      this.#status(),
      this.#deps.repository.feeWallets(),
      this.#kept(session.userId),
    ]);
    if (status === undefined) return { state: 'unreachable', gas: [], limits: null, wallets, kept };
    const { gasWallet, limits } = status;
    const gas = gasWallet === null ? [] : await Promise.all(OWN_SWAP_CHAINS.map((c) => this.#gasOn(c, gasWallet)));
    return { state: stateOf(status), gas: gas.flat(), limits, wallets, kept };
  }

  async #kept(userId: string): Promise<OwnSwapsResponse['kept']> {
    const { repository } = this.#deps;
    const [totals, coins] = await Promise.all([repository.kept(userId), repository.coins()]);
    return totals.flatMap((total) => {
      const coin = coins.find(({ asset }) => asset === total.asset);
      if (coin === undefined) return [];
      const { network, symbol, decimals } = coin;
      return [{ ...total, network, symbol, decimals }];
    });
  }

  /** Where what stays with us arrives from the next swap on. The app knows the address, and cannot spend from it. */
  async chooseWallet(session: SessionContext, { family, address }: OwnSwapWalletBody): Promise<OwnSwapsResponse> {
    const workspaces = await this.#operator(session, true);
    const { repository, audit } = this.#deps;
    if (!canReceive(FAMILY_COIN[family], address, await repository.coins())) {
      throw new InvalidWalletError(`Not a valid ${family === 'evm' ? 'EVM (0x…)' : 'Solana'} address`);
    }
    if (!(await repository.chooseFeeWallet(session.userId, family, address))) throw new NotFoundError('Not found');
    await audit(session.userId, workspaces, { action: 'deposit_swap.fee_wallet', data: { family, address } });
    return this.panel(session);
  }

  async #gasOn(
    chain: ChainId,
    wallet: { readonly evm: string; readonly solana: string },
  ): Promise<OwnSwapsResponse['gas']> {
    const asset = ownSwapCoin(chain);
    const coin = asset && depositSwapCoin(asset);
    if (coin === undefined) return [];
    const address = chain.startsWith('solana:') ? wallet.solana : wallet.evm;
    const { network, symbol, decimals } = coin;
    return [{ chain, network, symbol, decimals, address, balance: await this.#deps.gas.balance(chain, address) }];
  }

  /** Shown once: nobody, not even the operator, can ask for it again once it is confirmed. */
  async createPhrase(session: SessionContext): Promise<OwnSwapPhraseResponse> {
    const workspaces = await this.#operator(session, true);
    const created = await this.#deps.signer.createDepositPhrase();
    await this.#deps.audit(session.userId, workspaces, { action: 'deposit_swap.phrase_created' });
    return created;
  }

  async confirmPhrase(session: SessionContext, body: ConfirmOwnSwapPhraseBody): Promise<OwnSwapsResponse> {
    const workspaces = await this.#operator(session, true);
    if (!(await this.#deps.signer.confirmDepositPhrase(body.answers))) {
      throw new SwapRefusedError('One of the words is wrong: check your copy of the phrase');
    }
    await this.#deps.audit(session.userId, workspaces, { action: 'deposit_swap.phrase_confirmed' });
    return this.panel(session);
  }

  async setPaused(session: SessionContext, paused: boolean): Promise<OwnSwapsResponse> {
    const workspaces = await this.#operator(session, !paused);
    await (paused ? this.#deps.signer.pauseDeposits() : this.#deps.signer.resumeDeposits());
    const action = paused ? 'deposit_swap.own_paused' : 'deposit_swap.own_resumed';
    await this.#deps.audit(session.userId, workspaces, { action });
    return this.panel(session);
  }
}

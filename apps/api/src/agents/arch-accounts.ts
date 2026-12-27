import {
  archChain,
  type AgentOperationView,
  type ArchAccountResponse,
  type ArchDepositAddressesResponse,
  type ArchDepositBody,
  type ArchWithdrawalBody,
} from '@defigents/api-contract';
import {
  ARCH,
  ARCH_GAS_NEEDED,
  ARCH_MINIMUM,
  ARCH_ROUTES,
  ARCH_VENUE,
  ARCH_WITHDRAWAL_FEE,
  archRoute,
  archWithdrawalNonce,
  TransferRefusedError,
  VenueRefusedError,
  type ArchRoute,
  type ArchSendOutcome,
} from '@defigents/core';
import type { TenantContext } from '@defigents/db';
import type { SessionContext } from '../auth/session.ts';
import {
  DestinationNotAllowedError,
  NotFoundError,
  VenueUnavailableError,
  WalletPausedError,
  WalletStateError,
} from '../errors.ts';
import type { AgentsAccess } from './agents-access.ts';
import type { AgentsRepository, ManagedWalletRow } from './agents-repository.ts';
import type { ArchAnswer, ArchGateway } from './arch-gateway.ts';
import type { ArchAccountRow, ArchRepository } from './arch-repository.ts';
import type { OperationRow, OperationsRepository } from './operations-repository.ts';
import type { ArchTransactionTerms, Signer, WalletRef } from './signer-client.ts';
import { destinationOf, operationView, type TransferService } from './transfers.ts';
import type { VenueGateway } from './venue-gateway.ts';

export interface ArchAccountServiceDeps {
  readonly repository: ArchRepository;
  readonly operations: Pick<
    OperationsRepository,
    'start' | 'venueWithdrawal' | 'failed' | 'prepared' | 'allowedDestinations'
  >;
  readonly agents: Pick<AgentsRepository, 'wallet' | 'activation'>;
  readonly access: AgentsAccess;
  readonly signer: Signer;
  readonly arch: ArchGateway;
  /** Reads the account and follows a withdrawal, as for every venue. */
  readonly venues: Pick<VenueGateway, 'account' | 'followWithdrawal'>;
  readonly transfers: Pick<TransferService, 'depositToAddress' | 'releaseStale'>;
}

export interface ArchWalletPath {
  readonly tenantId: string;
  readonly walletId: string;
}

type Money = ArchAnswer<'read'>;

/** A block of Arch is old in about four seconds: a transaction it refuses for that is signed again. */
const OLD_BLOCK = /blockhash/i;
const TRIES = 3;

const refused = (message: string): TransferRefusedError => new TransferRefusedError('rejected', message);

function routeTo(chain: string): ArchRoute {
  const route = archRoute(chain);
  if (!route) throw new TransferRefusedError('unsupported', 'Arch does not move USDC on this network');
  return route;
}

/** The least the bridge takes, either way. */
function checkMinimum(amount: bigint): void {
  if (amount < ARCH_MINIMUM) throw refused('Arch moves at least 10 USDC at a time');
}

function ownAddress(wallet: ManagedWalletRow, family: ArchRoute['family']): string {
  const address = family === 'eip155' ? wallet.evmAddress?.toLowerCase() : wallet.solanaAddress;
  if (!address) throw new WalletStateError('This wallet has no address on this network');
  return address;
}

const canPayFees = (money: Money): boolean => BigInt(money.gas) >= ARCH_GAS_NEEDED;

const NO_ARCH = 'This wallet has no ARCH for the network fees of a withdrawal yet';

/**
 * A managed wallet's money on Arch (Agents 9-6a, ADR 0060). Enabling it asks the signer for the third
 * address of the phrase, and Arch's bridge for the wallet's own deposit addresses. A withdrawal is up
 * to three transactions of the wallet, written by the signer: the USDC leaves the trading account, then
 * Arch. Stopped half way it stays in the wallet on Arch, and the next withdrawal takes it from there.
 */
export class ArchAccountService {
  readonly #deps: ArchAccountServiceDeps;

  constructor(deps: ArchAccountServiceDeps) {
    this.#deps = deps;
  }

  async account(session: SessionContext, at: ArchWalletPath): Promise<ArchAccountResponse> {
    await this.#deps.access.member(session, at.tenantId);
    const ctx = { tenantId: at.tenantId, userId: session.userId };
    const wallet = await this.#wallet(ctx, at.walletId);
    const row = await this.#deps.repository.find(ctx, at.walletId);
    return {
      possible: wallet.evmAddress !== null && wallet.solanaAddress !== null,
      account: row === undefined ? null : await this.#read(row.address),
      networks: ARCH_ROUTES.map(({ chain, asset }) => ({ chain: archChain.parse(chain), asset })),
      minimum: ARCH_MINIMUM.toString(),
      withdrawalFee: ARCH_WITHDRAWAL_FEE.toString(),
    };
  }

  async #read(address: string): Promise<NonNullable<ArchAccountResponse['account']>> {
    const [venue, money] = await Promise.all([
      this.#deps.venues.account({ venue: ARCH, network: 'mainnet', account: address }),
      this.#money(address),
    ]);
    return {
      address,
      equity: venue.equity,
      marginUsed: venue.marginUsed,
      withdrawable: money.withdrawable,
      inWallet: money.inWallet,
      canPayFees: canPayFees(money),
      depositsOpen: money.bridge.deposits,
      withdrawalsOpen: money.bridge.withdrawals,
      maker: money.maker,
    };
  }

  /**
   * Opens the wallet's account on Arch. Asked again it only asks once more for the ARCH of the network
   * fees, if it is still missing: Arch gives it once to a new wallet.
   */
  async enable(session: SessionContext, at: ArchWalletPath): Promise<void> {
    const ctx = await this.#deps.access.manager(session, at.tenantId, true);
    const wallet = await this.#wallet(ctx, at.walletId);
    await this.#refusePaused(ctx, wallet);
    const known = await this.#deps.repository.find(ctx, at.walletId);
    const address = known?.address ?? (await this.#open(ctx, at));
    if (canPayFees(await this.#money(address))) return;
    // Best effort: the page says that it is missing, and how to bring some.
    await this.#deps.arch.ask({ step: 'claim-gas', account: address }).catch(() => undefined);
  }

  async #open(ctx: TenantContext, { tenantId, walletId }: ArchWalletPath): Promise<string> {
    const address = await this.#deps.signer.archAddress({ tenantId, walletId });
    if (address === undefined) {
      throw new WalletStateError('Arch needs a wallet with a recovery phrase: this one was imported with a single key');
    }
    const { evm, solana } = await this.#askAddresses({ tenantId, walletId }, address);
    await this.#deps.repository.add(ctx, {
      walletId,
      address,
      evmDepositAddress: evm,
      solanaDepositAddress: solana,
    });
    return address;
  }

  /** The deposit addresses as Arch's bridge gives them now, to a sign-in of the wallet. */
  async #askAddresses(ref: WalletRef, address: string): Promise<ArchDepositAddressesResponse> {
    const { arch, signer } = this.#deps;
    const challenge = await arch.ask({ step: 'challenge', account: address });
    const { signature } = await signer.signArchAccess(ref, challenge.nonce, challenge.issuedAt);
    const { eip155: evm, solana } = await arch.ask({ step: 'deposit-addresses', token: challenge.token, signature });
    return { evm, solana };
  }

  /**
   * Where to send USDC. The addresses come from Arch's server and cannot be computed here: they are
   * asked again each time, and different ones than the first stop the deposits.
   */
  async depositAddresses(session: SessionContext, at: ArchWalletPath): Promise<ArchDepositAddressesResponse> {
    const ctx = await this.#deps.access.manager(session, at.tenantId, false);
    await this.#wallet(ctx, at.walletId);
    return this.#checkedAddresses(ctx, at);
  }

  async #checkedAddresses(ctx: TenantContext, at: ArchWalletPath): Promise<ArchDepositAddressesResponse> {
    const row = await this.#enabled(ctx, at.walletId);
    const money = await this.#money(row.address);
    if (!money.bridge.deposits) throw new VenueRefusedError('rejected', 'Arch takes no deposits right now');
    // No way in without a way out.
    if (!canPayFees(money)) throw new TransferRefusedError('insufficient-funds', NO_ARCH);
    const now = await this.#askAddresses({ tenantId: at.tenantId, walletId: at.walletId }, row.address);
    if (now.evm !== row.evmDepositAddress || now.solana !== row.solanaDepositAddress) {
      throw new VenueRefusedError(
        'rejected',
        'Arch now gives other deposit addresses than the first time: do not send anything until this is explained',
      );
    }
    return now;
  }

  /** USDC from the wallet to its own deposit address, which must be usable in the address book. */
  async deposit(session: SessionContext, at: ArchWalletPath, body: ArchDepositBody): Promise<AgentOperationView> {
    const ctx = await this.#deps.access.manager(session, at.tenantId, true);
    const route = routeTo(body.chain);
    checkMinimum(BigInt(body.amount));
    const addresses = await this.#checkedAddresses(ctx, at);
    const destination = route.family === 'eip155' ? addresses.evm : addresses.solana;
    const { chain, asset } = route;
    return this.#deps.transfers.depositToAddress(ctx, at.walletId, ARCH_VENUE, {
      chain,
      asset,
      destination,
      amount: body.amount,
    });
  }

  /**
   * USDC out of Arch, to the wallet itself or to an address its plain sends could reach. To itself also
   * while paused, like every withdrawal.
   */
  async withdraw(session: SessionContext, at: ArchWalletPath, body: ArchWithdrawalBody): Promise<AgentOperationView> {
    const ctx = await this.#deps.access.manager(session, at.tenantId, true);
    const wallet = await this.#wallet(ctx, at.walletId);
    const row = await this.#enabled(ctx, at.walletId);
    const route = routeTo(body.chain);
    const amount = BigInt(body.amount);
    checkMinimum(amount);
    const own = ownAddress(wallet, route.family);
    const destination = await this.#payee(ctx, wallet, route.family, body.destination ?? own);
    const money = await this.#money(row.address);
    if (!money.bridge.withdrawals) throw new VenueRefusedError('rejected', 'Arch pays no withdrawals right now');
    if (!canPayFees(money)) throw new TransferRefusedError('insufficient-funds', NO_ARCH);
    if (amount > BigInt(money.withdrawable) + BigInt(money.inWallet)) {
      throw new TransferRefusedError('insufficient-funds', 'More than what can leave Arch now');
    }
    await this.#deps.transfers.releaseStale(ctx, at.walletId);
    const operation = await this.#deps.operations.start(ctx, {
      walletId: at.walletId,
      kind: 'venue-withdraw',
      venue: ARCH,
      chainId: route.chain,
      assetId: route.asset,
      destination,
    });
    return this.#leave(ctx, at, operation, { amount, money, routeId: route.routeId, destination, own });
  }

  async #leave(
    ctx: TenantContext,
    at: ArchWalletPath,
    { id }: OperationRow,
    exit: { amount: bigint; money: Money; routeId: number; destination: string; own: string },
  ): Promise<AgentOperationView> {
    const { operations, venues } = this.#deps;
    const ref = { tenantId: at.tenantId, walletId: at.walletId };
    const amount = exit.amount.toString();
    const data = { walletId: at.walletId, venue: ARCH, amount, destination: exit.destination };
    let outcome: ArchSendOutcome;
    try {
      await operations.prepared(ctx, id, { amount: exit.amount, fee: 0n });
      await this.#toWallet(ref, exit.amount, exit.money);
      const last: ArchTransactionTerms = {
        kind: 'bridge-out',
        amount,
        routeId: exit.routeId,
        destination: exit.destination === exit.own ? null : exit.destination,
        nonce: archWithdrawalNonce(id).toString(),
      };
      // Without an answer it may have gone: it is followed on the chain, by its number.
      outcome = await this.#send(ref, () => last, 'chain');
    } catch (error) {
      const reason = error instanceof Error && 'code' in error ? error.message : 'Interrupted before it was sent';
      const event = { action: 'agents.venue.withdraw.refused', data: { ...data, reason } };
      await operations.failed(ctx, id, reason, event).catch(() => undefined);
      throw error;
    }
    const done = await operations.venueWithdrawal(
      ctx,
      id,
      { status: outcome === 'done' ? 'confirmed' : 'sent', amount: exit.amount },
      { action: 'agents.venue.withdraw.sent', data },
    );
    // Best effort: the withdrawal went out whether or not it is followed.
    await venues.followWithdrawal(ctx.tenantId, id).catch(() => undefined);
    return operationView(done);
  }

  /** What is missing in the wallet on Arch comes from its trading account; the first time its place is opened. */
  async #toWallet(ref: WalletRef, amount: bigint, money: Money): Promise<void> {
    const missing = amount - BigInt(money.inWallet);
    if (missing <= 0n) return;
    if (!money.holdsAusd) await this.#innerStep(ref, () => ({ kind: 'open-ausd-account' }), 'chain');
    const { sequence } = money;
    await this.#innerStep(
      ref,
      (operator) => ({ kind: 'from-trading', amount: missing.toString(), sequence, operator }),
      'exchange',
    );
  }

  /** The next step needs this one to be over. */
  async #innerStep(
    ref: WalletRef,
    terms: (operator: string) => ArchTransactionTerms,
    via: 'chain' | 'exchange',
  ): Promise<void> {
    if ((await this.#send(ref, terms, via)) === 'done') return;
    throw new VenueUnavailableError(
      'Arch has not confirmed the first step yet: nothing left Arch, try again in a minute',
    );
  }

  /** Signed over the last block and sent at once; signed again when the block was already old. `sent`: no outcome yet. */
  async #send(
    ref: WalletRef,
    terms: (operator: string) => ArchTransactionTerms,
    via: 'chain' | 'exchange',
  ): Promise<ArchSendOutcome> {
    const { arch, signer } = this.#deps;
    for (let attempt = 1; ; attempt++) {
      const { blockhash, operator } = await arch.ask({ step: 'facts' });
      const { transaction } = await signer.signArchTransaction(ref, blockhash, terms(operator));
      try {
        return (await arch.ask({ step: 'send', transaction, via })).outcome;
      } catch (error) {
        if (error instanceof VenueUnavailableError) return 'sent';
        const old = error instanceof VenueRefusedError && OLD_BLOCK.test(error.message);
        if (!old || attempt === TRIES) throw error;
      }
    }
  }

  async #payee(
    ctx: TenantContext,
    wallet: ManagedWalletRow,
    family: ArchRoute['family'],
    asked: string,
  ): Promise<string> {
    const destination = destinationOf(family, asked);
    if (destination === ownAddress(wallet, family)) return destination;
    await this.#refusePaused(ctx, wallet);
    const allowed = await this.#deps.operations.allowedDestinations(ctx, family, wallet.id);
    if (!allowed.has(destination)) throw new DestinationNotAllowedError();
    return destination;
  }

  #money(account: string): Promise<Money> {
    return this.#deps.arch.ask({ step: 'read', account });
  }

  async #enabled(ctx: TenantContext, walletId: string): Promise<ArchAccountRow> {
    const row = await this.#deps.repository.find(ctx, walletId);
    if (!row) throw new WalletStateError('Open the account of this wallet on Arch first');
    return row;
  }

  async #wallet(ctx: TenantContext, walletId: string): Promise<ManagedWalletRow> {
    const wallet = await this.#deps.agents.wallet(ctx, walletId);
    if (!wallet) throw new NotFoundError('Wallet not found');
    if (wallet.state !== 'active') throw new WalletStateError('This wallet is not active yet');
    return wallet;
  }

  async #refusePaused(ctx: TenantContext, wallet: ManagedWalletRow): Promise<void> {
    const activation = await this.#deps.agents.activation(ctx);
    if (wallet.pausedAt || activation?.pausedAt) throw new WalletPausedError();
  }
}

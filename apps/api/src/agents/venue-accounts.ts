import { setTimeout } from 'node:timers/promises';
import type {
  AgentOperationView,
  VenueAccountResponse,
  VenueClassTransferBody,
  VenueTradingState,
} from '@defigents/api-contract';
import {
  amount,
  compareDecimals,
  decimal,
  formatUnits,
  TransferRefusedError,
  venueDepositRoute,
  VenueRefusedError,
  type TradingVenue,
  type VenueDepositRoute,
} from '@defigents/core';
import type { TenantContext } from '@defigents/db';
import type { ReadVenueAccountResult, SubmitVenueActionData } from '@defigents/jobs';
import type { SessionContext } from '../auth/session.ts';
import { VenueUnavailableError, WalletStateError } from '../errors.ts';
import type { AgentsAccess } from './agents-access.ts';
import type { AgentsRepository } from './agents-repository.ts';
import type { ArchGateway } from './arch-gateway.ts';
import type { OperationsRepository } from './operations-repository.ts';
import {
  SignerRequestError,
  type SignedVenueAction,
  type Signer,
  type VenueApproval,
  type VenueKeysNow,
  type VenueRef,
} from './signer-client.ts';
import { servedVenue, venueWallet, type VenueWalletPath } from './trading-venues.ts';
import type { TransferNetwork } from './transfer-network.ts';
import { operationView, type TransferService } from './transfers.ts';
import type { VenueGateway } from './venue-gateway.ts';

export interface VenueAccountServiceDeps {
  readonly operations: Pick<OperationsRepository, 'start' | 'venueWithdrawal' | 'failed'>;
  readonly agents: Pick<AgentsRepository, 'wallet' | 'activation' | 'audit'>;
  readonly access: AgentsAccess;
  readonly signer: Signer;
  readonly gateway: VenueGateway;
  readonly arch: ArchGateway;
  /** For the venues whose accounts move with transactions of the wallet itself (ADR 0057). */
  readonly transfers: Pick<TransferService, 'withdrawFromVenue'>;
  readonly chains: Pick<TransferNetwork, 'prepareVenueMove' | 'broadcast'>;
  /** The only network the signer signs for: mainnet in production, testnet in development. */
  readonly network: 'mainnet' | 'testnet';
  readonly now?: () => Date;
  readonly sleep?: (ms: number) => Promise<void>;
}

/** The chain is read once it is final, some twenty seconds after the transaction. */
const KEY_LOOK_EVERY_MS = 3000;
const KEY_LOOKS = 12;

function unknownOutcome(venue: TradingVenue): VenueUnavailableError {
  return new VenueUnavailableError(
    `${venue.name} did not answer in time: look at the account in a minute before trying again`,
  );
}

/** How USDC goes in and out of the venue's accounts. */
function usdcRoute(venue: TradingVenue, network: 'mainnet' | 'testnet'): VenueDepositRoute {
  const route = venueDepositRoute(venue.venue, network);
  if (!route) throw new TransferRefusedError('unsupported', `Moving USDC on ${venue.name} is not available yet`);
  return route;
}

/** What the account takes in and how, for the app; nothing on the testnet, which has a faucet. */
function depositView(venue: TradingVenue, network: 'mainnet' | 'testnet'): VenueAccountResponse['deposit'] {
  const route = network === 'mainnet' ? venueDepositRoute(venue.venue, network) : undefined;
  if (!route) return null;
  return {
    chain: route.chain,
    asset: route.asset,
    bridge: route.bridge,
    minimum: route.minimum.toString(),
    decimals: route.decimals,
  };
}

function tradingState(
  address: string | null | undefined,
  read: ReadVenueAccountResult,
  now: Date,
): { trading: VenueTradingState; expiresAt: string | null } {
  if (address === undefined) return { trading: 'unknown', expiresAt: null };
  // The venue keeps its list private: the signer's key is active only once the venue accepted it.
  if (read.tradingKeys === null) return { trading: address === null ? 'not-enabled' : 'enabled', expiresAt: null };
  const key = read.tradingKeys.find(
    (k) => k.address === address && (k.validUntil === null || k.validUntil > now.getTime()),
  );
  if (!key) return { trading: 'not-enabled', expiresAt: null };
  return { trading: 'enabled', expiresAt: key.validUntil === null ? null : new Date(key.validUntil).toISOString() };
}

/**
 * A managed wallet's account on a venue (Agents 3-5, ADR 0042, 0049). Reading it is for every member;
 * enabling trading and withdrawing ask for a fresh passkey. The signer makes and keeps the trading
 * key and signs; the worker posts; the API orchestrates and records. Deposits go to the venue's
 * bridge or program (`TransferService.deposit`).
 */
export class VenueAccountService {
  readonly #deps: VenueAccountServiceDeps;
  readonly #now: () => Date;
  readonly #sleep: (ms: number) => Promise<void>;

  constructor(deps: VenueAccountServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
    this.#sleep = deps.sleep ?? ((ms) => setTimeout(ms));
  }

  async account(session: SessionContext, at: VenueWalletPath): Promise<VenueAccountResponse> {
    await this.#deps.access.member(session, at.tenantId);
    const ctx = { tenantId: at.tenantId, userId: session.userId };
    const venue = servedVenue(at.venue);
    const wallet = await venueWallet(this.#deps.agents, ctx, at.walletId, venue);
    const { network } = this.#deps;
    const [read, address] = await Promise.all([
      this.#deps.gateway.account({ venue: venue.venue, network, account: wallet.account }),
      this.#tradingAddress(ctx, at.walletId, venue),
    ]);
    const { trading, expiresAt } = tradingState(address, read, this.#now());
    return {
      venue: venue.venue,
      network,
      account: wallet.account,
      equity: read.equity,
      withdrawable: read.withdrawable,
      marginUsed: read.marginUsed,
      spotUsdc: read.spotQuote,
      positions: read.positions.map((p) => ({
        market: p.asset,
        side: p.side,
        size: p.size,
        entryPrice: p.entryPrice,
        value: p.value,
        unrealizedPnl: p.unrealizedPnl,
        leverage: p.leverage,
        liquidationPrice: p.liquidationPrice,
      })),
      trading,
      tradingKeyExpiresAt: expiresAt,
      deposit: depositView(venue, network),
    };
  }

  /**
   * Makes a new trading key in the signer and approves it on the venue with the wallet's own key.
   * Asked again, it replaces the key. Where the approval takes more than one step (Pacifica: the
   * link, then the limit to this server's address), the key trades only once the last one went well;
   * where it is a transaction (Imperial), only once it is read back from the chain.
   */
  async enableTrading(session: SessionContext, at: VenueWalletPath): Promise<void> {
    const { walletId } = at;
    const venue = servedVenue(at.venue);
    const ctx = await this.#deps.access.manager(session, at.tenantId, true);
    const { account } = await venueWallet(this.#deps.agents, ctx, walletId, venue, { unpaused: {} });
    const ref = this.#ref(ctx, walletId, venue);
    const approval = await this.#deps.signer.approveVenueAgent(ref, await this.#keysNow(venue, account));
    if (venue.accountMoves === 'transaction') await this.#registerKey(venue, ref, account, approval.agentAddress);
    else await this.#approveKey(venue, account, approval);
    if (approval.pending) await this.#deps.signer.confirmVenueAgent(ref, approval.agentAddress);
    await this.#deps.agents.audit(ctx, {
      action: 'agents.venue.trading-enabled',
      target: walletId,
      data: { venue: venue.venue, network: this.#deps.network, agentAddress: approval.agentAddress },
    });
  }

  /** Where the approval of a key has a number, the one the account is at and the keys it has. */
  async #keysNow(venue: TradingVenue, account: string): Promise<VenueKeysNow | undefined> {
    if (venue.accountFamily !== 'arch') return undefined;
    const { nonce, live } = await this.#deps.arch.ask({ step: 'trading-keys', account });
    return { nonce, live };
  }

  async #approveKey(venue: TradingVenue, account: string, approval: VenueApproval): Promise<void> {
    // With nothing to post the venue would never learn the key, which must not look enabled.
    if (approval.actions.length === 0) throw new SignerRequestError(`no action approves the key on ${venue.name}`);
    for (const signed of approval.actions) {
      const result = await this.#deps.gateway.submit(this.#submission(venue, account, signed));
      if (result === undefined) throw unknownOutcome(venue);
      if (result.status === 'refused') {
        throw new VenueRefusedError('rejected', `${venue.name} refused the trading key: ${result.message}`);
      }
    }
  }

  /**
   * Takes the trading key away, where the wallet does it with a transaction of its own (ADR 0057).
   * Allowed while paused, as it only takes a power away; not with something open, which nobody could
   * close from here any more.
   */
  async disableTrading(session: SessionContext, at: VenueWalletPath): Promise<void> {
    const { walletId } = at;
    const venue = servedVenue(at.venue);
    const ctx = await this.#deps.access.manager(session, at.tenantId, false);
    const { account } = await venueWallet(this.#deps.agents, ctx, walletId, venue);
    if (venue.accountMoves !== 'transaction') {
      throw new VenueRefusedError('unsupported', `On ${venue.name} the trading key is replaced, not taken away`);
    }
    const read = await this.#deps.gateway.account({ venue: venue.venue, network: this.#deps.network, account });
    if (read.positions.length > 0 || compareDecimals(decimal(read.marginUsed), decimal('0')) > 0) {
      throw new WalletStateError(`Close the positions and cancel the orders on ${venue.name} first`);
    }
    await this.#registerKey(venue, this.#ref(ctx, walletId, venue), account, null);
    await this.#deps.agents.audit(ctx, {
      action: 'agents.venue.trading-disabled',
      target: walletId,
      data: { venue: venue.venue, network: this.#deps.network },
    });
  }

  /** Names the key that may trade (null: none) with a transaction of the wallet, and waits to read it there. */
  async #registerKey(venue: TradingVenue, ref: VenueRef, account: string, address: string | null): Promise<void> {
    const { chains, signer, network } = this.#deps;
    const { chain } = usdcRoute(venue, network);
    const move = { kind: 'trading-key' as const, address };
    const prepared = await chains.prepareVenueMove({ venue: venue.venue, network, account, move });
    if (prepared.status === 'refused') throw new TransferRefusedError(prepared.reason, prepared.message);
    const { signed } = await signer.signVenueCall(ref, 'trading-key', prepared.transaction);
    const sent = await chains.broadcast({ chain, signed });
    if (sent?.status === 'refused') throw new TransferRefusedError(sent.reason, sent.message);
    for (let look = 0; look < KEY_LOOKS; look++) {
      await this.#sleep(KEY_LOOK_EVERY_MS);
      if (await this.#hasKey(venue, account, address)) return;
    }
    throw new VenueUnavailableError(
      `The transaction was sent, but ${venue.name} does not show it yet: try again in a minute`,
    );
  }

  /** A reading that fails is one more look to make. */
  async #hasKey(venue: TradingVenue, account: string, address: string | null): Promise<boolean> {
    try {
      const { network, gateway } = this.#deps;
      const { tradingKeys } = await gateway.account({ venue: venue.venue, network, account });
      if (tradingKeys === null) return false;
      return address === null ? tradingKeys.length === 0 : tradingKeys.some((k) => k.address === address);
    } catch {
      return false;
    }
  }

  /**
   * Withdraws USDC from the venue to the wallet itself, on the network deposits come from. Allowed
   * while paused: the funds can only come back to the wallet. The venue keeps its fee.
   */
  async withdraw(session: SessionContext, at: VenueWalletPath, units: string): Promise<AgentOperationView> {
    const { walletId } = at;
    const venue = servedVenue(at.venue);
    const ctx = await this.#deps.access.manager(session, at.tenantId, true);
    if (venue.accountMoves === 'transaction') return this.#deps.transfers.withdrawFromVenue(ctx, at, units);
    const wallet = await venueWallet(this.#deps.agents, ctx, walletId, venue);
    const route = usdcRoute(venue, this.#deps.network);
    const value = BigInt(units);
    const { operations } = this.#deps;
    const row = await operations.start(ctx, {
      walletId,
      kind: 'venue-withdraw',
      venue: venue.venue,
      chainId: route.chain,
      assetId: route.asset,
      destination: wallet.account,
    });
    const fail = (error: Error): Promise<unknown> =>
      operations
        .failed(ctx, row.id, 'code' in error ? error.message : 'Interrupted before it was sent', {
          action: 'agents.venue.withdraw.refused',
          data: { walletId, venue: venue.venue, amount: units, reason: error.message },
        })
        .catch(() => undefined);
    let signed: SignedVenueAction;
    try {
      signed = await this.#deps.signer.signVenueWithdraw(
        this.#ref(ctx, walletId, venue),
        formatUnits(amount(value, route.decimals)),
      );
    } catch (error) {
      if (error instanceof Error) await fail(error);
      throw error;
    }
    const result = await this.#deps.gateway.submit(this.#submission(venue, wallet.account, signed));
    if (result?.status === 'refused') {
      const refused = new VenueRefusedError('rejected', `${venue.name} refused the withdrawal: ${result.message}`);
      await fail(refused);
      throw refused;
    }
    const done = await operations.venueWithdrawal(
      ctx,
      row.id,
      { status: result ? 'confirmed' : 'sent', amount: value },
      {
        action: 'agents.venue.withdraw.sent',
        data: {
          walletId,
          venue: venue.venue,
          network: this.#deps.network,
          amount: units,
          destination: wallet.account,
        },
      },
    );
    // Best effort: the withdrawal went out whether or not it is followed.
    await this.#deps.gateway.followWithdrawal(ctx.tenantId, row.id).catch(() => undefined);
    return operationView(done);
  }

  /**
   * Moves USDC between the spot and the perp balances of the account (Agents 3-7c): a plain send to
   * the account lands on spot, orders use perp. Nothing leaves the account, so no passkey, and it
   * works while paused. The venue refuses an amount over what the side has free.
   */
  async classTransfer(session: SessionContext, at: VenueWalletPath, body: VenueClassTransferBody): Promise<void> {
    const { walletId } = at;
    const venue = servedVenue(at.venue);
    const ctx = await this.#deps.access.manager(session, at.tenantId, false);
    const { account } = await venueWallet(this.#deps.agents, ctx, walletId, venue);
    const route = usdcRoute(venue, this.#deps.network);
    const decimals = formatUnits(amount(BigInt(body.amount), route.decimals));
    const toPerp = body.direction === 'to-perp';
    const signed = await this.#deps.signer.signVenueClassTransfer(this.#ref(ctx, walletId, venue), decimals, toPerp);
    const result = await this.#deps.gateway.submit(this.#submission(venue, account, signed));
    if (result === undefined) throw unknownOutcome(venue);
    if (result.status === 'refused') {
      throw new VenueRefusedError('rejected', `${venue.name} refused the transfer: ${result.message}`);
    }
    await this.#deps.agents.audit(ctx, {
      action: 'agents.venue.class-transfer',
      target: walletId,
      data: { venue: venue.venue, network: this.#deps.network, amount: body.amount, direction: body.direction },
    });
  }

  /** An unreachable signer does not hide the account: only whether trading is on stays unknown. */
  async #tradingAddress(ctx: TenantContext, walletId: string, venue: TradingVenue): Promise<string | null | undefined> {
    try {
      return await this.#deps.signer.venueTradingAddress(this.#ref(ctx, walletId, venue));
    } catch {
      return undefined;
    }
  }

  #ref(ctx: TenantContext, walletId: string, venue: TradingVenue): VenueRef {
    return { tenantId: ctx.tenantId, walletId, venue: venue.venue, network: this.#deps.network };
  }

  #submission(venue: TradingVenue, account: string, signed: SignedVenueAction): SubmitVenueActionData {
    return {
      venue: venue.venue,
      network: this.#deps.network,
      account,
      action: signed.action,
      nonce: signed.nonce,
      signature: signed.signature,
      expiresAfter: signed.expiresAfter,
    };
  }
}

import type {
  AgentOperationView,
  VenueAccountResponse,
  VenueClassTransferBody,
  VenueTradingState,
} from '@defigents/api-contract';
import { amount, formatUnits, HYPERLIQUID, HYPERLIQUID_DEPOSITS, VenueRefusedError } from '@defigents/core';
import type { TenantContext } from '@defigents/db';
import type { ReadVenueAccountResult, SubmitVenueActionData } from '@defigents/jobs';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError, VenueUnavailableError, WalletPausedError, WalletStateError } from '../errors.ts';
import type { AgentsAccess } from './agents-access.ts';
import type { AgentsRepository, ManagedWalletRow } from './agents-repository.ts';
import type { OperationsRepository } from './operations-repository.ts';
import type { SignedVenueAction, Signer, VenueRef } from './signer-client.ts';
import { operationView } from './transfers.ts';
import type { VenueGateway } from './venue-gateway.ts';

export interface VenueAccountServiceDeps {
  readonly operations: Pick<OperationsRepository, 'start' | 'venueWithdrawal' | 'failed'>;
  readonly agents: Pick<AgentsRepository, 'wallet' | 'activation' | 'audit'>;
  readonly access: AgentsAccess;
  readonly signer: Signer;
  readonly gateway: VenueGateway;
  /** The only network the signer signs for: mainnet in production, testnet in development. */
  readonly network: 'mainnet' | 'testnet';
  readonly now?: () => Date;
}

const UNKNOWN_OUTCOME = 'Hyperliquid did not answer in time: look at the account in a minute before trying again';

/** The active wallet with its EVM address: the account on the venue. */
interface VenueWallet {
  readonly row: ManagedWalletRow;
  readonly account: string;
}

function tradingState(
  address: string | null | undefined,
  read: ReadVenueAccountResult,
  now: Date,
): { trading: VenueTradingState; expiresAt: string | null } {
  if (address === undefined) return { trading: 'unknown', expiresAt: null };
  const key = read.tradingKeys.find(
    (k) => k.address === address && (k.validUntil === null || k.validUntil > now.getTime()),
  );
  if (!key) return { trading: 'not-enabled', expiresAt: null };
  return { trading: 'enabled', expiresAt: key.validUntil === null ? null : new Date(key.validUntil).toISOString() };
}

/**
 * The Hyperliquid account of a managed wallet (Agents 3-5, ADR 0042). Reading it is for every member;
 * enabling trading and withdrawing ask for a fresh passkey. The signer makes and keeps the trading
 * key and signs; the worker posts; the API orchestrates and records. Deposits are transfers to the
 * venue's bridge (`TransferService.deposit`).
 */
export class VenueAccountService {
  readonly #deps: VenueAccountServiceDeps;
  readonly #now: () => Date;

  constructor(deps: VenueAccountServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async account(session: SessionContext, tenantId: string, walletId: string): Promise<VenueAccountResponse> {
    await this.#deps.access.member(session, tenantId);
    const ctx = { tenantId, userId: session.userId };
    const wallet = await this.#wallet(ctx, walletId);
    const { network } = this.#deps;
    const [read, address] = await Promise.all([
      this.#deps.gateway.account({ venue: HYPERLIQUID, network, account: wallet.account }),
      this.#tradingAddress(ctx, walletId),
    ]);
    const { trading, expiresAt } = tradingState(address, read, this.#now());
    const route = HYPERLIQUID_DEPOSITS[network];
    return {
      venue: HYPERLIQUID,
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
      deposit:
        network === 'mainnet'
          ? {
              chain: route.chain,
              asset: route.asset,
              bridge: route.bridge,
              minimum: route.minimum.toString(),
              decimals: route.decimals,
            }
          : null,
    };
  }

  /**
   * Makes a new trading key in the signer and approves it on the venue with the wallet's own key.
   * Asked again, it replaces the key: the venue keeps one API wallet per name.
   */
  async enableTrading(session: SessionContext, tenantId: string, walletId: string): Promise<void> {
    const ctx = await this.#deps.access.manager(session, tenantId, true);
    await this.#wallet(ctx, walletId, { unpaused: true });
    const signed = await this.#deps.signer.approveVenueAgent(this.#ref(ctx, walletId));
    const result = await this.#deps.gateway.submit(this.#submission(signed));
    if (result === undefined) throw new VenueUnavailableError(UNKNOWN_OUTCOME);
    if (result.status === 'refused') {
      throw new VenueRefusedError('rejected', `Hyperliquid refused the trading key: ${result.message}`);
    }
    await this.#deps.agents.audit(ctx, {
      action: 'agents.venue.trading-enabled',
      target: walletId,
      data: { venue: HYPERLIQUID, network: this.#deps.network, agentAddress: signed.agentAddress },
    });
  }

  /**
   * Withdraws USDC from the venue to the wallet itself, on Arbitrum. Allowed while paused: the funds
   * can only come back to the wallet. The venue keeps a fee of 1 USDC.
   */
  async withdraw(
    session: SessionContext,
    tenantId: string,
    walletId: string,
    units: string,
  ): Promise<AgentOperationView> {
    const ctx = await this.#deps.access.manager(session, tenantId, true);
    const wallet = await this.#wallet(ctx, walletId);
    const route = HYPERLIQUID_DEPOSITS[this.#deps.network];
    const value = BigInt(units);
    const { operations } = this.#deps;
    const row = await operations.start(ctx, {
      walletId,
      kind: 'venue-withdraw',
      chainId: route.chain,
      assetId: route.asset,
      destination: wallet.account,
    });
    const fail = (error: Error): Promise<unknown> =>
      operations
        .failed(ctx, row.id, 'code' in error ? error.message : 'Interrupted before it was sent', {
          action: 'agents.venue.withdraw.refused',
          data: { walletId, venue: HYPERLIQUID, amount: units, reason: error.message },
        })
        .catch(() => undefined);
    let signed: SignedVenueAction;
    try {
      signed = await this.#deps.signer.signVenueWithdraw(
        this.#ref(ctx, walletId),
        formatUnits(amount(value, route.decimals)),
      );
    } catch (error) {
      if (error instanceof Error) await fail(error);
      throw error;
    }
    const result = await this.#deps.gateway.submit(this.#submission(signed));
    if (result?.status === 'refused') {
      const refused = new VenueRefusedError('rejected', `Hyperliquid refused the withdrawal: ${result.message}`);
      await fail(refused);
      throw refused;
    }
    const done = await operations.venueWithdrawal(
      ctx,
      row.id,
      { status: result ? 'confirmed' : 'sent', amount: value },
      {
        action: 'agents.venue.withdraw.sent',
        data: { walletId, venue: HYPERLIQUID, network: this.#deps.network, amount: units, destination: wallet.account },
      },
    );
    return operationView(done);
  }

  /**
   * Moves USDC between the spot and the perp balances of the account (Agents 3-7c): a plain send to
   * the account lands on spot, orders use perp. Nothing leaves the account, so no passkey, and it
   * works while paused. The venue refuses an amount over what the side has free.
   */
  async classTransfer(
    session: SessionContext,
    tenantId: string,
    walletId: string,
    body: VenueClassTransferBody,
  ): Promise<void> {
    const ctx = await this.#deps.access.manager(session, tenantId, false);
    await this.#wallet(ctx, walletId);
    const route = HYPERLIQUID_DEPOSITS[this.#deps.network];
    const decimals = formatUnits(amount(BigInt(body.amount), route.decimals));
    const toPerp = body.direction === 'to-perp';
    const signed = await this.#deps.signer.signVenueClassTransfer(this.#ref(ctx, walletId), decimals, toPerp);
    const result = await this.#deps.gateway.submit(this.#submission(signed));
    if (result === undefined) throw new VenueUnavailableError(UNKNOWN_OUTCOME);
    if (result.status === 'refused') {
      throw new VenueRefusedError('rejected', `Hyperliquid refused the transfer: ${result.message}`);
    }
    await this.#deps.agents.audit(ctx, {
      action: 'agents.venue.class-transfer',
      target: walletId,
      data: { venue: HYPERLIQUID, network: this.#deps.network, amount: body.amount, direction: body.direction },
    });
  }

  /** An unreachable signer does not hide the account: only whether trading is on stays unknown. */
  async #tradingAddress(ctx: TenantContext, walletId: string): Promise<string | null | undefined> {
    try {
      return await this.#deps.signer.venueTradingAddress(this.#ref(ctx, walletId));
    } catch {
      return undefined;
    }
  }

  #ref(ctx: TenantContext, walletId: string): VenueRef {
    return { tenantId: ctx.tenantId, walletId, venue: HYPERLIQUID, network: this.#deps.network };
  }

  #submission(signed: SignedVenueAction): SubmitVenueActionData {
    return {
      venue: HYPERLIQUID,
      network: this.#deps.network,
      action: signed.action,
      nonce: signed.nonce,
      signature: signed.signature,
      expiresAfter: signed.expiresAfter,
    };
  }

  async #wallet(ctx: TenantContext, walletId: string, options: { unpaused?: boolean } = {}): Promise<VenueWallet> {
    const row = await this.#deps.agents.wallet(ctx, walletId);
    if (!row) throw new NotFoundError('Wallet not found');
    if (row.state !== 'active') throw new WalletStateError('This wallet is not active yet');
    if (!row.evmAddress) throw new WalletStateError('This wallet has no EVM address');
    if (options.unpaused) {
      const activation = await this.#deps.agents.activation(ctx);
      if (row.pausedAt || activation?.pausedAt) throw new WalletPausedError();
    }
    return { row, account: row.evmAddress.toLowerCase() };
  }
}

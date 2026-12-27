import type {
  AgentOperationKind,
  AgentOperationsResponse,
  AgentOperationStatus,
  AgentOperationView,
  TransferBody,
  TransferQuoteResponse,
} from '@defigents/api-contract';
import {
  amount as unitsOf,
  formatUnits,
  InvalidIdentifierError,
  parseAssetId,
  parseChainId,
  TransferRefusedError,
  venueDepositRoute,
  walletAddress,
  type TradingVenue,
  type VenueDepositRoute,
} from '@defigents/core';
import type { PrepareTransferResult } from '@defigents/jobs';
import type { TenantContext } from '@defigents/db';
import type { SessionContext } from '../auth/session.ts';
import {
  DestinationNotAllowedError,
  InvalidWalletError,
  NotFoundError,
  WalletPausedError,
  WalletStateError,
} from '../errors.ts';
import type { AgentsAccess } from './agents-access.ts';
import type { AgentsRepository, ManagedWalletRow } from './agents-repository.ts';
import type { OperationRow, OperationsRepository } from './operations-repository.ts';
import type { SignedTransfer, Signer, SignTransferRequest, VenueRef } from './signer-client.ts';
import { servedVenue, venueWallet, type VenueWalletPath } from './trading-venues.ts';
import type { TransferNetwork } from './transfer-network.ts';

/** A request that died mid-way leaves its wallet held this long at most. */
const STALE_AFTER_MS = 2 * 60_000;

export interface TransferServiceDeps {
  readonly operations: OperationsRepository;
  readonly agents: Pick<AgentsRepository, 'wallet' | 'activation'>;
  readonly access: AgentsAccess;
  readonly signer: Signer;
  readonly network: TransferNetwork;
  /** The venues' network (Agents 3-5): deposits go to the mainnet's bridge only. */
  readonly venueNetwork?: 'mainnet' | 'testnet';
  readonly now?: () => Date;
}

/** What is being sent, who builds it and who signs it: a plain transfer, or USDC to a venue or back. */
interface Flow {
  readonly kind: AgentOperationKind;
  /** The venue on the other side. */
  readonly venue?: string;
  /** Audit actions: `<audit>.sent` and `<audit>.refused`. */
  readonly audit: string;
  /** How the worker builds it; a plain transfer unless said otherwise. */
  readonly prepare?: () => Promise<PrepareTransferResult>;
  sign(ctx: TenantContext, target: Target, transaction: string): Promise<SignedTransfer>;
}

/** What a transfer moves, checked against the wallet and the workspace before anything is built. */
interface Target {
  walletId: string;
  family: 'eip155' | 'solana';
  chain: string;
  asset: string;
  /** EVM token contract (lowercase) or Solana mint; undefined for the coin. */
  token: string | undefined;
  from: string;
  to: string;
}

export function operationView(row: OperationRow): AgentOperationView {
  return {
    id: row.id,
    walletId: row.walletId,
    kind: row.kind as AgentOperationKind,
    chain: row.chainId,
    asset: row.assetId,
    venue: row.venue,
    amount: row.amount,
    destination: row.destination,
    fee: row.fee,
    status: row.status as AgentOperationStatus,
    txHash: row.txHash,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    sentAt: row.sentAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    arrivedAt: row.arrivedAt?.toISOString() ?? null,
  };
}

function familyOf(chain: string): 'eip155' | 'solana' {
  return parseChainId(chain).namespace === 'eip155' ? 'eip155' : 'solana';
}

const FAMILY_NAME = { eip155: 'EVM', solana: 'Solana' } as const;

/** The wallet's address on the networks of a family, as chains compare it. */
function addressOf(wallet: ManagedWalletRow, family: 'eip155' | 'solana'): string | null {
  return family === 'eip155' ? (wallet.evmAddress?.toLowerCase() ?? null) : wallet.solanaAddress;
}

/** The token of an asset of the chain; anything not of that chain is refused. */
function tokenOf(chain: string, asset: string): string | undefined {
  try {
    const parts = parseAssetId(asset);
    if (parts.chainId !== chain) throw new InvalidIdentifierError('asset of another chain');
    if (parts.assetNamespace === 'slip44') return undefined;
    return parts.assetNamespace === 'erc20' ? parts.assetReference.toLowerCase() : parts.assetReference;
  } catch (error) {
    if (error instanceof InvalidIdentifierError) throw new InvalidWalletError('Not an asset of this chain');
    throw error;
  }
}

export function destinationOf(family: 'eip155' | 'solana', address: string): string {
  try {
    return walletAddress(family, address).address;
  } catch (error) {
    if (error instanceof InvalidIdentifierError) {
      throw new InvalidWalletError(`Not a valid ${FAMILY_NAME[family]} address`);
    }
    throw error;
  }
}

/** How USDC reaches the venue, once the amount is one it credits. */
function depositRoute(venue: TradingVenue, network: 'mainnet' | 'testnet', units: string): VenueDepositRoute {
  if (network !== 'mainnet') {
    throw new TransferRefusedError('unsupported', `On the testnet, fund the account from the faucet of ${venue.name}`);
  }
  const route = venueDepositRoute(venue.venue, network);
  if (!route) throw new TransferRefusedError('unsupported', `Deposits to ${venue.name} are not available yet`);
  if (BigInt(units) < route.minimum) {
    const minimum = formatUnits(unitsOf(route.minimum, route.decimals));
    throw new TransferRefusedError(
      'rejected',
      `${venue.name} loses deposits under ${minimum} USDC: send at least ${minimum}`,
    );
  }
  return route;
}

function ready(result: PrepareTransferResult): Extract<PrepareTransferResult, { status: 'ready' }> {
  if (result.status === 'refused') throw new TransferRefusedError(result.reason, result.message);
  return result;
}

/**
 * Transfers of managed wallets (Agents 2, ADR 0039). The API checks and orchestrates; the worker
 * builds, simulates and broadcasts; the signer checks again and signs. Sending asks for a fresh
 * passkey; a quote does not. Every transfer is recorded for "Latest movements", refused ones too.
 */
export class TransferService {
  readonly #deps: TransferServiceDeps;
  readonly #now: () => Date;

  constructor(deps: TransferServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async list(session: SessionContext, tenantId: string): Promise<AgentOperationsResponse> {
    await this.#deps.access.member(session, tenantId);
    const rows = await this.#deps.operations.list({ tenantId, userId: session.userId });
    return { operations: rows.map(operationView) };
  }

  async quote(
    session: SessionContext,
    tenantId: string,
    walletId: string,
    body: TransferBody,
  ): Promise<TransferQuoteResponse> {
    const ctx = await this.#deps.access.manager(session, tenantId, false);
    const target = await this.#target(ctx, walletId, body);
    const prepared = ready(await this.#prepare(target, body.amount));
    return {
      chain: target.chain,
      asset: target.asset,
      destination: target.to,
      amount: prepared.amount,
      fee: prepared.fee,
      maxFee: prepared.maxFee,
    };
  }

  async send(
    session: SessionContext,
    tenantId: string,
    walletId: string,
    body: TransferBody,
  ): Promise<AgentOperationView> {
    const ctx = await this.#deps.access.manager(session, tenantId, true);
    const target = await this.#target(ctx, walletId, body);
    const flow: Flow = {
      kind: 'transfer',
      audit: 'agents.transfer',
      sign: (signCtx, signTarget, transaction) =>
        this.#deps.signer.signTransfer(this.#signRequest(signCtx, signTarget, transaction)),
    };
    return this.#run(ctx, target, body.amount, flow);
  }

  /**
   * A deposit to a venue that credits an address of the wallet's own, on any of several networks (Arch,
   * ADR 0060). The address comes from the venue's server, so it is paid like any other: only from the
   * address book, a day after it was added there.
   */
  async depositToAddress(
    ctx: TenantContext,
    walletId: string,
    venue: TradingVenue,
    body: TransferBody,
  ): Promise<AgentOperationView> {
    const target = await this.#target(ctx, walletId, body);
    const flow: Flow = {
      kind: 'venue-deposit',
      venue: venue.venue,
      audit: 'agents.venue.deposit',
      sign: (signCtx, signTarget, transaction) =>
        this.#deps.signer.signTransfer(this.#signRequest(signCtx, signTarget, transaction)),
    };
    return this.#run(ctx, target, body.amount, flow);
  }

  /** Ends what an interrupted request of the wallet left half done: whatever may have gone out is followed. */
  async releaseStale(ctx: TenantContext, walletId: string): Promise<void> {
    const { operations, network } = this.#deps;
    const stale = await operations.recoverStale(ctx, walletId, new Date(this.#now().getTime() - STALE_AFTER_MS));
    for (const row of stale) await network.track(ctx.tenantId, row.id);
  }

  /**
   * A deposit to a venue (Agents 3-5, 8-3): USDC to the venue's bridge (Hyperliquid's is on Arbitrum)
   * or through its program (Pacifica's is on Solana), which credits the wallet's account there. Neither
   * is a destination of the book: the signer checks the transaction against its own copy of the
   * addresses, and signs nothing else on this route.
   */
  async deposit(session: SessionContext, at: VenueWalletPath, amount: string): Promise<AgentOperationView> {
    const { tenantId, walletId } = at;
    const venue = servedVenue(at.venue);
    const ctx = await this.#deps.access.manager(session, tenantId, true);
    const network = this.#deps.venueNetwork ?? 'mainnet';
    const route = depositRoute(venue, network, amount);
    const family = familyOf(route.chain);
    const from = addressOf(await this.#activeWallet(ctx, walletId), family);
    if (!from) throw new WalletStateError(`This wallet has no ${FAMILY_NAME[family]} address`);
    const target: Target = {
      walletId,
      family,
      chain: route.chain,
      asset: route.asset,
      token: tokenOf(route.chain, route.asset),
      from,
      to: route.bridge,
    };
    const ref: VenueRef = { tenantId, walletId, venue: venue.venue, network };
    const move = { venue: venue.venue, network, account: from, move: { kind: 'deposit' as const, amount } };
    const viaProgram = () => this.#deps.network.prepareVenueMove(move);
    const flow: Flow = {
      kind: 'venue-deposit',
      venue: venue.venue,
      audit: 'agents.venue.deposit',
      ...(route.method === 'program' ? { prepare: viaProgram } : {}),
      sign: async (_ctx, signTarget, transaction) => {
        const signed = await this.#deps.signer.signVenueDeposit(ref, transaction);
        // The signer refuses anything but USDC to the venue: what it paid is the target.
        return { ...signed, recipient: signTarget.to, token: signTarget.token ?? null };
      },
    };
    return this.#run(ctx, target, amount, flow);
  }

  /**
   * USDC back from a venue whose program pays it at once, with a transaction of the wallet (Imperial,
   * ADR 0057). Allowed while paused, like every withdrawal: the funds only come back to the wallet.
   */
  async withdrawFromVenue(ctx: TenantContext, at: VenueWalletPath, amount: string): Promise<AgentOperationView> {
    const { tenantId, walletId } = at;
    const venue = servedVenue(at.venue);
    const { account } = await venueWallet(this.#deps.agents, ctx, walletId, venue);
    const network = this.#deps.venueNetwork ?? 'mainnet';
    const route = venueDepositRoute(venue.venue, network);
    if (!route) throw new TransferRefusedError('unsupported', `Moving USDC on ${venue.name} is not available yet`);
    const target: Target = {
      walletId,
      family: familyOf(route.chain),
      chain: route.chain,
      asset: route.asset,
      token: tokenOf(route.chain, route.asset),
      from: account,
      to: account,
    };
    const move = { venue: venue.venue, network, account, move: { kind: 'withdraw' as const, amount } };
    const flow: Flow = {
      kind: 'venue-withdraw',
      venue: venue.venue,
      audit: 'agents.venue.withdraw',
      prepare: () => this.#deps.network.prepareVenueMove(move),
      sign: async (_ctx, signTarget, transaction) => {
        const ref: VenueRef = { tenantId, walletId, venue: venue.venue, network };
        const signed = await this.#deps.signer.signVenueCall(ref, 'withdraw', transaction);
        // The signer refuses anything but USDC to the wallet itself.
        return { ...signed, recipient: signTarget.to, token: signTarget.token ?? null };
      },
    };
    return this.#run(ctx, target, amount, flow);
  }

  async #run(
    ctx: TenantContext,
    target: Target,
    amount: TransferBody['amount'],
    flow: Flow,
  ): Promise<AgentOperationView> {
    const { operations } = this.#deps;
    await this.releaseStale(ctx, target.walletId);
    const row = await operations.start(ctx, {
      walletId: target.walletId,
      kind: flow.kind,
      chainId: target.chain,
      assetId: target.asset,
      ...(flow.venue === undefined ? {} : { venue: flow.venue }),
      destination: target.to,
    });
    const progress = { mayHaveLeft: false };
    try {
      return operationView(await this.#sign(ctx, target, amount, row.id, flow, progress));
    } catch (error) {
      // Once the bytes may have left, the operation stays `preparing` with its hash: the next send
      // of the wallet finds it stale and follows it. Before, it failed and nothing was spent.
      if (!progress.mayHaveLeft) await this.#fail(ctx, target, row.id, flow, error);
      throw error;
    }
  }

  /** Builds, signs and broadcasts; the hash is stored before the bytes leave. */
  async #sign(
    ctx: TenantContext,
    target: Target,
    amount: TransferBody['amount'],
    id: string,
    flow: Flow,
    progress: { mayHaveLeft: boolean },
  ): Promise<OperationRow> {
    const prepared = ready(await (flow.prepare ? flow.prepare() : this.#prepare(target, amount)));
    const signed = await flow.sign(ctx, target, prepared.transaction);
    this.#check(target, prepared.amount, signed);
    const { operations, network } = this.#deps;
    await operations.prepared(ctx, id, {
      amount: BigInt(prepared.amount),
      fee: BigInt(prepared.fee),
      txHash: signed.hash,
    });
    progress.mayHaveLeft = true;
    const sent = await network.broadcast({ chain: target.chain, signed: signed.signed });
    if (sent?.status === 'refused') {
      progress.mayHaveLeft = false;
      throw new TransferRefusedError(sent.reason, sent.message);
    }
    const row = await operations.sent(ctx, id, {
      action: `${flow.audit}.sent`,
      data: {
        walletId: target.walletId,
        chain: target.chain,
        asset: target.asset,
        amount: prepared.amount,
        destination: target.to,
        txHash: signed.hash,
      },
    });
    await network.track(ctx.tenantId, id);
    return row;
  }

  /** Recorded as failed with its reason; the user's request then fails with the same error. */
  async #fail(ctx: TenantContext, target: Target, id: string, flow: Flow, error: unknown): Promise<void> {
    const message = error instanceof Error && 'code' in error ? error.message : 'Interrupted before it was sent';
    await this.#deps.operations
      .failed(ctx, id, message, {
        action: `${flow.audit}.refused`,
        data: {
          walletId: target.walletId,
          chain: target.chain,
          asset: target.asset,
          destination: target.to,
          reason: message,
        },
      })
      .catch(() => undefined);
  }

  #prepare(target: Target, amount: TransferBody['amount']): Promise<PrepareTransferResult> {
    return this.#deps.network.prepare({
      chain: target.chain,
      asset: target.asset,
      from: target.from,
      to: target.to,
      amount,
    });
  }

  #signRequest(ctx: TenantContext, target: Target, transaction: string): SignTransferRequest {
    const ref = { tenantId: ctx.tenantId, walletId: target.walletId, transaction, destination: target.to };
    if (target.family === 'solana') return { ...ref, family: 'solana' };
    return { ...ref, family: 'eip155', chainId: Number(parseChainId(target.chain).reference) };
  }

  /** What the signer read must be what was asked: a mismatch is a bug, and nothing is sent. */
  #check(target: Target, amount: string, signed: SignedTransfer): void {
    const recipient = target.family === 'eip155' ? signed.recipient.toLowerCase() : signed.recipient;
    if (recipient !== target.to || (signed.token ?? undefined) !== target.token || signed.amount !== amount) {
      throw new Error('the signed transaction does not match the transfer asked');
    }
  }

  /** An active wallet that is not paused, nor is Agents. */
  async #activeWallet(ctx: TenantContext, walletId: string): Promise<ManagedWalletRow> {
    const wallet = await this.#deps.agents.wallet(ctx, walletId);
    if (!wallet) throw new NotFoundError('Wallet not found');
    if (wallet.state !== 'active') throw new WalletStateError('This wallet is not active yet');
    const activation = await this.#deps.agents.activation(ctx);
    if (wallet.pausedAt || activation?.pausedAt) throw new WalletPausedError();
    return wallet;
  }

  async #target(ctx: TenantContext, walletId: string, body: TransferBody): Promise<Target> {
    const wallet = await this.#activeWallet(ctx, walletId);
    const family = familyOf(body.chain);
    const from = addressOf(wallet, family);
    if (!from) throw new WalletStateError('This wallet has no address on this network');
    const to = destinationOf(family, body.destination);
    const allowed = await this.#deps.operations.allowedDestinations(ctx, family, walletId);
    if (!allowed.has(to)) throw new DestinationNotAllowedError();
    return { walletId, family, chain: body.chain, asset: body.asset, token: tokenOf(body.chain, body.asset), from, to };
  }
}

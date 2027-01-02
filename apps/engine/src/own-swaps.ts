import {
  canSendGas,
  depositSwapAlert,
  isOwnSwapShare,
  lookAtOwnSwapIn,
  nextOwnSwapStep,
  OWN_SWAP_SOLANA,
  ownSwapCoin,
  ownSwapProgress,
  type ChainId,
  type DepositSwapStage,
  type DepositSwapTrouble,
  type OwnHoldings,
  type OwnSwapShare,
  type OwnSwapStep,
  type OwnTransactionStatus,
} from '@defigents/core';
import type { PrepareOwnStepData, PrepareOwnStepResult } from '@defigents/jobs';
import { errorText, log } from './log.ts';
import type {
  NewTransaction,
  OwnSwapHitch,
  OwnSwapRef,
  OwnSwapStore,
  StoredOwnSwap,
  StoredRun,
  StoredTransaction,
} from './own-swap-store.ts';
import { SignerRefusedError, SignerUnavailableError, type DepositSigner } from './signer-client.ts';
import { SwapNetworkUnavailableError, type OwnSwapNetwork } from './swap-network.ts';

/**
 * Carries on the swaps through deposit addresses of ours (ADR 0063). Each look at a swap moves it one step: what is
 * on its way is asked of the network; otherwise the address is read, the next step decided (`nextOwnSwapStep`), its
 * transaction built by the worker, signed by the signer, written down and only then sent. A stop at any point loses
 * nothing: what was signed is in the database, and the network never takes the same bytes twice.
 */

export interface OwnSwapDeps {
  readonly store: OwnSwapStore;
  readonly network: OwnSwapNetwork;
  readonly signer: DepositSigner;
  readonly now: () => Date;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** Swaps moved on at the same time: the worker's queue also serves the users who wait. */
const AT_ONCE = 3;
const LOOK_AGAIN_MS = 5 * SECOND;
/** After sending: most networks have taken it by then, and somebody is waiting for the news. */
const FIRST_LOOK_MS = 2 * SECOND;
/** After the account of a deposit could not be opened: whoever sends can do without, and is looked for all the same. */
const RETRY_ACCOUNT_MS = 15 * SECOND;
/** After a route that gives less than agreed. */
const RETRY_PRICE_MS = 15 * SECOND;
/** When something else must change first: the signer locked or paused, a cap reached, no gas, the worker away. */
const RETRY_LATER_MS = MINUTE;
/** A coin the network refuses to move is tried again this seldom. */
const RETRY_STUCK_MS = 10 * MINUTE;
/** The gas wallet sends one transaction at a time on a network: this long without news, the next may go. */
const GAS_TURN_MS = 30 * SECOND;
const SEND_AGAIN_MS = 30 * SECOND;
/** What was given up is asked about again for this long: the network may have taken it after all. */
const DOUBTED_MS = 60 * MINUTE;
/** Refusals of the signer that are not about this transaction. */
const PASSING = new Set(['DEPOSITS_PAUSED', 'DEPOSITS_NOT_READY', 'PLATFORM_LIMIT']);

type Refused = Extract<PrepareOwnStepResult, { status: 'refused' }>;
type Ready = Extract<PrepareOwnStepResult, { status: 'ready' }>;
type Moving = Extract<
  OwnSwapStep,
  { do: 'fund' | 'account' | 'swap' | 'deliver' | 'fee' | 'repay' | 'refund' | 'sweep' }
>;

/** What a look found or did, to be written down. */
interface Outcome {
  readonly stage: DepositSwapStage;
  readonly trouble?: DepositSwapTrouble | null;
  /** What reached the recipient, when this look already read it. */
  readonly delivered?: bigint;
  readonly missedAt?: Date | null;
  readonly ignored?: bigint;
  readonly sending?: NewTransaction;
  /** Milliseconds; undefined for the usual pace. */
  readonly wait?: number;
  /** What held it up, for the operator to read: nothing is decided on it. */
  readonly hitch?: OwnSwapHitch;
}

const pendingOf = (run: StoredRun): StoredTransaction | undefined =>
  run.transactions.find((t) => t.status === 'pending');
const isSwapped = (run: StoredRun): boolean =>
  run.transactions.some((t) => t.purpose === 'swap' && t.status === 'confirmed');
const isRefunded = (run: StoredRun): boolean =>
  run.transactions.some((t) => t.purpose === 'refund' && t.status === 'confirmed');
const isSolana = (chain: ChainId): boolean => chain === OWN_SWAP_SOLANA;
const isOutage = (error: unknown): boolean =>
  error instanceof SignerUnavailableError || error instanceof SwapNetworkUnavailableError;

/** Its transactions take their numbers one after the other. */
const leavesGasWallet = (purpose: StoredTransaction['purpose']): boolean =>
  purpose === 'gas' || purpose === 'fund' || purpose === 'account';

/** Why a whole look came to nothing. */
function lookHitch(error: unknown): OwnSwapHitch {
  const message = errorText(error);
  if (error instanceof SignerUnavailableError) return { step: 'look', reason: 'signer-away', message };
  if (error instanceof SwapNetworkUnavailableError) return { step: 'look', reason: 'worker-away', message };
  return { step: 'look', reason: 'error', message };
}

/** Nothing of the user is there any more, or nothing ever was. */
function stageOnceOver(run: StoredRun): DepositSwapStage {
  if (isSwapped(run)) return 'delivered';
  return isRefunded(run) ? 'refunded' : 'expired';
}

/** Where a swap stands while a step is on its way. */
function stageDuring(swap: StoredOwnSwap, purpose: StoredTransaction['purpose']): DepositSwapStage {
  if (leavesGasWallet(purpose)) return swap.known.stage;
  // Whoever receives was paid already.
  if (isOwnSwapShare(purpose)) return 'delivered';
  if (purpose === 'sweep') return stageOnceOver(swap.run);
  if (purpose !== 'refund') return 'swapping';
  // What goes back after a swap is what was left of it.
  return isSwapped(swap.run) ? 'delivered' : 'refunding';
}

export class OwnSwaps {
  readonly #deps: OwnSwapDeps;
  readonly #working = new Set<Promise<void>>();
  /** Until when each network's gas wallet has something on its way. */
  readonly #gasTurn = new Map<ChainId, number>();
  /** When each transaction was last sent again. */
  readonly #sentAgain = new Map<string, number>();
  #claiming: Promise<void> | undefined;
  #gasWallet: { readonly evm: string; readonly solana: string } | undefined;

  constructor(deps: OwnSwapDeps) {
    this.#deps = deps;
  }

  /** Takes the swaps whose time has come, as many as there is room for; never waits for them. */
  kick(): void {
    this.#claiming ??= this.#claim()
      .catch((error: unknown) => {
        log.warn('own swaps not read', { error: errorText(error) });
      })
      .finally(() => {
        this.#claiming = undefined;
      });
  }

  /** Resolves when what is under way is written down. */
  async idle(): Promise<void> {
    await this.#claiming;
    await Promise.all(this.#working);
  }

  async #claim(): Promise<void> {
    const room = AT_ONCE - this.#working.size;
    if (room <= 0) return;
    for (const ref of await this.#deps.store.claim(room)) {
      const work = this.#look(ref).finally(() => this.#working.delete(work));
      this.#working.add(work);
    }
  }

  async #look(ref: OwnSwapRef): Promise<void> {
    try {
      const swap = await this.#deps.store.read(ref);
      if (swap !== undefined) await this.#step(ref, swap);
    } catch (error) {
      const level = isOutage(error) ? 'warn' : 'error';
      log[level]('own swap not moved on', { swapId: ref.swapId, error: errorText(error) });
      await this.#deps.store
        .later(ref, new Date(this.#deps.now().getTime() + RETRY_LATER_MS))
        // It comes back by itself, when the claim runs out.
        .catch(() => undefined);
      await this.#note(ref, lookHitch(error));
    }
  }

  /** Only there to be read: a swap never waits, nor stops, for it. */
  async #note(ref: OwnSwapRef, hitch: OwnSwapHitch): Promise<void> {
    try {
      await this.#deps.store.note(ref, hitch, this.#deps.now());
    } catch (error) {
      log.warn('own swap hitch not written', { swapId: ref.swapId, reason: hitch.reason, error: errorText(error) });
    }
  }

  async #step(ref: OwnSwapRef, stored: StoredOwnSwap): Promise<void> {
    const swap = { ...stored, run: await this.#followed(ref, stored.run) };
    const pending = pendingOf(swap.run);
    if (pending !== undefined) {
      const outcome = { stage: stageDuring(swap, pending.purpose), wait: LOOK_AGAIN_MS };
      await this.#save(ref, swap, outcome, { run: swap.run, held: undefined, step: undefined });
      return;
    }
    const held = await this.#holdings(swap);
    const now = this.#deps.now();
    const seenAt = swap.run.seenAt ?? (held.sell > swap.run.ignored ? now : null);
    const run: StoredRun = { ...swap.run, seenAt };
    const step = nextOwnSwapStep(run, held, now);
    const outcome = await this.#act({ ...swap, run }, step, held);
    const id = await this.#save(ref, swap, outcome, { run, held, step });
    if (outcome.sending !== undefined && id !== undefined) await this.#send(ref, run.chain, id, outcome.sending);
    if (outcome.hitch !== undefined) await this.#note(ref, outcome.hitch);
  }

  /** Asks the network about what is on its way, and about what was given up not long ago. */
  async #followed(ref: OwnSwapRef, run: StoredRun): Promise<StoredRun> {
    const doubted = this.#deps.now().getTime() - DOUBTED_MS;
    const transactions: StoredTransaction[] = [];
    for (const t of run.transactions) {
      const asked = t.status === 'pending' || (t.status === 'dropped' && t.sentAt.getTime() > doubted);
      transactions.push(asked ? await this.#asked(ref, run.chain, t) : t);
    }
    return { ...run, transactions };
  }

  async #asked(ref: OwnSwapRef, chain: ChainId, t: StoredTransaction): Promise<StoredTransaction> {
    const answer = await this.#deps.network.status({ chain, hash: t.hash, sentAt: t.sentAt.toISOString() });
    if (answer === undefined)
      throw new SwapNetworkUnavailableError('the worker did not tell where a transaction stands');
    const { status } = answer;
    if (status === 'pending') {
      if (t.status === 'pending') await this.#sendAgain(chain, t);
      return t;
    }
    if (status === t.status) return t;
    return this.#ended(ref, chain, t, status);
  }

  async #ended(
    ref: OwnSwapRef,
    chain: ChainId,
    t: StoredTransaction,
    status: Exclude<OwnTransactionStatus, 'pending'>,
  ): Promise<StoredTransaction> {
    const endedAt = this.#deps.now();
    await this.#deps.store.ended(ref, t.id, status, endedAt);
    this.#sentAgain.delete(t.hash);
    if (leavesGasWallet(t.purpose)) this.#gasTurn.delete(chain);
    log.info('own swap transaction', { swapId: ref.swapId, purpose: t.purpose, status });
    return { ...t, status, endedAt };
  }

  /** The bytes may never have left, or have been forgotten. */
  async #sendAgain(chain: ChainId, t: StoredTransaction): Promise<void> {
    const now = this.#deps.now().getTime();
    if (now - (this.#sentAgain.get(t.hash) ?? t.sentAt.getTime()) < SEND_AGAIN_MS) return;
    this.#sentAgain.set(t.hash, now);
    await this.#deps.network.broadcast({ chain, signed: t.signed });
  }

  async #holdings({ depositAddress, sell, buy, run }: StoredOwnSwap): Promise<OwnHoldings> {
    const { native, held, accounts } = await this.#deps.network.holdings({
      chain: run.chain,
      address: depositAddress,
      assets: [sell, buy],
    });
    const [sold, bought] = held;
    if (sold === undefined || bought === undefined) throw new SwapNetworkUnavailableError('the address was not read');
    return { sell: BigInt(sold), buy: BigInt(bought), native: BigInt(native), accounts };
  }

  async #act(
    swap: StoredOwnSwap,
    step: OwnSwapStep,
    held: OwnHoldings,
    givenUp: readonly OwnSwapShare[] = [],
  ): Promise<Outcome> {
    switch (step.do) {
      case 'fund':
      case 'account':
      case 'swap':
      case 'deliver':
      case 'fee':
      case 'repay':
      case 'refund':
      case 'sweep':
        return this.#move(swap, step, held, givenUp);
      case 'wait':
        return this.#waiting(swap, step.stage);
      case 'rest':
        return { stage: step.stage, trouble: step.trouble ?? null };
      case 'follow':
      case 'recheck':
        return { stage: swap.known.stage };
    }
  }

  /**
   * Where the swap itself pays the recipient, they are told as soon as it is on their balance. Our own steps wait a
   * little more, for the balances of the address to settle.
   */
  async #waiting(swap: StoredOwnSwap, stage: DepositSwapStage): Promise<Outcome> {
    const delivered = stage === 'swapping' ? await this.#arrived(swap, swap.run) : null;
    return delivered === null ? { stage } : { stage: 'delivered', delivered };
  }

  /** Builds and signs the next transaction; it is sent only once written down. */
  async #move(
    swap: StoredOwnSwap,
    step: Moving,
    held: OwnHoldings,
    givenUp: readonly OwnSwapShare[],
  ): Promise<Outcome> {
    const idle: Outcome = { stage: idleStage(swap, step) };
    if (step.do !== 'swap' && this.#failedNow(swap.run, step.do)) return { ...idle, wait: MINUTE };
    const prepared = await this.#deps.network.prepareOwn(await this.#asks(swap, step));
    if (prepared.status === 'refused') {
      if (isOwnSwapShare(step.do) && prepared.reason !== 'no-gas') {
        return this.#without(step.do, swap, held, givenUp, prepared);
      }
      return this.#refused(swap, step, prepared, held);
    }
    const { purpose } = prepared;
    const later = leavesGasWallet(purpose) ? this.#gasWait(swap.run) : undefined;
    if (later !== undefined) return { ...idle, ...later };
    const sending = await this.#signed(swap, prepared, held);
    if ('refusal' in sending) {
      const { code, message } = sending.refusal;
      // It signs each part of ours once: one that was lost before it was written down is not signed again.
      if (isOwnSwapShare(step.do) && !PASSING.has(code)) {
        log.warn('own swap step not signed', { swapId: swap.run.id, step: step.do, code, message });
        return this.#without(step.do, swap, held, givenUp, { reason: code, message });
      }
      return this.#notSigned(swap, step, { purpose, ...sending });
    }
    const stage = purpose === 'gas' ? idle.stage : stageDuring(swap, purpose);
    // Once it goes back it goes back, also when its address needs gas first.
    const missedAt = step.do === 'swap' ? null : swap.run.missedAt;
    return { stage, trouble: troubleOf(step), missedAt, sending, wait: FIRST_LOOK_MS };
  }

  /** A part of ours cannot come to us: the swap goes on without it, and in the end it goes back with the rest. */
  async #without(
    share: OwnSwapShare,
    swap: StoredOwnSwap,
    held: OwnHoldings,
    givenUp: readonly OwnSwapShare[],
    { reason, message }: Omit<OwnSwapHitch, 'step'>,
  ): Promise<Outcome> {
    const still = [...givenUp, share];
    const next = nextOwnSwapStep(swap.run, held, this.#deps.now(), still);
    return { hitch: { step: share, reason, message }, ...(await this.#act(swap, next, held, still)) };
  }

  /** How long to wait before gas can be sent, and why; undefined when its turn is taken now. */
  #gasWait(run: StoredRun): Required<Pick<Outcome, 'wait' | 'hitch'>> | undefined {
    if (!canSendGas(run)) {
      const message = 'an address of ours keeps asking for gas';
      log.error(message, { chain: run.chain });
      return { wait: RETRY_STUCK_MS, hitch: { step: 'gas', reason: 'too-much-gas', message } };
    }
    if (this.#takeGasTurn(run.chain)) return undefined;
    // The next transaction of the gas wallet would take the number of the one on its way.
    const message = 'the gas wallet is sending something else';
    return { wait: LOOK_AGAIN_MS, hitch: { step: 'gas', reason: 'gas-wallet-busy', message } };
  }

  /** The network took it a moment ago and undid it: each try costs gas. */
  #failedNow({ transactions }: StoredRun, purpose: Exclude<Moving['do'], 'swap'>): boolean {
    const last = transactions.findLast((t) => t.purpose === purpose);
    if (last?.status !== 'failed' || last.endedAt === null) return false;
    return this.#deps.now().getTime() - last.endedAt.getTime() < RETRY_STUCK_MS;
  }

  async #asks(swap: StoredOwnSwap, step: Moving): Promise<PrepareOwnStepData> {
    const { run, sell, buy } = swap;
    const wallet = await this.#gasWalletOn(run.chain);
    const kept = (run.keeps?.amount ?? 0n) + run.repays;
    const place = { chain: run.chain, address: swap.depositAddress, gasWallet: wallet, sell, buy };
    const asked = { ...place, keep: '0', minimum: '0' };
    switch (step.do) {
      case 'fund':
        return { ...asked, step: 'fund', amount: swap.sellAmount.toString(), to: swap.depositAddress };
      case 'account':
        return { ...asked, step: 'account', amount: '0', to: swap.depositAddress };
      case 'swap':
        return {
          ...asked,
          step: 'swap',
          amount: (swap.sellAmount - kept).toString(),
          keep: kept.toString(),
          minimum: swap.minBuy.toString(),
          to: swap.recipient,
        };
      case 'deliver':
        return {
          ...asked,
          step: 'deliver',
          amount: step.amount?.toString() ?? 'max',
          to: swap.recipient,
        };
      case 'fee':
        return { ...asked, step: 'fee', amount: step.amount.toString(), to: step.to };
      case 'repay':
        return { ...asked, step: 'repay', amount: step.amount.toString(), to: wallet };
      case 'refund':
        return { ...asked, step: 'refund', amount: 'max', to: swap.refundTo };
      case 'sweep':
        return { ...asked, step: 'sweep', amount: step.amount?.toString() ?? 'max', to: wallet };
    }
  }

  /** It never changes once the phrase is confirmed; a locked signer does not tell it. */
  async #gasWalletOn(chain: ChainId): Promise<string> {
    this.#gasWallet ??= (await this.#deps.signer.depositsStatus()).gasWallet ?? undefined;
    if (this.#gasWallet === undefined) throw new SignerUnavailableError('the signer does not tell the gas wallet');
    return isSolana(chain) ? this.#gasWallet.solana : this.#gasWallet.evm;
  }

  #takeGasTurn(chain: ChainId): boolean {
    const now = this.#deps.now().getTime();
    if ((this.#gasTurn.get(chain) ?? 0) > now) return false;
    this.#gasTurn.set(chain, now + GAS_TURN_MS);
    return true;
  }

  async #signed(
    swap: StoredOwnSwap,
    { purpose, provider, amount, fee, transaction }: Ready,
    held: OwnHoldings,
  ): Promise<NewTransaction | { readonly refusal: SignerRefusedError }> {
    const before = purpose === 'swap' ? await this.#heldBefore(swap, held) : null;
    try {
      const signed = await this.#deps.signer.signDepositStep(purpose, { ticketId: swap.run.id, transaction });
      return { purpose, provider, amount: BigInt(amount), fee: BigInt(fee), before, ...signed };
    } catch (error) {
      if (error instanceof SignerRefusedError) return { refusal: error };
      throw error;
    }
  }

  /** What tells, once swapped, how much arrived: the recipient's balance, or on Solana the SOL of the address. */
  async #heldBefore(swap: StoredOwnSwap, held: OwnHoldings): Promise<bigint | null> {
    if (!isSolana(swap.run.chain)) return this.#heldByRecipient(swap);
    return swap.buy === ownSwapCoin(swap.run.chain) ? held.native : null;
  }

  async #heldByRecipient({ run, recipient, buy }: StoredOwnSwap): Promise<bigint | null> {
    try {
      const { held } = await this.#deps.network.holdings({ chain: run.chain, address: recipient, assets: [buy] });
      return held[0] === undefined ? null : BigInt(held[0]);
    } catch (error) {
      // Only the page and the message need it.
      log.warn('the balance of a recipient was not read', { error: errorText(error) });
      return null;
    }
  }

  /** The signer said no: nothing was signed. */
  #notSigned(
    swap: StoredOwnSwap,
    step: Moving,
    { purpose, refusal }: { readonly purpose: StoredTransaction['purpose']; readonly refusal: SignerRefusedError },
  ): Outcome {
    if (leavesGasWallet(purpose)) this.#gasTurn.delete(swap.run.chain);
    const { code, message } = refusal;
    log.warn('own swap step not signed', { swapId: swap.run.id, step: step.do, code, message });
    const passing = PASSING.has(code);
    const hitch = { step: purpose, reason: code, message };
    const stage = idleStage(swap, step);
    if (step.do === 'sweep') return { stage, hitch, wait: this.#restWait(swap.run, stage) };
    if (step.do === 'account') return { stage, hitch, wait: RETRY_ACCOUNT_MS };
    if (step.do !== 'swap' || passing) return { stage, hitch, wait: RETRY_LATER_MS };
    return { stage, hitch, missedAt: swap.run.missedAt ?? this.#deps.now(), wait: RETRY_PRICE_MS };
  }

  /** The swap is over: a few cents of gas are asked for again at the pace of whatever may still arrive there. */
  #restWait(run: StoredRun, stage: DepositSwapStage): number {
    return lookAtOwnSwapIn(run, { do: 'rest', stage }, this.#deps.now()) ?? RETRY_STUCK_MS;
  }

  #refused(swap: StoredOwnSwap, step: Moving, { reason, message }: Refused, held: OwnHoldings): Outcome {
    const stage = idleStage(swap, step);
    if (step.do === 'sweep') {
      const wait = this.#restWait(swap.run, stage);
      return reason === 'not-worth' ? { stage, wait } : { stage, wait, hitch: { step: step.do, reason, message } };
    }
    if (reason === 'not-worth') return { stage, ignored: held.sell, wait: LOOK_AGAIN_MS };
    log.warn('own swap step refused', { swapId: swap.run.id, step: step.do, reason, message });
    const hitch = { step: step.do, reason, message };
    if (step.do === 'account') return { stage, hitch, wait: RETRY_ACCOUNT_MS };
    if (reason === 'no-gas') return { stage, hitch, wait: RETRY_LATER_MS };
    if (step.do !== 'swap') return { stage, hitch, trouble: troubleOf(step), wait: RETRY_STUCK_MS };
    return { stage, hitch, missedAt: swap.run.missedAt ?? this.#deps.now(), wait: RETRY_PRICE_MS };
  }

  /** What the recipient got, once: only their balance tells it where the swap pays them itself. */
  async #arrived(swap: StoredOwnSwap, run: StoredRun): Promise<bigint | null> {
    if (swap.known.stage === 'delivered' || isSolana(run.chain)) return null;
    const before = run.transactions.findLast((t) => t.purpose === 'swap' && t.status === 'confirmed')?.before ?? null;
    const now = before === null ? null : await this.#heldByRecipient(swap);
    if (before === null || now === null) return null;
    // They may have spent some meanwhile: then nobody knows, and the page says what was agreed.
    return now - before >= swap.minBuy ? now - before : null;
  }

  async #save(
    ref: OwnSwapRef,
    swap: StoredOwnSwap,
    outcome: Outcome,
    look: { readonly run: StoredRun; readonly held: OwnHoldings | undefined; readonly step: OwnSwapStep | undefined },
  ): Promise<number | undefined> {
    const { run, held, step } = look;
    const { stage, trouble = null } = outcome;
    const delivered = outcome.delivered ?? (stage === 'delivered' ? await this.#arrived(swap, run) : null);
    const progress = ownSwapProgress(run, swap.known, { stage, trouble, held: held?.sell, delivered });
    const at = this.#deps.now();
    const wait = outcome.wait ?? (step === undefined ? LOOK_AGAIN_MS : lookAtOwnSwapIn(run, step, at));
    const next = {
      progress,
      changed: progress.stage !== swap.known.stage,
      seenAt: run.seenAt,
      missedAt: outcome.missedAt === undefined ? run.missedAt : outcome.missedAt,
      ignored: outcome.ignored ?? run.ignored,
      at,
      nextStepAt: wait === null ? null : new Date(at.getTime() + wait),
    };
    const alert = depositSwapAlert(swap, swap.known.stage, next, swap.coin);
    return this.#deps.store.save(ref, next, alert, outcome.sending);
  }

  async #send(ref: OwnSwapRef, chain: ChainId, id: number, { purpose, signed }: NewTransaction): Promise<void> {
    log.info('own swap transaction', { swapId: ref.swapId, purpose, status: 'sent' });
    const answer = await this.#deps.network.broadcast({ chain, signed });
    // Without an answer it may have left: the network tells, by its hash.
    if (answer?.status !== 'refused') return;
    log.warn('own swap transaction refused by the network', { swapId: ref.swapId, purpose, message: answer.message });
    if (leavesGasWallet(purpose)) this.#gasTurn.delete(chain);
    await this.#deps.store.ended(ref, id, 'dropped', this.#deps.now());
    await this.#note(ref, { step: purpose, reason: 'network-refused', message: answer.message });
  }
}

const troubleOf = (step: Moving): DepositSwapTrouble | null => (step.do === 'refund' ? step.trouble : null);

/** Where a swap stands when its step could not be taken. */
function idleStage(swap: StoredOwnSwap, step: Moving): DepositSwapStage {
  if (step.do === 'swap') return swap.known.stage === 'swapping' ? 'swapping' : 'received';
  if (step.do === 'deliver') return 'swapping';
  return stageDuring(swap, step.do);
}

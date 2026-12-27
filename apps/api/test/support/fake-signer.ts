import { createHash } from 'node:crypto';
import type {
  ArchTransactionTerms,
  ConfirmationAnswer,
  SignedArchTransaction,
  SignedTransfer,
  SignedVenueAction,
  SignedVenueTransaction,
  Signer,
  SignerAddresses,
  SignerCreatedWallet,
  SignerImportedWallet,
  SignerState,
  SignTransferRequest,
  VenueApproval,
  VenueKeysNow,
  VenueRef,
  WalletRef,
} from '../../src/agents/signer-client.ts';
import {
  DestinationNotAllowedError,
  InvalidSecretError,
  NotFoundError,
  SignerLockedError,
  SignerSetupError,
  SignerUnavailableError,
  WalletPausedError,
  WrongPassphraseError,
} from '../../src/errors.ts';

const WORDS = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel'];

/** The addresses the fake derives from a secret: tests use them to follow one beforehand. */
export function fakeAddresses(seed: string, families: 'both' | 'evm'): SignerAddresses {
  const hex = createHash('sha256').update(seed).digest('hex');
  return { evm: `0x${hex.slice(0, 40)}`, ...(families === 'both' ? { solana: `So1${hex.slice(0, 40)}` } : {}) };
}

export const fakeArchAddress = (seed: string): string => createHash('sha256').update(`arch ${seed}`).digest('hex');

const fakeArchTransaction = (seed: string, blockhash: string): SignedArchTransaction['transaction'] => ({
  version: 0,
  signatures: ['ab'.repeat(64)],
  message: {
    header: { num_required_signatures: 1, num_readonly_signed_accounts: 0, num_readonly_unsigned_accounts: 0 },
    account_keys: [fakeArchAddress(seed)],
    recent_blockhash: blockhash,
    instructions: [],
  },
});

/**
 * The signer's behaviour as the API relies on it, in memory: states, a phrase per created wallet,
 * imports keyed by their text (the same text twice gives the same addresses). Never real keys.
 */
export class FakeSigner implements Signer {
  stateNow: SignerState = 'uninitialized';
  reachable = true;
  passphrase: string | undefined;
  readonly secrets = new Map<string, string>();
  readonly calls: string[] = [];

  #check(op: string, needsUnlock: boolean): void {
    this.calls.push(op);
    if (!this.reachable) throw new SignerUnavailableError();
    if (needsUnlock && this.stateNow !== 'unlocked') throw new SignerLockedError();
  }

  #key(ref: WalletRef): string {
    return `${ref.tenantId}/${ref.walletId}`;
  }

  state(): Promise<SignerState> {
    this.#check('state', false);
    return Promise.resolve(this.stateNow);
  }

  initialize(passphrase: string): Promise<void> {
    this.#check('initialize', false);
    if (this.stateNow !== 'uninitialized') throw new SignerSetupError('ALREADY_INITIALIZED');
    this.passphrase = passphrase;
    this.stateNow = 'unlocked';
    return Promise.resolve();
  }

  unlock(passphrase: string): Promise<void> {
    this.#check('unlock', false);
    if (this.stateNow === 'uninitialized') throw new SignerSetupError('NOT_INITIALIZED');
    if (passphrase !== this.passphrase) throw new WrongPassphraseError();
    this.stateNow = 'unlocked';
    return Promise.resolve();
  }

  lock(): Promise<void> {
    this.#check('lock', false);
    if (this.stateNow === 'unlocked') this.stateNow = 'locked';
    return Promise.resolve();
  }

  changePassphrase(current: string, next: string): Promise<number> {
    this.#check('changePassphrase', true);
    if (current !== this.passphrase) throw new WrongPassphraseError();
    this.passphrase = next;
    return Promise.resolve(this.secrets.size);
  }

  createWallet(ref: WalletRef): Promise<SignerCreatedWallet> {
    this.#check('createWallet', true);
    const phrase = Array.from({ length: 24 }, (_, i) => WORDS[i % WORDS.length]).join(' ');
    this.secrets.set(this.#key(ref), phrase);
    return Promise.resolve({ phrase, addresses: fakeAddresses(ref.walletId, 'both'), confirmPositions: [3, 17] });
  }

  confirmWallet(ref: WalletRef, answers: readonly ConfirmationAnswer[]): Promise<boolean> {
    this.#check('confirmWallet', true);
    const phrase = this.secrets.get(this.#key(ref));
    if (phrase === undefined) throw new NotFoundError('Wallet not found');
    const words = phrase.split(' ');
    return Promise.resolve(answers.every((a) => words[a.position - 1] === a.word));
  }

  importWallet(ref: WalletRef, secret: string): Promise<SignerImportedWallet> {
    this.#check('importWallet', true);
    if (!secret.startsWith('phrase ') && !secret.startsWith('0x')) throw new InvalidSecretError();
    this.secrets.set(this.#key(ref), secret);
    const kind = secret.startsWith('0x') ? 'evm-key' : 'mnemonic';
    return Promise.resolve({ addresses: fakeAddresses(secret, kind === 'evm-key' ? 'evm' : 'both'), kind });
  }

  exportWallet(ref: WalletRef): Promise<string> {
    this.#check('exportWallet', true);
    const secret = this.secrets.get(this.#key(ref));
    if (secret === undefined) throw new NotFoundError('Wallet not found');
    return Promise.resolve(secret);
  }

  /** Transfers signed, as asked. */
  readonly transfers: SignTransferRequest[] = [];
  /** Set to make the signer refuse the destination, as the real one does outside the book. */
  refuseDestination = false;

  /**
   * Reads the fake network's "transaction" (JSON of what it pays) like the real signer reads one,
   * and answers what it pays: tests can make it lie to see the API refuse to send.
   */
  signTransfer(request: SignTransferRequest): Promise<SignedTransfer> {
    this.#check('signTransfer', true);
    this.transfers.push(request);
    if (this.refuseDestination) throw new DestinationNotAllowedError();
    const paid = JSON.parse(request.transaction) as { to: string; token: string | null; amount: string };
    return Promise.resolve({
      signed: `signed:${request.transaction}`,
      hash: `0x${String(this.transfers.length).padStart(64, '0')}`,
      recipient: paid.to,
      token: paid.token,
      amount: paid.amount,
    });
  }

  /** Trading keys made, per wallet (the last one is active); Pacifica's under `<wallet>/venue:pacifica`. */
  readonly tradingKeys = new Map<string, string[]>();
  /** Keys the venue has not accepted yet: they are no trading address. */
  readonly pendingKeys = new Set<string>();
  /** Venue actions signed, in order. */
  readonly venueActions: {
    kind: 'agent' | 'withdraw' | 'class-transfer' | 'deposit' | 'trading-key';
    ref: VenueRef;
    detail: string;
  }[] = [];
  /** Wallets the fake treats as paused, as the real signer reads the pause from the database. */
  readonly paused = new Set<string>();
  #nonce = 1_797_336_000_000;

  #signedAction(action: Record<string, unknown>): SignedVenueAction {
    this.#nonce += 1;
    return {
      action,
      nonce: this.#nonce,
      signature: { r: `0x${'1'.repeat(64)}`, s: `0x${'2'.repeat(64)}`, v: 27 },
      expiresAfter: null,
    };
  }

  venueTradingAddress(ref: VenueRef): Promise<string | null> {
    this.#check('venueTradingAddress', false);
    const key = this.tradingKeys.get(this.#venueKey(ref))?.at(-1) ?? null;
    return Promise.resolve(key !== null && this.pendingKeys.has(key) ? null : key);
  }

  #venueKey(ref: VenueRef): string {
    return ref.venue === 'venue:hyperliquid' ? this.#key(ref) : `${this.#key(ref)}/${ref.venue}`;
  }

  /** On Arch: the earlier keys made here are taken away, then the new one is approved. */
  #approveOnArch(earlier: readonly string[], agentAddress: string, keys: VenueKeysNow): VenueApproval {
    const steps = [
      ...earlier.filter((key) => keys.live.includes(key)).map((agent) => ({ type: 'revoke-key', agent })),
      { type: 'approve-key', agent: agentAddress },
    ];
    this.pendingKeys.add(agentAddress);
    const actions = steps.map(({ type, agent }, i) => ({
      action: { type, body: { agent } },
      nonce: keys.nonce + i + 1,
      signature: 'ab'.repeat(64),
      expiresAfter: Date.now() + 300_000,
    }));
    return { agentAddress, pending: true, actions };
  }

  approveVenueAgent(ref: VenueRef, now?: VenueKeysNow): Promise<VenueApproval> {
    this.#check('approveVenueAgent', true);
    if (this.paused.has(this.#key(ref))) throw new WalletPausedError();
    const id = this.#venueKey(ref);
    const keys = this.tradingKeys.get(id) ?? [];
    const digest = createHash('sha256')
      .update(`${id}/${String(keys.length)}`)
      .digest('hex');
    if (now !== undefined) {
      this.tradingKeys.set(id, [...keys, digest]);
      return Promise.resolve(this.#approveOnArch(keys, digest, now));
    }
    const pending = ref.venue !== 'venue:hyperliquid';
    const agentAddress = pending ? digest.replaceAll('0', 'a').slice(0, 44) : `0x${digest.slice(0, 40)}`;
    this.tradingKeys.set(id, [...keys, agentAddress]);
    this.venueActions.push({ kind: 'agent', ref, detail: agentAddress });
    if (!pending) {
      const approval = this.#signedAction({ type: 'approveAgent', agentAddress });
      return Promise.resolve({ agentAddress, pending, actions: [approval] });
    }
    this.pendingKeys.add(agentAddress);
    // Imperial's is registered by a transaction of the wallet: nothing to post.
    const steps = ref.venue === 'venue:imperial' ? [] : ['bind_agent_wallet', 'list_agent_ip_whitelist'];
    const actions = steps.map((type) => ({
      ...this.#signedAction({ type, data: { agent_wallet: agentAddress } }),
      signature: '1'.repeat(64),
      expiresAfter: this.#nonce + 30_000,
    }));
    return Promise.resolve({ agentAddress, pending, actions });
  }

  confirmVenueAgent(ref: VenueRef, address: string): Promise<void> {
    this.#check('confirmVenueAgent', false);
    if (this.tradingKeys.get(this.#venueKey(ref))?.at(-1) !== address) throw new NotFoundError('no such key');
    this.pendingKeys.delete(address);
    return Promise.resolve();
  }

  signVenueWithdraw(ref: VenueRef, amount: string): Promise<SignedVenueAction> {
    this.#check('signVenueWithdraw', true);
    this.venueActions.push({ kind: 'withdraw', ref, detail: amount });
    return Promise.resolve(this.#signedAction({ type: 'withdraw3', amount }));
  }

  signVenueClassTransfer(ref: VenueRef, amount: string, toPerp: boolean): Promise<SignedVenueAction> {
    this.#check('signVenueClassTransfer', true);
    this.venueActions.push({ kind: 'class-transfer', ref, detail: `${amount} ${toPerp ? 'to perp' : 'to spot'}` });
    return Promise.resolve(this.#signedAction({ type: 'usdClassTransfer', amount, toPerp }));
  }

  /** Reads the fake network's "transaction" back, like the real signer, and pays the bridge only. */
  signVenueDeposit(ref: VenueRef, transaction: string): Promise<SignedVenueTransaction> {
    this.#check('signVenueDeposit', true);
    const paid = JSON.parse(transaction) as { to: string; amount: string };
    this.venueActions.push({ kind: 'deposit', ref, detail: paid.to });
    return Promise.resolve({
      signed: `signed:${transaction}`,
      hash: `0x${String(this.venueActions.length).padStart(64, 'd')}`,
      amount: paid.amount,
    });
  }

  signVenueCall(ref: VenueRef, kind: 'withdraw' | 'trading-key', transaction: string): Promise<SignedVenueTransaction> {
    this.#check('signVenueCall', true);
    const { to, amount } = JSON.parse(transaction) as { to: string; amount: string };
    this.venueActions.push({ kind, ref, detail: to });
    const hash = `0x${String(this.venueActions.length).padStart(64, 'c')}`;
    return Promise.resolve({ signed: transaction, hash, amount });
  }

  /** The transactions signed for Arch's chain, over which block. */
  readonly archSigned: { blockhash: string; terms: ArchTransactionTerms }[] = [];

  /** Only a phrase has a third address, as for the real one. */
  archAddress(ref: WalletRef): Promise<string | undefined> {
    this.#check('archAddress', true);
    const secret = this.secrets.get(this.#key(ref));
    return Promise.resolve(secret?.includes(' ') === true ? fakeArchAddress(ref.walletId) : undefined);
  }

  signArchAccess(ref: WalletRef, nonce: string): Promise<{ address: string; signature: string }> {
    this.#check('signArchAccess', true);
    return Promise.resolve({ address: fakeArchAddress(ref.walletId), signature: `${nonce}${nonce}` });
  }

  signArchTransaction(ref: WalletRef, blockhash: string, terms: ArchTransactionTerms): Promise<SignedArchTransaction> {
    this.#check('signArchTransaction', true);
    this.archSigned.push({ blockhash, terms });
    const recipient = terms.kind === 'bridge-out' ? terms.destination : null;
    return Promise.resolve({ transaction: fakeArchTransaction(ref.walletId, blockhash), recipient });
  }
}

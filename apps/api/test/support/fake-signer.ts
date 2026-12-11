import { createHash } from 'node:crypto';
import type {
  ConfirmationAnswer,
  Signer,
  SignerAddresses,
  SignerCreatedWallet,
  SignerImportedWallet,
  SignerState,
  WalletRef,
} from '../../src/agents/signer-client.ts';
import {
  InvalidSecretError,
  NotFoundError,
  SignerLockedError,
  SignerSetupError,
  SignerUnavailableError,
  WrongPassphraseError,
} from '../../src/errors.ts';

const WORDS = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel'];

/** The addresses the fake derives from a secret: tests use them to follow one beforehand. */
export function fakeAddresses(seed: string, families: 'both' | 'evm'): SignerAddresses {
  const hex = createHash('sha256').update(seed).digest('hex');
  return { evm: `0x${hex.slice(0, 40)}`, ...(families === 'both' ? { solana: `So1${hex.slice(0, 40)}` } : {}) };
}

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
}

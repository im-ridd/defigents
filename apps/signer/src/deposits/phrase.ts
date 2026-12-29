import { DepositsNotReadyError } from '../errors.ts';
import { evmAddressFromPrivateKey, evmPrivateKeyAt, solanaAddressFromSeed, solanaSeedAt } from '../keys/derivation.ts';
import {
  confirmationMatches,
  decodeSecret,
  encodeSecret,
  generateMnemonic,
  NEW_PHRASE_WORDS,
  openWalletSecret,
  pickConfirmationPositions,
  sealWalletSecret,
  wipe,
  wipeSigningKeys,
  type ConfirmationAnswer,
  type SigningKeys,
} from '../keys/index.ts';
import { mnemonicSeed } from '../keys/mnemonic.ts';
import type { TicketStore } from './tickets.ts';

/**
 * The one phrase of the deposit addresses (ADR 0063): its first account is the gas wallet, and every ticket has one
 * of the next. The operator keeps it on paper: with it MetaMask and Phantom find every address without the app.
 * It is shown once and never given back: whoever got hold of the API could otherwise ask for it.
 */

/** Where its sealed values belong: no wallet has a place like this. */
export const PHRASE_PLACE = 'swap-deposits';
export const GAS_KEY_INDEX = 0;

export type KeyFamily = 'evm' | 'solana';

export interface NewPhrase {
  phrase: string;
  /** 1-based positions of the words to confirm. */
  confirmPositions: number[];
}

export interface PhraseKeeper {
  /** Again, until it is confirmed; undefined when there is a confirmed one. */
  create(): Promise<NewPhrase | undefined>;
  /** False when a word is wrong. */
  confirm(answers: readonly ConfirmationAnswer[], at: Date): Promise<boolean>;
  /** Derives one account for one use; the callback must not keep it. */
  withAccount<T>(family: KeyFamily, index: number, use: (keys: SigningKeys) => T): Promise<T>;
}

export interface PhraseDeps {
  store: TicketStore;
  /** Throws while the signer is locked. */
  kek: () => Uint8Array;
  /** The vault's queue: no phrase is sealed while the platform key changes. */
  serial: <T>(task: () => Promise<T>) => Promise<T>;
}

function accountOf(phrase: string, family: KeyFamily, index: number): SigningKeys {
  const seed = mnemonicSeed(phrase);
  try {
    if (family === 'evm') {
      const privateKey = evmPrivateKeyAt(seed, index);
      return { evm: { privateKey, address: evmAddressFromPrivateKey(privateKey) } };
    }
    const solanaSeed = solanaSeedAt(seed, index);
    return { solana: { seed: solanaSeed, address: solanaAddressFromSeed(solanaSeed) } };
  } finally {
    wipe(seed);
  }
}

export function createPhraseKeeper({ store, kek, serial }: PhraseDeps): PhraseKeeper {
  const read = async (): Promise<string> => {
    const stored = await store.readPhrase();
    if (!stored) throw new DepositsNotReadyError('the phrase of the deposit addresses does not exist yet');
    const bytes = openWalletSecret(kek(), PHRASE_PLACE, stored);
    try {
      const secret = decodeSecret(bytes);
      if (secret.kind !== 'mnemonic') throw new DepositsNotReadyError('the phrase of the deposit addresses is not one');
      return secret.phrase;
    } finally {
      wipe(bytes);
    }
  };

  return {
    create: () =>
      serial(async () => {
        const phrase = generateMnemonic();
        const plaintext = encodeSecret({ kind: 'mnemonic', phrase });
        try {
          if (!(await store.savePhrase(sealWalletSecret(kek(), PHRASE_PLACE, plaintext)))) return undefined;
        } finally {
          wipe(plaintext);
        }
        return { phrase, confirmPositions: pickConfirmationPositions(NEW_PHRASE_WORDS) };
      }),

    // In turn with the creation: what is confirmed is the phrase that was read.
    confirm: (answers, at) =>
      serial(async () => {
        const right = confirmationMatches(await read(), answers);
        if (right) await store.confirmPhrase(at);
        return right;
      }),

    async withAccount(family, index, use) {
      const keys = accountOf(await read(), family, index);
      try {
        return use(keys);
      } finally {
        wipeSigningKeys(keys);
      }
    },
  };
}

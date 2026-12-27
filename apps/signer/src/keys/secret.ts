import { base58 } from '@scure/base';
import { equalBytes, toHex, wipe } from './bytes.ts';
import {
  archAddressFromPrivateKey,
  archPrivateKeyFromSeed,
  evmAddressFromPrivateKey,
  evmPrivateKeyFromSeed,
  isValidEvmPrivateKey,
  solanaAddressFromSeed,
  solanaPublicKey,
  solanaSeedFromSeed,
} from './derivation.ts';
import { InvalidSecretError } from './errors.ts';
import { mnemonicSeed, normalizeMnemonic } from './mnemonic.ts';

export type Family = 'evm' | 'solana' | 'arch';

/**
 * What a managed wallet's key is (ADR 0039): a BIP-39 phrase (every family, standard paths) or a
 * single imported key (one family). Byte keys are owned by the holder, who wipes them after use.
 */
export type ManagedSecret =
  | { kind: 'mnemonic'; phrase: string }
  | { kind: 'evm-key'; privateKey: Uint8Array }
  | { kind: 'solana-key'; seed: Uint8Array };

export type WalletAddresses = Partial<Record<Family, string>>;

/** Keys ready to sign (Agents 2), each with its address. Owned by the holder, who wipes them. */
export interface SigningKeys {
  evm?: { privateKey: Uint8Array; address: string };
  solana?: { seed: Uint8Array; address: string };
  /** Only from a phrase (ADR 0060): a single imported key has no account on Arch. */
  arch?: { privateKey: Uint8Array; address: string };
}

/** The signing keys of a secret, copied: wiping the secret afterwards leaves them intact. */
export function signingKeysOf(secret: ManagedSecret): SigningKeys {
  switch (secret.kind) {
    case 'mnemonic': {
      const seed = mnemonicSeed(secret.phrase);
      try {
        const privateKey = evmPrivateKeyFromSeed(seed);
        const solanaSeed = solanaSeedFromSeed(seed);
        const archKey = archPrivateKeyFromSeed(seed);
        return {
          evm: { privateKey, address: evmAddressFromPrivateKey(privateKey) },
          solana: { seed: solanaSeed, address: solanaAddressFromSeed(solanaSeed) },
          arch: { privateKey: archKey, address: archAddressFromPrivateKey(archKey) },
        };
      } finally {
        wipe(seed);
      }
    }
    case 'evm-key':
      return {
        evm: { privateKey: Uint8Array.from(secret.privateKey), address: evmAddressFromPrivateKey(secret.privateKey) },
      };
    case 'solana-key':
      return { solana: { seed: Uint8Array.from(secret.seed), address: solanaAddressFromSeed(secret.seed) } };
  }
}

export function wipeSigningKeys(keys: SigningKeys): void {
  wipe(keys.evm?.privateKey, keys.solana?.seed, keys.arch?.privateKey);
}

/** Public addresses of a secret: what the app stores and shows. */
export function addressesOf(secret: ManagedSecret): WalletAddresses {
  const keys = signingKeysOf(secret);
  wipeSigningKeys(keys);
  return {
    ...(keys.evm && { evm: keys.evm.address }),
    ...(keys.solana && { solana: keys.solana.address }),
    ...(keys.arch && { arch: keys.arch.address }),
  };
}

const EVM_KEY = /^(?:0x)?[0-9a-f]{64}$/iu;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/u;

/** A 64-byte Solana keypair (seed then public key), as Phantom and `solana-keygen` export it. */
function solanaKeypair(bytes: Uint8Array): ManagedSecret {
  if (bytes.length !== 64) {
    throw new InvalidSecretError('a Solana private key has 64 bytes (an address has 32: it cannot sign)');
  }
  const seed = Uint8Array.from(bytes.subarray(0, 32));
  if (!equalBytes(solanaPublicKey(seed), bytes.subarray(32))) {
    wipe(seed);
    throw new InvalidSecretError('the Solana key pair does not match its public key');
  }
  return { kind: 'solana-key', seed };
}

function parseByteArray(text: string): Uint8Array {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new InvalidSecretError('not a valid key array');
  }
  if (!Array.isArray(parsed) || !parsed.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    throw new InvalidSecretError('not a valid key array');
  }
  return Uint8Array.from(parsed as number[]);
}

function parseEvmKey(text: string): ManagedSecret {
  const privateKey = Uint8Array.from(Buffer.from(text.replace(/^0x/iu, ''), 'hex'));
  if (!isValidEvmPrivateKey(privateKey)) {
    wipe(privateKey);
    throw new InvalidSecretError('not a valid EVM private key');
  }
  return { kind: 'evm-key', privateKey };
}

/**
 * Reads what the user pasted to import a wallet: a BIP-39 phrase, an EVM private key (hex), or a
 * Solana key pair (base58 or the JSON byte array of `solana-keygen`). Errors never echo the input.
 */
export function parseImportedSecret(input: string): ManagedSecret {
  const text = input.trim();
  if (EVM_KEY.test(text)) return parseEvmKey(text);
  if (text.startsWith('[')) {
    const bytes = parseByteArray(text);
    try {
      return solanaKeypair(bytes);
    } finally {
      wipe(bytes);
    }
  }
  if (BASE58.test(text)) {
    const bytes = base58.decode(text);
    try {
      return solanaKeypair(bytes);
    } finally {
      wipe(bytes);
    }
  }
  const phrase = normalizeMnemonic(text);
  if (phrase) return { kind: 'mnemonic', phrase };
  throw new InvalidSecretError('not a recovery phrase or a private key');
}

/** The secret as the user gets it back on export: the phrase, a 0x hex key or a Phantom base58 key pair. */
export function exportText(secret: ManagedSecret): string {
  switch (secret.kind) {
    case 'mnemonic':
      return secret.phrase;
    case 'evm-key':
      return `0x${toHex(secret.privateKey)}`;
    case 'solana-key': {
      const pair = new Uint8Array(64);
      pair.set(secret.seed);
      pair.set(solanaPublicKey(secret.seed), 32);
      try {
        return base58.encode(pair);
      } finally {
        wipe(pair);
      }
    }
  }
}

/** Serialized form that gets sealed (versioned, so the format can change later). */
export function encodeSecret(secret: ManagedSecret): Uint8Array {
  const value = secret.kind === 'mnemonic' ? secret.phrase : exportText(secret);
  return new TextEncoder().encode(JSON.stringify({ v: 1, kind: secret.kind, value }));
}

export function decodeSecret(bytes: Uint8Array): ManagedSecret {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new InvalidSecretError('stored secret is not readable');
  }
  const record = parsed as { v?: unknown; kind?: unknown; value?: unknown };
  if (record.v !== 1 || typeof record.value !== 'string') throw new InvalidSecretError('stored secret is not readable');
  const secret = parseImportedSecret(record.value);
  if (secret.kind !== record.kind) throw new InvalidSecretError('stored secret does not match its kind');
  return secret;
}

/** Wipes the byte keys of a secret (a phrase is a string and cannot be wiped). */
export function wipeSecret(secret: ManagedSecret): void {
  if (secret.kind === 'evm-key') wipe(secret.privateKey);
  if (secret.kind === 'solana-key') wipe(secret.seed);
}

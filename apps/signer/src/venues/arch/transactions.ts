import { sha256 } from '@noble/hashes/sha2';
import { base58 } from '@scure/base';
import { toHex } from '../../keys/bytes.ts';
import type { SigningFamily } from '../../vault/key-store.ts';
import {
  ARCH_BRIDGE,
  ARCH_EXCHANGE,
  ARCH_PROGRAM,
  AUSD,
  SYSTEM_PROGRAM,
  TOKEN_ACCOUNT_PROGRAM,
  TOKEN_PROGRAM,
} from './network.ts';
import { ascii, fromHex, join, u32, u64, u8 } from './wire.ts';

/**
 * The only transactions of a wallet on Arch's chain (ADR 0060), written here from their terms: the
 * wallet's own aUSD account, aUSD out of the trading account into it, and aUSD out through the bridge.
 */

interface Account {
  key: string;
  signs?: boolean;
  writes?: boolean;
}

interface Call {
  program: string;
  accounts: readonly Account[];
  data: Uint8Array;
}

/** A transaction as the chain's RPC names its fields; every key, hash and byte string in hex. */
export interface ArchTransaction {
  version: 0;
  signatures: string[];
  message: {
    header: {
      num_required_signatures: number;
      num_readonly_signed_accounts: number;
      num_readonly_unsigned_accounts: number;
    };
    account_keys: string[];
    recent_blockhash: string;
    instructions: { program_id_index: number; accounts: number[]; data: string }[];
  };
}

/** The chain takes the first bump, 255, even when the hash is a point of the curve: Solana would skip it. */
const programAddress = (program: string, ...seeds: readonly Uint8Array[]): string =>
  toHex(sha256(join(...seeds, u8(255), fromHex(program))));

/** The aUSD account of a wallet on Arch's chain. */
export const ausdAccount = (owner: string): string =>
  programAddress(TOKEN_ACCOUNT_PROGRAM, fromHex(owner), fromHex(TOKEN_PROGRAM), fromHex(AUSD));

const perps = (name: string, ...more: readonly Uint8Array[]): string =>
  programAddress(ARCH_PROGRAM, ascii(name), fromHex(ARCH_EXCHANGE), ...more);

const bridge = (name: string, ...more: readonly Uint8Array[]): string =>
  programAddress(ARCH_BRIDGE, ascii(name), ...more);

function openAusdAccount(owner: string): Call {
  return {
    program: TOKEN_ACCOUNT_PROGRAM,
    accounts: [
      { key: owner, signs: true, writes: true },
      { key: ausdAccount(owner), writes: true },
      { key: owner },
      { key: AUSD },
      { key: SYSTEM_PROGRAM },
      { key: TOKEN_PROGRAM },
    ],
    data: u8(1),
  };
}

function takeFromTrading(owner: string, terms: { amount: bigint; sequence: bigint; operator: string }): Call {
  return {
    program: ARCH_PROGRAM,
    accounts: [
      { key: owner, signs: true },
      { key: terms.operator, signs: true },
      { key: ARCH_EXCHANGE, writes: true },
      { key: perps('account', fromHex(owner)), writes: true },
      { key: perps('vault'), writes: true },
      { key: perps('authority') },
      { key: ausdAccount(owner), writes: true },
      { key: TOKEN_PROGRAM },
    ],
    data: join(u8(5), u64(terms.amount), u64(terms.sequence)),
  };
}

/** The bytes the bridge pays: 20 of an EVM address, 32 of a Solana one. */
const payee = (family: SigningFamily, address: string): Uint8Array =>
  family === 'eip155' ? fromHex(address.slice(2)) : base58.decode(address);

const PAYEE_BYTES = 64;

function sendOut(
  owner: string,
  terms: { amount: bigint; routeId: number; family: SigningFamily; destination: string; nonce: bigint },
): Call {
  const withdrawal = bridge('withdrawal', fromHex(owner), u64(terms.nonce));
  const to = payee(terms.family, terms.destination);
  return {
    program: ARCH_BRIDGE,
    accounts: [
      { key: owner, signs: true, writes: true },
      { key: owner, signs: true },
      { key: bridge('config') },
      { key: bridge('route', u32(terms.routeId)) },
      { key: bridge('asset', fromHex(AUSD)) },
      { key: withdrawal, writes: true },
      { key: bridge('withdrawal-escrow', fromHex(withdrawal)), writes: true },
      { key: AUSD },
      { key: ausdAccount(owner), writes: true },
      { key: TOKEN_PROGRAM },
      { key: SYSTEM_PROGRAM },
    ],
    data: join(
      ...[u8(19), u64(terms.amount), u32(terms.routeId), u8(to.length), to],
      ...[new Uint8Array(PAYEE_BYTES - to.length), u64(terms.nonce)],
    ),
  };
}

/** One instruction paid by the wallet: signers first, then what is written, then the rest, as Arch's SDK orders them. */
function transactionOf(owner: string, call: Call, blockhash: string): ArchTransaction {
  const flags = new Map([[owner, { signs: true, writes: true }]]);
  for (const { key, signs = false, writes = false } of [{ key: call.program }, ...call.accounts] as Account[]) {
    const known = flags.get(key) ?? { signs: false, writes: false };
    flags.set(key, { signs: known.signs || signs, writes: known.writes || writes });
  }
  const pick = (signs: boolean, writes: boolean): string[] =>
    [...flags].filter(([, f]) => f.signs === signs && f.writes === writes).map(([key]) => key);
  const [paying, cosigning, written, read] = [
    pick(true, true),
    pick(true, false),
    pick(false, true),
    pick(false, false),
  ];
  const keys = [...paying, ...cosigning, ...written, ...read];
  return {
    version: 0,
    signatures: [],
    message: {
      header: {
        num_required_signatures: paying.length + cosigning.length,
        num_readonly_signed_accounts: cosigning.length,
        num_readonly_unsigned_accounts: read.length,
      },
      account_keys: keys,
      recent_blockhash: blockhash,
      instructions: [
        {
          program_id_index: keys.indexOf(call.program),
          accounts: call.accounts.map(({ key }) => keys.indexOf(key)),
          data: toHex(call.data),
        },
      ],
    },
  };
}

/** What each signer signs as text: 64 hex characters. */
export function transactionText({ message }: ArchTransaction): string {
  const list = (items: readonly Uint8Array[]): Uint8Array => join(u32(items.length), ...items);
  const { header } = message;
  const bytes = join(
    u8(header.num_required_signatures),
    u8(header.num_readonly_signed_accounts),
    u8(header.num_readonly_unsigned_accounts),
    list(message.account_keys.map(fromHex)),
    fromHex(message.recent_blockhash),
    list(
      message.instructions.map((i) =>
        join(u8(i.program_id_index), list(i.accounts.map(u8)), u32(i.data.length / 2), fromHex(i.data)),
      ),
    ),
  );
  return toHex(sha256(ascii(toHex(sha256(bytes)))));
}

/** What a transaction of the wallet does; amounts in base units of aUSD. */
export type ArchTransactionTerms =
  | { kind: 'open-ausd-account' }
  /** From the trading account to the wallet; the exchange signs next to it, and each sequence pays once. */
  | { kind: 'from-trading'; amount: bigint; sequence: bigint; operator: string }
  /** From the wallet to another network; the same nonce never pays twice. */
  | {
      kind: 'bridge-out';
      amount: bigint;
      routeId: number;
      family: SigningFamily;
      destination: string;
      nonce: bigint;
    };

export function archTransaction(owner: string, terms: ArchTransactionTerms, blockhash: string): ArchTransaction {
  switch (terms.kind) {
    case 'open-ausd-account':
      return transactionOf(owner, openAusdAccount(owner), blockhash);
    case 'from-trading':
      return transactionOf(owner, takeFromTrading(owner, terms), blockhash);
    case 'bridge-out':
      return transactionOf(owner, sendOut(owner, terms), blockhash);
  }
}

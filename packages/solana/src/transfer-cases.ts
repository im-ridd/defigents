import { createHash } from 'node:crypto';
import type { CallDraft, TransferDraft } from '@defigents/core';
import { base58, base64 } from '@scure/base';
import { SOL, SOLANA_MAINNET, splToken } from './chain.ts';
import { PUBLIC_SOLANA_WALLET } from './test-wallet.ts';

/** Coinbase's public hot wallet (never the user's): it holds SOL and USDC. */
const RECIPIENT = 'H8sMJSCQxfKiFTCfDR3DUMLPwcRbM61LGFJ8N4dK3WjS';
/** An address nobody uses: its USDC account does not exist. */
const FRESH = base58.encode(createHash('sha256').update('defigents transfer fixtures').digest());
const USDC = splToken('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const base = { chain: SOLANA_MAINNET, from: PUBLIC_SOLANA_WALLET, to: RECIPIENT } as const;

/** The transfers the fixtures are recorded for: only simulated, never signed or sent. */
export const SOLANA_TRANSFER_CASES = {
  sol: { ...base, asset: SOL, amount: 1_000_000n },
  solMax: { ...base, asset: SOL, amount: 'max' },
  token: { ...base, asset: USDC, amount: 1n },
  /** The recipient has no USDC account yet: the transfer opens it, and pays its rent. */
  tokenNewAccount: { ...base, to: FRESH, asset: USDC, amount: 1n },
  tokenTooMuch: { ...base, asset: USDC, amount: 10n ** 18n },
} as const satisfies Record<string, TransferDraft>;

/** A lookup table Jupiter uses (public), and the first address it holds. */
const LOOKUP_TABLE = '8VEUUsfEjx8NfmzBPxjeaP2r62rxbTNnWNYxvV95vweg';
const IN_TABLE = 'BQLrwtDgXez48Bv9MZU5sEWYbrheQYASkx7JBdEEiubB';
const SYSTEM_PROGRAM = '11111111111111111111111111111111';

/** A system transfer as a program call, with one more read-only account the message takes from the table. */
function transferCall(lamports: bigint): CallDraft['call'] {
  const data = new Uint8Array(12);
  const view = new DataView(data.buffer);
  view.setUint32(0, 2, true);
  view.setBigUint64(4, lamports, true);
  return {
    family: 'solana',
    instructions: [
      {
        program: SYSTEM_PROGRAM,
        accounts: [
          { address: PUBLIC_SOLANA_WALLET, signer: true, writable: true },
          { address: RECIPIENT, signer: false, writable: true },
          { address: IN_TABLE, signer: false, writable: false },
        ],
        data: base64.encode(data),
      },
    ],
    lookupTables: [{ address: LOOKUP_TABLE, addresses: [IN_TABLE] }],
    staticAccounts: [PUBLIC_SOLANA_WALLET, RECIPIENT],
  };
}

/** The calls the fixtures are recorded for (Agents 3-8): only simulated, never signed or sent. */
export const SOLANA_CALL_CASES = {
  ready: { chain: SOLANA_MAINNET, from: PUBLIC_SOLANA_WALLET, call: transferCall(1_000_000n) },
  /** More SOL than anyone holds: the simulation fails. */
  failing: { chain: SOLANA_MAINNET, from: PUBLIC_SOLANA_WALLET, call: transferCall(10n ** 18n) },
} as const satisfies Record<string, CallDraft>;

export const SOLANA_CALL_TABLE = { address: LOOKUP_TABLE, inTable: IN_TABLE } as const;

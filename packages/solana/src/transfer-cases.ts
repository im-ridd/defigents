import { createHash } from 'node:crypto';
import type { TransferDraft } from '@defigents/core';
import { base58 } from '@scure/base';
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

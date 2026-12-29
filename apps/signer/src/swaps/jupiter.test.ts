import { describe, expect, it } from 'vitest';
import { ABANDON } from '../../test/fixtures.ts';
import { data, jupiterRouteData, v0Message, type TestInstruction } from '../../test/solana-message.ts';
import { TransactionRefusedError } from '../errors.ts';
import { solanaAddressFromSeed, solanaSeedFromSeed } from '../keys/derivation.ts';
import { mnemonicSeed } from '../keys/mnemonic.ts';
import {
  ASSOCIATED_TOKEN_PROGRAM,
  associatedTokenAccount,
  COMPUTE_BUDGET_PROGRAM,
  SPL_CLASSIC_PROGRAM,
  SYSTEM_PROGRAM,
} from '../signing/solana.ts';
import { decodeJupiterSwap, isOwnAccount, JUPITER_PROGRAM, WRAPPED_SOL } from './jupiter.ts';

const WALLET = solanaAddressFromSeed(solanaSeedFromSeed(mnemonicSeed(ABANDON)));
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const WSOL_ACCOUNT = associatedTokenAccount(WALLET, WRAPPED_SOL, SPL_CLASSIC_PROGRAM);
const USDC_ACCOUNT = associatedTokenAccount(WALLET, USDC, SPL_CLASSIC_PROGRAM);
/** Public accounts of Jupiter's program and of a pool, as a real route names them. */
const PROGRAM_AUTHORITY = 'CapuXNQoDviLvU1PxFiizLgPNQCxrsag1uMeyk6zLVps';
const EVENT_AUTHORITY = 'D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf';
const POOL = 'HTvjzsfX3yU6BUodCjZ5vZkUrAxMDTrBs3CJaq43ashR';
const STRANGER = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';

const FIELDS = { inAmount: 100_000_000n, quoted: 5_534_058n, slippage: 50 };

/** `shared_accounts_route_v2` selling SOL for USDC, accounts as Jupiter's `/build` gives them. */
function sharedRoute(over: { destination?: string; authority?: string; data?: Uint8Array } = {}): TestInstruction {
  return {
    program: JUPITER_PROGRAM,
    accounts: [
      PROGRAM_AUTHORITY,
      over.authority ?? WALLET,
      WSOL_ACCOUNT,
      'Gjmjory7TWKJXD2Jc6hKzAG991wWutFhtbXudzJqgx3p',
      '91bUbswo6Di8235jAPwim1At4cPZLbG2pkpneyqKg4NQ',
      over.destination ?? USDC_ACCOUNT,
      WRAPPED_SOL,
      USDC,
      SPL_CLASSIC_PROGRAM,
      SPL_CLASSIC_PROGRAM,
      EVENT_AUTHORITY,
      JUPITER_PROGRAM,
      POOL,
    ],
    data: over.data ?? jupiterRouteData(true, FIELDS),
  };
}

const createOwn = (mint: string, owner = WALLET): TestInstruction => ({
  program: ASSOCIATED_TOKEN_PROGRAM,
  accounts: [
    WALLET,
    associatedTokenAccount(owner, mint, SPL_CLASSIC_PROGRAM),
    owner,
    mint,
    SYSTEM_PROGRAM,
    SPL_CLASSIC_PROGRAM,
  ],
  data: data.createIdempotent(),
});
const wrap = (lamports = FIELDS.inAmount, to = WSOL_ACCOUNT): TestInstruction => ({
  program: SYSTEM_PROGRAM,
  accounts: [WALLET, to],
  data: data.systemTransfer(lamports),
});
const sync: TestInstruction = { program: SPL_CLASSIC_PROGRAM, accounts: [WSOL_ACCOUNT], data: Uint8Array.of(17) };
const close = (to = WALLET): TestInstruction => ({
  program: SPL_CLASSIC_PROGRAM,
  accounts: [WSOL_ACCOUNT, to, WALLET],
  data: Uint8Array.of(9),
});
const limit = (units: number): TestInstruction => ({
  program: COMPUTE_BUDGET_PROGRAM,
  accounts: [],
  data: data.computeLimit(units),
});
const price = (microLamports: bigint): TestInstruction => ({
  program: COMPUTE_BUDGET_PROGRAM,
  accounts: [],
  data: data.computePrice(microLamports),
});

/** Pool and program accounts from a lookup table, as the worker compiles a swap. */
const LOADED = [PROGRAM_AUTHORITY, EVENT_AUTHORITY, POOL, WRAPPED_SOL, USDC];

function swapMessage(instructions: TestInstruction[], loaded: readonly string[] = LOADED): Uint8Array {
  return v0Message(WALLET, instructions, loaded);
}

const whole = (): TestInstruction[] => [
  limit(600_000),
  price(10_000n),
  createOwn(WRAPPED_SOL),
  wrap(),
  sync,
  createOwn(USDC),
  sharedRoute(),
  close(),
];

describe('Jupiter swaps', () => {
  it('reads a v0 swap of SOL for USDC: accounts, amount, least output as the program computes it', () => {
    const swap = decodeJupiterSwap(swapMessage(whole()), WALLET);
    expect(swap).toEqual({
      source: WSOL_ACCOUNT,
      destination: USDC_ACCOUNT,
      amountIn: 100_000_000n,
      // quoted − quoted × 50 / 10,000, rounded as Jupiter does: the API's otherAmountThreshold.
      minOut: 5_506_388n,
      wrapped: 100_000_000n,
      proven: 0n,
    });
    expect(isOwnAccount(swap.destination, WALLET, USDC)).toBe(true);
    expect(isOwnAccount(swap.destination, STRANGER, USDC)).toBe(false);
  });

  it('reads route_v2, whose other destination must be none', () => {
    const route: TestInstruction = {
      program: JUPITER_PROGRAM,
      accounts: [
        WALLET,
        WSOL_ACCOUNT,
        USDC_ACCOUNT,
        WRAPPED_SOL,
        USDC,
        SPL_CLASSIC_PROGRAM,
        SPL_CLASSIC_PROGRAM,
        JUPITER_PROGRAM,
        EVENT_AUTHORITY,
        JUPITER_PROGRAM,
        POOL,
      ],
      data: jupiterRouteData(false, FIELDS),
    };
    expect(decodeJupiterSwap(swapMessage([route]), WALLET)).toMatchObject({
      destination: USDC_ACCOUNT,
      minOut: 5_506_388n,
    });
    const elsewhere = { ...route, accounts: route.accounts.map((a, i) => (i === 7 ? STRANGER : a)) };
    expect(() => decodeJupiterSwap(swapMessage([elsewhere]), WALLET)).toThrow(TransactionRefusedError);
  });

  it('refuses when the wallet’s accounts are taken from a lookup table', () => {
    expect(() => decodeJupiterSwap(swapMessage(whole(), [...LOADED, USDC_ACCOUNT]), WALLET)).toThrow(
      /written in the message/u,
    );
  });

  it.each([
    ['a platform fee', [sharedRoute({ data: jupiterRouteData(true, { ...FIELDS, platformFee: 20 }) })]],
    ['a fee on positive slippage', [sharedRoute({ data: jupiterRouteData(true, { ...FIELDS, positive: 1 }) })]],
    ['any slippage', [sharedRoute({ data: jupiterRouteData(true, { ...FIELDS, slippage: 10_000 }) })]],
    ['another authority', [sharedRoute({ authority: STRANGER })]],
    ['two swaps', [sharedRoute(), sharedRoute()]],
    ['no swap', [limit(200_000)]],
    ['an account created for someone else', [createOwn(USDC, STRANGER), sharedRoute()]],
    ['SOL sent elsewhere', [wrap(1n, STRANGER), sharedRoute()]],
    ['more SOL wrapped than sold', [wrap(FIELDS.inAmount + 1n), sync, sharedRoute()]],
    ['wrapped SOL closed to someone else', [sharedRoute(), close(STRANGER)]],
    [
      'a token transfer',
      [
        {
          program: SPL_CLASSIC_PROGRAM,
          accounts: [USDC_ACCOUNT, USDC, STRANGER, WALLET],
          data: data.transferChecked(1n, 6),
        },
        sharedRoute(),
      ],
    ],
    ['another program', [{ program: STRANGER, accounts: [WALLET], data: Uint8Array.of(1) }, sharedRoute()]],
    ['too many compute units', [limit(1_400_001), sharedRoute()]],
    ['a priority fee over the ceiling', [limit(1_400_000), price(10_000_000n), sharedRoute()]],
    [
      'an exact-output route',
      [
        sharedRoute({
          data: Uint8Array.from([...Buffer.from('3560e5cad8bbfa18', 'hex'), ...new Array<number>(30).fill(0)]),
        }),
      ],
    ],
  ])('refuses %s', (_label, instructions) => {
    expect(() => decodeJupiterSwap(swapMessage(instructions), WALLET)).toThrow(TransactionRefusedError);
  });

  it('refuses a message with a second signer or another payer', () => {
    expect(() => decodeJupiterSwap(v0Message(WALLET, whole(), LOADED, 2), WALLET)).toThrow(TransactionRefusedError);
    expect(() => decodeJupiterSwap(v0Message(STRANGER, whole(), LOADED), WALLET)).toThrow(TransactionRefusedError);
  });
});

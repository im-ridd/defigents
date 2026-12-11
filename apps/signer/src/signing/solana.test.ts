import { createHash } from 'node:crypto';
import { ed25519 } from '@noble/curves/ed25519';
import { base58 } from '@scure/base';
import { describe, expect, it } from 'vitest';
import { ABANDON } from '../../test/fixtures.ts';
import { data, legacyMessage, type TestInstruction } from '../../test/solana-message.ts';
import { TransactionRefusedError } from '../errors.ts';
import { solanaAddressFromSeed, solanaSeedFromSeed } from '../keys/derivation.ts';
import { mnemonicSeed } from '../keys/mnemonic.ts';
import {
  ASSOCIATED_TOKEN_PROGRAM,
  associatedTokenAccount,
  COMPUTE_BUDGET_PROGRAM,
  parseSolanaMessage,
  programAddress,
  signSolanaMessage,
  SPL_CLASSIC_PROGRAM,
  SYSTEM_PROGRAM,
} from './solana.ts';

const SEED = solanaSeedFromSeed(mnemonicSeed(ABANDON));
const PAYER = solanaAddressFromSeed(SEED);
const RECIPIENT = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const OWN_ACCOUNT = associatedTokenAccount(PAYER, USDC, SPL_CLASSIC_PROGRAM);
const TO_ACCOUNT = associatedTokenAccount(RECIPIENT, USDC, SPL_CLASSIC_PROGRAM);

const solTransfer = (lamports = 1_000_000n, from = PAYER): TestInstruction => ({
  program: SYSTEM_PROGRAM,
  accounts: [from, RECIPIENT],
  data: data.systemTransfer(lamports),
});
const usdcTransfer = (to = TO_ACCOUNT): TestInstruction => ({
  program: SPL_CLASSIC_PROGRAM,
  accounts: [OWN_ACCOUNT, USDC, to, PAYER],
  data: data.transferChecked(2_500_000n, 6),
});
const createFor = (owner: string): TestInstruction => ({
  program: ASSOCIATED_TOKEN_PROGRAM,
  accounts: [
    PAYER,
    associatedTokenAccount(owner, USDC, SPL_CLASSIC_PROGRAM),
    owner,
    USDC,
    SYSTEM_PROGRAM,
    SPL_CLASSIC_PROGRAM,
  ],
  data: data.createIdempotent(),
});
const budget = (units: number, price: bigint): TestInstruction[] => [
  { program: COMPUTE_BUDGET_PROGRAM, accounts: [], data: data.computeLimit(units) },
  { program: COMPUTE_BUDGET_PROGRAM, accounts: [], data: data.computePrice(price) },
];

describe('Solana transfers', () => {
  it('derives program addresses like Solana (the SNS account of bonfida.sol)', () => {
    const hashed = createHash('sha256').update('SPL Name Servicebonfida').digest();
    const account = programAddress(
      [hashed, new Uint8Array(32), base58.decode('58PwtjSDuFHuUkYjH9BYnnQKHfwo9reZhC2zMJv9JPkx')],
      'namesLPneVptA9Z5rqUDD9tMTWEJwofgaYwp8cawRkX',
    );
    expect(account).toBe('Crf8hzfthWGbGbLTVCiqRqV5MVnbpHB1L9KQMd6gsinb');
  });

  it('signs a SOL transfer with a priority fee, verifiable with the wallet key', () => {
    const message = legacyMessage(PAYER, [...budget(10_000, 50_000n), solTransfer()]);
    expect(parseSolanaMessage(message, PAYER)).toEqual({ kind: 'sol', recipient: RECIPIENT, amount: 1_000_000n });
    const { signed, hash } = signSolanaMessage(message, SEED);
    expect(signed[0]).toBe(1);
    const signature = signed.subarray(1, 65);
    expect(ed25519.verify(signature, signed.subarray(65), base58.decode(PAYER))).toBe(true);
    expect(base58.decode(hash)).toEqual(signature);
  });

  it("reads a token transfer to the recipient's associated account, created on the way", () => {
    const parsed = parseSolanaMessage(legacyMessage(PAYER, [createFor(RECIPIENT), usdcTransfer()]), PAYER);
    expect(parsed).toEqual({
      kind: 'token',
      account: TO_ACCOUNT,
      mint: USDC,
      program: SPL_CLASSIC_PROGRAM,
      amount: 2_500_000n,
      decimals: 6,
      created: { owner: RECIPIENT, account: TO_ACCOUNT },
    });
  });

  it('refuses anything that is not one plain transfer paid by this wallet', () => {
    const refused: { name: string; message: Uint8Array }[] = [
      { name: 'two transfers', message: legacyMessage(PAYER, [solTransfer(), solTransfer(2n)]) },
      { name: 'no transfer', message: legacyMessage(PAYER, budget(1_000, 0n)) },
      { name: 'from someone else', message: legacyMessage(PAYER, [solTransfer(1n, RECIPIENT)]) },
      { name: 'paid by someone else', message: legacyMessage(RECIPIENT, [solTransfer()]) },
      { name: 'two signers', message: legacyMessage(PAYER, [solTransfer()], 2) },
      { name: 'zero', message: legacyMessage(PAYER, [solTransfer(0n)]) },
      { name: 'fee too high', message: legacyMessage(PAYER, [...budget(400_000, 100_000_000n), solTransfer()]) },
      { name: 'too many units', message: legacyMessage(PAYER, [...budget(1_400_000, 1n), solTransfer()]) },
      { name: 'account for another owner', message: legacyMessage(PAYER, [createFor(PAYER), usdcTransfer()]) },
      {
        name: 'unknown program',
        message: legacyMessage(PAYER, [
          { program: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', accounts: [], data: new Uint8Array(0) },
          solTransfer(),
        ]),
      },
    ];
    for (const { name, message } of refused) {
      expect(() => parseSolanaMessage(message, PAYER), name).toThrow(TransactionRefusedError);
    }
    const versioned = legacyMessage(PAYER, [solTransfer()]);
    versioned[0] = 0x80;
    expect(() => parseSolanaMessage(versioned, PAYER)).toThrow(TransactionRefusedError);
  });
});

import { serializeTransaction } from 'viem';
import { beforeEach, describe, expect, it } from 'vitest';
import { ABANDON, LIGHT_KDF, PASSPHRASE, TENANT_A, TENANT_B, WALLET_1, WALLET_2 } from '../../test/fixtures.ts';
import { createMemoryStore, type MemoryStore } from '../../test/memory-store.ts';
import { data, legacyMessage } from '../../test/solana-message.ts';
import {
  DestinationNotAllowedError,
  SignerLockedError,
  TransactionRefusedError,
  WalletNotFoundError,
  WalletPausedError,
} from '../errors.ts';
import { toHex } from '../keys/bytes.ts';
import { evmPrivateKeyFromSeed } from '../keys/derivation.ts';
import { mnemonicSeed } from '../keys/mnemonic.ts';
import { createVault, type Vault } from '../vault/vault.ts';
import { SYSTEM_PROGRAM } from './solana.ts';
import type { TransferRequest } from './transfer.ts';

const REF = { tenantId: TENANT_A, walletId: WALLET_1 };
const OTHER = { tenantId: TENANT_A, walletId: WALLET_2 };
const BOOK_EVM = '0x52908400098527886e0f7030069857d2e4169ee7';
const STRANGER = '0x8617e340b3d01fa5f11f306f4090fd50e238070d';
const BOOK_SOLANA = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
/** A second key, imported for the other managed wallet of the workspace (derived: no key literal in the repository). */
const OTHER_KEY = `0x${toHex(evmPrivateKeyFromSeed(mnemonicSeed('test test test test test test test test test test test junk')))}`;

let store: MemoryStore;
let vault: Vault;
let own: { evm: string; solana: string };
let other: string;

function evmTransfer(to: string, chainId = 8453): TransferRequest {
  const transaction = serializeTransaction({
    type: 'eip1559',
    chainId,
    nonce: 0,
    maxPriorityFeePerGas: 1n,
    maxFeePerGas: 2n,
    gas: 21_000n,
    to: to as `0x${string}`,
    value: 5n,
  });
  return { ...REF, family: 'eip155', chainId: 8453, transaction, destination: to };
}

function solanaTransfer(to: string): TransferRequest {
  const message = legacyMessage(own.solana, [
    { program: SYSTEM_PROGRAM, accounts: [own.solana, to], data: data.systemTransfer(10n) },
  ]);
  return { ...REF, family: 'solana', transaction: Buffer.from(message).toString('base64'), destination: to };
}

beforeEach(async () => {
  store = createMemoryStore();
  store.addWallet(REF);
  store.addWallet(OTHER);
  vault = createVault({ store, kdf: LIGHT_KDF });
  await vault.initialize(PASSPHRASE);
  const imported = await vault.importWallet(REF, ABANDON);
  own = { evm: imported.addresses.evm ?? '', solana: imported.addresses.solana ?? '' };
  other = (await vault.importWallet(OTHER, OTHER_KEY)).addresses.evm?.toLowerCase() ?? '';
  store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'ready');
  store.signing.states.set(`${TENANT_A}:${WALLET_2}`, 'ready');
  store.signing.book.push(
    { tenantId: TENANT_A, family: 'eip155', address: BOOK_EVM },
    { tenantId: TENANT_A, family: 'solana', address: BOOK_SOLANA },
    { tenantId: TENANT_B, family: 'eip155', address: STRANGER },
  );
});

describe('signing a transfer', () => {
  it('signs to a usable address of the book and to another managed wallet of the workspace', async () => {
    const signed = await vault.signTransfer(evmTransfer(BOOK_EVM));
    expect(signed).toMatchObject({ recipient: BOOK_EVM, token: null, amount: '5' });
    expect(signed.signed).toMatch(/^0x02/u);
    expect((await vault.signTransfer(evmTransfer(other))).recipient).toBe(other);
    expect((await vault.signTransfer(solanaTransfer(BOOK_SOLANA))).recipient).toBe(BOOK_SOLANA);
  });

  it("refuses an address outside the book, even in another workspace's book", async () => {
    await expect(vault.signTransfer(evmTransfer(STRANGER))).rejects.toBeInstanceOf(DestinationNotAllowedError);
  });

  it('refuses a paused or missing wallet, and a locked signer', async () => {
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'paused');
    await expect(vault.signTransfer(evmTransfer(BOOK_EVM))).rejects.toBeInstanceOf(WalletPausedError);
    store.signing.states.delete(`${TENANT_A}:${WALLET_1}`);
    await expect(vault.signTransfer(evmTransfer(BOOK_EVM))).rejects.toBeInstanceOf(WalletNotFoundError);
    store.signing.states.set(`${TENANT_A}:${WALLET_1}`, 'ready');
    vault.lock();
    await expect(vault.signTransfer(evmTransfer(BOOK_EVM))).rejects.toBeInstanceOf(SignerLockedError);
  });

  it('refuses a transaction that does not match what the request claims', async () => {
    const otherChain = evmTransfer(BOOK_EVM, 1);
    await expect(vault.signTransfer(otherChain)).rejects.toBeInstanceOf(TransactionRefusedError);
    const lying = { ...evmTransfer(STRANGER), destination: BOOK_EVM };
    await expect(vault.signTransfer(lying)).rejects.toBeInstanceOf(TransactionRefusedError);
  });
});

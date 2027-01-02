import { base58 } from '@scure/base';
import { ed25519 } from '@noble/curves/ed25519';
import { mnemonicToAccount } from 'viem/accounts';
import {
  encodeFunctionData,
  erc20Abi,
  parseAbi,
  recoverTransactionAddress,
  serializeTransaction,
  type Hex,
  type TransactionSerializedEIP1559,
} from 'viem';
import { beforeEach, describe, expect, it } from 'vitest';
import { LIGHT_KDF, PASSPHRASE, TENANT_A, TENANT_B } from '../../test/fixtures.ts';
import { createMemoryStore, type MemoryStore } from '../../test/memory-store.ts';
import {
  data,
  jupiterRouteAccounts,
  jupiterRouteData,
  legacyMessage,
  v0Message,
  type TestInstruction,
} from '../../test/solana-message.ts';
import {
  DepositsNotReadyError,
  DepositsPausedError,
  PhraseExistsError,
  PlatformLimitError,
  SignerLockedError,
  TicketExistsError,
  TicketNotFoundError,
  TicketRefusedError,
  TransactionRefusedError,
} from '../errors.ts';
import {
  ASSOCIATED_TOKEN_PROGRAM,
  associatedTokenAccount,
  COMPUTE_BUDGET_PROGRAM,
  SPL_CLASSIC_PROGRAM,
  SYSTEM_PROGRAM,
} from '../signing/solana.ts';
import { SOL_ASSET, SOLANA_CHAIN } from '../swaps/assets.ts';
import { KYBERSWAP_ROUTER, NATIVE_TOKEN, VELORA_ROUTER } from '../swaps/evm-routers.ts';
import { JUPITER_PROGRAM, WRAPPED_SOL } from '../swaps/jupiter.ts';
import { createVault, type Vault } from '../vault/vault.ts';
import { parseUnits } from '../venues/decimal.ts';
import type { TicketTerms } from './tickets.ts';

const ARBITRUM = 'eip155:42161';
const USDC_TOKEN = '0xaf88d065e77c8cc2239327c5edb3a432268e5831';
const USDT_TOKEN = '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9';
const USDC = `${ARBITRUM}/erc20:${USDC_TOKEN}`;
const ETH = `${ARBITRUM}/slip44:60`;
const SOLANA_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SOLANA_USDC = `${SOLANA_CHAIN}/token:${SOLANA_USDC_MINT}`;
const RECIPIENT = '0x1111111111111111111111111111111111111111';
const REFUND = '0x2222222222222222222222222222222222222222';
const OURS = '0x3333333333333333333333333333333333333333';
const THIEF = '0x1234567890123456789012345678901234567890';
const EXECUTOR = '0x8f10b468b06c6fd214b65f87778827f7d113f996';
const key = (byte: number): string => base58.encode(ed25519.getPublicKey(new Uint8Array(32).fill(byte)));
const [SOL_RECIPIENT, SOL_REFUND, SOL_THIEF] = [key(1), key(2), key(3)];
const usd = (text: string): bigint => parseUnits(text) ?? 0n;
const ticketId = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const KYBER_ABI = parseAbi([
  'struct SwapDescriptionV2 { address srcToken; address dstToken; address[] srcReceivers; uint256[] srcAmounts; address[] feeReceivers; uint256[] feeAmounts; address dstReceiver; uint256 amount; uint256 minReturnAmount; uint256 flags; bytes permit; }',
  'function swapSimpleMode(address caller, SwapDescriptionV2 desc, bytes executorData, bytes clientData) returns (uint256, uint256)',
]);

let store: MemoryStore;
let vault: Vault;
let now: Date;
let phrase: string;

/** 100 USDC on Arbitrum for at least 0.03 ETH. */
const terms = (over: Partial<TicketTerms> = {}): TicketTerms => ({
  id: ticketId(1),
  tenantId: TENANT_A,
  chain: ARBITRUM,
  sellAsset: USDC,
  buyAsset: ETH,
  sellAmount: 100_000_000n,
  minBuy: 3n * 10n ** 16n,
  recipient: RECIPIENT,
  refundTo: REFUND,
  feeBps: 0,
  feeTo: null,
  repayBps: 0,
  expiresAt: new Date(now.getTime() + 3_600_000),
  ...over,
});

interface Call {
  to: string;
  value?: bigint;
  data?: Hex;
  nonce?: number;
  gas?: bigint;
  chainId?: number;
  maxFeePerGas?: bigint;
}

const unsigned = ({ to, value = 0n, data: call = '0x', nonce = 0, gas = 1_000_000n, ...rest }: Call): string =>
  serializeTransaction({
    type: 'eip1559',
    chainId: rest.chainId ?? 42_161,
    nonce,
    maxPriorityFeePerGas: 0n,
    maxFeePerGas: rest.maxFeePerGas ?? 100_000_000n,
    gas,
    to: to as Hex,
    value,
    data: call,
  });

interface SwapParts {
  sell: string;
  buy: string;
  amount: bigint;
  minOut: bigint;
  receiver: string;
  to: string;
  chainId: number;
  value: bigint;
}

const evmSwap = (over: Partial<SwapParts> = {}): string => {
  const amount = over.amount ?? 100_000_000n;
  const call = encodeFunctionData({
    abi: KYBER_ABI,
    functionName: 'swapSimpleMode',
    args: [
      EXECUTOR,
      {
        srcToken: (over.sell ?? USDC_TOKEN) as Hex,
        dstToken: (over.buy ?? NATIVE_TOKEN) as Hex,
        srcReceivers: [EXECUTOR],
        srcAmounts: [amount],
        feeReceivers: [],
        feeAmounts: [],
        dstReceiver: (over.receiver ?? RECIPIENT) as Hex,
        amount,
        minReturnAmount: over.minOut ?? 3n * 10n ** 16n,
        flags: 0n,
        permit: '0x',
      },
      '0x',
      '0x',
    ],
  });
  return unsigned({
    to: over.to ?? KYBERSWAP_ROUTER,
    data: call,
    value: over.value ?? 0n,
    chainId: over.chainId ?? 42_161,
  });
};

const tokenTransfer = (to: string, amount: bigint, over: { token?: string; nonce?: number } = {}): string =>
  unsigned({
    to: over.token ?? USDC_TOKEN,
    data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to as Hex, amount] }),
    nonce: over.nonce ?? 0,
  });
const coinTransfer = (to: string, value: bigint, over: Partial<Call> = {}): string =>
  unsigned({ to, value, gas: 100_000n, ...over });
const approval = (amount: bigint, spender = KYBERSWAP_ROUTER, token = USDC_TOKEN): string =>
  unsigned({
    to: token,
    data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender as Hex, amount] }),
  });

const signerOf = async (signed: string): Promise<string> =>
  recoverTransactionAddress({ serializedTransaction: signed as TransactionSerializedEIP1559 });

async function confirmed(): Promise<void> {
  const created = await vault.deposits.createPhrase();
  phrase = created.phrase;
  const words = phrase.split(' ');
  const answers = created.confirmPositions.map((position) => ({ position, word: words[position - 1] ?? '' }));
  expect(await vault.deposits.confirmPhrase(answers)).toBe(true);
}

const price = (text: string, decimals: number | null) => ({ usd: text, at: now, decimals, spam: false });

beforeEach(async () => {
  now = new Date(Date.UTC(2026, 11, 29, 12));
  store = createMemoryStore();
  store.prices.set(USDC, price('1', 6));
  store.prices.set(ETH, price('3000', null));
  store.prices.set(SOLANA_USDC, price('1', 6));
  store.prices.set(SOL_ASSET, price('150', null));
  vault = createVault({ store, kdf: LIGHT_KDF, now: () => now });
  await vault.initialize(PASSPHRASE);
  await confirmed();
});

const purposes = (): string[] => store.tickets.signed.map(({ purpose }) => purpose);

describe('the phrase of the deposit addresses', () => {
  it('is replaced until it is confirmed, and never after', async () => {
    await expect(vault.deposits.createPhrase()).rejects.toBeInstanceOf(PhraseExistsError);
    store.tickets.phrase = undefined;
    const first = await vault.deposits.createPhrase();
    const second = await vault.deposits.createPhrase();
    expect(second.phrase).not.toBe(first.phrase);
    expect(second.phrase.split(' ')).toHaveLength(24);
    expect(await vault.deposits.status()).toMatchObject({ phrase: 'unconfirmed', paused: false, gasWallet: null });
    await expect(vault.deposits.open(terms())).rejects.toBeInstanceOf(DepositsNotReadyError);
    const wrong = second.confirmPositions.map((position) => ({ position, word: 'zebra-not-a-word' }));
    expect(await vault.deposits.confirmPhrase(wrong)).toBe(false);
    await expect(vault.deposits.open(terms())).rejects.toBeInstanceOf(DepositsNotReadyError);
  });

  it('finds the addresses in MetaMask too: the gas wallet first, then one for each swap', async () => {
    const at = (addressIndex: number): string => mnemonicToAccount(phrase, { addressIndex }).address;
    expect((await vault.deposits.status()).gasWallet?.evm).toBe(at(0));
    expect((await vault.deposits.open(terms())).address).toBe(at(1));
    expect((await vault.deposits.open(terms({ id: ticketId(2) }))).address).toBe(at(2));
  });

  it('keeps working after a new platform passphrase, and only while the signer is unlocked', async () => {
    const { address } = await vault.deposits.open(terms());
    expect(await vault.changePassphrase(PASSPHRASE, 'the next platform passphrase')).toBe(1);
    const signed = await vault.deposits.swap({ ticketId: ticketId(1), transaction: evmSwap() });
    expect(await signerOf(signed.signed)).toBe(address);
    vault.lock();
    await expect(vault.deposits.open(terms({ id: ticketId(2) }))).rejects.toBeInstanceOf(SignerLockedError);
    await expect(vault.deposits.swap({ ticketId: ticketId(1), transaction: evmSwap() })).rejects.toBeInstanceOf(
      SignerLockedError,
    );
    expect(await vault.deposits.status()).toMatchObject({ phrase: 'confirmed', paused: false, gasWallet: null });
  });
});

describe('opening a ticket', () => {
  it('gives the same address for the same terms, and none for others under the same name', async () => {
    const first = await vault.deposits.open(terms());
    expect(await vault.deposits.open(terms())).toEqual(first);
    await expect(vault.deposits.open(terms({ recipient: THIEF }))).rejects.toBeInstanceOf(TicketExistsError);
    await expect(vault.deposits.open(terms({ tenantId: TENANT_B }))).rejects.toBeInstanceOf(TicketExistsError);
    expect(store.tickets.opened.size).toBe(1);
  });

  it.each<[string, () => Partial<TicketTerms>, RegExp]>([
    ['a network we do not sign on', () => ({ chain: 'eip155:137' }), /chain/u],
    ['coins of two networks', () => ({ buyAsset: 'eip155:1/slip44:60' }), /pair/u],
    ['the same coin twice', () => ({ buyAsset: USDC }), /pair/u],
    ['a coin that is not of the network', () => ({ sellAsset: `${ARBITRUM}/slip44:501` }), /pair/u],
    ['nothing promised', () => ({ minBuy: 0n }), /amounts/u],
    ['a recipient that is the token itself', () => ({ recipient: USDC_TOKEN }), /address/u],
    ['a refund to a router', () => ({ refundTo: VELORA_ROUTER }), /address/u],
    ['a recipient that is nobody', () => ({ recipient: `0x${'0'.repeat(40)}` }), /address/u],
    ['an address of another network', () => ({ recipient: SOL_RECIPIENT }), /address/u],
    ['a fee for nobody', () => ({ feeBps: 100 }), /fee/u],
    ['a fee over ten percent', () => ({ feeBps: 1001, feeTo: OURS }), /fee/u],
    ['a fee and a gas over ten percent together', () => ({ feeBps: 951, feeTo: OURS, repayBps: 50 }), /fee/u],
    ['a gas below zero', () => ({ repayBps: -1 }), /fee/u],
    [
      'gas to give back where none is sent',
      () => ({ sellAsset: ETH, buyAsset: USDC, sellAmount: 10n ** 16n, minBuy: 29_000_000n, repayBps: 5 }),
      /fee/u,
    ],
    ['a life over a day', () => ({ expiresAt: new Date(now.getTime() + 86_400_001) }), /expiry/u],
    ['no life left', () => ({ expiresAt: now }), /expiry/u],
  ])('refuses %s', async (_, over, reason) => {
    const opening = vault.deposits.open(terms(over()));
    await expect(opening).rejects.toBeInstanceOf(TicketRefusedError);
    await expect(opening).rejects.toThrow(reason);
    expect(store.tickets.opened.size).toBe(0);
  });

  it('refuses more than 500 dollars, by the larger side, and what nobody can value', async () => {
    await expect(vault.deposits.open(terms({ sellAmount: 500_000_001n }))).rejects.toThrow(/swap-cap/u);
    await expect(vault.deposits.open(terms({ minBuy: 10n ** 18n }))).rejects.toThrow(/swap-cap/u);
    store.prices.clear();
    await expect(vault.deposits.open(terms())).rejects.toThrow(/unpriced/u);
  });
});

describe('swapping from a deposit address on an EVM network', () => {
  const swap = (transaction: string) => vault.deposits.swap({ ticketId: ticketId(1), transaction });

  it('signs the swap agreed, paid to the recipient', async () => {
    const { address } = await vault.deposits.open(terms());
    const signed = await swap(evmSwap());
    expect(await signerOf(signed.signed)).toBe(address);
    expect(store.tickets.signed).toMatchObject([{ purpose: 'swap', amount: 100_000_000n, slot: '0' }]);
  });

  it.each<[string, Partial<SwapParts>]>([
    ['pays someone else', { receiver: THIEF }],
    ['pays the refund address', { receiver: REFUND }],
    ['promises less', { minOut: 3n * 10n ** 16n - 1n }],
    ['promises less for a part of it', { amount: 50_000_000n, minOut: 15n * 10n ** 15n }],
    ['sells more', { amount: 100_000_001n }],
    ['buys another coin', { buy: USDT_TOKEN }],
    ['sells another coin', { sell: USDT_TOKEN }],
    ['goes through an unknown contract', { to: THIEF }],
    ['is for another network', { chainId: 1 }],
    ['takes the gas along', { value: 10n ** 15n }],
  ])('refuses a swap that %s', async (_, over) => {
    await vault.deposits.open(terms());
    await expect(swap(evmSwap(over))).rejects.toThrow();
    expect(store.tickets.signed).toEqual([]);
  });

  it('refuses a plain transfer as a swap, an expired ticket and one that does not exist', async () => {
    await expect(swap(evmSwap())).rejects.toBeInstanceOf(TicketNotFoundError);
    await vault.deposits.open(terms());
    await expect(swap(tokenTransfer(THIEF, 1n))).rejects.toBeInstanceOf(TransactionRefusedError);
    now = new Date(now.getTime() + 3_600_000);
    await expect(swap(evmSwap())).rejects.toThrow(/expired/u);
    expect(store.tickets.signed).toEqual([]);
  });

  it('refuses everything when the key of the ticket is not the one of its address', async () => {
    await vault.deposits.open(terms());
    const ticket = store.tickets.opened.get(ticketId(1));
    if (ticket) ticket.keyIndex = 0;
    await expect(swap(evmSwap())).rejects.toBeInstanceOf(TicketRefusedError);
  });

  it('counts each swap once against 2,000 dollars a day', async () => {
    const big = (n: number) => terms({ id: ticketId(n), sellAmount: 500_000_000n });
    for (const n of [1, 2, 3, 4, 5]) await vault.deposits.open(big(n));
    const swapOf = (n: number) =>
      vault.deposits.swap({ ticketId: ticketId(n), transaction: evmSwap({ amount: 500_000_000n }) });
    for (const n of [1, 2, 3, 4]) await swapOf(n);
    // A new price for a swap already signed is not another swap.
    await swapOf(4);
    await expect(swapOf(5)).rejects.toBeInstanceOf(PlatformLimitError);
    await expect(vault.deposits.open(big(6))).rejects.toThrow(/daily-cap/u);
    now = new Date(now.getTime() + 86_400_001);
    for (const asset of [USDC, ETH]) store.prices.set(asset, { ...price('1', 6), at: now });
    await expect(vault.deposits.open(terms({ id: ticketId(7), minBuy: 1n }))).resolves.toBeDefined();
  });

  it('approves only the coin sold, to a router, for no more than is sold', async () => {
    await vault.deposits.open(terms());
    const approve = (transaction: string) => vault.deposits.approve({ ticketId: ticketId(1), transaction });
    await expect(approve(approval(100_000_000n))).resolves.toBeDefined();
    await expect(approve(approval(100_000_001n))).rejects.toBeInstanceOf(TicketRefusedError);
    await expect(approve(approval(1n, THIEF))).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(approve(approval(1n, KYBERSWAP_ROUTER, USDT_TOKEN))).rejects.toBeInstanceOf(TicketRefusedError);
    expect(purposes()).toEqual(['approve']);
  });
});

describe('giving back, and our fee', () => {
  const refund = (transaction: string) => vault.deposits.refund({ ticketId: ticketId(1), transaction });
  const fee = (transaction: string) => vault.deposits.fee({ ticketId: ticketId(1), transaction });
  const repay = (transaction: string) => vault.deposits.repay({ ticketId: ticketId(1), transaction });

  it('refunds what was sent to the refund address and to nobody else, also paused and expired', async () => {
    await vault.deposits.open(terms());
    await vault.deposits.pause();
    now = new Date(now.getTime() + 30 * 86_400_000);
    await expect(refund(tokenTransfer(REFUND, 100_000_000n))).resolves.toBeDefined();
    await expect(refund(tokenTransfer(THIEF, 1n))).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(refund(tokenTransfer(RECIPIENT, 1n))).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(refund(tokenTransfer(REFUND, 1n, { token: USDT_TOKEN }))).rejects.toThrow(/pair/u);
    await expect(refund(coinTransfer(REFUND, 1n))).rejects.toThrow(/pair/u);
    await expect(refund(evmSwap())).rejects.toBeInstanceOf(TransactionRefusedError);
    expect(purposes()).toEqual(['refund']);
  });

  it('takes the fee agreed, after the swap and once', async () => {
    await vault.deposits.open(terms({ feeBps: 100, feeTo: OURS }));
    const one = 1_000_000n;
    await expect(fee(tokenTransfer(OURS, one))).rejects.toThrow(/not-swapped/u);
    await vault.deposits.swap({ ticketId: ticketId(1), transaction: evmSwap({ amount: 99_000_000n }) });
    await expect(fee(tokenTransfer(OURS, one + 1n))).rejects.toThrow(/amount/u);
    await expect(fee(tokenTransfer(THIEF, one))).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(fee(tokenTransfer(OURS, one, { nonce: 5 }))).resolves.toBeDefined();
    // The same nonce again only replaces it; another would take it twice.
    await expect(fee(tokenTransfer(OURS, one, { nonce: 5 }))).resolves.toBeDefined();
    await expect(fee(tokenTransfer(OURS, one, { nonce: 6 }))).rejects.toThrow(/twice/u);
  });

  it('takes the gas back apart from the fee, to the gas wallet alone', async () => {
    await vault.deposits.open(terms({ feeBps: 950, feeTo: OURS, repayBps: 50 }));
    const wallet = (await vault.deposits.status()).gasWallet?.evm ?? '';
    const half = 500_000n;
    await expect(repay(tokenTransfer(wallet, half))).rejects.toThrow(/not-swapped/u);
    await vault.deposits.swap({ ticketId: ticketId(1), transaction: evmSwap({ amount: 90_000_000n }) });
    await expect(repay(tokenTransfer(wallet, half + 1n))).rejects.toThrow(/amount/u);
    for (const elsewhere of [OURS, REFUND, THIEF]) {
      await expect(repay(tokenTransfer(elsewhere, half))).rejects.toBeInstanceOf(TransactionRefusedError);
    }
    // Neither goes where the other does.
    await expect(fee(tokenTransfer(wallet, half))).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(repay(coinTransfer(wallet, 1n))).rejects.toThrow(/pair/u);
    await expect(repay(tokenTransfer(wallet, half, { nonce: 5 }))).resolves.toBeDefined();
    await expect(repay(tokenTransfer(wallet, half, { nonce: 6 }))).rejects.toThrow(/twice/u);
    await expect(fee(tokenTransfer(OURS, 9_500_001n, { nonce: 6 }))).rejects.toThrow(/amount/u);
    await expect(fee(tokenTransfer(OURS, 9_500_000n, { nonce: 6 }))).resolves.toBeDefined();
    expect(purposes()).toEqual(['swap', 'repay', 'fee']);
  });

  it('gives no gas back where that was not agreed, nor while it is locked', async () => {
    await vault.deposits.open(terms({ feeBps: 100, feeTo: OURS }));
    await vault.deposits.swap({ ticketId: ticketId(1), transaction: evmSwap({ amount: 99_000_000n }) });
    const wallet = (await vault.deposits.status()).gasWallet?.evm ?? '';
    await expect(repay(tokenTransfer(wallet, 1n))).rejects.toThrow(/no-fee/u);
    vault.lock();
    await expect(repay(tokenTransfer(wallet, 1n))).rejects.toThrow(/locked/u);
  });

  it('takes no fee where none was agreed, and delivers nothing the swap pays by itself', async () => {
    await vault.deposits.open(terms());
    await vault.deposits.swap({ ticketId: ticketId(1), transaction: evmSwap() });
    await expect(fee(tokenTransfer(OURS, 1n))).rejects.toThrow(/no-fee/u);
    const transaction = coinTransfer(RECIPIENT, 3n * 10n ** 16n);
    await expect(vault.deposits.deliver({ ticketId: ticketId(1), transaction })).rejects.toThrow(/pair/u);
  });
});

describe('the gas wallet', () => {
  const gas = (transaction: string, n = 1) => vault.deposits.gas({ ticketId: ticketId(n), transaction });

  it('sends the coin of the network to the ticket’s address and nowhere else', async () => {
    const { address } = await vault.deposits.open(terms());
    const signed = await gas(coinTransfer(address, 10n ** 15n));
    expect(await signerOf(signed.signed)).toBe((await vault.deposits.status()).gasWallet?.evm);
    await expect(gas(coinTransfer(THIEF, 1n))).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(gas(tokenTransfer(address, 1n))).rejects.toThrow(/pair/u);
    await expect(gas(coinTransfer(address, 1n, { chainId: 1 }))).rejects.toBeInstanceOf(TransactionRefusedError);
    expect(purposes()).toEqual(['gas']);
  });

  it('sends none where the coin sent pays for itself', async () => {
    const native = { sellAsset: ETH, buyAsset: USDC, sellAmount: 10n ** 16n, minBuy: 29_000_000n };
    const { address } = await vault.deposits.open(terms(native));
    await expect(gas(coinTransfer(address, 1n))).rejects.toThrow(/pair/u);
  });

  it('stops at 20 dollars a day, the cost of sending included, also while paused', async () => {
    const { address } = await vault.deposits.open(terms());
    await vault.deposits.pause();
    // 0.003 ETH at 3,000 are 9 dollars, and 100,000 of gas at 0.1 gwei 0.03 more.
    await gas(coinTransfer(address, 3n * 10n ** 15n));
    await gas(coinTransfer(address, 3n * 10n ** 15n));
    expect(store.tickets.signed[0]?.gasValue).toBe(usd('9.03'));
    expect((await vault.deposits.status()).limits).toEqual({
      perSwap: '500',
      perDay: '2000',
      gasPerDay: '20',
      fundPerDay: '50',
      swappedToday: '0',
      gasToday: '18.06',
      fundedToday: '0',
    });
    await expect(gas(coinTransfer(address, 10n ** 15n))).rejects.toThrow(/gas-cap/u);
    // A fee nobody needs would burn it just as well.
    await expect(gas(coinTransfer(address, 1n, { gas: 1_000_000n, maxFeePerGas: 1_000_000_000n }))).rejects.toThrow(
      /gas-cap/u,
    );
    now = new Date(now.getTime() + 86_400_001);
    store.prices.set(ETH, price('3000', null));
    await expect(gas(coinTransfer(address, 10n ** 15n))).resolves.toBeDefined();
  });
});

describe('taking back the gas that was left', () => {
  const at = { ticketId: ticketId(1) };
  const sweep = (transaction: string) => vault.deposits.sweep({ ...at, transaction });
  const wallet = async (): Promise<string> => (await vault.deposits.status()).gasWallet?.evm ?? '';
  const refunded = () => vault.deposits.refund({ ...at, transaction: tokenTransfer(REFUND, 1n) });

  it('sends it to the gas wallet alone, once the swap or the refund is signed', async () => {
    const { address } = await vault.deposits.open(terms());
    await vault.deposits.gas({ ...at, transaction: coinTransfer(address, 1000n) });
    const ours = await wallet();
    await expect(sweep(coinTransfer(ours, 900n))).rejects.toThrow(/not-over/u);
    await refunded();
    for (const other of [THIEF, REFUND, RECIPIENT, address]) {
      await expect(sweep(coinTransfer(other, 900n))).rejects.toBeInstanceOf(TransactionRefusedError);
    }
    const signed = await sweep(coinTransfer(ours, 900n, { nonce: 1 }));
    expect(await signerOf(signed.signed)).toBe(address);
    expect(purposes()).toEqual(['gas', 'refund', 'sweep']);
    // Again with a better fee, but never a second one.
    await expect(sweep(coinTransfer(ours, 800n, { nonce: 1 }))).resolves.toBeDefined();
    await expect(sweep(coinTransfer(ours, 100n, { nonce: 2 }))).rejects.toThrow(/twice/u);
  });

  it('never takes more than was sent, nor a token', async () => {
    const { address } = await vault.deposits.open(terms());
    const ours = await wallet();
    await refunded();
    await expect(sweep(coinTransfer(ours, 1n))).rejects.toThrow(/amount/u);
    await vault.deposits.gas({ ...at, transaction: coinTransfer(address, 600n) });
    await vault.deposits.gas({ ...at, transaction: coinTransfer(address, 400n) });
    await expect(sweep(coinTransfer(ours, 1001n))).rejects.toThrow(/amount/u);
    await expect(sweep(tokenTransfer(ours, 1n))).rejects.toThrow(/pair/u);
    await expect(sweep(coinTransfer(ours, 1000n))).resolves.toBeDefined();
  });

  it('takes nothing where the coin of the network was the deposit, and nothing while paused or locked', async () => {
    await vault.deposits.open(terms({ sellAsset: ETH, buyAsset: USDC, sellAmount: 10n ** 16n, minBuy: 29_000_000n }));
    const ours = await wallet();
    await vault.deposits.refund({ ...at, transaction: coinTransfer(REFUND, 1n) });
    await expect(sweep(coinTransfer(ours, 1n))).rejects.toThrow(/pair/u);
    await vault.deposits.pause();
    await expect(sweep(coinTransfer(ours, 1n))).rejects.toThrow(/paused/u);
    await vault.deposits.resume();
    vault.lock();
    await expect(sweep(coinTransfer(ours, 1n))).rejects.toThrow(/locked/u);
  });
});

describe('selling what came back to the gas wallet', () => {
  const FUNDS = { sellAmount: 40_000_000n, minBuy: 13n * 10n ** 15n, feeBps: 100 };
  const fund = (transaction: string, n = 1) => vault.deposits.fund({ ticketId: ticketId(n), transaction });
  const wallet = async (): Promise<string> => (await vault.deposits.status()).gasWallet?.evm ?? '';
  /** 40 USDC of the gas wallet for at least 0.013 ETH, 39 dollars. */
  const open = async (over: Partial<TicketTerms> = {}): Promise<string> => {
    const own = await wallet();
    const back = { recipient: own, refundTo: own, feeTo: own };
    return (await vault.deposits.open(terms({ ...FUNDS, ...back, ...over }))).address;
  };

  it('deposits its tokens to a ticket that pays only itself, once', async () => {
    const address = await open();
    const signed = await fund(tokenTransfer(address, 40_000_000n, { nonce: 7 }));
    expect(await signerOf(signed.signed)).toBe(await wallet());
    expect(purposes()).toEqual(['fund']);
    await expect(fund(tokenTransfer(address, 40_000_000n, { nonce: 8 }))).rejects.toThrow(/twice/u);
  });

  it.each([
    ['the recipient', { recipient: RECIPIENT }],
    ['the refund', { refundTo: REFUND }],
    ['our part', { feeTo: OURS }],
  ])('gives nothing where %s would go elsewhere', async (_who, over) => {
    const address = await open(over);
    await expect(fund(tokenTransfer(address, 1n))).rejects.toThrow(/not-ours/u);
  });

  it('sends only what the ticket sells, to its address, and never the coin that pays the gas', async () => {
    const address = await open();
    await expect(fund(tokenTransfer(THIEF, 1n))).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(fund(tokenTransfer(address, 40_000_001n))).rejects.toThrow(/amount/u);
    await expect(fund(tokenTransfer(address, 1n, { token: USDT_TOKEN }))).rejects.toThrow(/pair/u);
    await expect(fund(coinTransfer(address, 1n))).rejects.toThrow(/pair/u);
    const eth = { sellAsset: ETH, buyAsset: USDC, sellAmount: 10n ** 16n, minBuy: 29_000_000n };
    const other = await open({ id: ticketId(2), ...eth });
    await expect(fund(coinTransfer(other, 1n), 2)).rejects.toThrow(/pair/u);
  });

  it('refuses a price far from the market, or one that nobody can tell', async () => {
    // 0.0125 ETH are 37.5 dollars: less than 95% of the 39.6 that are swapped.
    const address = await open({ minBuy: 125n * 10n ** 14n });
    await expect(fund(tokenTransfer(address, 40_000_000n))).rejects.toThrow(/worse-price/u);
    const fair = await open({ id: ticketId(2) });
    store.prices.delete(USDC);
    await expect(fund(tokenTransfer(fair, 40_000_000n), 2)).rejects.toThrow(/unpriced/u);
  });

  it('stops at 50 dollars a day, and while paused', async () => {
    const first = await open();
    await fund(tokenTransfer(first, 40_000_000n, { nonce: 1 }));
    const second = await open({ id: ticketId(2) });
    const again = tokenTransfer(second, 40_000_000n, { nonce: 2 });
    await expect(fund(again, 2)).rejects.toThrow(/fund-cap/u);
    now = new Date(now.getTime() + 86_400_001);
    await vault.deposits.pause();
    await expect(fund(again, 2)).rejects.toBeInstanceOf(DepositsPausedError);
  });
});

describe('the pause', () => {
  it('stops new addresses, swaps and approvals until it is lifted', async () => {
    await vault.deposits.open(terms());
    await vault.deposits.pause();
    expect((await vault.deposits.status()).paused).toBe(true);
    const request = { ticketId: ticketId(1), transaction: evmSwap() };
    await expect(vault.deposits.open(terms({ id: ticketId(2) }))).rejects.toBeInstanceOf(DepositsPausedError);
    await expect(vault.deposits.swap(request)).rejects.toBeInstanceOf(DepositsPausedError);
    await expect(vault.deposits.approve({ ...request, transaction: approval(1n) })).rejects.toBeInstanceOf(
      DepositsPausedError,
    );
    await expect(vault.deposits.approve({ ...request, transaction: approval(0n) })).resolves.toBeDefined();
    await vault.deposits.resume();
    await expect(vault.deposits.swap(request)).resolves.toBeDefined();
  });
});

describe('swapping from a deposit address on Solana', () => {
  const ata = (owner: string, mint: string): string => associatedTokenAccount(owner, mint, SPL_CLASSIC_PROGRAM);
  const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64');
  const solTerms = (over: Partial<TicketTerms> = {}): TicketTerms =>
    terms({
      chain: SOLANA_CHAIN,
      sellAsset: SOL_ASSET,
      buyAsset: SOLANA_USDC,
      sellAmount: 10n ** 9n,
      minBuy: 149_000_000n,
      recipient: SOL_RECIPIENT,
      refundTo: SOL_REFUND,
      ...over,
    });

  interface Route {
    source: string;
    destination: string;
    /** What the message proves to be in it after the route; nothing when null. */
    proven?: bigint | null;
    /** For whom the account of the coin bought is created. */
    accountOf?: string;
    amount?: bigint;
    quoted?: bigint;
    before?: TestInstruction[];
    after?: TestInstruction[];
  }

  const proofOf = (account: string, owner: string, amount: bigint): TestInstruction => ({
    program: SPL_CLASSIC_PROGRAM,
    accounts: [account, account, owner],
    data: data.transfer(amount),
  });

  function route(wallet: string, r: Route): string {
    const quoted = r.quoted ?? 149_000_000n;
    const proven = r.proven === undefined ? quoted : r.proven;
    const create = (owner: string): TestInstruction => ({
      program: ASSOCIATED_TOKEN_PROGRAM,
      accounts: [wallet, ata(owner, SOLANA_USDC_MINT), owner, SOLANA_USDC_MINT, SYSTEM_PROGRAM, SPL_CLASSIC_PROGRAM],
      data: data.createIdempotent(),
    });
    return base64(
      v0Message(wallet, [
        ...(r.accountOf === undefined ? [] : [create(r.accountOf)]),
        ...(r.before ?? []),
        {
          program: JUPITER_PROGRAM,
          accounts: jupiterRouteAccounts({
            wallet,
            source: r.source,
            destination: r.destination,
            sellMint: WRAPPED_SOL,
            buyMint: SOLANA_USDC_MINT,
            tokenProgram: SPL_CLASSIC_PROGRAM,
            jupiter: JUPITER_PROGRAM,
          }),
          data: jupiterRouteData(true, {
            inAmount: r.amount ?? 10n ** 9n,
            quoted,
            slippage: 0,
          }),
        },
        ...(proven === null ? [] : [proofOf(r.destination, wallet, proven)]),
        ...(r.after ?? []),
      ]),
    );
  }

  const wrap = (wallet: string, lamports: bigint): TestInstruction[] => [
    {
      program: SYSTEM_PROGRAM,
      accounts: [wallet, ata(wallet, WRAPPED_SOL)],
      data: data.systemTransfer(lamports),
    },
    { program: SPL_CLASSIC_PROGRAM, accounts: [ata(wallet, WRAPPED_SOL)], data: Uint8Array.of(17) },
  ];
  const sellSol = (wallet: string, over: Partial<Route> = {}): string =>
    route(wallet, {
      source: ata(wallet, WRAPPED_SOL),
      destination: ata(wallet, SOLANA_USDC_MINT),
      before: wrap(wallet, 10n ** 9n),
      ...over,
    });
  const solTransfer = (from: string, to: string, lamports: bigint, extra: TestInstruction[] = []): string =>
    base64(
      legacyMessage(from, [
        ...extra,
        { program: SYSTEM_PROGRAM, accounts: [from, to], data: data.systemTransfer(lamports) },
      ]),
    );

  it('swaps for a token into the deposit address’s own account, creating it if needed', async () => {
    const { address } = await vault.deposits.open(solTerms());
    const transaction = sellSol(address, { accountOf: address });
    const { signed, hash } = await vault.deposits.swap({ ticketId: ticketId(1), transaction });
    const wire = Buffer.from(signed, 'base64');
    expect(base58.encode(wire.subarray(1, 65))).toBe(hash);
    expect(ed25519.verify(wire.subarray(1, 65), Buffer.from(transaction, 'base64'), base58.decode(address))).toBe(true);
  });

  it('refuses a route that does not prove what it paid: its own word is not enough', async () => {
    const { address } = await vault.deposits.open(solTerms());
    const swap = (over: Partial<Route>) =>
      vault.deposits.swap({ ticketId: ticketId(1), transaction: sellSol(address, over) });
    const own = ata(address, SOLANA_USDC_MINT);
    await expect(swap({ proven: null })).rejects.toThrow(/does not prove/u);
    await expect(swap({ proven: 148_999_999n })).rejects.toThrow(/does not prove/u);
    // Before the route it only says what was there already.
    const early = [...wrap(address, 10n ** 9n), proofOf(own, address, 149_000_000n)];
    await expect(swap({ proven: null, before: early })).rejects.toBeInstanceOf(TransactionRefusedError);
    const others = ata(SOL_THIEF, SOLANA_USDC_MINT);
    await expect(swap({ proven: null, after: [proofOf(others, address, 149_000_000n)] })).rejects.toBeInstanceOf(
      TransactionRefusedError,
    );
    const moved = { ...proofOf(own, address, 149_000_000n), accounts: [own, others, address] };
    await expect(swap({ after: [moved] })).rejects.toBeInstanceOf(TransactionRefusedError);
    expect(store.tickets.signed).toEqual([]);
    await expect(swap({})).resolves.toBeDefined();
  });

  it('refuses to pay anyone else, to create an account for them, or to give less', async () => {
    const { address } = await vault.deposits.open(solTerms());
    const swap = (over: Partial<Route>) =>
      vault.deposits.swap({ ticketId: ticketId(1), transaction: sellSol(address, over) });
    await expect(swap({ destination: ata(SOL_THIEF, SOLANA_USDC_MINT) })).rejects.toThrow(/pair/u);
    await expect(swap({ destination: ata(SOL_RECIPIENT, SOLANA_USDC_MINT) })).rejects.toThrow(/pair/u);
    await expect(swap({ accountOf: SOL_THIEF })).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(swap({ quoted: 148_999_999n })).rejects.toThrow(/worse-price/u);
    await expect(swap({ amount: 10n ** 9n + 1n, before: [] })).rejects.toThrow(/amount/u);
    const aside = solTransfer(address, SOL_THIEF, 1n);
    await expect(vault.deposits.swap({ ticketId: ticketId(1), transaction: aside })).rejects.toThrow();
    const both = sellSol(address, {
      after: [{ program: SYSTEM_PROGRAM, accounts: [address, SOL_THIEF], data: data.systemTransfer(1n) }],
    });
    await expect(vault.deposits.swap({ ticketId: ticketId(1), transaction: both })).rejects.toThrow();
    expect(store.tickets.signed).toEqual([]);
  });

  it('swaps for SOL into the deposit address, then delivers it to the recipient alone', async () => {
    const pair = { sellAsset: SOLANA_USDC, buyAsset: SOL_ASSET, sellAmount: 150_000_000n, minBuy: 990_000_000n };
    const { address } = await vault.deposits.open(solTerms(pair));
    const wsol = ata(address, WRAPPED_SOL);
    const swapOf = (destination: string, closeTo: string) =>
      vault.deposits.swap({
        ticketId: ticketId(1),
        transaction: route(address, {
          source: ata(address, SOLANA_USDC_MINT),
          destination,
          amount: 150_000_000n,
          quoted: 990_000_000n,
          after: [{ program: SPL_CLASSIC_PROGRAM, accounts: [wsol, closeTo, address], data: Uint8Array.of(9) }],
        }),
      });
    await expect(swapOf(ata(SOL_THIEF, WRAPPED_SOL), address)).rejects.toThrow(/pair/u);
    await expect(swapOf(wsol, SOL_THIEF)).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(swapOf(wsol, address)).resolves.toBeDefined();

    const deliver = (to: string, lamports: bigint) =>
      vault.deposits.deliver({ ticketId: ticketId(1), transaction: solTransfer(address, to, lamports) });
    // The gas that is left is not told from the SOL bought until that was delivered.
    const wallet = (await vault.deposits.status()).gasWallet?.solana ?? '';
    await vault.deposits.gas({ ticketId: ticketId(1), transaction: solTransfer(wallet, address, 3_000_000n) });
    const sweep = (lamports: bigint) =>
      vault.deposits.sweep({ ticketId: ticketId(1), transaction: solTransfer(address, wallet, lamports) });
    await expect(sweep(1_000_000n)).rejects.toThrow(/not-over/u);
    await expect(deliver(SOL_THIEF, 990_000_000n)).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(deliver(SOL_REFUND, 990_000_000n)).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(deliver(SOL_RECIPIENT, 989_999_999n)).rejects.toThrow(/amount/u);
    await expect(deliver(SOL_RECIPIENT, 990_000_000n)).resolves.toBeDefined();
    await expect(sweep(3_000_001n)).rejects.toThrow(/amount/u);
    await expect(sweep(1_000_000n)).resolves.toBeDefined();
    // What was bought is not a refund.
    await expect(
      vault.deposits.refund({ ticketId: ticketId(1), transaction: solTransfer(address, SOL_REFUND, 1n) }),
    ).rejects.toThrow(/pair/u);
  });

  it('delivers a token to the recipient alone, and only the one bought', async () => {
    const { address } = await vault.deposits.open(solTerms());
    const deliver = (owner: string, amount: bigint, mint = SOLANA_USDC_MINT) =>
      vault.deposits.deliver({
        ticketId: ticketId(1),
        transaction: base64(
          legacyMessage(address, [
            {
              program: SPL_CLASSIC_PROGRAM,
              accounts: [ata(address, mint), mint, ata(owner, mint), address],
              data: data.transferChecked(amount, 6),
            },
          ]),
        ),
      });
    await expect(deliver(SOL_THIEF, 149_000_000n)).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(deliver(SOL_REFUND, 149_000_000n)).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(deliver(SOL_RECIPIENT, 148_999_999n)).rejects.toThrow(/amount/u);
    await expect(deliver(SOL_RECIPIENT, 149_000_000n, WRAPPED_SOL)).rejects.toThrow(/pair/u);
    await expect(deliver(SOL_RECIPIENT, 149_900_000n)).resolves.toBeDefined();
  });

  it('refunds SOL and tokens to the refund address alone', async () => {
    const { address } = await vault.deposits.open(solTerms());
    const refund = (transaction: string) => vault.deposits.refund({ ticketId: ticketId(1), transaction });
    await expect(refund(solTransfer(address, SOL_REFUND, 5n))).resolves.toBeDefined();
    await expect(refund(solTransfer(address, SOL_THIEF, 5n))).rejects.toBeInstanceOf(TransactionRefusedError);

    const other = await vault.deposits.open(
      solTerms({ id: ticketId(2), sellAsset: SOLANA_USDC, buyAsset: SOL_ASSET, sellAmount: 150_000_000n, minBuy: 1n }),
    );
    const back = (owner: string) =>
      vault.deposits.refund({
        ticketId: ticketId(2),
        transaction: base64(
          legacyMessage(other.address, [
            {
              program: SPL_CLASSIC_PROGRAM,
              accounts: [
                ata(other.address, SOLANA_USDC_MINT),
                SOLANA_USDC_MINT,
                ata(owner, SOLANA_USDC_MINT),
                other.address,
              ],
              data: data.transferChecked(150_000_000n, 6),
            },
          ]),
        ),
      });
    await expect(back(SOL_THIEF)).rejects.toBeInstanceOf(TransactionRefusedError);
    await expect(back(SOL_REFUND)).resolves.toBeDefined();
  });

  describe('the accounts that hold the coins', () => {
    const at = { ticketId: ticketId(1) };
    const SPARE_MINT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
    const RENT = 754_475n;
    const sellUsdc = (over: Partial<TicketTerms> = {}) =>
      vault.deposits.open(
        solTerms({ sellAsset: SOLANA_USDC, buyAsset: SOL_ASSET, sellAmount: 150_000_000n, minBuy: 1n, ...over }),
      );
    const wallet = async (): Promise<string> => (await vault.deposits.status()).gasWallet?.solana ?? '';
    const create = (payer: string, owner: string, mint = SOLANA_USDC_MINT): TestInstruction => ({
      program: ASSOCIATED_TOKEN_PROGRAM,
      accounts: [payer, ata(owner, mint), owner, mint, SYSTEM_PROGRAM, SPL_CLASSIC_PROGRAM],
      data: data.createIdempotent(),
    });
    const close = (owner: string, over: { to?: string; by?: string; mint?: string } = {}): TestInstruction => ({
      program: SPL_CLASSIC_PROGRAM,
      accounts: [ata(owner, over.mint ?? SOLANA_USDC_MINT), over.to ?? owner, over.by ?? owner],
      data: data.closeAccount(),
    });
    const opening = (payer: string, ...instructions: TestInstruction[]): string =>
      base64(legacyMessage(payer, instructions));
    const account = (transaction: string) => vault.deposits.account({ ...at, transaction });
    const sweep = (transaction: string) => vault.deposits.sweep({ ...at, transaction });

    it('opens the one of the deposit, from the gas wallet, and counts it among the gas', async () => {
      const { address } = await sellUsdc();
      const ours = await wallet();
      const transaction = opening(ours, create(ours, address));
      await expect(account(transaction)).resolves.toBeDefined();
      await expect(account(transaction)).resolves.toBeDefined();
      expect(purposes()).toEqual(['account', 'account']);
      // 2,100,000 lamports and 5,000 of signature, at 150: the most an account can take.
      expect(store.tickets.signed[0]?.gasValue).toBe(usd('0.31575'));
      expect((await vault.deposits.status()).limits.gasToday).toBe('0.6315');
    });

    it('opens it once, for the coin and the address of the ticket alone', async () => {
      const { address } = await sellUsdc();
      const ours = await wallet();
      await expect(account(opening(ours, create(ours, SOL_THIEF)))).rejects.toThrow(/address/u);
      await expect(account(opening(ours, create(ours, address, SPARE_MINT)))).rejects.toThrow(/pair/u);
      await expect(account(opening(address, create(address, address)))).rejects.toBeInstanceOf(TransactionRefusedError);
      const twice = opening(ours, create(ours, address), create(ours, SOL_THIEF));
      await expect(account(twice)).rejects.toBeInstanceOf(TransactionRefusedError);
      const paying = solTransfer(ours, SOL_THIEF, 5n, [create(ours, address)]);
      await expect(account(paying)).rejects.toBeInstanceOf(TransactionRefusedError);
      await expect(account(solTransfer(ours, address, 5n))).rejects.toBeInstanceOf(TransactionRefusedError);
      expect(purposes()).toEqual([]);

      await account(opening(ours, create(ours, address)));
      const budget = { program: COMPUTE_BUDGET_PROGRAM, accounts: [], data: data.computeLimit(50_000) };
      await expect(account(opening(ours, budget, create(ours, address)))).rejects.toThrow(/twice/u);
    });

    it('opens none for a deposit in SOL, past its time, while paused or over the limit of the day', async () => {
      const { address } = await vault.deposits.open(solTerms());
      const ours = await wallet();
      await expect(account(opening(ours, create(ours, address)))).rejects.toThrow(/pair/u);
      const other = await sellUsdc({ id: ticketId(2) });
      const transaction = opening(ours, create(ours, other.address));
      const second = () => vault.deposits.account({ ticketId: ticketId(2), transaction });
      await vault.deposits.pause();
      await expect(second()).rejects.toThrow(/paused/u);
      await vault.deposits.resume();
      store.prices.set(SOL_ASSET, price('15000', null));
      await expect(second()).rejects.toBeInstanceOf(PlatformLimitError);
      store.prices.set(SOL_ASSET, price('150', null));
      now = new Date(now.getTime() + 3_600_000);
      await expect(second()).rejects.toThrow(/expired/u);
    });

    it('closes them with the last transaction, towards the address itself, and takes their rent home', async () => {
      const { address } = await sellUsdc({ buyAsset: `${SOLANA_CHAIN}/token:${SPARE_MINT}`, minBuy: 1_000n });
      const ours = await wallet();
      await vault.deposits.gas({ ...at, transaction: solTransfer(ours, address, 1_000_000n) });
      await vault.deposits.refund({
        ...at,
        transaction: base64(
          legacyMessage(address, [
            {
              program: SPL_CLASSIC_PROGRAM,
              accounts: [ata(address, SOLANA_USDC_MINT), SOLANA_USDC_MINT, ata(SOL_REFUND, SOLANA_USDC_MINT), address],
              data: data.transferChecked(1n, 6),
            },
          ]),
        ),
      });
      const both = [close(address), close(address, { mint: SPARE_MINT })];
      const all = 1_000_000n + 2n * RENT;
      for (const wrong of [
        solTransfer(address, ours, all, [close(address, { to: SOL_THIEF })]),
        solTransfer(address, ours, all, [close(address, { by: SOL_THIEF })]),
        solTransfer(address, SOL_THIEF, all, both),
        solTransfer(address, ours, all, [create(address, SOL_THIEF)]),
        base64(legacyMessage(address, both)),
      ]) {
        await expect(sweep(wrong)).rejects.toBeInstanceOf(TransactionRefusedError);
      }
      await expect(sweep(solTransfer(address, ours, all))).rejects.toThrow(/amount/u);
      await expect(sweep(solTransfer(address, ours, 1_000_000n + 4_200_001n, both))).rejects.toThrow(/amount/u);
      await expect(sweep(solTransfer(address, ours, all, both))).resolves.toBeDefined();
    });

    it('may be tried three times, as nothing on Solana says that one was lost', async () => {
      const { address } = await sellUsdc();
      const ours = await wallet();
      await expect(sweep(solTransfer(address, ours, RENT, [close(address)]))).rejects.toThrow(/not-over/u);
      // Nobody sent anything: past its time the account goes back too.
      now = new Date(now.getTime() + 3_600_000);
      store.prices.set(SOL_ASSET, price('150', null));
      for (const less of [0n, 1n, 2n]) await sweep(solTransfer(address, ours, RENT - less, [close(address)]));
      await expect(sweep(solTransfer(address, ours, RENT, [close(address)]))).resolves.toBeDefined();
      await expect(sweep(solTransfer(address, ours, RENT - 3n, [close(address)]))).rejects.toThrow(/twice/u);
    });

    it('closes them when SOL goes back to who sent it, and never with any other transfer', async () => {
      const { address } = await vault.deposits.open(solTerms({ feeBps: 100, feeTo: SOL_THIEF }));
      const back = solTransfer(address, SOL_REFUND, 5n, [close(address)]);
      await expect(vault.deposits.refund({ ...at, transaction: back })).resolves.toBeDefined();
      const elsewhere = solTransfer(address, SOL_THIEF, 5n, [close(address)]);
      await expect(vault.deposits.refund({ ...at, transaction: elsewhere })).rejects.toThrow(/destination/u);
      await vault.deposits.swap({ ...at, transaction: sellSol(address) });
      await expect(vault.deposits.fee({ ...at, transaction: elsewhere })).rejects.toThrow(/closes no/u);
      const gas = solTransfer(await wallet(), address, 5n, [close(await wallet())]);
      await expect(vault.deposits.gas({ ...at, transaction: gas })).rejects.toBeInstanceOf(TransactionRefusedError);
    });
  });

  it('counts the priority fee of the gas it sends', async () => {
    const { address } = await vault.deposits.open(
      solTerms({ sellAsset: SOLANA_USDC, buyAsset: SOL_ASSET, sellAmount: 150_000_000n, minBuy: 1n }),
    );
    const wallet = (await vault.deposits.status()).gasWallet?.solana ?? '';
    const budget = [
      { program: COMPUTE_BUDGET_PROGRAM, accounts: [], data: data.computeLimit(400_000) },
      { program: COMPUTE_BUDGET_PROGRAM, accounts: [], data: data.computePrice(12_500_000n) },
    ];
    const transaction = solTransfer(wallet, address, 2_000_000n, budget);
    await vault.deposits.gas({ ticketId: ticketId(1), transaction });
    // 0.002 SOL, 0.005 of priority and 0.000005 of signature, at 150.
    expect(store.tickets.signed[0]?.gasValue).toBe(usd('1.05075'));
  });
});

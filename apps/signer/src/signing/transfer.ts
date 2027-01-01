import {
  DestinationNotAllowedError,
  TransactionRefusedError,
  WalletNotFoundError,
  WalletPausedError,
} from '../errors.ts';
import type { SigningKeys } from '../keys/index.ts';
import type { SigningContext, SigningFamily, WalletRef } from '../vault/key-store.ts';
import { maxFeeOf, nonceOf, parseEvmTransaction, signEvmTransaction } from './evm.ts';
import {
  associatedTokenAccount,
  parseSolanaAccountOpening,
  parseSolanaEmptying,
  parseSolanaMessage,
  signSolanaMessage,
  solanaFeeOf,
} from './solana.ts';

/**
 * A request to sign with the purpose `transfer` (Agents 2): an unsigned transaction built by the
 * API, and the destination it claims to pay. The signer checks the claim against the transaction.
 */
export type TransferRequest = WalletRef & { destination: string } & (
    | { family: 'eip155'; chainId: number; /** `0x02…` unsigned EIP-1559 transaction, hex. */ transaction: string }
    | { family: 'solana'; /** Legacy message, base64. */ transaction: string }
  );

export interface SignedTransfer {
  /** Hex (`0x…`) for EVM, base64 for Solana: the bytes to broadcast. */
  signed: string;
  /** Transaction hash (EVM) or signature (Solana). */
  hash: string;
  /** The recipient as the transaction pays it: lowercase EVM address, or the Solana owner. */
  recipient: string;
  /** Token contract or mint; null for the chain's coin. */
  token: string | null;
  amount: string;
}

export interface TransferDeps {
  signingKeys(ref: WalletRef): Promise<SigningKeys>;
  signingContext(ref: WalletRef, family: SigningFamily): Promise<SigningContext>;
}

const HEX = /^0x(?:[0-9a-f]{2})+$/iu;

function checkWallet(context: SigningContext): void {
  if (context.wallet === 'unavailable') throw new WalletNotFoundError('no active managed wallet here');
  if (context.wallet === 'paused') throw new WalletPausedError('this wallet is paused');
}

/** Where this wallet may send: the usable book entries and the other managed wallets of the workspace. */
export async function allowedDestinations(
  deps: Pick<TransferDeps, 'signingKeys'>,
  { tenantId }: WalletRef,
  family: SigningFamily,
  context: SigningContext,
): Promise<Set<string>> {
  const allowed = new Set(context.book);
  for (const walletId of context.otherWallets) {
    const keys = await deps.signingKeys({ tenantId, walletId });
    const address = family === 'eip155' ? keys.evm?.address.toLowerCase() : keys.solana?.address;
    if (address) allowed.add(address);
  }
  return allowed;
}

/** An unsigned transfer and who it must pay. */
interface ClaimedTransfer {
  transaction: string;
  destination: string;
}

/** A transfer read and checked against its claimed destination, ready to be signed. */
export interface PreparedTransfer {
  recipient: string;
  token: string | null;
  amount: bigint;
  /** The most it can cost in fees, in the network's own coin. */
  maxFee: bigint;
  /** EVM: of the transactions with the same nonce the chain takes one. Undefined on Solana, which has none. */
  nonce: bigint | undefined;
  sign(): { signed: string; hash: string };
}

export function prepareEvmTransfer(
  request: ClaimedTransfer & { chainId: number },
  keys: Pick<SigningKeys, 'evm'>,
): PreparedTransfer {
  const key = keys.evm;
  if (!key) throw new TransactionRefusedError('this wallet has no EVM key');
  if (!HEX.test(request.transaction)) throw new TransactionRefusedError('the transaction is not hex');
  const parsed = parseEvmTransaction(Uint8Array.from(Buffer.from(request.transaction.slice(2), 'hex')));
  const { transfer } = parsed;
  if (transfer.chainId !== BigInt(request.chainId)) {
    throw new TransactionRefusedError('the transaction is for another chain');
  }
  if (transfer.recipient !== request.destination.toLowerCase()) {
    throw new TransactionRefusedError('the transaction does not pay the destination');
  }
  return {
    recipient: transfer.recipient,
    token: transfer.token ?? null,
    amount: transfer.amount,
    maxFee: maxFeeOf(parsed),
    nonce: nonceOf(parsed),
    sign: () => {
      const { signed, hash } = signEvmTransaction(parsed, key.privateKey);
      return { signed: `0x${Buffer.from(signed).toString('hex')}`, hash };
    },
  };
}

/** A message in base64, and the key that would sign it. */
function solanaMessage(transaction: string, { solana: key }: Pick<SigningKeys, 'solana'>) {
  if (!key) throw new TransactionRefusedError('this wallet has no Solana key');
  const message = Uint8Array.from(Buffer.from(transaction, 'base64'));
  return {
    message,
    address: key.address,
    sign: (): { signed: string; hash: string } => {
      const { signed, hash } = signSolanaMessage(message, key.seed);
      return { signed: Buffer.from(signed).toString('base64'), hash };
    },
  };
}

export function prepareSolanaTransfer(request: ClaimedTransfer, keys: Pick<SigningKeys, 'solana'>): PreparedTransfer {
  const { message, address, sign } = solanaMessage(request.transaction, keys);
  const transfer = parseSolanaMessage(message, address);
  // A token goes to the destination's associated account, the one any wallet app reads.
  const pays =
    transfer.kind === 'sol'
      ? transfer.recipient === request.destination
      : transfer.account === associatedTokenAccount(request.destination, transfer.mint, transfer.program) &&
        (transfer.created === undefined || transfer.created.owner === request.destination);
  if (!pays) throw new TransactionRefusedError('the transaction does not pay the destination');
  return {
    recipient: request.destination,
    token: transfer.kind === 'token' ? transfer.mint : null,
    amount: transfer.amount,
    maxFee: solanaFeeOf(message),
    nonce: undefined,
    sign,
  };
}

/** SOL that leaves together with the rent of the empty token accounts closed by the same message. */
export function prepareSolanaEmptying(
  request: ClaimedTransfer,
  keys: Pick<SigningKeys, 'solana'>,
): PreparedTransfer & { /** How many accounts it closes. */ closed: number } {
  const { message, address, sign } = solanaMessage(request.transaction, keys);
  const { recipient, amount, closed } = parseSolanaEmptying(message, address);
  if (recipient !== request.destination)
    throw new TransactionRefusedError('the transaction does not pay the destination');
  return { recipient, token: null, amount, closed, maxFee: solanaFeeOf(message), nonce: undefined, sign };
}

/** The opening of a token account of somebody else, paid by this wallet. */
export function prepareSolanaAccountOpening(
  transaction: string,
  keys: Pick<SigningKeys, 'solana'>,
): { owner: string; mint: string; maxFee: bigint; sign(): { signed: string; hash: string } } {
  const { message, address, sign } = solanaMessage(transaction, keys);
  return { ...parseSolanaAccountOpening(message, address), maxFee: solanaFeeOf(message), sign };
}

/**
 * Signs a transfer (Agents 2) only when the wallet is active and not paused, the transaction is one
 * plain transfer that pays the claimed destination, and that destination is another managed wallet
 * of the workspace or a usable entry of its address book. Nothing is signed before every check passed.
 */
export async function signTransfer(deps: TransferDeps, request: TransferRequest): Promise<SignedTransfer> {
  const ref = { tenantId: request.tenantId, walletId: request.walletId };
  const context = await deps.signingContext(ref, request.family);
  checkWallet(context);
  const keys = await deps.signingKeys(ref);
  const prepared =
    request.family === 'eip155' ? prepareEvmTransfer(request, keys) : prepareSolanaTransfer(request, keys);
  const allowed = await allowedDestinations(deps, ref, request.family, context);
  if (!allowed.has(prepared.recipient)) {
    throw new DestinationNotAllowedError('the destination is not in the address book of this workspace');
  }
  return {
    ...prepared.sign(),
    recipient: prepared.recipient,
    token: prepared.token,
    amount: prepared.amount.toString(),
  };
}

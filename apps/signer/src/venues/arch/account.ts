import { ActionRefusedError, DestinationNotAllowedError } from '../../errors.ts';
import type { SigningKeys } from '../../keys/index.ts';
import { allowedDestinations } from '../../signing/transfer.ts';
import type { SigningFamily, VenueRef, WalletRef } from '../../vault/key-store.ts';
import type { VenueContext } from '../context.ts';
import { ARCH, ARCH_BRIDGE, MIN_BRIDGE_WITHDRAWAL, routeFamily } from './network.ts';
import { archKey } from './signer.ts';
import { signText } from './signing.ts';
import { archTransaction, transactionText, type ArchTransaction, type ArchTransactionTerms } from './transactions.ts';

/** The bridge's sign-in as it asked for it: its random number, and when, in seconds. */
export interface ArchAccessRequest extends WalletRef {
  nonce: string;
  issuedAt: number;
}

/** A transaction of the wallet on Arch's chain; amounts and counters as whole numbers in text. */
export type ArchTransactionRequest = WalletRef & { blockhash: string } & (
    | { kind: 'open-ausd-account' }
    | { kind: 'from-trading'; amount: string; sequence: string; operator: string }
    | {
        kind: 'bridge-out';
        amount: string;
        routeId: number;
        /** Null: the wallet itself, at its address on that network. */
        destination: string | null;
        nonce: string;
      }
  );

export interface SignedArchTransaction {
  transaction: ArchTransaction;
  /** Who gets the money on the other network; null for a step inside Arch. */
  recipient: string | null;
}

/** The money side of a wallet on Arch (ADR 0060): entering the bridge, and coming back. */
export interface ArchAccountSigner {
  /** The bridge's sign-in text, written here and signed by the wallet: it opens its deposit addresses. */
  access(request: ArchAccessRequest): Promise<{ address: string; signature: string }>;
  transaction(request: ArchTransactionRequest): Promise<SignedArchTransaction>;
}

/** The bridge gives five minutes to answer. */
const ACCESS_LIFE_S = 300;

/** Exactly what the bridge's own server asks a wallet to sign (read on 2026-12-27). */
export const accessText = (address: string, nonce: string, issuedAt: number): string =>
  [
    'aUSD Bridge Authentication',
    'Version: 1',
    'Audience: ausd-user-api',
    'Network: mainnet',
    `Program ID: ${ARCH_BRIDGE}`,
    `Arch Public Key: ${address}`,
    `Nonce: ${nonce}`,
    `Issued At: ${String(issuedAt)}`,
    `Expires At: ${String(issuedAt + ACCESS_LIFE_S)}`,
  ].join('\n');

const positive = (text: string): bigint => {
  const value = BigInt(text);
  if (value <= 0n) throw new ActionRefusedError('the amount is not positive');
  return value;
};

function ownAddress(keys: SigningKeys, family: SigningFamily): string {
  const address = family === 'eip155' ? keys.evm?.address.toLowerCase() : keys.solana?.address;
  if (!address) throw new ActionRefusedError('this wallet has no address on that network');
  return address;
}

export function createArchAccountSigner(context: VenueContext): ArchAccountSigner {
  const at = ({ tenantId, walletId }: WalletRef): VenueRef => {
    if (context.settings.network !== 'mainnet') throw new ActionRefusedError('Arch is served on its mainnet only');
    return { tenantId, walletId, venue: ARCH, network: 'mainnet' };
  };

  /**
   * Where a withdrawal goes: the wallet's own address, always; any other only as *Send* does, to a usable
   * entry of the address book or to another managed wallet, and never while paused.
   */
  const payee = async (
    ref: VenueRef,
    keys: SigningKeys,
    family: SigningFamily,
    asked: string | null,
  ): Promise<string> => {
    const own = ownAddress(keys, family);
    const destination = family === 'eip155' ? asked?.toLowerCase() : asked;
    if (destination === undefined || destination === null || destination === own) return own;
    await context.refusePaused(ref);
    const book = await context.store.signingContext(ref, family);
    if (!(await allowedDestinations(context, ref, family, book)).has(destination)) {
      throw new DestinationNotAllowedError('the destination is not in the address book of this workspace');
    }
    return destination;
  };

  const termsOf = async (
    ref: VenueRef,
    keys: SigningKeys,
    request: ArchTransactionRequest,
  ): Promise<ArchTransactionTerms> => {
    switch (request.kind) {
      case 'open-ausd-account':
        return { kind: request.kind };
      case 'from-trading': {
        const { operator } = request;
        const [amount, sequence] = [positive(request.amount), BigInt(request.sequence)];
        return { kind: request.kind, amount, sequence, operator };
      }
      case 'bridge-out': {
        const { routeId } = request;
        const family = routeFamily(routeId);
        if (!family) throw new ActionRefusedError('not a route of the bridge for USDC');
        const amount = positive(request.amount);
        if (amount < MIN_BRIDGE_WITHDRAWAL) throw new ActionRefusedError('the bridge pays out from 10 USDC');
        const destination = await payee(ref, keys, family, request.destination);
        return { kind: request.kind, amount, routeId, family, destination, nonce: BigInt(request.nonce) };
      }
    }
  };

  return {
    async access(request) {
      const ref = at(request);
      const now = context.now();
      if (Math.abs(now.getTime() / 1000 - request.issuedAt) > ACCESS_LIFE_S) {
        throw new ActionRefusedError('the sign-in of the bridge is not of now');
      }
      await context.paused(ref);
      const main = archKey(await context.signingKeys(ref));
      await context.record(ref, 'venue-deposit', now);
      const text = accessText(main.address, request.nonce, request.issuedAt);
      return { address: main.address, signature: signText(main.privateKey, text) };
    },

    // Allowed while paused as long as the money only comes back to the wallet.
    transaction: async (request) => {
      const ref = at(request);
      return context.inTurn(ref, async () => {
        await context.paused(ref);
        const keys = await context.signingKeys(ref);
        const main = archKey(keys);
        const terms = await termsOf(ref, keys, request);
        const transaction = archTransaction(main.address, terms, request.blockhash);
        await context.record(ref, 'venue-withdraw', context.now());
        transaction.signatures = [signText(main.privateKey, transactionText(transaction))];
        return { transaction, recipient: terms.kind === 'bridge-out' ? terms.destination : null };
      });
    },
  };
}

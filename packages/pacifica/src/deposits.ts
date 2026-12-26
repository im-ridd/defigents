import {
  PACIFICA,
  PACIFICA_DEPOSITS,
  parseAssetId,
  VenueRefusedError,
  type ChainId,
  type SwapCall,
  type VenueCalls,
  type VenueMoveRequest,
  type VenueNetwork,
} from '@defigents/core';
import {
  ASSOCIATED_TOKEN_PROGRAM,
  associatedTokenAccount,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAMS,
  type AccountMeta,
} from '@defigents/solana';

/**
 * The accounts of Pacifica's deposit besides the wallet's own (its Python SDK, compared with
 * deposits on the chain on 2026-12-25); the program and the USDC are in `PACIFICA_DEPOSITS`.
 */
const CENTRAL_STATE = '9Gdmhq4Gv1LnNMp7aiS1HSVd7pNnXNMsbuXALCQRmGjY';
const VAULT = '72R843XwZxqWhsJceARQQTTbYtWy6Zw9et2YV4FpRHTa';
/** The program's own address for its event log: the seed `__event_authority`. */
const EVENT_AUTHORITY = '2cPFdP7ADcdQE2rG9BqASYAVosZv3PX5yCyTdYCfGq8V';
/** The first 8 bytes of sha256("global:deposit"). */
const DEPOSIT_INSTRUCTION = 'f223c68952e1f2b6';

const read = (address: string): AccountMeta => ({ address, signer: false, writable: false });
const write = (address: string): AccountMeta => ({ address, signer: false, writable: true });

/** Deposits to Pacifica (Agents 8-3): the call to its program, for the chain's adapter to prepare. */
export class PacificaDeposits implements VenueCalls {
  readonly venue: ChainId = PACIFICA;
  readonly network: VenueNetwork = 'mainnet';

  async call(account: string, move: VenueMoveRequest): Promise<SwapCall> {
    if (move.kind !== 'deposit') {
      throw new VenueRefusedError('unsupported', 'On Pacifica this is an action the wallet signs');
    }
    return Promise.resolve(depositCall(account, move.amount));
  }
}

function depositCall(account: string, amount: bigint): SwapCall {
  const route = PACIFICA_DEPOSITS.mainnet;
  if (!route || amount < route.minimum)
    throw new VenueRefusedError('unsupported', 'the deposit is under the minimum of the exchange');
  const usdc = parseAssetId(route.asset).assetReference;
  const [tokenProgram] = TOKEN_PROGRAMS;
  const source = associatedTokenAccount(account, usdc, tokenProgram);
  const data = Buffer.alloc(16);
  data.write(DEPOSIT_INSTRUCTION, 'hex');
  data.writeBigUInt64LE(amount, 8);
  return {
    family: 'solana',
    instructions: [
      {
        program: route.bridge,
        accounts: [
          { address: account, signer: true, writable: true },
          write(source),
          write(CENTRAL_STATE),
          write(VAULT),
          read(tokenProgram),
          read(ASSOCIATED_TOKEN_PROGRAM),
          read(usdc),
          read(SYSTEM_PROGRAM),
          read(EVENT_AUTHORITY),
          read(route.bridge),
        ],
        data: data.toString('base64'),
      },
    ],
    lookupTables: [],
    staticAccounts: [],
  };
}

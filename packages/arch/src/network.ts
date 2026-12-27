import { createHash } from 'node:crypto';

/** Arch's mainnet (ADR 0060): its services, its programs and the addresses derived from them. */

export const ARCH_API_URL = 'https://perps.arch.network/v2';
export const ARCH_WS_URL = 'wss://perps.arch.network/v2/ws';
export const ARCH_RPC_URL = 'https://rpc.mainnet.arch.network';
export const ARCH_BRIDGE_URL = 'https://app.arch.network/api/ausd-bridge';
export const ARCH_FAUCET_URL = 'https://app.arch.network/api/faucet/v1';
export const ARCH_EXPLORER_URL = 'https://explorer.arch.network/api/v1/mainnet';

const PERPS_PROGRAM = 'e1779558aed6d7b386f2eec68d985042a058c8cbd7660081ed98f34d2c00e266';
const EXCHANGE = '990e99f14585dd86e77370d39821a3eb66aaa9a296d8be75cfe873210c231be9';
export const BRIDGE_PROGRAM = 'd14535a471647c7246c9ff0d79097ebef3f914b9dce2bf6cee428893b2b5c98b';
export const TOKEN_PROGRAM = '06ddf6e1b9ea84412c10b8df021c100fc8871907c309c33535de209c341763bf';
const TOKEN_ACCOUNT_PROGRAM = '8c97231184927b77b5f180118fcc683414b77c521e5a77081cf71d5f606a5384';
export const AUSD = 'b8586267326264db356ca4c92b61dee74b4510cb95488897191d18520b3b18a4';

type Seed = string | Buffer;

export const fromHex = (text: string): Buffer => Buffer.from(text, 'hex');

/** The chain takes the first bump, 255, whatever the hash. */
function programAddress(program: string, ...seeds: readonly Seed[]): string {
  const hash = createHash('sha256');
  for (const seed of seeds) hash.update(seed);
  return hash.update(Buffer.of(255)).update(fromHex(program)).digest('hex');
}

/** The wallet's account on the exchange: an address of the chain. */
export const tradingAccountOf = (owner: string): string =>
  programAddress(PERPS_PROGRAM, 'account', fromHex(EXCHANGE), fromHex(owner));

/** The wallet's own aUSD, outside the exchange. */
export const ausdAccountOf = (owner: string): string =>
  programAddress(TOKEN_ACCOUNT_PROGRAM, fromHex(owner), fromHex(TOKEN_PROGRAM), fromHex(AUSD));

/** Where the bridge keeps a withdrawal of the wallet. */
export function withdrawalOf(owner: string, nonce: bigint): string {
  const number = Buffer.alloc(8);
  number.writeBigUInt64LE(nonce);
  return programAddress(BRIDGE_PROGRAM, 'withdrawal', fromHex(owner), number);
}

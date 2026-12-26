import { createHash } from 'node:crypto';
import { ed25519 } from '@noble/curves/ed25519';
import { base58 } from '@scure/base';

/** How Solana programs find and mark their accounts. */

export const sha256 = (...parts: Uint8Array[]): Uint8Array => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return new Uint8Array(hash.digest());
};

function onCurve(bytes: Uint8Array): boolean {
  try {
    ed25519.ExtendedPoint.fromHex(bytes);
    return true;
  } catch {
    return false;
  }
}

/** A program derived address, and the bump that makes it: some programs want to be told that too. */
export interface DerivedAddress {
  readonly address: string;
  readonly bump: number;
}

/** Solana's `findProgramAddress`: the first bump, from 255, that is off the curve. */
export function derivedAddress(seeds: readonly Uint8Array[], program: string): DerivedAddress {
  const programBytes = base58.decode(program);
  const marker = new TextEncoder().encode('ProgramDerivedAddress');
  for (let bump = 255; bump >= 0; bump--) {
    const candidate = sha256(...seeds, Uint8Array.of(bump), programBytes, marker);
    if (!onCurve(candidate)) return { address: base58.encode(candidate), bump };
  }
  throw new Error('no program address found');
}

export const programAddress = (seeds: readonly Uint8Array[], program: string): string =>
  derivedAddress(seeds, program).address;

/** The first bytes of every account of a type, in the programs written with Anchor. */
export const accountDiscriminator = (type: string): Uint8Array =>
  sha256(new TextEncoder().encode(`account:${type}`)).subarray(0, 8);

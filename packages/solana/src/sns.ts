import { createHash } from 'node:crypto';
import type { NameResolver } from '@defigents/core';
import { jsonRpc, ProviderError, type HttpClient } from '@defigents/providers';
import { ed25519 } from '@noble/curves/ed25519';
import { base58, base64 } from '@scure/base';
import { z } from 'zod';

/** Solana Name Service program and the account of the `.sol` top-level domain. */
export const SNS_PROGRAM = 'namesLPneVptA9Z5rqUDD9tMTWEJwofgaYwp8cawRkX';
export const SOL_TLD = '58PwtjSDuFHuUkYjH9BYnnQKHfwo9reZhC2zMJv9JPkx';
const HASH_PREFIX = 'SPL Name Service';
/** Name account data: parent (32 bytes), owner (32), class (32), then the user data. */
const OWNER_OFFSET = 32;
const KEY_BYTES = 32;

const AccountInfoSchema = z.object({
  value: z.object({ data: z.tuple([z.string(), z.literal('base64')]) }).nullable(),
});

const sha256 = (...parts: Uint8Array[]): Uint8Array => {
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

/** Program derived address (Solana's `findProgramAddress`): the first bump, from 255, that is off the curve. */
export function programAddress(seeds: readonly Uint8Array[], program: string): string {
  const programBytes = base58.decode(program);
  const marker = new TextEncoder().encode('ProgramDerivedAddress');
  for (let bump = 255; bump >= 0; bump--) {
    const candidate = sha256(...seeds, Uint8Array.of(bump), programBytes, marker);
    if (!onCurve(candidate)) return base58.encode(candidate);
  }
  throw new Error('no program address found');
}

/** Account that holds a `.sol` domain (one level: `bonfida.sol`, not `sub.bonfida.sol`). */
export function snsDomainAccount(domain: string): string {
  const hashed = sha256(new TextEncoder().encode(HASH_PREFIX + domain));
  return programAddress([hashed, new Uint8Array(KEY_BYTES), base58.decode(SOL_TLD)], SNS_PROGRAM);
}

const LABEL = /^[a-z0-9-]+$/;

export interface SnsResolverOptions {
  readonly id: string;
  readonly http: HttpClient;
  readonly url: string;
}

/**
 * `.sol` names to their owner, read on-chain from the name account (ADR 0016). Subdomains and
 * domains wrapped as NFTs are not followed (the owner would be the wrapper).
 */
export class SnsResolver implements NameResolver {
  readonly id: string;
  readonly namespace = 'solana';
  readonly #options: SnsResolverOptions;

  constructor(options: SnsResolverOptions) {
    this.id = options.id;
    this.#options = options;
  }

  supportsName(name: string): boolean {
    const domain = name.trim().toLowerCase();
    return domain.endsWith('.sol') && LABEL.test(domain.slice(0, -'.sol'.length));
  }

  async resolve(name: string): Promise<string | undefined> {
    if (!this.supportsName(name)) return undefined;
    const domain = name.trim().toLowerCase().slice(0, -'.sol'.length);
    const { http, url } = this.#options;
    const raw = await jsonRpc(http, url, 'getAccountInfo', [
      snsDomainAccount(domain),
      { encoding: 'base64', commitment: 'confirmed' },
    ]);
    const parsed = AccountInfoSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(http.service, 'invalid-response', 'SNS account not readable');
    if (parsed.data.value === null) return undefined;
    const data = base64.decode(parsed.data.value.data[0]);
    if (data.length < OWNER_OFFSET + KEY_BYTES) {
      throw new ProviderError(http.service, 'invalid-response', 'SNS account too short');
    }
    return base58.encode(data.slice(OWNER_OFFSET, OWNER_OFFSET + KEY_BYTES));
  }
}

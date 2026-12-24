import type { NameResolver } from '@defigents/core';
import { jsonRpc, ProviderError, type HttpClient } from '@defigents/providers';
import { base58, base64 } from '@scure/base';
import { z } from 'zod';
import { programAddress, sha256 } from './program.ts';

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

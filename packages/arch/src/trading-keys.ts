import { VenueRefusedError, type SignedAccountAction, type VenueKeyBook } from '@defigents/core';
import { z } from 'zod';
import type { ArchExchange } from './exchange.ts';

const KeyChange = z.object({ type: z.enum(['approve-key', 'revoke-key']), body: z.record(z.string(), z.unknown()) });

/** The keys that may trade for an account, those expired too, and the number of its last change of them. */
export async function keyBookOf(exchange: ArchExchange, account: string): Promise<VenueKeyBook> {
  const { keys, nonce } = await exchange.keys(account);
  return {
    nonce: Number(nonce),
    keys: keys.map((k) => ({ address: k.public_key, validUntil: new Date(Number(k.valid_until_ms)) })),
  };
}

/** The approval of a trading key, or its revocation, as the wallet signed it. */
export async function changeKeys(exchange: ArchExchange, { action, signature }: SignedAccountAction): Promise<void> {
  const change = KeyChange.safeParse(action);
  if (!change.success) throw new VenueRefusedError('unsupported', 'This action is not sent to Arch');
  const { type, body } = change.data;
  await exchange.changeKey(type === 'approve-key' ? 'approve' : 'revoke', { ...body, signature });
}

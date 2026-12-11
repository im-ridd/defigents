import type { KdfParams } from '../src/keys/index.ts';

/** The lightest Argon2id parameters the bounds accept: fast tests, same code path as production. */
export const LIGHT_KDF: KdfParams = { algorithm: 'argon2id', memoryKiB: 19_456, passes: 2, parallelism: 1 };
export const PASSPHRASE = 'correct horse battery staple';
export const TENANT_A = '11111111-1111-4111-8111-111111111111';
export const TENANT_B = '33333333-3333-4333-8333-333333333333';
export const WALLET_1 = '22222222-2222-4222-8222-222222222222';
export const WALLET_2 = '44444444-4444-4444-8444-444444444444';
/** Public BIP-39 test phrase. */
export const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

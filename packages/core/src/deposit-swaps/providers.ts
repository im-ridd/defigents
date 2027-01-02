import { isOwnSwapChain, OWN_SWAP_SOLANA } from './own-swap.ts';

/**
 * Who the platform chooses from for a swap (ADR 0063): the services that make the deposit address themselves,
 * and the routes signed from an address of ours. A new one is added here and gets its adapter in the worker.
 */

const SERVICES = ['near-intents', 'relay', 'chainflip', 'thorchain'] as const;
const SIGNED_ROUTES = ['kyberswap', 'velora', 'jupiter', 'across', 'mayan'] as const;

export const SWAP_PROVIDERS: readonly string[] = [...SERVICES, ...SIGNED_ROUTES];

/** Tried with real money by the operator alone, and without our fee, before every account has them (ADR 0068). */
const ON_TRIAL: readonly string[] = ['thorchain'];
export const isOnTrial = (provider: string): boolean => ON_TRIAL.includes(provider);

/** What stays with us of a swap through `provider`, in basis points, out of the `keepBps` of every swap. */
export const keepOn = (provider: string, keepBps: number): number => (isOnTrial(provider) ? 0 : keepBps);

/** Whether the deposit would reach an address of ours, and we would sign the swap. */
export const isSignedRoute = (provider: string): boolean => (SIGNED_ROUTES as readonly string[]).includes(provider);

/** Who swaps on a network where an address of ours can take the deposit; nobody on the others. */
export function signedRoutesOn(chain: string): readonly string[] {
  if (!isOwnSwapChain(chain)) return [];
  return chain === OWN_SWAP_SOLANA ? ['jupiter'] : ['kyberswap', 'velora'];
}

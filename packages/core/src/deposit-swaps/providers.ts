/**
 * Who the platform chooses from for a swap (ADR 0063): the services that make the deposit address themselves,
 * and the routes signed from an address of ours. A new one is added here and gets its adapter in the worker.
 */

const SERVICES = ['near-intents', 'relay', 'chainflip'] as const;
const SIGNED_ROUTES = ['kyberswap', 'velora', 'jupiter', 'across', 'mayan'] as const;

export const SWAP_PROVIDERS: readonly string[] = [...SERVICES, ...SIGNED_ROUTES];

/** Whether the deposit would reach an address of ours, and we would sign the swap. */
export const isSignedRoute = (provider: string): boolean => (SIGNED_ROUTES as readonly string[]).includes(provider);

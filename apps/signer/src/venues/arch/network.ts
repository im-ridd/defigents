import type { SigningFamily } from '../../vault/key-store.ts';

/** Arch as the signer knows it (ADR 0060): constants, never from a request. */

export const ARCH = 'venue:arch';

/** The perps program and the exchange it runs (`GET /v2/info` answers the same). */
export const ARCH_PROGRAM = 'e1779558aed6d7b386f2eec68d985042a058c8cbd7660081ed98f34d2c00e266';
export const ARCH_EXCHANGE = '990e99f14585dd86e77370d39821a3eb66aaa9a296d8be75cfe873210c231be9';
/** aUSD, the collateral: 6 decimals. */
export const AUSD = 'b8586267326264db356ca4c92b61dee74b4510cb95488897191d18520b3b18a4';
export const AUSD_DECIMALS = 6;
/** The bridge that takes USDC in and pays it out on other networks. */
export const ARCH_BRIDGE = 'd14535a471647c7246c9ff0d79097ebef3f914b9dce2bf6cee428893b2b5c98b';

export const TOKEN_PROGRAM = '06ddf6e1b9ea84412c10b8df021c100fc8871907c309c33535de209c341763bf';
export const TOKEN_ACCOUNT_PROGRAM = '8c97231184927b77b5f180118fcc683414b77c521e5a77081cf71d5f606a5384';
export const SYSTEM_PROGRAM = '00'.repeat(32);

/** The bridge's routes for USDC and the kind of address each pays (read from the bridge on 2026-12-27). */
const USDC_ROUTES: ReadonlyMap<number, SigningFamily> = new Map([
  [1, 'eip155'], // Ethereum
  [2, 'eip155'], // Base
  [19, 'solana'],
  [20, 'eip155'], // Arbitrum
  [23, 'eip155'], // HyperEVM
]);

/** Which of the wallet's addresses a route pays; undefined for a route that is not USDC's. */
export const routeFamily = (routeId: number): SigningFamily | undefined => USDC_ROUTES.get(routeId);

/** The bridge pays out nothing under 10 USDC. */
export const MIN_BRIDGE_WITHDRAWAL = 10_000_000n;

/** A trading key lives at most 30 days; an hour less, for a clock that runs ahead of the exchange's. */
export const KEY_LIFE_MS = 30 * 86_400_000 - 3_600_000;
/** The exchange takes an approval for ten minutes at most. */
export const APPROVAL_WINDOW_MS = 5 * 60_000;

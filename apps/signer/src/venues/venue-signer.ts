import { ActionRefusedError } from '../errors.ts';
import type { VenueRef } from '../vault/key-store.ts';
import { ARCH } from './arch/network.ts';
import { createArchSigner } from './arch/signer.ts';
import { createVenueContext } from './context.ts';
import { HYPERLIQUID } from './hyperliquid/network.ts';
import { createHyperliquidSigner } from './hyperliquid/signer.ts';
import { IMPERIAL } from './imperial/network.ts';
import { createImperialSigner } from './imperial/signer.ts';
import { PACIFICA } from './pacifica/network.ts';
import { createPacificaSigner } from './pacifica/signer.ts';
import type { VenueDeps, VenueRequest, VenueScheme, VenueSigner } from './types.ts';

/**
 * Signing on venues (ADR 0042, 0050, 0057, 0060): Hyperliquid, Pacifica, Imperial, Arch. The signer receives the action as
 * data, checks it against the purpose, the pause, the mandate and the platform's caps, writes it
 * again, picks the nonce, records the signature and only then signs. It never reaches the venue.
 */
export function createVenueSigner(deps: VenueDeps): VenueSigner {
  const { store, settings } = deps;
  const context = createVenueContext(deps);
  const schemes: ReadonlyMap<string, VenueScheme> = new Map([
    [HYPERLIQUID, createHyperliquidSigner(context)],
    [PACIFICA, createPacificaSigner(context)],
    [IMPERIAL, createImperialSigner(context)],
    [ARCH, createArchSigner(context)],
  ]);

  const at = (request: VenueRequest): { ref: VenueRef; scheme: VenueScheme } => {
    const scheme = schemes.get(request.venue);
    if (!scheme) throw new ActionRefusedError('this venue is not supported');
    if (request.network !== settings.network) {
      throw new ActionRefusedError(`this signer signs only for the ${settings.network} of the venue`);
    }
    const { tenantId, walletId, venue, network } = request;
    return { ref: { tenantId, walletId, venue, network }, scheme };
  };

  // Every method is async, so a refusal is always a rejected promise.
  return {
    async order(request) {
      const { ref, scheme } = at(request);
      return scheme.order(ref, request);
    },
    async cancel(request) {
      const { ref, scheme } = at(request);
      return scheme.cancel(ref, request);
    },
    async approveAgent(request) {
      const { ref, scheme } = at(request);
      return scheme.approveAgent(ref, request.keys);
    },
    async renewAgent(request) {
      const { ref, scheme } = at(request);
      if (!scheme.renewAgent) throw new ActionRefusedError('trading keys are not renewed on this venue');
      return scheme.renewAgent(ref, request.nonce);
    },
    async confirmAgent(request) {
      const { ref } = at(request);
      if (!(await store.confirmVenueKey(ref, request.address))) {
        throw new ActionRefusedError('this trading key is not the one waiting for the venue');
      }
    },
    async tradingAddress(request) {
      const stored = await store.readVenueKey(at(request).ref);
      return { address: stored?.address ?? null };
    },
    async withdraw(request) {
      const { ref, scheme } = at(request);
      return scheme.withdraw(ref, request.amount);
    },
    async classTransfer(request) {
      const { ref, scheme } = at(request);
      return scheme.classTransfer(ref, request.amount, request.toPerp);
    },
    async deposit(request) {
      const { ref, scheme } = at(request);
      return scheme.deposit(ref, request.transaction);
    },
    async call(request) {
      const { ref, scheme } = at(request);
      if (!scheme.call) throw new ActionRefusedError('this venue takes signed actions, not transactions');
      return scheme.call(ref, request);
    },
  };
}

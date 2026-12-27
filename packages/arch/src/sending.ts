import { VenueRefusedError, type SignedVenueAction, type SubmitOutcome, type VenueRefusal } from '@defigents/core';
import { ProviderError, type HttpClient, type ProviderFailureKind } from '@defigents/providers';
import { z } from 'zod';
import { reasonOf, Refusal } from './exchange.ts';
import { ARCH_API_URL } from './network.ts';
import { signedId } from './orders.ts';
import { checked } from './read.ts';
import { whole } from './units.ts';

/** Sending what the signer signed for Arch (ADR 0060): the body goes out as signed, with its signature. */

const PATHS: ReadonlyMap<string, string> = new Map([
  ['arch-order', '/orders'],
  ['arch-order-with-exits', '/orders/with-exits'],
  ['arch-cancel', '/orders/cancel'],
]);
const Signed = z.object({ type: z.string(), body: z.record(z.string(), z.unknown()) });
const Placed = z.object({ status: z.enum(['filled', 'resting']), order_id: whole.nullable() });
const Cancelled = z.object({ account: z.unknown() });

/** The number is taken: the order is there already, whatever happened to its answer. */
const TAKEN = 'nonce_used';
/** Nothing to cancel any more: the reconciliation says how it ended. */
const GONE = 'unknown_order';
const REFUSALS: ReadonlyMap<string, VenueRefusal> = new Map([['insufficient_margin', 'insufficient-margin']]);
/** Turned away before it was read, or never sent: nothing to look up. */
const NOT_TAKEN: ReadonlySet<ProviderFailureKind> = new Set(['rate-limited', 'circuit-open', 'quota-exhausted']);

function refusalOf(service: string, refused: z.infer<typeof Refusal>): Error {
  if (refused.error === TAKEN) return new ProviderError(service, 'transient', 'the order was taken already');
  return new VenueRefusedError(REFUSALS.get(refused.error) ?? 'rejected', reasonOf(refused));
}

/** The ids the orders of a signed action are known by from now on: its number, and which exit each is. */
export function sentIdsOf({ action, nonce }: SignedVenueAction): readonly string[] {
  const { type, body } = Signed.parse(action);
  if (type !== 'arch-order-with-exits') return [signedId(nonce)];
  // The take profit goes before the stop (`orderActionsOf`).
  return [
    signedId(nonce),
    ...(body.take_profit === 0 ? [] : [signedId(nonce, 'tp')]),
    ...(body.stop_loss === 0 ? [] : [signedId(nonce, 'sl')]),
  ];
}

export class ArchOrders {
  readonly #http: HttpClient;

  /**
   * Made with `answeredStatuses: ARCH_ANSWERED_STATUSES`, `preciseIntegers` and a gate that tries once: an
   * order whose answer got lost may have been taken, and is looked up instead. So is one answered 503:
   * Arch says so when nothing was taken, but anything between us and Arch may say it too.
   */
  constructor(http: HttpClient) {
    this.#http = http;
  }

  /** A refusal is a `VenueRefusedError`; with any other error nobody knows. */
  async submit(signed: SignedVenueAction): Promise<readonly SubmitOutcome[]> {
    const { type, body } = Signed.parse(signed.action);
    const path = PATHS.get(type);
    if (path === undefined) throw new VenueRefusedError('unsupported', 'This action is not sent to Arch');
    const answer = await this.#post(path, { ...body, signer: signed.signer, signature: signed.signature });
    const refused = Refusal.safeParse(answer);
    if (type === 'arch-cancel') {
      if (refused.success && refused.data.error !== GONE) throw refusalOf(this.#http.service, refused.data);
      if (!refused.success) checked(this.#http, Cancelled, answer, 'answer to a cancel');
      return [{ status: 'done' }];
    }
    if (refused.success) throw refusalOf(this.#http.service, refused.data);
    const { status, order_id: id } = checked(this.#http, Placed, answer, 'answer to an order');
    const [own = '', ...exits] = sentIdsOf(signed);
    return [
      { status: status === 'filled' ? 'filled' : 'open', venueOrderId: id === null ? own : String(id) },
      ...exits.map((): SubmitOutcome => ({ status: 'waiting' })),
    ];
  }

  async #post(path: string, body: Readonly<Record<string, unknown>>): Promise<unknown> {
    try {
      return await this.#http.json({ url: `${ARCH_API_URL}${path}`, method: 'POST', body });
    } catch (error) {
      if (!(error instanceof ProviderError) || !NOT_TAKEN.has(error.kind)) throw error;
      throw new VenueRefusedError('rate-limited', 'Arch takes no orders right now: try again in a minute', {
        cause: error,
      });
    }
  }
}

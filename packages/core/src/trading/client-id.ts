import { InvalidIdentifierError } from '../errors.ts';

/**
 * The venue's client id of an order, from our order id (ADR 0042: the order is written with its id
 * before it is signed). The same order always gets the same client id, so a send that timed out is
 * looked up by it before anything is sent again; and an order on the account whose client id is not
 * one of ours was placed by someone else.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_128 = /^0x[0-9a-f]{32}$/i;

/** Hyperliquid's `cloid`: the 16 bytes of the UUID, as `0x` and 32 hex digits in lower case. */
export function clientIdOf(orderId: string): string {
  if (!UUID.test(orderId)) throw new InvalidIdentifierError(`order id is not a UUID: "${orderId}"`);
  return `0x${orderId.replaceAll('-', '').toLowerCase()}`;
}

/** Our order id back from a 128-bit client id; undefined when the text is not one. */
export function orderIdOf(clientId: string): string | undefined {
  if (!HEX_128.test(clientId)) return undefined;
  const hex = clientId.slice(2).toLowerCase();
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

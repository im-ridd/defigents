import { VenueRefusedError, type VenueNetwork } from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { PACIFICA_API_URLS } from './api.ts';

/**
 * Posting what the signer signed to Pacifica (Agents 8-3, ADR 0050). This adapter never signs: the
 * operation type is part of the signed text and decides the path; the data goes out as signed.
 */

/** Pacifica explains a refusal in the body of these: the HTTP client must hand it over. */
export const PACIFICA_REFUSAL_STATUSES = [400, 403, 404, 409, 422] as const;

export interface SignedPacificaAction {
  /** The wallet that owns the account. */
  readonly account: string;
  readonly type: string;
  readonly data: Readonly<Record<string, unknown>>;
  /** Milliseconds, as signed. */
  readonly timestamp: number;
  readonly expiryWindow: number;
  /** Base58. */
  readonly signature: string;
}

/** Where each operation is posted. Orders are not here yet (Agents 8-4). */
const PATHS: ReadonlyMap<string, string> = new Map([
  ['bind_agent_wallet', '/agent/bind'],
  ['revoke_agent_wallet', '/agent/revoke'],
  ['add_agent_whitelisted_ip', '/agent/ip_whitelist/add'],
  ['set_agent_ip_whitelist_enabled', '/agent/ip_whitelist/toggle'],
  ['list_agent_ip_whitelist', '/agent/ip_whitelist/list'],
  ['withdraw', '/account/withdraw'],
]);

const Accepted = z.object({ success: z.literal(true), data: z.unknown() });
const Refused = z.object({ success: z.literal(false), error: z.string().min(1) });

/** Some refusals quote the address the request came from: it is the server's, never shown to a user. */
const ADDRESSES = /\b\d{1,3}(?:\.\d{1,3}){3}\b|\b[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}\b/giu;
const reasonOf = (error: string): string => error.replace(ADDRESSES, 'this address').slice(0, 300);

export interface PacificaExchangeOptions {
  /**
   * Made with `answeredStatuses: PACIFICA_REFUSAL_STATUSES` and a gate that tries once: an action
   * whose answer got lost may have been taken, and is never sent again.
   */
  readonly http: HttpClient;
  readonly network: VenueNetwork;
}

export class PacificaExchange {
  readonly #http: HttpClient;
  readonly #url: string;

  constructor(options: PacificaExchangeOptions) {
    this.#http = options.http;
    this.#url = PACIFICA_API_URLS[options.network];
  }

  get service(): string {
    return this.#http.service;
  }

  /**
   * The venue's data for an accepted action. A refusal is a `VenueRefusedError`; anything else that
   * throws leaves the outcome unknown.
   */
  async submit(signed: SignedPacificaAction): Promise<unknown> {
    const path = PATHS.get(signed.type);
    if (path === undefined) throw new VenueRefusedError('unsupported', 'This action is not sent to Pacifica');
    const body = {
      ...signed.data,
      account: signed.account,
      signature: signed.signature,
      timestamp: signed.timestamp,
      expiry_window: signed.expiryWindow,
    };
    const raw = await this.#http.json({ url: `${this.#url}${path}`, method: 'POST', body });
    const accepted = Accepted.safeParse(raw);
    if (accepted.success) return accepted.data.data;
    const refused = Refused.safeParse(raw);
    if (refused.success) throw new VenueRefusedError('rejected', reasonOf(refused.data.error));
    throw new ProviderError(this.#http.service, 'invalid-response', 'invalid answer to a signed action');
  }
}

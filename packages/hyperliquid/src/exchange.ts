import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { HYPERLIQUID_API_URLS, type HyperliquidNetwork } from './api.ts';

/**
 * Sending actions the signer signed to Hyperliquid's `/exchange` (Agents 3, ADR 0042). This adapter
 * never signs: it posts the action, its nonce and its signature as the signer returned them.
 * Sending the same signed action twice is harmless: the venue refuses a nonce it has seen.
 */

export interface SignedExchangeAction {
  readonly action: unknown;
  readonly nonce: number;
  readonly signature: { readonly r: string; readonly s: string; readonly v: number };
  readonly expiresAfter: number | null;
}

/** The venue's answer: accepted (with its response) or refused as a whole, with its reason. */
export type ExchangeAnswer =
  { readonly status: 'ok'; readonly response: unknown } | { readonly status: 'err'; readonly message: string };

const answerSchema = z.union([
  z.object({ status: z.literal('ok'), response: z.unknown() }),
  z.object({ status: z.literal('err'), response: z.unknown() }),
]);

/** A refusal's reason, as the venue writes it, cut short: it goes to the user and the Log. */
function reasonOf(response: unknown): string {
  const text = typeof response === 'string' ? response : JSON.stringify(response);
  return (text || 'refused by the venue').slice(0, 300);
}

export class HyperliquidExchange {
  readonly #http: HttpClient;
  readonly #url: string;

  constructor(options: { readonly http: HttpClient; readonly network: HyperliquidNetwork }) {
    this.#http = options.http;
    this.#url = `${HYPERLIQUID_API_URLS[options.network]}/exchange`;
  }

  get service(): string {
    return this.#http.service;
  }

  /** An outage or a timeout throws: then the outcome is unknown and the caller looks it up. */
  async submit(signed: SignedExchangeAction): Promise<ExchangeAnswer> {
    const body = {
      action: signed.action,
      nonce: signed.nonce,
      signature: signed.signature,
      ...(signed.expiresAfter === null ? {} : { expiresAfter: signed.expiresAfter }),
    };
    const raw = await this.#http.json({ url: this.#url, method: 'POST', body });
    const parsed = answerSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', 'exchange');
    if (parsed.data.status === 'err') return { status: 'err', message: reasonOf(parsed.data.response) };
    // Batched answers (orders, cancels) report each item's error inside an accepted answer.
    return { status: 'ok', response: parsed.data.response };
  }
}

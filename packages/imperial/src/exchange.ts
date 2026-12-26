import { VenueRefusedError } from '@defigents/core';
import {
  ProviderError,
  systemClock,
  type Clock,
  type HttpClient,
  type ProviderFailureKind,
} from '@defigents/providers';
import { z } from 'zod';
import { IMPERIAL_API_URL } from './reader.ts';
import type { OrderBody } from './requests.ts';

/**
 * Sending to Imperial with the sign-in code of a wallet's trading key (ADR 0057). Whoever holds a
 * code sends any order for that wallet, though it moves no money: it stays in this object, in memory
 * only, and is never logged, stored or answered. It is asked for when an order leaves and none is
 * good, thrown away after a quarter of an hour without orders, and never kept past twelve hours.
 */

/** Imperial explains these in the body: the HTTP client must hand it over. A 401 is not one of them. */
export const IMPERIAL_REFUSAL_STATUSES = [400, 404, 413, 422] as const;

const IDLE_MS = 15 * 60_000;
const LONGEST_MS = 12 * 3_600_000;
/** A code about to run out is not used: the order could reach Imperial after it did. */
const MARGIN_MS = 60_000;

/** What the signer signed with an order: the trading key's own sign-in. */
export interface SignIn {
  readonly tradingKey: string;
  /** Milliseconds: good for one sign-in, within five minutes. */
  readonly nonce: number;
  /** Base58. */
  readonly signature: string;
}

interface Session {
  readonly token: string;
  readonly tradingKey: string;
  readonly since: number;
  /** Past it the code is not used. */
  readonly until: number;
  usedAt: number;
}

const Connected = z.object({ code: z.string().min(1) });
const Exchanged = z.object({ jwt: z.string().min(1), expiresAt: z.number().int().positive() });

/** Turned away before it was read, or never sent: nothing was placed. */
const NOT_TAKEN: ReadonlySet<ProviderFailureKind> = new Set(['rate-limited', 'circuit-open', 'quota-exhausted']);

const isAuth = (error: unknown): boolean => error instanceof ProviderError && error.kind === 'auth';

/** A send that failed: a refusal where nothing was placed, else the error as it is (nobody knows). */
function sendError(error: unknown): unknown {
  if (error instanceof ProviderError && NOT_TAKEN.has(error.kind)) {
    return new VenueRefusedError('rate-limited', 'Imperial takes no orders right now: try again in a minute', {
      cause: error,
    });
  }
  return error;
}

export interface ImperialExchangeOptions {
  /**
   * Made with `answeredStatuses: IMPERIAL_REFUSAL_STATUSES` and a gate that tries once: an order whose
   * answer got lost may have been placed, and is never sent again.
   */
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

export class ImperialExchange {
  readonly #http: HttpClient;
  readonly #clock: Clock;
  readonly #sessions = new Map<string, Session>();
  /** Sign-ins under way: two orders of a wallet that leave together share one. */
  readonly #signingIn = new Map<string, Promise<Session>>();

  constructor(options: ImperialExchangeOptions) {
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  get service(): string {
    return this.#http.service;
  }

  /**
   * Imperial's answer to a request sent for the wallet. A `VenueRefusedError` when nothing was sent or
   * taken; anything else that throws leaves the outcome unknown.
   */
  async send(wallet: string, path: string, body: OrderBody, signIn: SignIn): Promise<unknown> {
    const kept = await this.#kept(wallet, signIn.tradingKey);
    const session = kept ?? (await this.#signIn(wallet, signIn));
    try {
      return await this.#post(path, body, session);
    } catch (error) {
      if (!isAuth(error)) throw sendError(error);
      // The code was no longer good, so the request was not read: with a new one it may leave again.
      this.#sessions.delete(wallet);
      if (kept === undefined) throw this.#refusedSignIn(error);
    }
    try {
      return await this.#post(path, body, await this.#signIn(wallet, signIn));
    } catch (error) {
      throw isAuth(error) ? this.#refusedSignIn(error) : sendError(error);
    }
  }

  /** Gives back the codes nobody used lately: called every minute or so. */
  async revokeIdle(): Promise<void> {
    const now = this.#clock.now();
    await this.#revoke((session) => now - session.usedAt >= IDLE_MS || now >= session.until);
  }

  /** Gives back every code: when the engine stops. */
  async revokeAll(): Promise<void> {
    await this.#revoke(() => true);
  }

  /** How many wallets are signed in now. */
  get signedIn(): number {
    return this.#sessions.size;
  }

  async #revoke(over: (session: Session) => boolean): Promise<void> {
    const ended = [...this.#sessions].filter(([, session]) => over(session));
    for (const [wallet] of ended) this.#sessions.delete(wallet);
    await Promise.all(ended.map(([, session]) => this.#giveBack(session)));
  }

  /** Best effort: a code that cannot be given back is forgotten here, and runs out by itself. */
  async #giveBack(session: Session): Promise<void> {
    try {
      await this.#post('/mobile/revoke', {}, session);
    } catch {
      // Nothing else to do, and nothing of it may reach a log.
    }
  }

  /** The wallet's code, if it is still good and of the same trading key. */
  async #kept(wallet: string, tradingKey: string): Promise<Session | undefined> {
    const session = this.#sessions.get(wallet);
    if (session === undefined) return undefined;
    if (session.tradingKey === tradingKey && this.#clock.now() < session.until) return session;
    this.#sessions.delete(wallet);
    await this.#giveBack(session);
    return undefined;
  }

  #signIn(wallet: string, signIn: SignIn): Promise<Session> {
    const already = this.#signingIn.get(wallet);
    if (already !== undefined) return already;
    const session = this.#newSession(wallet, signIn).finally(() => this.#signingIn.delete(wallet));
    this.#signingIn.set(wallet, session);
    return session;
  }

  async #newSession(wallet: string, { tradingKey, nonce, signature }: SignIn): Promise<Session> {
    const message = `imperial:delegate-connect:${wallet}:${tradingKey}:${String(nonce)}`;
    try {
      const connected = await this.#call('/mobile/connect', { wallet, delegate: tradingKey, message, signature });
      const { code } = this.#read(Connected, connected);
      const { jwt, expiresAt } = this.#read(Exchanged, await this.#call('/mobile/exchange', { code }));
      const since = this.#clock.now();
      const until = Math.min(expiresAt * 1000 - MARGIN_MS, since + LONGEST_MS);
      const session: Session = { token: jwt, tradingKey, since, until, usedAt: since };
      this.#sessions.set(wallet, session);
      return session;
    } catch (error) {
      // Whatever happened, the order never left.
      throw isAuth(error)
        ? this.#refusedSignIn(error)
        : new VenueRefusedError('rate-limited', 'Imperial cannot be reached: nothing was sent, try again in a minute', {
            cause: error,
          });
    }
  }

  #refusedSignIn(cause: unknown): VenueRefusedError {
    return new VenueRefusedError(
      'rejected',
      'Imperial did not accept the trading key: nothing was sent. Disable trading on Imperial and enable it again',
      { cause },
    );
  }

  #read<T>(schema: z.ZodType<T>, body: unknown): T {
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', 'invalid answer to a sign-in');
    return parsed.data;
  }

  #post(path: string, body: OrderBody, session: Session): Promise<unknown> {
    session.usedAt = this.#clock.now();
    return this.#call(path, body, { authorization: `Bearer ${session.token}` });
  }

  #call(path: string, body: OrderBody, headers: Readonly<Record<string, string>> = {}): Promise<unknown> {
    return this.#http.json({ url: `${IMPERIAL_API_URL}${path}`, method: 'POST', body, headers });
  }
}

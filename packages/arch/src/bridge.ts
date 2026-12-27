import {
  ARCH_MINIMUM,
  ARCH_ROUTES,
  ARCH_WITHDRAWAL_FEE,
  VenueRefusedError,
  type ArchBridgeState,
  type ArchChallenge,
  type ArchDepositAddresses,
  type ArchGasOutcome,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { ARCH_BRIDGE_URL, ARCH_FAUCET_URL } from './network.ts';
import { checked } from './read.ts';

/** The bridge and the distributor of ARCH answer a refusal with a body. */
export const ARCH_BRIDGE_ANSWERED_STATUSES = [400, 401, 403, 404, 409, 422] as const;

const Route = z.object({
  route_id: z.number().int(),
  source_asset: z.string(),
  minimum_deposit: z.string(),
  minimum_withdrawal: z.string(),
  withdrawal_fee: z.string(),
});
const Config = z.object({
  pauses: z.object({ deposits_paused: z.boolean(), withdrawals_paused: z.boolean() }),
  routes: z.array(z.unknown()),
});
const Challenge = z.object({ challenge_token: z.string().min(1).max(4096), message: z.string().max(4096) });
const Session = z.object({ access_token: z.string().min(1).max(4096) });
const Address = z.object({ address: z.string() });
const Gift = z.object({ status: z.enum(['sent', 'unconfirmed']) });
const FaucetRefusal = z.object({ error: z.object({ code: z.string() }) });

const EVM_ADDRESS = /^[0-9a-f]{40}$/;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const NONCE = /^Nonce: ([0-9a-f]{64})$/m;
const ISSUED_AT = /^Issued At: (\d{1,12})$/m;

/**
 * Arch's bridge, by the service its own app uses, and the distributor of ARCH. The service is not
 * documented: whatever it answers in another shape is an error, never a guess.
 */
export class ArchBridge {
  readonly #http: HttpClient;

  /** Made with `answeredStatuses: ARCH_BRIDGE_ANSWERED_STATUSES`. */
  constructor(http: HttpClient) {
    this.#http = http;
  }

  /** Open only while its terms are those the app states: the minimum, the fee and the coins. */
  async state(): Promise<ArchBridgeState> {
    const { pauses, routes } = checked(
      this.#http,
      Config,
      await this.#http.json({ url: `${ARCH_BRIDGE_URL}/config` }),
      'bridge',
    );
    const known = new Map(routes.flatMap((r) => Route.safeParse(r).data ?? []).map((r) => [r.route_id, r]));
    const kept = ARCH_ROUTES.map((ours) => ({ ours, theirs: known.get(ours.routeId) }));
    const same = kept.every(({ ours, theirs }) => theirs?.source_asset === ours.asset);
    const minimum = String(ARCH_MINIMUM);
    return {
      deposits: !pauses.deposits_paused && same && kept.every((r) => r.theirs?.minimum_deposit === minimum),
      withdrawals:
        !pauses.withdrawals_paused &&
        same &&
        kept.every(
          ({ theirs }) =>
            theirs?.minimum_withdrawal === minimum && theirs.withdrawal_fee === String(ARCH_WITHDRAWAL_FEE),
        ),
    };
  }

  async challenge(account: string): Promise<ArchChallenge> {
    const body = await this.#post('/auth/challenges', { arch_pubkey: account });
    const { challenge_token: token, message } = checked(this.#http, Challenge, body, 'sign-in');
    const nonce = NONCE.exec(message)?.[1];
    const issuedAt = ISSUED_AT.exec(message)?.[1];
    if (nonce === undefined || issuedAt === undefined) {
      throw new ProviderError(this.#http.service, 'invalid-response', 'invalid sign-in text');
    }
    return { token, nonce, issuedAt: Number(issuedAt) };
  }

  /** Every route is asked: that is how the bridge starts to watch the address on that network. */
  async depositAddresses(signedIn: { token: string; signature: string }): Promise<ArchDepositAddresses> {
    const session = await this.#post('/auth/sessions', {
      challenge_token: signedIn.token,
      signature: signedIn.signature,
    });
    const parsed = Session.safeParse(session);
    if (!parsed.success) throw new VenueRefusedError('rejected', 'the bridge refused the sign-in of the wallet');
    const token = parsed.data.access_token;
    const evm = new Set<string>();
    let solana: string | undefined;
    for (const { routeId, family } of ARCH_ROUTES) {
      const body = await this.#post(`/deposit/${String(routeId)}`, { destination: 'perps' }, token);
      const { address } = checked(this.#http, Address, body, 'deposit address');
      if (family === 'solana') solana = address;
      else evm.add(address.replace(/^0x/, '').toLowerCase());
    }
    const [eip155, ...others] = evm;
    if (eip155 === undefined || others.length > 0 || !EVM_ADDRESS.test(eip155) || !SOLANA_ADDRESS.test(solana ?? '')) {
      throw new ProviderError(this.#http.service, 'invalid-response', 'invalid deposit addresses');
    }
    return { eip155: `0x${eip155}`, solana: solana ?? '' };
  }

  /** ARCH for the network fees, given once to a wallet that has none. */
  async claimGas(account: string): Promise<ArchGasOutcome> {
    const body = await this.#http.json({
      url: `${ARCH_FAUCET_URL}/claim`,
      method: 'POST',
      body: { pubkey: account },
    });
    if (Gift.safeParse(body).success) return 'sent';
    const refusal = checked(this.#http, FaucetRefusal, body, 'gift of ARCH');
    return refusal.error.code === 'already_claimed' ? 'already-given' : 'refused';
  }

  #post(path: string, body: unknown, token?: string): Promise<unknown> {
    return this.#http.json({
      url: `${ARCH_BRIDGE_URL}${path}`,
      method: 'POST',
      body,
      ...(token === undefined ? {} : { headers: { authorization: `Bearer ${token}` } }),
    });
  }
}

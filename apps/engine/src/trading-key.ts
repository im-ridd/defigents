import type { SignedAccountAction, VenueKeyBook } from '@defigents/core';
import { scopeOf, tradingAccount, venueWallet, type TraderDeps } from './deps.ts';
import { log } from './log.ts';
import { SignerRefusedError, type KeySigner } from './signer-client.ts';
import type { WalletRef } from './store.ts';

/**
 * Where a trading key expires (Arch, at most 30 days, ADR 0060), the engine gives it a longer life by
 * itself: the same key, approved again by the wallet's own, which only the signer holds. An expired
 * key could neither close nor protect a position. A key the user approved on the venue's own site is
 * not touched.
 */

export interface VenueKeys {
  read(account: string): Promise<VenueKeyBook>;
  /** A refusal is a `VenueRefusedError`. */
  change(signed: SignedAccountAction): Promise<void>;
}

export interface KeyKeeperDeps extends TraderDeps {
  readonly keys: VenueKeys;
  readonly keySigner: KeySigner;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Of its thirty days: renewed after twenty. */
const RENEW_LEFT_MS = 10 * DAY_MS;
/** The first failures say nothing: the signer waits to be unlocked after a restart. */
const TELL_LEFT_MS = 9 * DAY_MS;
const LOOK_MS = 6 * HOUR_MS;
const AFTER_FAILURE_MS = HOUR_MS;
/** The signer's answer for a wallet the user never enabled: the keys there are not ours. */
const NO_KEY_CODE = 'NO_TRADING_KEY';

/** The key an approval is for. */
const keyOf = ({ action }: Pick<SignedAccountAction, 'action'>): unknown =>
  (action.body as { readonly agent?: unknown } | undefined)?.agent;

export class KeyKeeper {
  readonly #deps: KeyKeeperDeps;
  readonly #ref: WalletRef;
  #nextLook = 0;

  constructor(deps: KeyKeeperDeps, ref: WalletRef) {
    this.#deps = deps;
    this.#ref = ref;
  }

  async run(): Promise<void> {
    const now = this.#deps.now().getTime();
    if (now < this.#nextLook) return;
    // Whatever goes wrong below, it is tried again in an hour.
    this.#nextLook = now + AFTER_FAILURE_MS;
    const trader = await tradingAccount(this.#deps, this.#ref);
    if (trader) await this.#look(trader.account, now);
    this.#nextLook = now + LOOK_MS;
  }

  async #look(account: string, now: number): Promise<void> {
    const { keys, keySigner, store } = this.#deps;
    const book = await keys.read(account);
    const ending = book.keys.filter((k) => k.validUntil.getTime() - now < RENEW_LEFT_MS);
    if (ending.length === 0) return;
    try {
      const signed = await keySigner.signRenewal(venueWallet(this.#deps, this.#ref), book.nonce);
      const ours = ending.find((k) => k.address === keyOf(signed));
      if (ours === undefined) return;
      await keys.change({ ...signed, account });
      await store.keyRenewed(this.#ref, scopeOf(this.#deps), ours);
      log.info('trading key renewed', { walletId: this.#ref.walletId, venue: this.#deps.info.slug });
    } catch (error) {
      if (error instanceof SignerRefusedError && error.code === NO_KEY_CODE) return;
      await this.#tell(ending, error, now);
      throw error;
    }
  }

  async #tell(ending: VenueKeyBook['keys'], error: unknown, now: number): Promise<void> {
    const [first] = ending.toSorted((a, b) => a.validUntil.getTime() - b.validUntil.getTime());
    if (first === undefined || first.validUntil.getTime() - now >= TELL_LEFT_MS) return;
    await this.#deps.store.keyNotRenewed(this.#ref, scopeOf(this.#deps), {
      venueName: this.#deps.info.name,
      validUntil: first.validUntil,
      reason: error instanceof Error ? error.message : String(error),
    });
  }
}

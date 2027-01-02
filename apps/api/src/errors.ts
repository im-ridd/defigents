import { DomainError } from '@defigents/core';

/** Errors of the API use cases. Messages are shown to the user, in English. */

export class AuthenticationRequiredError extends DomainError {
  readonly code = 'AUTH_REQUIRED';
  constructor(message = 'Sign-in required') {
    super(message);
  }
}

export class ReauthRequiredError extends DomainError {
  readonly code = 'REAUTH_REQUIRED';
  constructor(message = 'Confirm your identity with your passkey to continue') {
    super(message);
  }
}

export class InvalidFlowError extends DomainError {
  readonly code = 'INVALID_FLOW';
  constructor(message = 'This operation expired or is invalid: please try again') {
    super(message);
  }
}

export class PasskeyRejectedError extends DomainError {
  readonly code = 'PASSKEY_REJECTED';
  constructor(message = 'Passkey not recognized', options?: ErrorOptions) {
    super(message, options);
  }
}

export class InvalidBootstrapLinkError extends DomainError {
  readonly code = 'INVALID_BOOTSTRAP_LINK';
  constructor(message = 'Activation link invalid, already used or expired') {
    super(message);
  }
}

/** Without a link, an account can be made only while the operator leaves sign-up open. */
export class SignupClosedError extends DomainError {
  readonly code = 'SIGNUP_CLOSED';
  constructor(message = 'Sign-up is closed right now: ask for an invite link') {
    super(message);
  }
}

export class InvalidDeviceLinkError extends DomainError {
  readonly code = 'INVALID_DEVICE_LINK';
  constructor(
    message = 'This link is invalid, already used or expired: create a new one on a device where you are signed in',
  ) {
    super(message);
  }
}

export class InvalidRecoveryCodeError extends DomainError {
  readonly code = 'INVALID_RECOVERY_CODE';
  constructor(message = 'Recovery code invalid or already used') {
    super(message);
  }
}

export class LastPasskeyError extends DomainError {
  readonly code = 'LAST_PASSKEY';
  constructor(message = 'You cannot remove your last passkey: add another one first') {
    super(message);
  }
}

export class NotFoundError extends DomainError {
  readonly code = 'NOT_FOUND';
  constructor(message = 'Not found') {
    super(message);
  }
}

export class ForbiddenError extends DomainError {
  readonly code = 'FORBIDDEN';
  constructor(message = 'Not allowed') {
    super(message);
  }
}

export class OriginRejectedError extends DomainError {
  readonly code = 'ORIGIN_REJECTED';
  constructor(message = 'Request refused: origin not allowed') {
    super(message);
  }
}

export class InviteLimitError extends DomainError {
  readonly code = 'INVITE_LIMIT';
  constructor(message = 'Too many open invites: revoke one or wait until one is used') {
    super(message);
  }
}

export class WalletExistsError extends DomainError {
  readonly code = 'WALLET_EXISTS';
  constructor(message = 'This wallet is already in the workspace') {
    super(message);
  }
}

export class InvalidWalletError extends DomainError {
  readonly code = 'INVALID_WALLET';
  constructor(message = 'Invalid address for the selected network') {
    super(message);
  }
}

export class InvalidExchangeAccountError extends DomainError {
  readonly code = 'INVALID_EXCHANGE_ACCOUNT';
  constructor(message = 'Invalid exchange account') {
    super(message);
  }
}

export class ExchangesDisabledError extends DomainError {
  readonly code = 'EXCHANGES_DISABLED';
  constructor(message = 'Exchange accounts are not enabled on this server') {
    super(message);
  }
}

export class InvalidManualEntryError extends DomainError {
  readonly code = 'INVALID_ENTRY';
  constructor(message = 'Invalid entry') {
    super(message);
  }
}

export class AlreadyFollowedError extends DomainError {
  readonly code = 'ALREADY_FOLLOWED';
  constructor(message = 'This workspace already follows this address') {
    super(message);
  }
}

export class FollowLimitError extends DomainError {
  readonly code = 'FOLLOW_LIMIT';
  constructor(limit: number) {
    super(`A workspace can follow up to ${String(limit)} wallets: stop following one first`);
  }
}

export class AirdropExistsError extends DomainError {
  readonly code = 'AIRDROP_EXISTS';
  constructor(message = 'A card with this name already exists') {
    super(message);
  }
}

export class InvalidLogoError extends DomainError {
  readonly code = 'INVALID_LOGO';
  constructor(message = 'The logo must be a PNG, JPEG or WebP image of at most 256 KB') {
    super(message);
  }
}

export class AgentsNotEnabledError extends DomainError {
  readonly code = 'AGENTS_NOT_ENABLED';
  constructor(message = 'Turn on Agents for this workspace first') {
    super(message);
  }
}

export class NoticeOutdatedError extends DomainError {
  readonly code = 'NOTICE_OUTDATED';
  constructor(message = 'The notice changed: read it again before turning on Agents') {
    super(message);
  }
}

export class WrongWordsError extends DomainError {
  readonly code = 'WRONG_WORDS';
  constructor(message = 'The words do not match your recovery phrase: check what you wrote down') {
    super(message);
  }
}

export class WalletStateError extends DomainError {
  readonly code = 'WALLET_STATE';
}

export class SignerLockedError extends DomainError {
  readonly code = 'SIGNER_LOCKED';
  constructor(message = 'Managed wallets are paused by the platform: try again later') {
    super(message);
  }
}

export class SignerUnavailableError extends DomainError {
  readonly code = 'SIGNER_UNAVAILABLE';
  constructor(message = 'The signer cannot be reached right now: try again later', options?: ErrorOptions) {
    super(message, options);
  }
}

export class InvalidSecretError extends DomainError {
  readonly code = 'INVALID_SECRET';
  constructor(message = 'Not a valid recovery phrase or private key') {
    super(message);
  }
}

export class WrongPassphraseError extends DomainError {
  readonly code = 'WRONG_PASSPHRASE';
  constructor(message = 'Wrong passphrase') {
    super(message);
  }
}

export class WeakPassphraseError extends DomainError {
  readonly code = 'WEAK_PASSPHRASE';
  constructor(message = 'The passphrase must be at least 16 characters long') {
    super(message);
  }
}

export class TooManyAttemptsError extends DomainError {
  readonly code = 'TOO_MANY_ATTEMPTS';
  constructor(message = 'Too many wrong passphrases: unlocking is paused for a few minutes') {
    super(message);
  }
}

export class SignerSetupError extends DomainError {
  readonly code: 'ALREADY_INITIALIZED' | 'NOT_INITIALIZED';
  constructor(code: 'ALREADY_INITIALIZED' | 'NOT_INITIALIZED') {
    super(
      code === 'ALREADY_INITIALIZED'
        ? 'The platform passphrase is already set'
        : 'Choose the platform passphrase first',
    );
    this.code = code;
  }
}

/** Agents 2: one transfer of a wallet at a time, so that two never share a nonce. */
export class TransferInProgressError extends DomainError {
  readonly code = 'TRANSFER_IN_PROGRESS';
  constructor(message = 'Another transfer of this wallet is being prepared: try again in a moment') {
    super(message);
  }
}

export class DestinationNotAllowedError extends DomainError {
  readonly code = 'DESTINATION_NOT_ALLOWED';
  constructor(
    message = 'Funds can go only to another wallet of Agents or to an address of the book, 24 hours after it was added',
  ) {
    super(message);
  }
}

export class WalletPausedError extends DomainError {
  readonly code = 'WALLET_PAUSED';
  constructor(message = 'This wallet is paused, or Agents is: resume it to send') {
    super(message);
  }
}

/** The worker, which reaches the chains, did not answer: nothing was signed or sent. */
export class TransfersUnavailableError extends DomainError {
  readonly code = 'TRANSFERS_UNAVAILABLE';
  constructor(message = 'The network cannot be reached right now: try again later', options?: ErrorOptions) {
    super(message, options);
  }
}

/** The platform has no Telegram bot (ADR 0043): alerts stay inside the app. */
export class TelegramDisabledError extends DomainError {
  readonly code = 'TELEGRAM_DISABLED';
  constructor(message = 'Telegram alerts are not enabled on this server') {
    super(message);
  }
}

/** Agents 3-5: the wallet has no trading key approved on the venue yet. */
export class TradingNotEnabledError extends DomainError {
  readonly code = 'TRADING_NOT_ENABLED';
  constructor(message = 'Trading is not enabled for this wallet yet') {
    super(message);
  }
}

/** The signer refused an action on a venue; its message is written for the user. */
export class SignerRefusedError extends DomainError {
  readonly code = 'ACTION_REFUSED';
}

export class MandateRefusedError extends DomainError {
  readonly code = 'MANDATE_REFUSED';
}

/** Over a cap of the platform (ADR 0042), whatever the mandate allows. */
export class PlatformLimitError extends DomainError {
  readonly code = 'PLATFORM_LIMIT';
}

/** The venue cannot be reached, or did not answer in time: the action may or may not have arrived. */
export class VenueUnavailableError extends DomainError {
  readonly code = 'VENUE_UNAVAILABLE';
}

/** A flatten of the wallet is under way (3-7b): nothing new opens until it is flat. */
export class FlattenInProgressError extends DomainError {
  readonly code = 'FLATTEN_IN_PROGRESS';
}

/** The order cannot change price (8-4d): it is over, not on the venue yet, or already moving. */
export class OrderMoveError extends DomainError {
  readonly code = 'ORDER_NOT_MOVABLE';
}

/** No route, the price moved, not enough funds, a swap that cannot be valued (Agents 3-8b). */
export class SwapRefusedError extends DomainError {
  readonly code = 'SWAP_REFUSED';
}

/** The worker, which reaches the routes, did not answer: nothing was quoted. */
export class SwapsUnavailableError extends DomainError {
  readonly code = 'SWAPS_UNAVAILABLE';
  constructor(message = 'Swaps cannot be quoted right now: try again later', options?: ErrorOptions) {
    super(message, options);
  }
}

/** A channel the news cannot be read from (ADR 0066). */
export class ChannelUnreadableError extends DomainError {
  readonly code = 'CHANNEL_UNREADABLE';
  constructor(message = 'Telegram shows no page of this channel: it does not exist, is private or is a group') {
    super(message);
  }
}

/** Telegram, or the worker that asks it, does not answer now. */
export class ChannelCheckUnavailableError extends DomainError {
  readonly code = 'CHANNEL_CHECK_UNAVAILABLE';
  constructor(message = 'Telegram does not answer right now: try again later', options?: ErrorOptions) {
    super(message, options);
  }
}

export class NewsSourcesFullError extends DomainError {
  readonly code = 'NEWS_SOURCES_FULL';
  constructor(message = 'The list is full: remove a channel first') {
    super(message);
  }
}

/** Swaps through addresses of ours are paused, or not set up yet (ADR 0063). */
export class OwnSwapsOffError extends DomainError {
  readonly code = 'OWN_SWAPS_OFF';
  constructor(message = 'Swaps through our own addresses are paused') {
    super(message);
  }
}

/** A payment to who invites that cannot be written in the book: more than what is owed, or already there. */
export class ReferralPaymentRefusedError extends DomainError {
  readonly code = 'REFERRAL_PAYMENT_REFUSED';
}

/** The swap is already on its way to the chain, or over. */
export class SwapNotCancellableError extends DomainError {
  readonly code = 'SWAP_NOT_CANCELLABLE';
  constructor(message = 'This swap is already on its way to the network, or over: it cannot be cancelled') {
    super(message);
  }
}

/** The managed wallet already runs a live bot (ADR 0040: one at a time), or as many paper bots as it may. */
export class BotExistsError extends DomainError {
  readonly code = 'BOT_EXISTS';
  constructor(message = 'This wallet already runs a live bot: stop it first') {
    super(message);
  }
}

/** A live bot trades on the wallet: no manual orders that open risk (Agents 4-7, choice 4). */
export class BotActiveError extends DomainError {
  readonly code = 'BOT_ACTIVE';
  constructor(message = 'A live bot trades on this wallet: stop it to place orders by hand') {
    super(message);
  }
}

/** The bot cannot do this in its state (resume a stopped bot, renew a paper bot's mandate...). */
export class BotStateError extends DomainError {
  readonly code = 'BOT_STATE';
}

/** A strategy's version cannot take this step: something is missing, or it moved meanwhile (Agents 4-8). */
export class StrategyStageError extends DomainError {
  readonly code = 'STRATEGY_STAGE';
}

/** The time to choose on a trade idea is over, or the choice was made (Agents 14): it cannot change any more. */
export class IdeaClosedError extends DomainError {
  readonly code = 'IDEA_CLOSED';
  constructor(message = 'The time to choose on this idea is over') {
    super(message);
  }
}

/** Without the price now nobody can tell whether the idea is still the one that was suggested. */
export class IdeaPriceUnknownError extends DomainError {
  readonly code = 'IDEA_PRICE_UNKNOWN';
  constructor(message = 'The price cannot be read right now: try again in a moment') {
    super(message);
  }
}

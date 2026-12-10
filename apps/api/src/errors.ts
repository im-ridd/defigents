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

import { DomainError } from '@defigents/core';

/** Errors of the API use cases. Messages are shown to the user, so they are in Italian. */

export class AuthenticationRequiredError extends DomainError {
  readonly code = 'AUTH_REQUIRED';
  constructor(message = 'Accesso richiesto') {
    super(message);
  }
}

export class ReauthRequiredError extends DomainError {
  readonly code = 'REAUTH_REQUIRED';
  constructor(message = 'Conferma la tua identità con la passkey per continuare') {
    super(message);
  }
}

export class InvalidFlowError extends DomainError {
  readonly code = 'INVALID_FLOW';
  constructor(message = 'Operazione scaduta o non valida: riprova') {
    super(message);
  }
}

export class PasskeyRejectedError extends DomainError {
  readonly code = 'PASSKEY_REJECTED';
  constructor(message = 'Passkey non riconosciuta', options?: ErrorOptions) {
    super(message, options);
  }
}

export class InvalidBootstrapLinkError extends DomainError {
  readonly code = 'INVALID_BOOTSTRAP_LINK';
  constructor(message = 'Link di attivazione non valido, già usato o scaduto') {
    super(message);
  }
}

export class InvalidRecoveryCodeError extends DomainError {
  readonly code = 'INVALID_RECOVERY_CODE';
  constructor(message = 'Codice di recupero non valido o già usato') {
    super(message);
  }
}

export class LastPasskeyError extends DomainError {
  readonly code = 'LAST_PASSKEY';
  constructor(message = "Non puoi rimuovere l'ultima passkey: aggiungine prima un'altra") {
    super(message);
  }
}

export class NotFoundError extends DomainError {
  readonly code = 'NOT_FOUND';
  constructor(message = 'Risorsa non trovata') {
    super(message);
  }
}

export class ForbiddenError extends DomainError {
  readonly code = 'FORBIDDEN';
  constructor(message = 'Operazione non consentita') {
    super(message);
  }
}

export class OriginRejectedError extends DomainError {
  readonly code = 'ORIGIN_REJECTED';
  constructor(message = 'Richiesta rifiutata: origine non consentita') {
    super(message);
  }
}

export class WalletExistsError extends DomainError {
  readonly code = 'WALLET_EXISTS';
  constructor(message = 'Questo wallet è già nel workspace') {
    super(message);
  }
}

export class InvalidWalletError extends DomainError {
  readonly code = 'INVALID_WALLET';
  constructor(message = 'Indirizzo non valido per la rete scelta') {
    super(message);
  }
}

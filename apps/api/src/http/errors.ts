import type { ErrorBody } from '@defigents/api-contract';
import { DomainError } from '@defigents/core';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';

/** HTTP status of each domain error code; unknown codes are client errors (400). */
const STATUS_BY_CODE: Readonly<Record<string, number>> = {
  AUTH_REQUIRED: 401,
  PASSKEY_REJECTED: 401,
  INVALID_RECOVERY_CODE: 401,
  REAUTH_REQUIRED: 403,
  FORBIDDEN: 403,
  ORIGIN_REJECTED: 403,
  SIGNUP_CLOSED: 403,
  NOT_FOUND: 404,
  LAST_PASSKEY: 409,
  WALLET_EXISTS: 409,
  INVITE_LIMIT: 409,
  ALREADY_FOLLOWED: 409,
  FOLLOW_LIMIT: 409,
  AIRDROP_EXISTS: 409,
  EXCHANGES_DISABLED: 503,
  AGENTS_NOT_ENABLED: 409,
  NOTICE_OUTDATED: 409,
  WALLET_STATE: 409,
  ALREADY_INITIALIZED: 409,
  NOT_INITIALIZED: 409,
  WRONG_WORDS: 422,
  INVALID_SECRET: 422,
  WEAK_PASSPHRASE: 422,
  WRONG_PASSPHRASE: 403,
  TOO_MANY_ATTEMPTS: 429,
  SIGNER_LOCKED: 503,
  SIGNER_UNAVAILABLE: 503,
  TRANSFER_IN_PROGRESS: 409,
  DESTINATION_NOT_ALLOWED: 403,
  WALLET_PAUSED: 423,
  TRANSFER_REFUSED: 422,
  TRANSFERS_UNAVAILABLE: 503,
  TELEGRAM_DISABLED: 503,
  TRADING_NOT_ENABLED: 409,
  ACTION_REFUSED: 422,
  MANDATE_REFUSED: 403,
  PLATFORM_LIMIT: 429,
  VENUE_REFUSED: 422,
  INVALID_ORDER: 422,
  INVALID_GUARD: 422,
  FLATTEN_IN_PROGRESS: 409,
  ORDER_NOT_MOVABLE: 409,
  BOT_EXISTS: 409,
  BOT_ACTIVE: 409,
  BOT_STATE: 409,
  STRATEGY_STAGE: 409,
  VENUE_UNAVAILABLE: 503,
  SWAP_REFUSED: 422,
  OWN_SWAPS_OFF: 409,
  REFERRAL_PAYMENT_REFUSED: 422,
  SWAPS_UNAVAILABLE: 503,
  CHANNEL_UNREADABLE: 422,
  CHANNEL_CHECK_UNAVAILABLE: 503,
  NEWS_SOURCES_FULL: 409,
  SWAP_NOT_CANCELLABLE: 409,
  INVALID_EYE_ANSWER: 422,
  STALE_QUESTION: 409,
  IDEA_CLOSED: 409,
  IDEA_PRICE_UNKNOWN: 503,
  INVALID_FLOW: 400,
  INVALID_BOOTSTRAP_LINK: 400,
  INVALID_DEVICE_LINK: 400,
};

/** Generic messages for framework errors: never echo internals to the client. */
const MESSAGE_BY_STATUS: Readonly<Record<number, { code: string; message: string }>> = {
  404: { code: 'NOT_FOUND', message: 'Not found' },
  413: { code: 'PAYLOAD_TOO_LARGE', message: 'Request too large' },
  415: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Unsupported request format' },
  429: { code: 'RATE_LIMITED', message: 'Too many requests: try again shortly' },
};

export function errorBody(code: string, message: string): ErrorBody {
  return { error: { code, message } };
}

function clientStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('statusCode' in error)) return undefined;
  const { statusCode } = error;
  return typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500 ? statusCode : undefined;
}

function sendDomainError(error: DomainError, request: FastifyRequest, reply: FastifyReply): FastifyReply {
  if (error.cause !== undefined) request.log.info({ code: error.code, cause: error.cause }, 'request refused');
  return reply.code(STATUS_BY_CODE[error.code] ?? 400).send(errorBody(error.code, error.message));
}

/** Uniform `{ error: { code, message } }` bodies; 5xx details only go to the log. */
export function registerErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((error: unknown, request, reply) => {
    if (error instanceof DomainError) return sendDomainError(error, request, reply);
    if (hasZodFastifySchemaValidationErrors(error)) {
      return reply.code(400).send(errorBody('INVALID_INPUT', 'Invalid request'));
    }
    const status = clientStatus(error);
    if (status !== undefined) {
      const known = MESSAGE_BY_STATUS[status] ?? { code: 'BAD_REQUEST', message: 'Invalid request' };
      return reply.code(status).send(errorBody(known.code, known.message));
    }
    request.log.error({ err: error }, 'unhandled error');
    return reply.code(500).send(errorBody('INTERNAL', 'Internal error: please try again later'));
  });
  app.setNotFoundHandler((_request, reply) => reply.code(404).send(errorBody('NOT_FOUND', 'Not found')));
}

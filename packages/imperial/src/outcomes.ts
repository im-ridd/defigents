import { VenueRefusedError, type SubmitOutcome } from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import { z } from 'zod';

/**
 * What Imperial answers to an order (ADR 0057): with HTTP 200 also when it refuses, and saying so when
 * it does not know itself whether the order went through.
 */

const Answer = z.object({
  success: z.boolean(),
  error: z.string().nullish(),
  errorCode: z.string().nullish(),
  submissionOutcome: z.string().nullish(),
  /** Of an order that rests. */
  orderPda: z.string().nullish(),
  /** The transaction it left. */
  signature: z.string().nullish(),
});
const Batch = z.object({ entry: Answer, closeOrders: z.array(Answer) });
/** A request it did not take at all. */
const Refused = z.object({ success: z.never().optional(), error: z.string().min(1), errorCode: z.string().nullish() });

type Answer = z.infer<typeof Answer>;

const NO_MARGIN = /insufficient/iu;

function refusal(text: string | null | undefined, code: string | null | undefined): VenueRefusedError {
  const message = (text ?? code ?? 'refused without a reason').slice(0, 300);
  const margin = NO_MARGIN.test(code ?? '') || NO_MARGIN.test(message);
  return new VenueRefusedError(margin ? 'insufficient-margin' : 'rejected', message);
}

/** One order's answer; `unknown` when it may have been placed all the same. */
function outcomeOf(answer: Answer): SubmitOutcome {
  const venueOrderId = answer.orderPda ?? answer.signature;
  if (answer.success) {
    if (!venueOrderId) return { status: 'unknown' };
    return { status: answer.orderPda ? 'open' : 'filled', venueOrderId };
  }
  if (answer.submissionOutcome === 'unknown') return { status: 'unknown' };
  return { status: 'rejected', reason: refusal(answer.error, answer.errorCode).message };
}

/** The outcome of an order on its own: an answer that leaves it unknown is thrown, as an outage is. */
function firstOf(service: string, answer: Answer): SubmitOutcome {
  const outcome = outcomeOf(answer);
  if (outcome.status === 'unknown') {
    throw new ProviderError(service, 'invalid-response', 'the order was sent, but not seen to land or fail');
  }
  if (outcome.status === 'rejected') throw refusal(answer.error, answer.errorCode);
  return outcome;
}

function read<T>(service: string, schema: z.ZodType<T>, raw: unknown): T {
  const refused = Refused.safeParse(raw);
  if (refused.success) throw refusal(refused.data.error, refused.data.errorCode);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ProviderError(service, 'invalid-response', 'invalid answer to an order');
  return parsed.data;
}

export const orderOutcome = (service: string, raw: unknown): SubmitOutcome =>
  firstOf(service, read(service, Answer, raw));

/** The entry, then its exits in turn: one of them may be refused alone, or not known. */
export function batchOutcomes(service: string, raw: unknown): SubmitOutcome[] {
  const { entry, closeOrders } = read(service, Batch, raw);
  return [firstOf(service, entry), ...closeOrders.map(outcomeOf)];
}

/** A cancel: refused when the order is already over, which the reconciliation then finds out. */
export function cancelOutcome(service: string, raw: unknown): SubmitOutcome {
  const answer = read(service, Answer, raw);
  return answer.success
    ? { status: 'done' }
    : { status: 'rejected', reason: refusal(answer.error, answer.errorCode).message };
}

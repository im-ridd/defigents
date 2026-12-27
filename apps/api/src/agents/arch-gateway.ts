import { VenueRefusedError } from '@defigents/core';
import { AGENTS_JOB, archStepResult, type ArchStepData, type ArchStepResult } from '@defigents/jobs';
import type { Queue, QueueEvents } from 'bullmq';
import { VenueUnavailableError } from '../errors.ts';
import { askWorker } from './transfer-network.ts';

export type ArchStep = ArchStepData['step'];
export type ArchAnswer<S extends ArchStep> = Extract<ArchStepResult, { step: S }>;

/** Arch as the API reaches it for managed wallets (ADR 0060): through the worker, one step at a time. */
export interface ArchGateway {
  /**
   * A refusal is a `VenueRefusedError`. No answer is a `VenueUnavailableError`: a transaction may then
   * have arrived.
   */
  ask<S extends ArchStep>(data: Extract<ArchStepData, { step: S }>): Promise<ArchAnswer<S>>;
}

function isAnswerTo<S extends ArchStep>(step: S, answer: ArchStepResult): answer is ArchAnswer<S> {
  return answer.step === step;
}

const unreachable = (cause?: unknown): VenueUnavailableError =>
  new VenueUnavailableError('Arch cannot be reached right now: try again later', { cause });

export class QueueArchGateway implements ArchGateway {
  readonly #queue: Queue;
  readonly #events: QueueEvents;

  constructor(queue: Queue, events: QueueEvents) {
    this.#queue = queue;
    this.#events = events;
  }

  async ask<S extends ArchStep>(data: Extract<ArchStepData, { step: S }>): Promise<ArchAnswer<S>> {
    let answer: ArchStepResult;
    try {
      answer = archStepResult.parse(await askWorker(this.#queue, this.#events, AGENTS_JOB.archStep, data));
    } catch (error) {
      throw unreachable(error);
    }
    if (answer.step === 'refused') throw new VenueRefusedError('rejected', `Arch refused: ${answer.message}`);
    if (!isAnswerTo<S>(data.step, answer)) throw unreachable('an answer to another step');
    return answer;
  }
}

/** Without Valkey (tests, quick local runs) Arch cannot be reached. */
export const noArchGateway: ArchGateway = { ask: () => Promise.reject(unreachable()) };

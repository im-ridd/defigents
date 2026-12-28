import {
  eyeTestAnswerBody,
  eyeTestDecksResponse,
  eyeTestOutcomeResponse,
  eyeTestQuestionResponse,
  eyeTestResultsResponse,
  eyeTestWaitBody,
} from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { EyeTestService } from '../eye-test/eye-test-service.ts';
import { requireSession } from '../http/session.ts';

const params = z.object({ id: z.string().min(1).max(40) });

/** The Eye test in the Lab (ADR 0061): only the platform's own account. */
export function eyeTestRoutes(eyeTest: EyeTestService): FastifyPluginCallbackZod {
  const tags = ['eye-test'];
  return (app, _options, done) => {
    app.get('/eye-test/decks', { schema: { tags, response: { 200: eyeTestDecksResponse } } }, (request) =>
      eyeTest.decks(requireSession(request)),
    );
    app.get(
      '/eye-test/decks/:id/question',
      { schema: { tags, params, response: { 200: eyeTestQuestionResponse } } },
      (request) => eyeTest.question(requireSession(request), request.params.id),
    );
    app.post(
      '/eye-test/decks/:id/wait',
      { schema: { tags, params, body: eyeTestWaitBody, response: { 200: eyeTestQuestionResponse } } },
      (request) => eyeTest.wait(requireSession(request), request.params.id, request.body),
    );
    app.post(
      '/eye-test/decks/:id/answer',
      { schema: { tags, params, body: eyeTestAnswerBody, response: { 200: eyeTestOutcomeResponse } } },
      (request) => eyeTest.answer(requireSession(request), request.params.id, request.body),
    );
    app.get(
      '/eye-test/decks/:id/results',
      { schema: { tags, params, response: { 200: eyeTestResultsResponse } } },
      (request) => eyeTest.results(requireSession(request), request.params.id),
    );
    done();
  };
}

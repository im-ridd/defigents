import { tradeIdeaChoiceBody, tradeIdeaDetail, tradeIdeasResponse, uuid } from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireSession } from '../http/session.ts';
import type { TradeIdeaService } from '../trade-ideas/trade-idea-service.ts';

const params = z.object({ id: uuid });

/** The trade ideas in the Lab (Agents 14, ADR 0064): only the platform's own account. */
export function tradeIdeaRoutes(ideas: TradeIdeaService): FastifyPluginCallbackZod {
  const tags = ['trade-ideas'];
  return (app, _options, done) => {
    app.get('/trade-ideas', { schema: { tags, response: { 200: tradeIdeasResponse } } }, (request) =>
      ideas.list(requireSession(request)),
    );
    app.get('/trade-ideas/:id', { schema: { tags, params, response: { 200: tradeIdeaDetail } } }, (request) =>
      ideas.detail(requireSession(request), request.params.id),
    );
    app.post(
      '/trade-ideas/:id/choice',
      { schema: { tags, params, body: tradeIdeaChoiceBody, response: { 200: tradeIdeaDetail } } },
      (request) => ideas.choose(requireSession(request), request.params.id, request.body.choice),
    );
    done();
  };
}

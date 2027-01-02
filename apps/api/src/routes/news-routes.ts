import {
  newsChannelParams,
  newsChannelPreview,
  newsImageParams,
  newsResponse,
  newsSourcesResponse,
  newsSourceTurnBody,
} from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { requireSession } from '../http/session.ts';
import type { NewsService } from '../news/news-service.ts';

/** The picture of a post never changes; on this device only, since the page asks for a session. */
const IMAGE_CACHE = 'private, max-age=2592000, immutable';

/** The news of the channels (ADR 0066); choosing the channels is for the platform's own account alone. */
export function newsRoutes(news: NewsService): FastifyPluginCallbackZod {
  const tags = ['news'];
  return (app, _options, done) => {
    app.get('/news', { schema: { tags, response: { 200: newsResponse } } }, (request) =>
      news.read(requireSession(request)),
    );
    app.get('/news/images/:channel/:postId', { schema: { tags, params: newsImageParams } }, async (request, reply) => {
      requireSession(request);
      const image = await news.image(request.params);
      return reply
        .type(image.mime)
        .header('cache-control', IMAGE_CACHE)
        .header('content-security-policy', "default-src 'none'")
        .send(image.bytes);
    });
    app.get('/news/sources', { schema: { tags, response: { 200: newsSourcesResponse } } }, (request) =>
      news.sources(requireSession(request)),
    );
    app.post(
      '/news/sources',
      { schema: { tags, body: newsChannelParams, response: { 200: newsSourcesResponse } } },
      (request) => news.add(requireSession(request), request.body.channel),
    );
    app.post(
      '/news/sources/preview',
      { schema: { tags, body: newsChannelParams, response: { 200: newsChannelPreview } } },
      (request) => news.preview(requireSession(request), request.body.channel),
    );
    app.patch(
      '/news/sources/:channel',
      {
        schema: {
          tags,
          params: newsChannelParams,
          body: newsSourceTurnBody,
          response: { 200: newsSourcesResponse },
        },
      },
      (request) => news.turn(requireSession(request), request.params.channel, request.body.enabled),
    );
    app.delete(
      '/news/sources/:channel',
      { schema: { tags, params: newsChannelParams, response: { 200: newsSourcesResponse } } },
      (request) => news.remove(requireSession(request), request.params.channel),
    );
    done();
  };
}

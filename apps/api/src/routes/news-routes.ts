import { newsImageParams, newsResponse } from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { requireSession } from '../http/session.ts';
import type { NewsService } from '../news/news-service.ts';

/** The picture of a post never changes; on this device only, since the page asks for a session. */
const IMAGE_CACHE = 'private, max-age=2592000, immutable';

/** The news of the channels (ADR 0066): only the platform's own account, for now. */
export function newsRoutes(news: NewsService): FastifyPluginCallbackZod {
  const tags = ['news'];
  return (app, _options, done) => {
    app.get('/news', { schema: { tags, response: { 200: newsResponse } } }, (request) =>
      news.read(requireSession(request)),
    );
    app.get('/news/images/:channel/:postId', { schema: { tags, params: newsImageParams } }, async (request, reply) => {
      const image = await news.image(requireSession(request), request.params);
      return reply
        .type(image.mime)
        .header('cache-control', IMAGE_CACHE)
        .header('content-security-policy', "default-src 'none'")
        .send(image.bytes);
    });
    done();
  };
}

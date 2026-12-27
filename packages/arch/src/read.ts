import { ProviderError, type HttpClient } from '@defigents/providers';
import type { z } from 'zod';

/** An answer in the shape it must have. */
export function checked<T>(http: HttpClient, schema: z.ZodType<T>, body: unknown, what: string): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ProviderError(http.service, 'invalid-response', `invalid ${what}`);
  return parsed.data;
}

import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';

export const GEMINI_API_URL = 'https://generativelanguage.googleapis.com/v1beta';
/** Free tier, JSON bound to a schema, good enough on the channels' posts (A0 spike, ADR 0037). */
export const GEMINI_DEFAULT_MODEL = 'gemini-3.5-flash-lite';

const ResponseSchema = z.object({
  candidates: z
    .array(z.object({ content: z.object({ parts: z.array(z.object({ text: z.string().optional() })) }).optional() }))
    .min(1),
});

export interface GeminiOptions {
  readonly apiKey: string;
  readonly http: HttpClient;
  readonly model?: string;
}

/** A Gemini model asked for JSON bound to a schema; who asks checks the answer again. */
export class GeminiJson {
  readonly id: string;
  readonly #apiKey: string;
  readonly #model: string;
  readonly #http: HttpClient;

  constructor(options: GeminiOptions) {
    this.#apiKey = options.apiKey;
    this.#model = options.model ?? GEMINI_DEFAULT_MODEL;
    this.#http = options.http;
    this.id = `gemini:${this.#model}`;
  }

  /** The model's answer to a prompt, checked with `answer`; anything else is an invalid response. */
  async ask<T>(prompt: string, responseJsonSchema: unknown, answer: z.ZodType<T>): Promise<T> {
    const response = ResponseSchema.safeParse(
      await this.#http.json({
        url: `${GEMINI_API_URL}/models/${this.#model}:generateContent`,
        method: 'POST',
        headers: { 'x-goog-api-key': this.#apiKey },
        body: {
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json', responseJsonSchema, temperature: 0 },
        },
      }),
    );
    if (!response.success) throw this.#invalid('answer');
    const text = (response.data.candidates[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw this.#invalid('answer is not JSON');
    }
    const checked = answer.safeParse(parsed);
    if (!checked.success) throw this.#invalid('answer does not fit the schema');
    return checked.data;
  }

  #invalid(what: string): ProviderError {
    return new ProviderError(this.#http.service, 'invalid-response', what);
  }
}

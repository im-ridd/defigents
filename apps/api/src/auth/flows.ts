import { z } from 'zod';

/**
 * A WebAuthn ceremony in progress (challenge + what it is for). Kept server-side for a few
 * minutes and consumed exactly once, so a signed challenge can never be replayed.
 */
const challenge = z.string().min(16);
export const flowSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('setup'),
    challenge,
    userId: z.uuid(),
    /** Null for who comes without a link. */
    tokenHash: z.string().nullable(),
    displayName: z.string(),
    workspaceName: z.string(),
  }),
  z.object({ kind: z.literal('login'), challenge }),
  z.object({ kind: z.literal('device-link'), challenge, userId: z.uuid(), tokenHash: z.string() }),
  z.object({ kind: z.literal('reauth'), challenge, userId: z.uuid(), sessionId: z.uuid() }),
  z.object({ kind: z.literal('add-passkey'), challenge, userId: z.uuid(), sessionId: z.uuid() }),
]);
export type Flow = z.infer<typeof flowSchema>;

/** Port for the short-lived ceremony store (Valkey in production, memory in tests or single process). */
export interface FlowStore {
  save: (id: string, flow: Flow, ttlSeconds: number) => Promise<void>;
  /** Returns and deletes the flow (single use); undefined if missing or expired. */
  take: (id: string) => Promise<Flow | undefined>;
}

export function serializeFlow(flow: Flow): string {
  return JSON.stringify(flow);
}

/** Parses a stored flow; anything unexpected is treated as missing. */
export function parseFlow(raw: string | null): Flow | undefined {
  if (raw === null) return undefined;
  try {
    const result = flowSchema.safeParse(JSON.parse(raw));
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
}

export class MemoryFlowStore implements FlowStore {
  readonly #entries = new Map<string, { raw: string; expiresAt: number }>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  save(id: string, flow: Flow, ttlSeconds: number): Promise<void> {
    this.#purge();
    this.#entries.set(id, { raw: serializeFlow(flow), expiresAt: this.#now() + ttlSeconds * 1000 });
    return Promise.resolve();
  }

  take(id: string): Promise<Flow | undefined> {
    this.#purge();
    const entry = this.#entries.get(id);
    this.#entries.delete(id);
    return Promise.resolve(parseFlow(entry?.raw ?? null));
  }

  #purge(): void {
    const now = this.#now();
    for (const [id, entry] of this.#entries) {
      if (entry.expiresAt <= now) this.#entries.delete(id);
    }
  }
}

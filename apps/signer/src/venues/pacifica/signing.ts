import { ed25519 } from '@noble/curves/ed25519';
import { base58 } from '@scure/base';
import type { Packable } from '../hyperliquid/msgpack.ts';

/**
 * Pacifica's signing scheme (checked against its Python SDK and its API, Agents 8-1): ed25519 over
 * the compact JSON of `{ type, timestamp, expiry_window, data }` with every object's keys sorted.
 */

export interface PacificaMessage {
  type: string;
  /** Milliseconds; with `windowMs`, how long the exchange accepts it. */
  timestamp: number;
  windowMs: number;
  data: Readonly<Record<string, Packable>>;
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== 'object') return value;
  const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
  return Object.fromEntries(entries.map(([key, item]) => [key, sorted(item)]));
}

/** The exact text Pacifica verifies. */
export function pacificaText(message: PacificaMessage): string {
  const { type, timestamp, windowMs, data } = message;
  return JSON.stringify(sorted({ type, timestamp, expiry_window: windowMs, data }));
}

export function signPacifica(message: PacificaMessage, seed: Uint8Array): string {
  return base58.encode(ed25519.sign(new TextEncoder().encode(pacificaText(message)), seed));
}

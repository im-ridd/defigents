/**
 * Records a day of 15-minute BTC candles from Pacifica's public API (Agents 8-4). Nothing is sent.
 * Run by hand: `pnpm --filter @defigents/pacifica record-candle-fixtures`.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PACIFICA, perpAssetId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch } from '@defigents/providers/testing';
import { PACIFICA_READ_STATUSES, PacificaApi, PacificaCandles } from '../src/index.ts';

const STEP_MS = 900_000;
const DAY_MS = 86_400_000;

const recorder = recordingFetch([]);
const http = new HttpClient(new ProviderGate('pacifica', { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }), {
  fetch: recorder.fetch,
  answeredStatuses: PACIFICA_READ_STATUSES,
});
const source = new PacificaCandles({
  id: 'pacifica-candles',
  network: 'mainnet',
  api: new PacificaApi({ http, network: 'mainnet' }),
});

const recordedAt = new Date();
const to = new Date(Math.floor(recordedAt.getTime() / STEP_MS) * STEP_MS);
const from = new Date(to.getTime() - DAY_MS);
const candles = await source.candles({ market: perpAssetId(PACIFICA, 'BTC'), interval: '15m', from, to });
writeFileSync(
  resolve(import.meta.dirname, '../fixtures/pacifica-candles.json'),
  `${preciseJson({ recordedAt, from, to, exchanges: recorder.exchanges }, 2)}\n`,
);
console.warn(`saved fixtures/pacifica-candles.json: ${String(candles.length)} candles`);

/**
 * Records a day of BTC funding rates from Pacifica's public API (Agents 8-5). Nothing is sent.
 * Run by hand: `pnpm --filter @defigents/pacifica record-funding-fixtures`.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PACIFICA, perpAssetId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { ManualClock, preciseJson, recordingFetch } from '@defigents/providers/testing';
import { PACIFICA_READ_STATUSES, PacificaApi, PacificaFundingHistory } from '../src/index.ts';

const HOUR_MS = 3_600_000;

const recorder = recordingFetch([]);
const http = new HttpClient(new ProviderGate('pacifica', { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }), {
  fetch: recorder.fetch,
  answeredStatuses: PACIFICA_READ_STATUSES,
});
const recordedAt = new Date();
const source = new PacificaFundingHistory({
  id: 'pacifica-funding',
  api: new PacificaApi({ http, network: 'mainnet' }),
  // The request says how many hours back it goes: the tests ask from the same moment.
  clock: new ManualClock(recordedAt.getTime()),
});

const to = new Date(Math.floor(recordedAt.getTime() / HOUR_MS) * HOUR_MS - HOUR_MS);
const from = new Date(to.getTime() - 23 * HOUR_MS);
const rates = await source.fundingHistory({ market: perpAssetId(PACIFICA, 'BTC'), from, to });
writeFileSync(
  resolve(import.meta.dirname, '../fixtures/pacifica-funding.json'),
  `${preciseJson({ recordedAt, from, to, exchanges: recorder.exchanges }, 2)}\n`,
);
console.warn(`saved fixtures/pacifica-funding.json: ${String(rates.length)} hours`);

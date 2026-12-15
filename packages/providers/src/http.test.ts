import { describe, expect, it } from 'vitest';
import { DEFAULT_GATE_POLICY, ProviderGate } from './gate.ts';
import { HttpClient } from './http.ts';
import { constantFetch, ManualClock } from './testing/fixtures.ts';

const client = (status: number, answeredStatuses?: readonly number[]) =>
  new HttpClient(new ProviderGate('test', DEFAULT_GATE_POLICY, { clock: new ManualClock() }), {
    fetch: constantFetch(status, { ok: false, description: 'Forbidden: bot was blocked by the user' }),
    answeredStatuses,
  });

describe('HttpClient answered statuses', () => {
  it('hands back the body of an error status the provider explains', async () => {
    await expect(client(403, [403]).json({ url: 'https://example.test' })).resolves.toEqual({
      ok: false,
      description: 'Forbidden: bot was blocked by the user',
    });
  });

  it('still classifies the statuses it was not told about', async () => {
    await expect(client(403).json({ url: 'https://example.test' })).rejects.toMatchObject({ kind: 'auth' });
    await expect(client(401, [403]).json({ url: 'https://example.test' })).rejects.toMatchObject({ kind: 'auth' });
  });
});

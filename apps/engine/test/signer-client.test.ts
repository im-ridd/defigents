import { describe, expect, it } from 'vitest';
import { HttpEngineSigner, SignerRefusedError, SignerUnavailableError } from '../src/signer-client.ts';
import { REF } from './fakes.ts';

const REQUEST = {
  ...REF,
  mandateId: '66666666-6666-4666-8666-666666666666',
  chain: 'eip155:42161',
  transaction: '0x02f8',
};

function signerAnswering(status: number, body: unknown, seen: { url?: string; body?: unknown } = {}) {
  const fetcher: typeof fetch = (input, init) => {
    seen.url = input instanceof URL ? input.href : JSON.stringify(input);
    seen.body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
  return new HttpEngineSigner({ url: 'http://signer.test', token: 't'.repeat(32), fetch: fetcher });
}

describe('HttpEngineSigner swaps (Agents 3-8b)', () => {
  it('passes the transaction with its mandate and keeps the bytes and the hash', async () => {
    const seen: { url?: string; body?: unknown } = {};
    const answer = { signed: '0x02aa', hash: '0xhash', router: '0xr', sold: {}, bought: {} };
    const signer = signerAnswering(200, answer, seen);
    expect(await signer.signSwap(REQUEST)).toEqual({ signed: '0x02aa', hash: '0xhash' });
    expect(seen).toEqual({ url: 'http://signer.test/sign/swap', body: REQUEST });
    await signer.signApproval(REQUEST);
    expect(seen.url).toBe('http://signer.test/sign/approve');
  });

  it('tells a refusal from an outage', async () => {
    const refused = signerAnswering(409, { error: { code: 'CAP_EXCEEDED', message: 'over the daily cap' } });
    await expect(refused.signSwap(REQUEST)).rejects.toBeInstanceOf(SignerRefusedError);
    const locked = signerAnswering(423, { error: { code: 'SIGNER_LOCKED' } });
    await expect(locked.signSwap(REQUEST)).rejects.toBeInstanceOf(SignerUnavailableError);
    const odd = signerAnswering(200, { nothing: true });
    await expect(odd.signApproval(REQUEST)).rejects.toBeInstanceOf(SignerUnavailableError);
  });
});

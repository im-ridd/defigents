import { ARCH, HYPERLIQUID, PACIFICA, type UnsignedVenueAction } from '@defigents/core';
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

const EXPIRES = new Date('2026-12-25T10:00:20Z');

function venueAction(venue: UnsignedVenueAction['venue']): UnsignedVenueAction {
  return {
    venue,
    network: 'mainnet',
    purpose: 'venue-order',
    key: 'trading',
    action: { type: 'order' },
    orderIds: ['order-1'],
    expiresAt: EXPIRES,
  };
}

describe('HttpEngineSigner orders', () => {
  const evm = {
    action: { type: 'order', signed: true },
    nonce: 1,
    signature: { r: `0x${'a'.repeat(64)}`, s: `0x${'b'.repeat(64)}`, v: 27 },
    signer: `0x${'C'.repeat(40)}`,
    expiresAfter: EXPIRES.getTime(),
  };
  const solana = {
    ...evm,
    signature: '5'.repeat(87),
    signer: 'SysvarC1ock11111111111111111111111111111111',
  };
  const sign = (venue: UnsignedVenueAction['venue'], answer: unknown) =>
    signerAnswering(200, answer).signOrder({ ...REF, venue, network: 'mainnet' }, null, venueAction(venue));

  it('reads the signatures of both kinds of venue', async () => {
    expect(await sign(HYPERLIQUID, evm)).toMatchObject({
      signature: `0x${'a'.repeat(64)}${'b'.repeat(64)}1b`,
      signer: `0x${'c'.repeat(40)}`,
      expiresAfter: EXPIRES.getTime(),
    });
    expect(await sign(PACIFICA, solana)).toMatchObject({ signature: solana.signature, signer: solana.signer });
  });

  it('reads the hex signatures of Arch, whose orders have their expiry inside', async () => {
    const arch = { ...evm, signature: 'ab'.repeat(64), signer: 'c3'.repeat(32), expiresAfter: null };
    const seen: { url?: string; body?: unknown } = {};
    const signer = signerAnswering(200, arch, seen);
    const wallet = { ...REF, venue: ARCH, network: 'mainnet' } as const;
    const order = { ...venueAction(ARCH), expiresAt: null };
    expect(await signer.signOrder(wallet, null, order)).toMatchObject({
      signature: arch.signature,
      signer: arch.signer,
      expiresAfter: null,
    });
    expect(await signer.signRenewal(wallet, 4)).toEqual(arch);
    expect(seen).toEqual({ url: 'http://signer.test/venues/agent-renew', body: { ...wallet, nonce: 4 } });
  });

  it('takes an expiry a little later on Pacifica only, never earlier', async () => {
    const at = (ms: number) => ({ expiresAfter: EXPIRES.getTime() + ms });
    expect(await sign(PACIFICA, { ...solana, ...at(3) })).toMatchObject(at(3));
    for (const answer of [
      { ...solana, ...at(-1) },
      { ...solana, ...at(5001) },
      { ...solana, expiresAfter: null },
      { ...evm, ...at(3) },
    ]) {
      await expect(sign(PACIFICA, answer)).rejects.toBeInstanceOf(SignerUnavailableError);
    }
  });
});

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

describe('HttpEngineSigner deposit addresses', () => {
  const gasWallet = { evm: '0x01', solana: 'So1' };

  it('asks who pays the gas, and signs a step for the ticket alone', async () => {
    const seen: { url?: string; body?: unknown } = {};
    const status = { phrase: 'confirmed', paused: false, gasWallet };
    expect(await signerAnswering(200, status, seen).depositsStatus()).toEqual({ paused: false, gasWallet });
    expect(seen).toEqual({ url: 'http://signer.test/deposits/status', body: undefined });
    const signed = { signed: '0x02', hash: '0xaa' };
    const request = { ticketId: 'ticket', transaction: '0x01' };
    expect(await signerAnswering(200, signed, seen).signDepositStep('refund', request)).toEqual(signed);
    expect(seen).toEqual({ url: 'http://signer.test/deposits/sign/refund', body: request });
  });

  it('tells a refusal from a signer that cannot sign now', async () => {
    const request = { ticketId: 'ticket', transaction: '0x01' };
    const answer = (status: number, code: string) =>
      signerAnswering(status, { error: { code, message: 'no' } }).signDepositStep('swap', request);
    await expect(answer(409, 'DEPOSITS_PAUSED')).rejects.toBeInstanceOf(SignerRefusedError);
    await expect(answer(423, 'SIGNER_LOCKED')).rejects.toBeInstanceOf(SignerUnavailableError);
    await expect(signerAnswering(200, { phrase: 'none' }).depositsStatus()).rejects.toBeInstanceOf(
      SignerUnavailableError,
    );
  });
});

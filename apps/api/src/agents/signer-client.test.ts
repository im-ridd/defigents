import { TransferRefusedError } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import {
  DestinationNotAllowedError,
  InvalidSecretError,
  MandateRefusedError,
  NotFoundError,
  OwnSwapsOffError,
  PlatformLimitError,
  SignerLockedError,
  SignerRefusedError,
  SignerSetupError,
  SignerUnavailableError,
  TooManyAttemptsError,
  TradingNotEnabledError,
  WalletPausedError,
  WalletStateError,
  WrongPassphraseError,
} from '../errors.ts';
import { HttpSigner, noSigner, SignerRequestError } from './signer-client.ts';

const TOKEN = 'x'.repeat(40);
const REF = { tenantId: '11111111-1111-4111-8111-111111111111', walletId: '22222222-2222-4222-8222-222222222222' };

interface Seen {
  url: string;
  method: string | undefined;
  headers: Record<string, string>;
  body: unknown;
}

function fakeFetch(status: number, answer: unknown, seen: Seen[] = []): typeof fetch {
  return (input, init) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    seen.push({ url: input instanceof Request ? input.url : input.toString(), method: init?.method, headers, body });
    return Promise.resolve(Response.json(answer, { status }));
  };
}

const signerWith = (fetchFn: typeof fetch): HttpSigner =>
  new HttpSigner({ url: 'http://localhost:3002', token: TOKEN, fetch: fetchFn });

describe('HttpSigner', () => {
  it('sends the bearer token and the JSON body to the right path', async () => {
    const seen: Seen[] = [];
    const answer = { phrase: 'a b c', addresses: { evm: '0xabc' }, confirmPositions: [2, 9] };
    const created = await signerWith(fakeFetch(200, answer, seen)).createWallet(REF);
    expect(created).toEqual(answer);
    expect(seen).toEqual([
      {
        url: 'http://localhost:3002/wallets/create',
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
        body: REF,
      },
    ]);
  });

  it('reads the state with a GET without a body', async () => {
    const seen: Seen[] = [];
    expect(await signerWith(fakeFetch(200, { state: 'locked' }, seen)).state()).toBe('locked');
    expect(seen[0]).toMatchObject({ url: 'http://localhost:3002/status', method: 'GET', body: undefined });
  });

  it.each([
    ['SIGNER_LOCKED', 423, SignerLockedError],
    ['WRONG_PASSPHRASE', 403, WrongPassphraseError],
    ['TOO_MANY_ATTEMPTS', 429, TooManyAttemptsError],
    ['INVALID_SECRET', 422, InvalidSecretError],
    ['NOT_INITIALIZED', 409, SignerSetupError],
    ['KEY_NOT_FOUND', 404, NotFoundError],
    ['WALLET_NOT_FOUND', 404, NotFoundError],
    ['INTERNAL', 500, SignerUnavailableError],
    ['UNAUTHORIZED', 401, SignerRequestError],
  ])('turns %s into the API error', async (code, status, type) => {
    const signer = signerWith(fakeFetch(status, { error: { code, message: 'signer message' } }));
    await expect(signer.unlock('passphrase')).rejects.toBeInstanceOf(type);
  });

  it('asks for a transfer signature and reads what the signer says the transaction pays', async () => {
    const seen: Seen[] = [];
    const answer = { signed: '0x02aa', hash: '0xbb', recipient: '0xcc', token: null, amount: '5' };
    const request = { ...REF, family: 'eip155' as const, chainId: 42_161, transaction: '0x02', destination: '0xcc' };
    expect(await signerWith(fakeFetch(200, answer, seen)).signTransfer(request)).toEqual(answer);
    expect(seen[0]).toMatchObject({ url: 'http://localhost:3002/sign/transfer', body: request });
  });

  it("turns the signer's refusals of a transfer into the API's errors, with its reason", async () => {
    const request = { ...REF, family: 'solana' as const, transaction: 'AQ==', destination: 'x' };
    const refuse = (code: string, status: number) =>
      signerWith(fakeFetch(status, { error: { code, message: 'only a plain transfer can be signed' } }))
        .signTransfer(request)
        .catch((error: unknown) => error);
    const refused = await refuse('TX_REFUSED', 422);
    expect(refused).toBeInstanceOf(TransferRefusedError);
    expect((refused as Error).message).toMatch(/only a plain transfer/u);
    expect(await refuse('DESTINATION_NOT_ALLOWED', 403)).toBeInstanceOf(DestinationNotAllowedError);
    expect(await refuse('WALLET_PAUSED', 423)).toBeInstanceOf(WalletPausedError);
  });

  it('asks the signer for venue actions and reads back exactly what goes to the venue', async () => {
    const venueRef = { ...REF, venue: 'venue:hyperliquid', network: 'testnet' as const };
    const signed = {
      action: { type: 'withdraw3', amount: '25.5' },
      nonce: 1_797_336_000_001,
      signature: { r: `0x${'1'.repeat(64)}`, s: `0x${'2'.repeat(64)}`, v: 28 },
      expiresAfter: null,
      signer: '0x9858effd232b4033e47d90003d41ec34ecaeda94',
    };
    const seen: Seen[] = [];
    // The signing address is not part of what goes to the venue: it is left out.
    expect(await signerWith(fakeFetch(200, signed, seen)).signVenueWithdraw(venueRef, '25.5')).toEqual({
      action: signed.action,
      nonce: signed.nonce,
      signature: signed.signature,
      expiresAfter: null,
    });
    expect(seen[0]).toMatchObject({
      url: 'http://localhost:3002/sign/venue-withdraw',
      body: { ...venueRef, amount: '25.5' },
    });
    const approval = { agentAddress: `0x${'a'.repeat(40)}`, pending: false, actions: [signed] };
    expect(await signerWith(fakeFetch(200, approval)).approveVenueAgent(venueRef)).toMatchObject({
      agentAddress: approval.agentAddress,
      pending: false,
      actions: [{ action: signed.action, nonce: signed.nonce, signature: signed.signature }],
    });
    // Where the wallet registers the key itself there is nothing to post; the service refuses it elsewhere.
    expect(await signerWith(fakeFetch(200, { ...approval, actions: [] })).approveVenueAgent(venueRef)).toMatchObject({
      actions: [],
    });
    expect(await signerWith(fakeFetch(200, { address: null })).venueTradingAddress(venueRef)).toBeNull();
    await expect(
      signerWith(fakeFetch(200, { ...signed, signature: { r: '0x1', s: '0x2', v: 27 } })).signVenueWithdraw(
        venueRef,
        '1',
      ),
    ).rejects.toBeInstanceOf(SignerRequestError);
  });

  it('reads a Pacifica approval, and confirms the key once the venue took it', async () => {
    const venueRef = { ...REF, venue: 'venue:pacifica', network: 'mainnet' as const };
    const agentAddress = 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk';
    const step = {
      action: { type: 'bind_agent_wallet', data: { agent_wallet: agentAddress } },
      nonce: 1_798_200_000_001,
      signature: '3'.repeat(88),
      expiresAfter: 1_798_200_030_001,
    };
    const approval = { agentAddress, pending: true, actions: [step] };
    expect(await signerWith(fakeFetch(200, approval)).approveVenueAgent(venueRef)).toEqual(approval);
    const seen: Seen[] = [];
    await signerWith(fakeFetch(200, { ok: true }, seen)).confirmVenueAgent(venueRef, agentAddress);
    expect(seen[0]).toMatchObject({
      url: 'http://localhost:3002/venues/agent-confirm',
      body: { ...venueRef, address: agentAddress },
    });
  });

  it.each([
    ['ACTION_REFUSED', 422, SignerRefusedError],
    ['MANDATE_REFUSED', 403, MandateRefusedError],
    ['PLATFORM_LIMIT', 429, PlatformLimitError],
    ['NO_TRADING_KEY', 409, TradingNotEnabledError],
    ['WALLET_PAUSED', 423, WalletPausedError],
  ])("turns the signer's %s on a venue into the API error", async (code, status, type) => {
    const venueRef = { ...REF, venue: 'venue:hyperliquid', network: 'mainnet' as const };
    const signer = signerWith(
      fakeFetch(status, { error: { code, message: 'this signer signs only for the testnet' } }),
    );
    await expect(signer.approveVenueAgent(venueRef)).rejects.toBeInstanceOf(type);
  });

  it('opens a deposit address with the terms as they are, until a given time', async () => {
    const seen: Seen[] = [];
    const address = '0x52908400098527886E0F7030069857D2E4169EE7';
    const terms = {
      id: REF.walletId,
      tenantId: REF.tenantId,
      chain: 'eip155:1',
      sellAsset: 'a',
      buyAsset: 'b',
      sellAmount: '10',
      minBuy: '9',
      recipient: 'r',
      refundTo: 'f',
      feeBps: 12,
      feeTo: '0x8617E340B3D01FA5F11F306F4090FD50E238070D',
      repayBps: 7,
    };
    const expiresAt = new Date('2026-12-30T10:00:00Z');
    expect(await signerWith(fakeFetch(200, { address }, seen)).openTicket({ ...terms, expiresAt })).toBe(address);
    expect(seen[0]).toMatchObject({
      url: 'http://localhost:3002/deposits/open',
      body: { ...terms, expiresAt: '2026-12-30T10:00:00.000Z' },
    });
  });

  it('reads the deposit addresses, and refuses a gas wallet with half of its addresses', async () => {
    const caps = { perSwap: '500', perDay: '2000', gasPerDay: '20', fundPerDay: '50' };
    const limits = { ...caps, swappedToday: '0', gasToday: '0.12', fundedToday: '0' };
    const status = { phrase: 'confirmed', paused: false, gasWallet: { evm: '0xabc', solana: 'abc' }, limits };
    expect(await signerWith(fakeFetch(200, status)).depositsStatus()).toEqual(status);
    const half = signerWith(fakeFetch(200, { ...status, gasWallet: { evm: '0xabc' } }));
    await expect(half.depositsStatus()).rejects.toBeInstanceOf(SignerRequestError);
  });

  it.each([
    ['DEPOSITS_NOT_READY', 409, OwnSwapsOffError],
    ['DEPOSITS_PAUSED', 423, OwnSwapsOffError],
    ['PHRASE_EXISTS', 409, WalletStateError],
    ['TICKET_REFUSED', 422, SignerRefusedError],
  ])("turns the signer's %s on a deposit address into the API error", async (code, status, type) => {
    const signer = signerWith(fakeFetch(status, { error: { code, message: 'no' } }));
    await expect(signer.createDepositPhrase()).rejects.toBeInstanceOf(type);
  });

  it('calls a network failure or a timeout unavailable', async () => {
    const refused: typeof fetch = () => Promise.reject(new TypeError('fetch failed'));
    await expect(signerWith(refused).lock()).rejects.toBeInstanceOf(SignerUnavailableError);
  });

  it('never repeats an unexpected answer, which may hold a phrase', async () => {
    const leak = 'secret words that must not travel';
    const signer = signerWith(fakeFetch(200, { phrase: leak }));
    const error: unknown = await signer.exportWallet(REF).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SignerRequestError);
    expect(String(error)).not.toContain(leak);
  });

  it('without a configured signer, everything is unavailable', async () => {
    await expect(noSigner.state()).rejects.toBeInstanceOf(SignerUnavailableError);
    await expect(noSigner.createWallet(REF)).rejects.toBeInstanceOf(SignerUnavailableError);
  });
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ARCH_ROUTES, VenueRefusedError, type ArchTransaction } from '@defigents/core';
import type { FetchFn } from '@defigents/providers';
import {
  describeVenueAccountsContract,
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import {
  ARCH_API_URL,
  ARCH_BRIDGE_URL,
  ARCH_FAUCET_URL,
  ARCH_RPC_URL,
  AUSD,
  ausdAccountOf,
  BRIDGE_PROGRAM,
  fromHex,
  TOKEN_PROGRAM,
  tradingAccountOf,
  withdrawalOf,
} from './network.ts';
import { withdrawableOf } from './money.ts';
import { NO_ACCOUNT, TRADING_ACCOUNT } from './test-addresses.ts';
import { archOf } from './testing.ts';

const fixture = parsePreciseJson(readFileSync(resolve(import.meta.dirname, '../fixtures/arch.json'), 'utf8')) as {
  recordedAt: string;
  depositAt: string;
  exchanges: RecordedExchange[];
};
const recorded = replayFetch(fixture.exchanges);
const depositAt = new Date(fixture.depositAt);

const TXID = 'c'.repeat(64);
const NODE_SYSTEM = '00'.repeat(32);

/** Answers by the end of the address, or by the method of the chain's node; each list in order, the last one kept. */
function answering(answers: Readonly<Record<string, readonly (readonly [number, unknown])[]>>): {
  readonly fetch: FetchFn;
  readonly asked: { readonly name: string; readonly body: unknown; readonly token: string | null }[];
} {
  const asked: { name: string; body: unknown; token: string | null }[] = [];
  const left = new Map(Object.entries(answers).map(([name, list]) => [name, [...list]]));
  const fetch: FetchFn = (url, init) => {
    const body = init.body === undefined ? undefined : (JSON.parse(init.body as string) as { method: string });
    const name = url === ARCH_RPC_URL ? (body?.method ?? '') : url;
    asked.push({ name, body, token: new Headers(init.headers).get('authorization') });
    const list = left.get(name);
    const next = list && list.length > 1 ? list.shift() : list?.[0];
    return next ? Promise.resolve(jsonResponse(next[0], next[1])) : Promise.reject(new Error(`no answer for ${name}`));
  };
  return { fetch, asked };
}
const rpc = (result: unknown) => [200, { jsonrpc: '2.0', id: 1, result }] as const;
const rpcError = (code: number, message: string) => [200, { jsonrpc: '2.0', id: 1, error: { code, message } }] as const;
const account = (owner: string, data: Buffer, lamports = 0) =>
  rpc({ lamports, owner: [...fromHex(owner)], data: [...data] });
const money = (fetch: FetchFn) => archOf(fetch, new ManualClock()).money;

const transaction: ArchTransaction = {
  version: 0,
  signatures: ['0102'],
  message: {
    header: { num_required_signatures: 1, num_readonly_signed_accounts: 0, num_readonly_unsigned_accounts: 1 },
    account_keys: ['0a', '0b'],
    recent_blockhash: '0c',
    instructions: [{ program_id_index: 1, accounts: [0], data: '05ff' }],
  },
};

describeVenueAccountsContract('ArchVenueAccounts', {
  create: (fetch, clock) => archOf(fetch, clock).accounts,
  account: { address: TRADING_ACCOUNT, fetch: recorded },
  keepsValues: false,
  deposits: { address: NO_ACCOUNT, since: depositAt, fetch: recorded },
});

describe('ArchVenueAccounts', () => {
  it('reads a wallet that never deposited as empty', async () => {
    const overview = await archOf(recorded).accounts.overview(NO_ACCOUNT);
    expect(overview).toMatchObject({ equity: '0', withdrawable: '0', spotQuote: '0', positions: [] });
  });

  it('reads a position in coins, from lots', async () => {
    const { positions } = await archOf(recorded).accounts.overview(TRADING_ACCOUNT);
    const body = fixture.exchanges.find((e) => e.request.url.endsWith(`account=${TRADING_ACCOUNT}`))?.response.body;
    const [first] = (body as { positions: { size: number; mark_price: number; entry_price: number }[] }).positions;
    if (!first || !positions[0]) throw new Error('no position');
    expect(positions[0].market).toBe('venue:arch/perp:BTC');
    expect(positions[0].side).toBe(first.size < 0 ? 'short' : 'long');
    // A coin of BTC is a million lots, and a dollar a million atoms: the price of a lot is the price of a coin.
    expect(Number(positions[0].size)).toBeCloseTo(Math.abs(first.size) / 1e6, 9);
    expect(positions[0].entryPrice).toBe(String(first.entry_price));
    expect(Number(positions[0].value)).toBeCloseTo((Math.abs(first.size) * first.mark_price) / 1e6, 5);
  });

  it("counts an isolated position's own margin as used, which Arch's figure leaves out", async () => {
    const isolated: FetchFn = async (url, init) => {
      const answer = await recorded(url, init);
      if (!url.endsWith(`/v2/account?account=${TRADING_ACCOUNT}`)) return answer;
      const body = (await answer.json()) as { positions: object[] };
      const positions = body.positions.map((p, i) => ({ ...p, isolated: i === 0, margin: i === 0 ? 18_860_000 : 0 }));
      return jsonResponse(200, { ...body, initial_margin: 1_000_000, positions });
    };
    await expect(archOf(isolated).accounts.overview(TRADING_ACCOUNT)).resolves.toMatchObject({ marginUsed: '19.86' });
  });

  it('counts only what the bridge paid in, and only from the moment asked', async () => {
    const { accounts } = archOf(recorded);
    const credits = await accounts.deposits(NO_ACCOUNT, depositAt);
    expect(credits).toHaveLength(1);
    expect(credits[0]?.at).toEqual(depositAt);
    await expect(accounts.deposits(NO_ACCOUNT, new Date(depositAt.getTime() + 1))).resolves.toEqual([]);
  });
});

describe('the money on Arch', () => {
  it('reads what can leave, the ARCH, and the number of the next withdrawal', async () => {
    const read = await money(recorded).money(TRADING_ACCOUNT);
    expect(read.withdrawable).toBeGreaterThan(0n);
    expect(read.gas).toBeGreaterThan(0n);
    expect(read.sequence).toBeGreaterThan(0n);
    expect(read.holdsAusd).toBe(true);
    await expect(money(recorded).money(NO_ACCOUNT)).resolves.toEqual({
      withdrawable: 0n,
      inWallet: 0n,
      gas: 0n,
      holdsAusd: false,
      sequence: 0n,
    });
  });

  it('lets out only what is free and already settled', () => {
    const of = (free: bigint, settled: bigint, pending: bigint) =>
      withdrawableOf({
        ...{
          free_collateral: free,
          settled,
          pending,
          equity: 0n,
          initial_margin: 0n,
          withdraw_seq: 0n,
          positions: [],
          orders: [],
        },
      });
    expect(of(50n, 100n, 0n)).toBe(50n);
    expect(of(120n, 100n, 30n)).toBe(100n);
    expect(of(90n, 100n, -30n)).toBe(70n);
    expect(of(-5n, 100n, 0n)).toBe(0n);
  });

  it('reads the aUSD a wallet holds, and a closed account as none', async () => {
    const held = Buffer.alloc(165);
    fromHex(AUSD).copy(held);
    held.writeBigUInt64LE(12_345_678n, 64);
    const holding = answering({ read_account_info: [account(TOKEN_PROGRAM, held)] });
    await expect(money(holding.fetch).ausd(NO_ACCOUNT)).resolves.toBe(12_345_678n);
    expect(holding.asked[0]?.body).toMatchObject({ params: [...fromHex(ausdAccountOf(NO_ACCOUNT))] });
    const closed = answering({ read_account_info: [account(NODE_SYSTEM, Buffer.alloc(0))] });
    await expect(money(closed.fetch).ausd(NO_ACCOUNT)).resolves.toBeNull();
    const other = answering({ read_account_info: [account(TOKEN_PROGRAM, Buffer.alloc(165))] });
    await expect(money(other.fetch).ausd(NO_ACCOUNT)).rejects.toThrow(/invalid aUSD/);
  });

  it("tells the market maker's money and what it is exposed to", async () => {
    const { capital, exposure } = await money(recorded).maker();
    expect(Number(capital)).toBeGreaterThan(0);
    expect(Number(exposure)).toBeGreaterThan(0);
  });

  it('follows a withdrawal of the bridge by its own address', async () => {
    const at = (state: number) => {
      const data = Buffer.alloc(253);
      data[0] = 9;
      data[200] = state;
      return account(BRIDGE_PROGRAM, data);
    };
    const { fetch, asked } = answering({
      read_account_info: [rpcError(404, 'account not found'), at(0), at(1), at(2), at(7)],
    });
    const arch = money(fetch);
    await expect(arch.withdrawal(NO_ACCOUNT, 7n)).resolves.toBe('missing');
    await expect(arch.withdrawal(NO_ACCOUNT, 7n)).resolves.toBe('pending');
    await expect(arch.withdrawal(NO_ACCOUNT, 7n)).resolves.toBe('paid');
    await expect(arch.withdrawal(NO_ACCOUNT, 7n)).resolves.toBe('returned');
    await expect(arch.withdrawal(NO_ACCOUNT, 7n)).rejects.toThrow(/invalid withdrawal/);
    expect(asked[0]?.body).toMatchObject({ params: [...fromHex(withdrawalOf(NO_ACCOUNT, 7n))] });
    expect(withdrawalOf(NO_ACCOUNT, 8n)).not.toBe(withdrawalOf(NO_ACCOUNT, 7n));
    expect(tradingAccountOf(NO_ACCOUNT)).toHaveLength(64);
  });
});

describe('the bridge of Arch', () => {
  const config = fixture.exchanges.find((e) => e.request.url === `${ARCH_BRIDGE_URL}/config`)?.response.body as {
    pauses: { deposits_paused: boolean; withdrawals_paused: boolean };
    routes: Record<string, unknown>[];
  };
  const stateWith = (over: Partial<typeof config>) =>
    money(answering({ [`${ARCH_BRIDGE_URL}/config`]: [[200, { ...config, ...over }]] }).fetch).bridge();

  it('is open while its terms are the ones the app states', async () => {
    await expect(money(recorded).bridge()).resolves.toEqual({ deposits: true, withdrawals: true });
    const paused = { deposits_paused: true, withdrawals_paused: false };
    await expect(stateWith({ pauses: paused })).resolves.toEqual({ deposits: false, withdrawals: true });
    const dearer = config.routes.map((r) => ({ ...r, withdrawal_fee: '5000000' }));
    await expect(stateWith({ routes: dearer })).resolves.toEqual({ deposits: true, withdrawals: false });
    const higher = config.routes.map((r) => ({ ...r, minimum_deposit: '50000000' }));
    await expect(stateWith({ routes: higher })).resolves.toEqual({ deposits: false, withdrawals: true });
    await expect(stateWith({ routes: [] })).resolves.toEqual({ deposits: false, withdrawals: false });
  });

  const challenges = `${ARCH_BRIDGE_URL}/auth/challenges`;
  const sessions = `${ARCH_BRIDGE_URL}/auth/sessions`;
  const deposit = (routeId: number): string => `${ARCH_BRIDGE_URL}/deposit/${String(routeId)}`;

  it('takes the number and the time out of its sign-in text', async () => {
    const message = ['aUSD Bridge Authentication', `Nonce: ${'d'.repeat(64)}`, 'Issued At: 1798396523'].join('\n');
    const asked = answering({ [challenges]: [[200, { challenge_token: 't', message }]] });
    const challenge = { token: 't', nonce: 'd'.repeat(64), issuedAt: 1_798_396_523 };
    await expect(money(asked.fetch).challenge(NO_ACCOUNT)).resolves.toEqual(challenge);
    const odd = answering({ [challenges]: [[200, { challenge_token: 't', message: 'Sign here' }]] });
    await expect(money(odd.fetch).challenge(NO_ACCOUNT)).rejects.toThrow(/sign-in text/);
  });

  const EVM = 'AB'.repeat(20);
  const SOLANA = 'So11111111111111111111111111111111111111112';
  const addresses = (evm: (routeId: number) => string) =>
    Object.fromEntries(
      ARCH_ROUTES.map((r) => [
        deposit(r.routeId),
        [[200, { address: r.family === 'solana' ? SOLANA : evm(r.routeId) }] as const],
      ]),
    );
  const session = [[201, { access_token: 'secret', expires_at: 'later' }] as const];
  const signedIn = { token: 't', signature: 'ff' };

  it('gives one address for the EVM networks and one for Solana, credited to the trading account', async () => {
    const { fetch, asked } = answering({ [sessions]: session, ...addresses(() => EVM) });
    const got = await money(fetch).depositAddresses(signedIn);
    expect(got).toEqual({ eip155: `0x${EVM.toLowerCase()}`, solana: SOLANA });
    const routes = asked.slice(1);
    expect(routes).toHaveLength(ARCH_ROUTES.length);
    for (const { body, token } of routes) {
      expect(body).toEqual({ destination: 'perps' });
      expect(token).toBe('Bearer secret');
    }
  });

  it('gives none when the networks do not agree, or the sign-in is refused', async () => {
    const differ = answering({ [sessions]: session, ...addresses((id) => String(id % 10).repeat(40)) });
    await expect(money(differ.fetch).depositAddresses(signedIn)).rejects.toThrow(/deposit addresses/);
    const refused = answering({ [sessions]: [[401, { error: 'invalid_signature' }]] });
    await expect(money(refused.fetch).depositAddresses(signedIn)).rejects.toBeInstanceOf(VenueRefusedError);
  });

  it('asks its distributor for the ARCH of the network fees', async () => {
    const claim = async (status: number, body: unknown) =>
      money(answering({ [`${ARCH_FAUCET_URL}/claim`]: [[status, body]] }).fetch).claimGas(NO_ACCOUNT);
    await expect(claim(202, { status: 'unconfirmed', txid: TXID, lamports: 1 })).resolves.toBe('sent');
    await expect(claim(409, { error: { code: 'already_claimed', message: '' } })).resolves.toBe('already-given');
    await expect(claim(403, { error: { code: 'not_eligible', message: '' } })).resolves.toBe('refused');
    await expect(claim(503, { error: { code: 'not_configured', message: '' } })).rejects.toThrow(/503/);
  });
});

describe('transactions on Arch', () => {
  const processed = (type: string, message?: string) => rpc({ status: { type, message } });

  it('goes to the chain in numbers, and is followed to its end', async () => {
    const { fetch, asked } = answering({
      send_transaction: [rpc(TXID)],
      get_processed_transaction: [rpcError(404, 'not found'), processed('processing'), processed('Processed')],
    });
    await expect(money(fetch).send(transaction, 'chain')).resolves.toBe('done');
    expect(asked[0]?.body).toMatchObject({
      params: {
        version: 0,
        signatures: [[1, 2]],
        message: {
          account_keys: [[10], [11]],
          recent_blockhash: [12],
          instructions: [{ program_id_index: 1, accounts: [0], data: [5, 255] }],
        },
      },
    });
    expect(asked.slice(1).map((a) => a.body)).toEqual(Array(3).fill(expect.objectContaining({ params: TXID })));
  });

  it('knows a refusal from an outcome not known yet', async () => {
    const send = (answers: Parameters<typeof answering>[0], via: 'chain' | 'exchange' = 'chain') =>
      money(answering(answers).fetch).send(transaction, via);
    const refused = { send_transaction: [rpcError(-32_000, 'Recent blockhash is unknown')] };
    await expect(send(refused)).rejects.toBeInstanceOf(VenueRefusedError);
    const upstream = send({ send_transaction: [rpcError(-32_001, 'upstream')] });
    await expect(upstream).rejects.not.toBeInstanceOf(VenueRefusedError);
    const twice = { send_transaction: [rpcError(-32_000, 'transaction already exists in pool')] };
    await expect(send(twice)).resolves.toBe('sent');
    const failed = { send_transaction: [rpc(TXID)], get_processed_transaction: [processed('failed', 'error 0x18')] };
    await expect(send(failed)).rejects.toThrow('error 0x18');
    const silent = { send_transaction: [rpc(TXID)], get_processed_transaction: [[502, null] as const] };
    await expect(send(silent)).resolves.toBe('sent');
  });

  it('leaves the trading account through the exchange, which signs it too', async () => {
    const path = `${ARCH_API_URL}/withdraw`;
    const taken = answering({
      [path]: [[200, { txid: TXID }]],
      get_processed_transaction: [processed('processed')],
    });
    await expect(money(taken.fetch).send(transaction, 'exchange')).resolves.toBe('done');
    expect(taken.asked[0]?.body).toMatchObject({ transaction: { signatures: [[1, 2]] } });
    const refused = answering({ [path]: [[422, { error: 'withdraw_seq_mismatch', message: 'Already withdrawn' }]] });
    await expect(money(refused.fetch).send(transaction, 'exchange')).rejects.toThrow('Already withdrawn');
  });
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress, type HistoryRequest, type LedgerTransaction } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderError, ProviderGate } from '@defigents/providers';
import { ManualClock, parsePreciseJson, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { CRONOS_POS } from './chain.ts';
import { CryptoOrgExplorer, explorerMovements, type CosmosArchive, type ExplorerTx } from './crypto-org-explorer.ts';
import { CosmosHistory } from './history.ts';
import { CosmosLcd } from './lcd.ts';
import { CRO_VALIDATOR_ACCOUNT } from './test-wallets.ts';

const exchanges = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/crypto-org-explorer.json'), 'utf8'),
) as RecordedExchange[];
const http = (recorded: readonly RecordedExchange[]) =>
  new HttpClient(new ProviderGate('crypto-org-explorer', DEFAULT_GATE_POLICY, { clock: new ManualClock() }), {
    fetch: replayFetch(recorded),
  });
const explorer = (recorded: readonly RecordedExchange[] = exchanges) =>
  new CryptoOrgExplorer({ http: http(recorded), chain: CRONOS_POS, pageSize: 40 });

const ME = CRO_VALIDATOR_ACCOUNT;
const OTHER = 'cro17d5xgxjjdjvw9stkv3azxkq6fnkxu4mph7n6ds';
const coin = (amount: string) => ({ denom: 'basecro', amount });
const row = (messages: ExplorerTx['messages'], extra: Partial<ExplorerTx> = {}): ExplorerTx => ({
  blockHeight: 100,
  blockTime: '2024-03-01T10:00:00.123456789Z',
  hash: 'A'.repeat(64),
  success: true,
  fee: [coin('5000')],
  feePayer: '',
  messages,
  ...extra,
});
const read = (tx: ExplorerTx): LedgerTransaction => explorerMovements(tx, ME, CRONOS_POS, 'cronospos-history');

describe('CryptoOrgExplorer', () => {
  it("reads an account's transactions oldest first, page by page, until the last one", async () => {
    const first = await explorer().page(ME, 1, 'cronospos-history');
    expect(first.last).toBe(false);
    expect(first.transactions).toHaveLength(40);
    // The account's first transaction: 4.3 CRO received, the fee paid by the sender.
    expect(first.transactions[0]).toMatchObject({
      chainId: CRONOS_POS.chainId,
      blockNumber: 9_541_258n,
      kind: 'receive',
      movements: [{ assetId: CRONOS_POS.native, delta: 430_000_000n }],
      fee: null,
      counterparty: OTHER,
      source: 'cronospos-history',
    });
    expect(first.transactions[0]?.timestamp.toISOString()).toBe('2023-01-19T22:49:58.620Z');
    const heights = first.transactions.map((t) => t.blockNumber);
    expect(heights).toEqual(heights.toSorted((a, b) => (a < b ? -1 : 1)));
    const last = await explorer().page(ME, 6, 'cronospos-history');
    expect(last.last).toBe(true);
  });

  it('rejects an answer it does not recognise', async () => {
    const broken = exchanges.slice(0, 1).map((e) => ({ ...e, response: { ...e.response, body: { result: 'no' } } }));
    await expect(explorer(broken).page(ME, 1, 'cronospos-history')).rejects.toBeInstanceOf(ProviderError);
  });
});

describe('explorerMovements', () => {
  it('reads payments sent and received, the fee only when the wallet signed', () => {
    const sent = read(
      row([
        { type: '/cosmos.bank.v1beta1.MsgSend', content: { fromAddress: ME, toAddress: OTHER, amount: [coin('700')] } },
      ]),
    );
    expect(sent).toMatchObject({ kind: 'send', movements: [{ delta: -700n }], fee: 5000n, counterparty: OTHER });
    const received = read(
      row([
        { type: '/cosmos.bank.v1beta1.MsgSend', content: { fromAddress: OTHER, toAddress: ME, amount: [coin('700')] } },
      ]),
    );
    expect(received).toMatchObject({ kind: 'receive', movements: [{ delta: 700n }], fee: null });
  });

  it('counts claimed rewards and commission, and the rewards a delegation claims, as rewards', () => {
    const claim = read(
      row([
        {
          type: '/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward',
          content: { delegatorAddress: ME, amount: [coin('117')] },
        },
        {
          type: '/cosmos.distribution.v1beta1.MsgWithdrawValidatorCommission',
          content: { recipientAddress: ME, amount: [coin('883')] },
        },
      ]),
    );
    expect(claim).toMatchObject({ kind: 'reward', movements: [{ delta: 1000n }], fee: 5000n });
    const delegate = read(
      row([
        {
          type: '/cosmos.staking.v1beta1.MsgDelegate',
          content: { delegatorAddress: ME, amount: coin('100000000'), autoClaimedRewards: coin('226606') },
        },
      ]),
    );
    expect(delegate).toMatchObject({ kind: 'reward', movements: [{ delta: 226_606n }] });
    const restake = read(
      row([{ type: '/cosmos.staking.v1beta1.MsgDelegate', content: { delegatorAddress: ME, amount: coin('5') } }]),
    );
    expect(restake).toMatchObject({ kind: 'stake', movements: [], fee: 5000n });
  });

  it('reads IBC transfers out, and CRO coming home', () => {
    const out = read(
      row([
        {
          type: '/ibc.applications.transfer.v1.MsgTransfer',
          content: {
            params: { sender: ME, receiver: 'crc1rychv980zc64hj9r484prj9etd79enegrn8x6z', token: coin('1300') },
          },
        },
      ]),
    );
    expect(out).toMatchObject({ kind: 'send', movements: [{ delta: -1300n }], fee: 5000n });
    const home = (denom: string) =>
      read(
        row([
          {
            type: '/ibc.core.channel.v1.MsgRecvPacket',
            content: {
              params: { maybeMsgTransfer: { receiver: ME, sender: 'osmo1xyz', denom, amount: '1266', success: true } },
            },
          },
        ]),
      );
    expect(home('transfer/channel-5/basecro')).toMatchObject({
      kind: 'receive',
      movements: [{ delta: 1266n }],
      fee: null,
    });
    // Another chain's token arriving is not CRO.
    expect(home('uosmo').movements).toEqual([]);
  });

  it('keeps only the fee of a failed transaction, and leaves what someone else ran to the reconciliation', () => {
    const failed = read(
      row(
        [
          {
            type: '/cosmos.bank.v1beta1.MsgSend',
            content: { fromAddress: ME, toAddress: OTHER, amount: [coin('700')] },
          },
        ],
        {
          success: false,
        },
      ),
    );
    expect(failed).toMatchObject({ kind: 'failed', status: 'failed', movements: [], fee: 5000n });
    const grantee = read(row([], { feePayer: OTHER }));
    expect(grantee).toMatchObject({ movements: [], fee: null });
    const multi = read(
      row([
        {
          type: '/cosmos.bank.v1beta1.MsgMultiSend',
          content: { inputs: [{ address: OTHER, coins: [coin('3')] }], outputs: [{ address: ME, coins: [coin('1')] }] },
        },
      ]),
    );
    expect(multi).toMatchObject({ kind: 'receive', movements: [{ delta: 1n }], fee: null });
  });
});

describe('CosmosHistory with an archive', () => {
  const wallet = walletAddress('cosmos', ME);
  const none: HistoryRequest['known'] = () => Promise.resolve(new Set());
  const clock = new ManualClock(Date.parse('2026-12-09T10:00:00Z'));
  // The node's part is already read: the steps go on with the archive.
  const nodeDone = JSON.stringify({
    v: 1,
    newest: 33_000_000,
    checkedAt: clock.now(),
    sender: { cursor: null, done: true },
    recipient: { cursor: null, done: true },
  });
  const history = (archive: CosmosArchive) =>
    new CosmosHistory({
      id: 'cronospos-history',
      lcd: new CosmosLcd(CRONOS_POS, http([]), 'https://lcd.invalid'),
      clock,
      archive,
      archivePages: 2,
    });

  it('reads the archive after the node, a few pages a step, and is complete after its last page', async () => {
    const provider = history(explorer());
    const first = await provider.syncStep({ wallet, chain: CRONOS_POS.chainId, known: none, state: nodeDone });
    expect(first.transactions).toHaveLength(80);
    expect(first.complete).toBe(false);
    let state = first.state;
    let total = first.transactions.length;
    let complete = false;
    for (let step = 0; step < 3 && !complete; step++) {
      const next = await provider.syncStep({ wallet, chain: CRONOS_POS.chainId, known: none, state });
      total += next.transactions.length;
      state = next.state;
      complete = next.complete;
    }
    expect(complete).toBe(true);
    expect(total).toBe(233);
  });

  it('skips what the node already gave', async () => {
    const page = await explorer().page(ME, 1, 'cronospos-history');
    const stored = new Set(page.transactions.slice(0, 10).map((t) => t.hash));
    const archive: CosmosArchive = { page: () => Promise.resolve({ transactions: page.transactions, last: true }) };
    const step = await history(archive).syncStep({
      wallet,
      chain: CRONOS_POS.chainId,
      known: (hashes) => Promise.resolve(new Set(hashes.filter((h) => stored.has(h)))),
      state: nodeDone,
    });
    expect(step.transactions).toHaveLength(30);
    expect(step.complete).toBe(true);
  });
});

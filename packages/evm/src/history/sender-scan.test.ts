import { describe, expect, it } from 'vitest';
import { blockOfNonce, scanSentTransactions, type BlockWithTransactions, type SenderScanRpc } from './sender-scan.ts';

const OWNER = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';

/** A chain where the wallet sent nonce i in block SENT_AT[i]. */
const SENT_AT = [5n, 9n, 9n, 20n, 31n];

/** `authorized`: nonces used by an EIP-7702 authorization inside someone else's transaction. */
function fakeRpc(authorized: ReadonlySet<number> = new Set()): SenderScanRpc & { calls: number } {
  const rpc = {
    calls: 0,
    sentUpTo(block: bigint): Promise<bigint> {
      rpc.calls++;
      return Promise.resolve(BigInt(SENT_AT.filter((b) => b <= block).length));
    },
    block(number: bigint): Promise<BlockWithTransactions> {
      const transactions = [
        { hash: `0xOTHER${number.toString()}`, from: OTHER, nonce: 7n },
        ...SENT_AT.flatMap((b, nonce) =>
          b === number && !authorized.has(nonce)
            ? [{ hash: `0xSENT${String(nonce)}`, from: OWNER.toUpperCase(), nonce: BigInt(nonce) }]
            : [],
        ),
      ];
      return Promise.resolve({ number, timestamp: new Date(Number(number) * 1000), transactions });
    },
  };
  return rpc;
}

describe('blockOfNonce', () => {
  it('finds the block where each nonce was used', async () => {
    const rpc = fakeRpc();
    expect(await blockOfNonce(rpc, 0n, -1n, 40n)).toBe(5n);
    expect(await blockOfNonce(rpc, 2n, -1n, 40n)).toBe(9n);
    expect(await blockOfNonce(rpc, 4n, -1n, 40n)).toBe(31n);
  });
});

describe('scanSentTransactions', () => {
  it('locates only the nonces not seen yet, using the known ones as bounds', async () => {
    const rpc = fakeRpc();
    const { state, found } = await scanSentTransactions(
      rpc,
      OWNER,
      { nonces: { '0': '5', '3': '20' }, scanned: 0 },
      5n,
      40n,
      10,
    );
    expect(found.map((f) => [f.hash, f.block.number, f.sameBlock])).toEqual([
      ['0xsent1', 9n, 2],
      ['0xsent2', 9n, 2],
      ['0xsent4', 31n, 1],
    ]);
    expect(state).toEqual({ nonces: { '0': '5', '1': '9', '2': '9', '3': '20', '4': '31' }, scanned: 5 });
  });

  it('passes over a nonce used by an authorization the wallet signed, once its block is final', async () => {
    const rpc = fakeRpc(new Set([3]));
    const final = await scanSentTransactions(rpc, OWNER, { nonces: {}, scanned: 0 }, 5n, 200n, 10);
    expect(final.found.map((f) => f.hash)).toEqual(['0xsent0', '0xsent1', '0xsent2', '0xsent4']);
    expect(final.state).toEqual({ nonces: { '0': '5', '1': '9', '2': '9', '3': '20', '4': '31' }, scanned: 5 });
    // Near the head the block may still change: the nonce is searched again at the next step.
    const recent = await scanSentTransactions(rpc, OWNER, { nonces: {}, scanned: 0 }, 5n, 40n, 10);
    expect(recent.state.scanned).toBe(3);
  });

  it('stops at the limit and resumes from where it stopped', async () => {
    const rpc = fakeRpc();
    const first = await scanSentTransactions(rpc, OWNER, { nonces: {}, scanned: 0 }, 5n, 40n, 1);
    expect(first.found.map((f) => f.hash)).toEqual(['0xsent0']);
    expect(first.state.scanned).toBe(1);
    // Nonce 1 lives in a block with nonce 2: a located block is returned whole.
    const second = await scanSentTransactions(rpc, OWNER, first.state, 5n, 40n, 1);
    expect(second.found.map((f) => f.hash)).toEqual(['0xsent1', '0xsent2']);
    expect(second.state.scanned).toBe(2);
  });

  it('does nothing when every sent transaction is accounted for', async () => {
    const rpc = fakeRpc();
    const nonces = { '0': '5', '1': '9', '2': '9', '3': '20', '4': '31' };
    const result = await scanSentTransactions(rpc, OWNER, { nonces, scanned: 0 }, 5n, 40n, 10);
    expect(result.found).toEqual([]);
    expect(rpc.calls).toBe(0);
  });
});

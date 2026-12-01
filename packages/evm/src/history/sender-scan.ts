/**
 * Finds the transactions a wallet sent that moved no token (approvals, failed calls, activations):
 * the Transfers API does not list them, but their fees are real (ADR 0017). The wallet's nonce
 * counts the transactions it sent, so `eth_getTransactionCount` at different blocks tells, by binary
 * search, in which block each missing nonce was used.
 */

export interface BlockTransaction {
  readonly hash: string;
  readonly from: string;
  readonly nonce: bigint;
}

export interface BlockWithTransactions {
  readonly number: bigint;
  readonly timestamp: Date;
  readonly transactions: readonly BlockTransaction[];
}

export interface SenderScanRpc {
  /** Transactions sent by the wallet up to and including `block`. */
  sentUpTo(block: bigint): Promise<bigint>;
  block(block: bigint): Promise<BlockWithTransactions>;
}

/** Nonce → block of the transactions already located, and the first nonce not yet verified. */
export interface SenderScanState {
  readonly nonces: Readonly<Record<string, string>>;
  readonly scanned: number;
}

export interface SentTransaction {
  readonly hash: string;
  readonly block: BlockWithTransactions;
  /** Transactions of the wallet in the same block (more than one: the balance change is shared). */
  readonly sameBlock: number;
}

/** Smallest block in (low, high] where the wallet had sent more than `nonce` transactions. */
export async function blockOfNonce(rpc: SenderScanRpc, nonce: bigint, low: bigint, high: bigint): Promise<bigint> {
  let lo = low;
  let hi = high;
  while (hi - lo > 1n) {
    const mid = lo + (hi - lo) / 2n;
    if ((await rpc.sentUpTo(mid)) > nonce) hi = mid;
    else lo = mid;
  }
  return hi;
}

function bounds(state: SenderScanState, nonce: number, head: bigint): { low: bigint; high: bigint } {
  let low = -1n;
  let high = head;
  for (const [n, block] of Object.entries(state.nonces)) {
    const at = Number(n);
    if (at < nonce && BigInt(block) > low) low = BigInt(block) - 1n;
    if (at > nonce && BigInt(block) < high) high = BigInt(block);
  }
  return { low, high };
}

/**
 * Locates up to `limit` sent transactions not seen yet, in nonce order, below `sent` (the wallet's
 * count at `head`). Returns them with the updated state; nothing when every nonce is accounted for.
 */
export async function scanSentTransactions(
  rpc: SenderScanRpc,
  owner: string,
  state: SenderScanState,
  sent: bigint,
  head: bigint,
  limit: number,
): Promise<{ state: SenderScanState; found: SentTransaction[] }> {
  const nonces: Record<string, string> = { ...state.nonces };
  const found: SentTransaction[] = [];
  let scanned = state.scanned;
  let searches = 0;
  while (BigInt(scanned) < sent && searches < limit) {
    if (nonces[String(scanned)] === undefined) {
      searches++;
      const { low, high } = bounds({ nonces, scanned }, scanned, head);
      const block = await rpc.block(await blockOfNonce(rpc, BigInt(scanned), low, high));
      found.push(...locate(block, owner, nonces));
      if (nonces[String(scanned)] === undefined) {
        // A recent block may still change (reorg): retried at the next step.
        if (block.number + REORG_DEPTH > head) break;
        // The wallet sent nothing there: an EIP-7702 authorization it signed, carried by someone
        // else's transaction, used the nonce. No fee for the wallet, nothing to record.
        nonces[String(scanned)] = block.number.toString();
      }
    }
    scanned++;
  }
  return { state: { nonces, scanned }, found };
}

/** Blocks below the head by at least this much are taken as final. */
const REORG_DEPTH = 64n;

/** Every transaction of the wallet in the block not located before, not only the nonce searched. */
function locate(block: BlockWithTransactions, owner: string, nonces: Record<string, string>): SentTransaction[] {
  const mine = block.transactions.filter((tx) => tx.from.toLowerCase() === owner);
  const found: SentTransaction[] = [];
  for (const tx of mine.filter((t) => nonces[t.nonce.toString()] === undefined)) {
    nonces[tx.nonce.toString()] = block.number.toString();
    found.push({ hash: tx.hash.toLowerCase(), block, sameBlock: mine.length });
  }
  return found;
}

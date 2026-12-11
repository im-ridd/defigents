import { parseAssetId } from '@defigents/core';
import type {
  BroadcastTransferData,
  BroadcastTransferResult,
  PrepareTransferData,
  PrepareTransferResult,
} from '@defigents/jobs';
import type { TransferNetwork } from '../../src/agents/transfer-network.ts';
import { TransfersUnavailableError } from '../../src/errors.ts';

/** Base units a "max" resolves to in the fake. */
export const FAKE_MAX = '999';

/**
 * The chains as the API reaches them, in memory: a transfer is "built" as the JSON of what it pays
 * (the fake signer reads it back), broadcasts and follow-ups are recorded. Never a real transaction.
 */
export class FakeTransferNetwork implements TransferNetwork {
  readonly prepared: PrepareTransferData[] = [];
  readonly broadcasts: BroadcastTransferData[] = [];
  readonly tracked: string[] = [];
  /** Overrides the answer to `prepare` (a refusal, or `down` for an outage). */
  prepareAnswer: PrepareTransferResult | 'down' | undefined;
  /** Overrides the answer to `broadcast` (`unknown`: no answer in time). */
  broadcastAnswer: BroadcastTransferResult | 'unknown' | undefined;
  /** Makes the "transaction" pay someone else than asked, as a compromised worker would. */
  payInstead: string | undefined;

  prepare(data: PrepareTransferData): Promise<PrepareTransferResult> {
    this.prepared.push(data);
    if (this.prepareAnswer === 'down') return Promise.reject(new TransfersUnavailableError());
    if (this.prepareAnswer) return Promise.resolve(this.prepareAnswer);
    const parts = parseAssetId(data.asset);
    const amount = data.amount === 'max' ? FAKE_MAX : data.amount;
    let token: string | null = null;
    if (parts.assetNamespace !== 'slip44') {
      token = parts.assetNamespace === 'erc20' ? parts.assetReference.toLowerCase() : parts.assetReference;
    }
    const transaction = JSON.stringify({ to: this.payInstead ?? data.to, token, amount });
    return Promise.resolve({ status: 'ready', amount, fee: '21', maxFee: '42', transaction });
  }

  broadcast(data: BroadcastTransferData): Promise<BroadcastTransferResult | undefined> {
    this.broadcasts.push(data);
    if (this.broadcastAnswer === 'unknown') return Promise.resolve(undefined);
    return Promise.resolve(this.broadcastAnswer ?? { status: 'sent', hash: 'from-the-node' });
  }

  track(_tenantId: string, operationId: string): Promise<void> {
    this.tracked.push(operationId);
    return Promise.resolve();
  }
}

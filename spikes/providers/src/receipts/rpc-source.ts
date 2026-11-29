import type { Hex } from 'viem';
import { z } from 'zod';
import { chainById } from '../chains.ts';
import { jsonRpc } from '../http.ts';
import { endpoints, type RpcEndpoint } from '../truth/evm.ts';
import { toBigInt } from '../util.ts';
import type { InternalTransfer, InternalTransferSource, RawReceipt, RawTx, TxDataSource } from './ports.ts';

const TxSchema = z
  .object({ hash: z.string(), from: z.string(), to: z.string().nullable(), value: z.string() })
  .nullable();

const ReceiptSchema = z
  .object({
    status: z.string(),
    gasUsed: z.string(),
    effectiveGasPrice: z.string().nullish(),
    l1Fee: z.string().nullish(),
    logs: z.array(z.object({ address: z.string(), topics: z.array(z.string()), data: z.string() })),
  })
  .nullable();

interface CallFrame {
  from: string;
  to?: string | undefined;
  value?: string | undefined;
  calls?: CallFrame[] | undefined;
}

const CallFrameSchema: z.ZodType<CallFrame> = z.lazy(() =>
  z.object({
    from: z.string(),
    to: z.string().optional(),
    value: z.string().optional(),
    calls: z.array(CallFrameSchema).optional(),
  }),
);

function firstEndpoint(chain: string, provider?: string): RpcEndpoint {
  const config = chainById(chain);
  const list = config ? endpoints(config) : [];
  const endpoint = provider ? list.find((e) => e.provider === provider) : list[0];
  if (!endpoint) throw new Error(`nessun RPC per ${chain}`);
  return endpoint;
}

/** Transaction + receipt from a standard JSON-RPC node (the "truth" layer). */
export const rpcTxSource: TxDataSource = {
  id: 'rpc',
  async getTransaction(chain: string, hash: string): Promise<RawTx | undefined> {
    const endpoint = firstEndpoint(chain);
    const tx = TxSchema.parse(await jsonRpc(endpoint.provider, endpoint.url, 'eth_getTransactionByHash', [hash]));
    if (!tx) return undefined;
    return { hash: tx.hash, from: tx.from.toLowerCase(), to: tx.to?.toLowerCase() ?? null, value: toBigInt(tx.value) ?? 0n };
  },
  async getReceipt(chain: string, hash: string): Promise<RawReceipt | undefined> {
    const endpoint = firstEndpoint(chain);
    const receipt = ReceiptSchema.parse(await jsonRpc(endpoint.provider, endpoint.url, 'eth_getTransactionReceipt', [hash]));
    if (!receipt) return undefined;
    return {
      success: receipt.status === '0x1',
      gasUsed: toBigInt(receipt.gasUsed) ?? 0n,
      effectiveGasPrice: toBigInt(receipt.effectiveGasPrice) ?? 0n,
      l1Fee: toBigInt(receipt.l1Fee),
      logs: receipt.logs.map((l) => ({ address: l.address.toLowerCase(), topics: l.topics as Hex[], data: l.data as Hex })),
    };
  },
};

/** Internal native transfers from `debug_traceTransaction` (callTracer). Not available on every plan/chain. */
export const traceInternalSource: InternalTransferSource = {
  id: 'debug-trace',
  async getInternalTransfers(chain: string, hash: string): Promise<InternalTransfer[]> {
    const endpoint = firstEndpoint(chain, 'alchemy-rpc');
    const root = CallFrameSchema.parse(
      await jsonRpc(endpoint.provider, endpoint.url, 'debug_traceTransaction', [hash, { tracer: 'callTracer' }]),
    );
    const out: InternalTransfer[] = [];
    for (const child of root.calls ?? []) collectValueCalls(child, out);
    return out;
  },
};

/** Walks the call tree below the top-level call (whose value is already `tx.value`). */
function collectValueCalls(frame: CallFrame, out: InternalTransfer[]): void {
  const value = toBigInt(frame.value) ?? 0n;
  if (value > 0n && frame.to) out.push({ from: frame.from.toLowerCase(), to: frame.to.toLowerCase(), value });
  for (const child of frame.calls ?? []) collectValueCalls(child, out);
}

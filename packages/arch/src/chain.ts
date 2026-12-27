import { VenueRefusedError, type ArchSendOutcome, type ArchTransaction } from '@defigents/core';
import { ProviderError, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { ARCH_RPC_URL, fromHex } from './network.ts';
import { checked } from './read.ts';

const bytes = z.array(z.number().int().min(0).max(255));
const Answer = z.union([
  z.object({ error: z.object({ code: z.number(), message: z.string() }) }),
  z.object({ result: z.unknown() }),
]);
type RpcAnswer = { readonly error: { readonly code: number; readonly message: string } } | { readonly result: unknown };

const Account = z.object({
  lamports: z.union([z.number().int(), z.bigint()]).transform(BigInt),
  owner: bytes,
  data: bytes,
});
const Processed = z.object({
  status: z.object({ type: z.string(), message: z.string().optional() }),
});
const Txid = z.string().regex(/^[0-9a-f]{64}$/);

/** The chain's node says so of an account or a transaction it does not have. */
const NOT_FOUND = 404;
/** An error of the server between us and the node: the node may have taken the transaction. */
const UPSTREAM_FAILURE = -32_001;
const ALREADY_SENT = 'transaction already exists in pool';
const POLL_MS = 1000;
const POLLS = 12;
const MAX_REASON = 160;

export interface ChainAccount {
  readonly lamports: bigint;
  /** The program that owns it, in hex. */
  readonly owner: string;
  readonly data: Buffer;
}

export interface ArchChainOptions {
  /** Made with `preciseIntegers` and `detectRateLimit: isJsonRpcRateLimit`. */
  readonly http: HttpClient;
  readonly clock: Clock;
}

/** The transaction as the node reads it: every key and every byte string as a list of numbers. */
export function onTheWire({ version, signatures, message }: ArchTransaction): Record<string, unknown> {
  const list = (hex: string): number[] => [...fromHex(hex)];
  return {
    version,
    signatures: signatures.map(list),
    message: {
      header: message.header,
      account_keys: message.account_keys.map(list),
      recent_blockhash: list(message.recent_blockhash),
      instructions: message.instructions.map((i) => ({ ...i, data: list(i.data) })),
    },
  };
}

/** Arch's chain, through its public node: accounts, a recent block, and our signed transactions. */
export class ArchChain {
  readonly #http: HttpClient;
  readonly #clock: Clock;

  constructor(options: ArchChainOptions) {
    this.#http = options.http;
    this.#clock = options.clock;
  }

  /** Null for an address with nothing. */
  async account(address: string): Promise<ChainAccount | null> {
    const answer = await this.#call('read_account_info', [...fromHex(address)]);
    if ('error' in answer) {
      if (answer.error.code === NOT_FOUND) return null;
      throw this.#failure('read_account_info', answer.error.message);
    }
    const { lamports, owner, data } = checked(this.#http, Account, answer.result, 'account');
    return { lamports, owner: Buffer.from(owner).toString('hex'), data: Buffer.from(data) };
  }

  async blockhash(): Promise<string> {
    const answer = await this.#call('get_best_block_hash', []);
    if ('error' in answer) throw this.#failure('get_best_block_hash', answer.error.message);
    return checked(this.#http, Txid, answer.result, 'block');
  }

  /** Sends it and waits for its outcome; sent twice, it is still one transaction. */
  async send(transaction: ArchTransaction): Promise<ArchSendOutcome> {
    const answer = await this.#call('send_transaction', onTheWire(transaction));
    if (!('error' in answer)) return this.outcome(checked(this.#http, Txid, answer.result, 'transaction id'));
    const { code, message } = answer.error;
    if (message.includes(ALREADY_SENT)) return 'sent';
    if (code === UPSTREAM_FAILURE) throw this.#failure('send_transaction', message);
    throw new VenueRefusedError('rejected', message.slice(0, MAX_REASON));
  }

  /** Waits a few seconds for a transaction already sent. One that failed is a `VenueRefusedError`. */
  async outcome(txid: string): Promise<ArchSendOutcome> {
    for (let poll = 0; poll < POLLS; poll++) {
      await this.#clock.sleep(POLL_MS);
      const status = await this.#statusOf(txid);
      if (status?.type === 'processed') return 'done';
      if (status?.type === 'failed') {
        throw new VenueRefusedError('rejected', (status.message ?? 'the transaction failed').slice(0, MAX_REASON));
      }
    }
    return 'sent';
  }

  /** Undefined while the chain does not say: the transaction is sent, an outage does not undo it. */
  async #statusOf(txid: string): Promise<{ type: string; message?: string | undefined } | undefined> {
    try {
      const answer = await this.#call('get_processed_transaction', txid);
      const parsed = 'error' in answer ? undefined : Processed.safeParse(answer.result);
      if (!parsed?.success) return undefined;
      const { type, message } = parsed.data.status;
      return { type: type.toLowerCase(), message };
    } catch (error) {
      if (error instanceof ProviderError) return undefined;
      throw error;
    }
  }

  async #call(method: string, params: unknown): Promise<RpcAnswer> {
    const request = { url: ARCH_RPC_URL, method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params } } as const;
    return checked(this.#http, Answer, await this.#http.json(request), method);
  }

  #failure(method: string, message: string): ProviderError {
    return new ProviderError(this.#http.service, 'transient', `RPC ${method}: ${message.slice(0, MAX_REASON)}`);
  }
}

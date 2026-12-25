import { ed25519 } from '@noble/curves/ed25519';
import { ActionRefusedError, TransactionRefusedError } from '../../errors.ts';
import { wipe } from '../../keys/bytes.ts';
import { solanaAddressFromSeed } from '../../keys/derivation.ts';
import type { SigningKeys } from '../../keys/index.ts';
import { signSolanaMessage } from '../../signing/solana.ts';
import type { VenuePurpose, VenueRef } from '../../vault/key-store.ts';
import { positiveAmount, type SignatureUsage, type VenueContext } from '../context.ts';
import { parseUnits } from '../decimal.ts';
import type { SignedVenueAction, TradingKey, VenueScheme } from '../types.ts';
import {
  canonicalPacificaCancel,
  canonicalPacificaOrder,
  judgedPacifica,
  pacificaCancelSchema,
  pacificaOrderSchema,
  type PacificaAction,
} from './actions.ts';
import { parsePacificaDeposit } from './deposit.ts';
import { DEFAULT_WINDOW_MS, MAX_WINDOW_MS, MIN_PACIFICA_WITHDRAWAL } from './network.ts';
import { signPacifica } from './signing.ts';

/** How many of the wallet's earlier trading keys a new one revokes: the last ones it could have left linked. */
const REVOKED_KEYS = 5;

/** The wallet's own Solana key: its address is the account on the exchange. */
function mainKey(keys: SigningKeys): TradingKey {
  const key = keys.solana;
  if (!key) throw new ActionRefusedError('this wallet has no Solana key');
  return { privateKey: key.seed, address: key.address };
}

/** How long the exchange may accept the action: short, so a send that got lost cannot arrive late. */
function windowOf(expiresAfter: number | null, now: Date): number {
  if (expiresAfter === null) return DEFAULT_WINDOW_MS;
  const ahead = expiresAfter - now.getTime();
  if (ahead <= 0 || ahead > MAX_WINDOW_MS) throw new ActionRefusedError('the action must expire within a minute');
  return ahead;
}

/** Links the key, lets it work only from this server, and asks the exchange to say so. */
function linkSteps(address: string, ips: readonly string[]): PacificaAction[] {
  return [
    { type: 'bind_agent_wallet', data: { agent_wallet: address } },
    ...ips.map((ip) => ({ type: 'add_agent_whitelisted_ip', data: { agent_wallet: address, ip_address: ip } })),
    { type: 'set_agent_ip_whitelist_enabled', data: { agent_wallet: address, enabled: true } },
    { type: 'list_agent_ip_whitelist', data: { api_agent_key: address } },
  ];
}

/**
 * Pacifica (ADR 0050). Its trading key is not known to be unable to move funds, so it is treated as
 * if it could: it never leaves the signer, which signs no transfer to another account, it works only
 * from this server's address, and it signs orders only once the exchange confirmed that limit.
 */
export function createPacificaSigner(context: VenueContext): VenueScheme {
  const { store, settings } = context;

  const sign = async (
    ref: VenueRef,
    key: TradingKey,
    purpose: VenuePurpose,
    action: PacificaAction,
    terms: { now: Date; windowMs: number; usage?: SignatureUsage },
  ): Promise<SignedVenueAction> => {
    const nonce = await store.nextNonce(ref, key.address, terms.now.getTime());
    await context.record(ref, purpose, terms.now, terms.usage);
    const { type, data } = action;
    const signature = signPacifica({ type, data, timestamp: nonce, windowMs: terms.windowMs }, key.privateKey);
    return { action: { type, data }, nonce, signature, expiresAfter: nonce + terms.windowMs, signer: key.address };
  };

  return {
    order: (ref, { action, mandateId, expiresAfter }) =>
      context.inTurn(ref, async () => {
        const parsed = pacificaOrderSchema.safeParse(action);
        if (!parsed.success) throw new ActionRefusedError('not an order action of Pacifica');
        const now = context.now();
        const windowMs = windowOf(expiresAfter, now);
        const usage = await context.allow(ref, mandateId, judgedPacifica(parsed.data), now);
        const key = await context.tradingKey(ref);
        return sign(ref, key, 'venue-order', canonicalPacificaOrder(parsed.data), { now, windowMs, usage });
      }),

    // Never paused, never in a mandate: a cancel only lowers the risk.
    async cancel(ref, { action, expiresAfter }) {
      const parsed = pacificaCancelSchema.safeParse(action);
      if (!parsed.success) throw new ActionRefusedError('not a cancel action of Pacifica');
      const now = context.now();
      const windowMs = windowOf(expiresAfter, now);
      await context.paused(ref);
      const key = await context.tradingKey(ref);
      return sign(ref, key, 'venue-cancel', canonicalPacificaCancel(parsed.data), { now, windowMs });
    },

    approveAgent: (ref) =>
      context.inTurn(ref, async () => {
        const now = context.now();
        await context.refusePaused(ref);
        const main = mainKey(await context.signingKeys(ref));
        const ips = settings.tradingKeyIps;
        if (ips.length === 0) {
          throw new ActionRefusedError('this server has not been told the address its trading keys may work from');
        }
        const earlier = await store.venueKeyAddresses(ref, REVOKED_KEYS);
        const seed = ed25519.utils.randomPrivateKey();
        try {
          const agentAddress = solanaAddressFromSeed(seed);
          await context.storeTradingKey(ref, { kind: 'solana-key', seed }, agentAddress, 'pending');
          // The old keys go first: if anything stops half way, no key without its limit is left trading.
          const revokes = earlier.map((address) => ({ type: 'revoke_agent_wallet', data: { agent_wallet: address } }));
          const actions: SignedVenueAction[] = [];
          for (const step of [...revokes, ...linkSteps(agentAddress, ips)]) {
            actions.push(await sign(ref, main, 'venue-agent', step, { now, windowMs: DEFAULT_WINDOW_MS }));
          }
          return { agentAddress, pending: true, actions };
        } finally {
          wipe(seed);
        }
      }),

    // Allowed while paused: the exchange takes no destination, the funds only come back to the wallet.
    async withdraw(ref, text) {
      const amount = positiveAmount(text);
      if ((parseUnits(amount) ?? 0n) < (parseUnits(MIN_PACIFICA_WITHDRAWAL) ?? 0n)) {
        throw new ActionRefusedError(`the exchange pays out from ${MIN_PACIFICA_WITHDRAWAL} USDC`);
      }
      const now = context.now();
      await context.paused(ref);
      const main = mainKey(await context.signingKeys(ref));
      const action = { type: 'withdraw', data: { amount } };
      return sign(ref, main, 'venue-withdraw', action, { now, windowMs: DEFAULT_WINDOW_MS });
    },

    classTransfer: () => Promise.reject(new ActionRefusedError('this venue keeps one balance')),

    async deposit(ref, transaction) {
      if (settings.network !== 'mainnet') throw new ActionRefusedError('deposits are on the mainnet only');
      await context.refusePaused(ref);
      const main = mainKey(await context.signingKeys(ref));
      const message = Uint8Array.from(Buffer.from(transaction, 'base64'));
      if (message.length === 0) throw new TransactionRefusedError('the transaction is not base64');
      const amount = parsePacificaDeposit(message, main.address);
      await context.record(ref, 'venue-deposit', context.now());
      const { signed, hash } = signSolanaMessage(message, main.privateKey);
      return { signed: Buffer.from(signed).toString('base64'), hash, amount: amount.toString() };
    },
  };
}

import { VenueRefusedError, type ArchMoneyProvider } from '@defigents/core';
import { archStepData, type ArchStepData, type ArchStepResult } from '@defigents/jobs';

/**
 * The money of managed wallets on Arch (Agents 9-6a, ADR 0060), on the worker's side: it reads the
 * exchange, the chain and the bridge, and sends what the signer signed. It never signs.
 */

const MAX_REASON = 300;

async function stepOf(arch: ArchMoneyProvider, request: ArchStepData): Promise<ArchStepResult> {
  switch (request.step) {
    case 'read': {
      const [money, maker, bridge] = await Promise.all([arch.money(request.account), arch.maker(), arch.bridge()]);
      return {
        step: 'read',
        withdrawable: money.withdrawable.toString(),
        inWallet: money.inWallet.toString(),
        gas: money.gas.toString(),
        holdsAusd: money.holdsAusd,
        sequence: money.sequence.toString(),
        maker,
        bridge,
      };
    }
    case 'challenge':
      return { step: 'challenge', ...(await arch.challenge(request.account)) };
    case 'deposit-addresses':
      return { step: 'deposit-addresses', ...(await arch.depositAddresses(request)) };
    case 'claim-gas':
      return { step: 'claim-gas', outcome: await arch.claimGas(request.account) };
    case 'facts':
      return { step: 'facts', ...(await arch.signingFacts()) };
    case 'trading-keys': {
      const { nonce, keys } = await arch.tradingKeys(request.account);
      return { step: 'trading-keys', nonce, live: keys.map((k) => k.address) };
    }
    case 'send':
      return { step: 'send', outcome: await arch.send(request.transaction, request.via) };
  }
}

/** A refusal is the answer; an outage fails the job (the API then cannot say whether it went out). */
export async function runArchStep(arch: ArchMoneyProvider, data: unknown): Promise<ArchStepResult> {
  try {
    return await stepOf(arch, archStepData.parse(data));
  } catch (error) {
    if (error instanceof VenueRefusedError) return { step: 'refused', message: error.message.slice(0, MAX_REASON) };
    throw error;
  }
}

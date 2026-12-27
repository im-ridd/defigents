import { VenueRefusedError } from '@defigents/core';
import type { ArchStepData } from '@defigents/jobs';
import type { ArchAnswer, ArchGateway, ArchStep } from '../../src/agents/arch-gateway.ts';
import { VenueUnavailableError } from '../../src/errors.ts';

type Outcome = 'done' | 'sent' | 'unknown' | { readonly refused: string };

/** Arch in memory: a wallet with money there, its bridge, and the transactions sent to it. */
export class FakeArchGateway implements ArchGateway {
  readonly asked: ArchStepData[] = [];
  gas = '0';
  withdrawable = '0';
  inWallet = '0';
  holdsAusd = false;
  open = { deposits: true, withdrawals: true };
  addresses = { eip155: `0x${'5'.repeat(40)}`, solana: '7'.repeat(44) };
  /** What its distributor of ARCH does. */
  gift: 'sent' | 'refused' | 'down' = 'sent';
  /** The outcomes of the next transactions; `done` after them. */
  outcomes: Outcome[] = [];
  /** The trading keys the account has there, and the number of their last change. */
  keys: { nonce: number; live: string[] } = { nonce: 0, live: [] };
  #blocks = 0;

  get sent(): Extract<ArchStepData, { step: 'send' }>[] {
    return this.asked.filter((a) => a.step === 'send');
  }

  ask<S extends ArchStep>(data: Extract<ArchStepData, { step: S }>): Promise<ArchAnswer<S>> {
    this.asked.push(data);
    // Each step gets its own answer: the type cannot follow the switch.
    return this.#answer(data) as Promise<ArchAnswer<S>>;
  }

  #answer(data: ArchStepData): Promise<ArchAnswer<ArchStep>> {
    switch (data.step) {
      case 'read':
        return Promise.resolve({
          step: 'read',
          withdrawable: this.withdrawable,
          inWallet: this.inWallet,
          gas: this.gas,
          holdsAusd: this.holdsAusd,
          sequence: '3',
          maker: { capital: '44000', exposure: '820000' },
          bridge: this.open,
        });
      case 'challenge':
        return Promise.resolve({ step: 'challenge', token: 'token', nonce: 'cd'.repeat(32), issuedAt: 1_798_000_000 });
      case 'deposit-addresses':
        return Promise.resolve({ step: 'deposit-addresses', ...this.addresses });
      case 'claim-gas':
        if (this.gift === 'down') return Promise.reject(new VenueUnavailableError('Arch cannot be reached'));
        if (this.gift === 'sent') this.gas = '5000000';
        return Promise.resolve({ step: 'claim-gas', outcome: this.gift });
      case 'facts': {
        this.#blocks += 1;
        const blockhash = String(this.#blocks).padStart(64, '0');
        return Promise.resolve({ step: 'facts', blockhash, operator: '0e'.repeat(32) });
      }
      case 'trading-keys':
        return Promise.resolve({ step: 'trading-keys', ...this.keys });
      case 'send':
        return this.#outcome(this.outcomes.shift() ?? 'done');
    }
  }

  #outcome(outcome: Outcome): Promise<ArchAnswer<'send'>> {
    if (outcome === 'unknown') return Promise.reject(new VenueUnavailableError('no answer'));
    if (typeof outcome === 'object') return Promise.reject(new VenueRefusedError('rejected', outcome.refused));
    return Promise.resolve({ step: 'send', outcome });
  }
}

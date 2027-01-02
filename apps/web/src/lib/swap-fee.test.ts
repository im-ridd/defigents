import { describe, expect, it } from 'vitest';
import { FEE_WALLETS, heldLines, receivedLines } from './swap-fee.ts';

describe('where our fee is', () => {
  it('tells what each service holds, and where to withdraw it', () => {
    const held = [
      { symbol: 'USDC', decimals: 6, units: '250000' },
      { symbol: 'ETH', decimals: 18, units: '5000000000000000' },
    ];
    expect(
      heldLines({
        services: [
          { id: 'near-intents', held: [] },
          { id: 'relay', held },
        ],
      }),
    ).toEqual([
      { id: 'near-intents', name: 'NEAR Intents', amounts: ['Nothing'], withdrawUrl: null },
      {
        id: 'relay',
        name: 'Relay',
        amounts: ['0.25 USDC', '0.005 ETH'],
        withdrawUrl: 'https://relay.link/claim-app-fees',
      },
    ]);
  });

  it('never tells a service that is away as an empty one', () => {
    const [line] = heldLines({ services: [{ id: 'relay', held: null }] });
    expect(line).toMatchObject({ amounts: ['Could not be read'], withdrawUrl: null });
  });

  it('tells what already reached the wallets, and nothing of the coins that did not', () => {
    const usdc = { asset: 'a', network: 'Arbitrum', symbol: 'USDC', decimals: 6, swaps: 1, gas: '1', held: null };
    expect(receivedLines([{ ...usdc, fee: '9', sent: '0' }])).toEqual([]);
    expect(receivedLines([{ ...usdc, fee: '0', sent: '200000' }])).toEqual([
      { label: 'USDC on Arbitrum', value: '0.2 USDC' },
    ]);
  });

  it('takes an address only for the wallet it belongs to', () => {
    const fits = (address: string) => FEE_WALLETS.map((wallet) => wallet.fits(address));
    expect(fits('0x52908400098527886E0F7030069857D2E4169EE7')).toEqual([true, false, false]);
    expect(fits('5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1')).toEqual([false, true, false]);
    expect(fits('thor1dheycdevq39qlkxs2a6wuuzyn4aqxhve4qxtxt')).toEqual([false, false, true]);
    expect(fits('')).toEqual([false, false, false]);
  });
});

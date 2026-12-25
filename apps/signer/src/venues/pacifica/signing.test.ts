import { hexToBytes } from '@noble/hashes/utils';
import { describe, expect, it } from 'vitest';
import { pacificaText, signPacifica, type PacificaMessage } from './signing.ts';

/** The public test key of RFC 8032 (section 7.1, test 1). */
const SEED = hexToBytes('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60');
const MESSAGE: PacificaMessage = {
  type: 'create_order',
  timestamp: 1_748_970_123_456,
  windowMs: 5000,
  data: {
    symbol: 'BTC',
    price: '100000',
    amount: '0.1',
    side: 'bid',
    tif: 'GTC',
    reduce_only: false,
    client_order_id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
    stop_loss: { stop_price: '90000', client_order_id: '3f2504e0-4f89-41d3-9a0c-0305e82c3302' },
  },
};

describe("Pacifica's signing scheme", () => {
  // Both values made in Python, with the steps of the exchange's SDK (json.dumps and another ed25519).
  it('signs the compact JSON with every key sorted, like the SDK', () => {
    expect(pacificaText(MESSAGE)).toBe(
      '{"data":{"amount":"0.1","client_order_id":"3f2504e0-4f89-41d3-9a0c-0305e82c3301","price":"100000",' +
        '"reduce_only":false,"side":"bid","stop_loss":{"client_order_id":"3f2504e0-4f89-41d3-9a0c-0305e82c3302",' +
        '"stop_price":"90000"},"symbol":"BTC","tif":"GTC"},"expiry_window":5000,"timestamp":1748970123456,' +
        '"type":"create_order"}',
    );
    expect(signPacifica(MESSAGE, SEED)).toBe(
      '63wMdxCjWbnWZiqq1Dv1vpeZtT5qj7erf9Qb7wjcGFyKkezEckcsycPwKjcERHBFoW98uBeZXBb57WLzRpEkshgu',
    );
  });

  it('signs the same bytes whatever the order the caller wrote the keys in', () => {
    const { data, ...rest } = MESSAGE;
    const reversed = Object.fromEntries(Object.entries(data).reverse());
    expect(pacificaText({ data: reversed, ...rest })).toBe(pacificaText(MESSAGE));
  });
});

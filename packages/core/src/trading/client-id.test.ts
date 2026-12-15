import { describe, expect, it } from 'vitest';
import { clientIdOf, orderIdOf } from './client-id.ts';

describe('client ids', () => {
  const id = '3F2504E0-4F89-41D3-9A0C-0305E82C3301';

  it('turns the order id into a 128-bit client id and back', () => {
    const client = clientIdOf(id);
    expect(client).toBe('0x3f2504e04f8941d39a0c0305e82c3301');
    expect(orderIdOf(client)).toBe(id.toLowerCase());
    expect(orderIdOf(client.toUpperCase().replace('0X', '0x'))).toBe(id.toLowerCase());
  });

  it('refuses what is not a UUID, and reads nothing from other client ids', () => {
    expect(() => clientIdOf('order-1')).toThrow();
    expect(orderIdOf('0x1234')).toBeUndefined();
    expect(orderIdOf('3f2504e04f8941d39a0c0305e82c3301')).toBeUndefined();
  });
});

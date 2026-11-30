export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const INTEGER = /^(?:0x[0-9a-fA-F]+|\d+)$/;

/** Integer from a provider string, hex ("0x1a") or decimal ("26"); undefined when not an integer. */
export function toBigInt(value: string | null | undefined): bigint | undefined {
  if (value === null || value === undefined || !INTEGER.test(value)) return undefined;
  return BigInt(value);
}

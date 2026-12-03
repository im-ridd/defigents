/**
 * Adds the worker's key pair for exchange credentials (ADR 0027) to a .env file, ONCE, without
 * printing it. Run: `pnpm --filter @defigents/secrets init-keys [path/to/.env]` (default: the
 * repository's .env). Empty placeholders (copied from .env.example) are filled in place. Does
 * nothing when the file already has the keys: replacing them would make every stored exchange
 * account unreadable.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { generateSealKeys } from '../src/sealed-box.ts';

const target = resolve(process.argv[2] ?? resolve(import.meta.dirname, '../../../.env'));
const text = existsSync(target) ? readFileSync(target, 'utf8') : '';
const lines = text === '' ? [] : text.split(/\r?\n/);
const PUBLIC = 'EXCHANGE_SEAL_PUBLIC_KEY';
const PRIVATE = 'EXCHANGE_SEAL_PRIVATE_KEY';
const filled = (name: string): boolean =>
  lines.some((l) => l.startsWith(`${name}=`) && l.trim().length > name.length + 1);

if (filled(PUBLIC) || filled(PRIVATE)) {
  console.warn(`${target}: keys already present, nothing changed`);
} else {
  const keys = generateSealKeys();
  const values: Record<string, string> = { [PUBLIC]: keys.publicKey, [PRIVATE]: keys.privateKey };
  const placed = new Set<string>();
  const out = lines.map((line) => {
    const name = Object.keys(values).find((n) => line.trim() === `${n}=`);
    if (name === undefined) return line;
    placed.add(name);
    return `${name}=${values[name] ?? ''}`;
  });
  const missing = Object.keys(values).filter((n) => !placed.has(n));
  if (missing.length > 0) {
    out.push('', '# Exchange credentials (ADR 0027): the API needs only the public key, the worker the private one.');
    for (const name of missing) out.push(`${name}=${values[name] ?? ''}`);
  }
  while (out.at(-1) === '') out.pop();
  writeFileSync(target, `${out.join('\n')}\n`);
  console.warn(`${target}: keys added`);
}

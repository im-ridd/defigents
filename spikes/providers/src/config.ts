import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { SPIKE_ROOT } from './env.ts';

const WalletSchema = z.object({
  label: z.string().min(1),
  family: z.enum(['evm', 'solana', 'steem', 'hive']),
  address: z.string().min(1),
  chains: z.array(z.string()).nullish(),
  tags: z.array(z.string()).nullish(),
  privacy: z.enum(['normal', 'rpc-only']).default('normal'),
});

const VenueSchema = z.object({ addresses: z.array(z.string()).nullish(), use: z.string().nullish() });

const ConfigSchema = z.object({
  wallets: z.array(WalletSchema).min(1),
  perp_venues: z.record(z.string(), VenueSchema.nullish()).nullish(),
});

export type Wallet = z.infer<typeof WalletSchema>;
export type WalletFamily = Wallet['family'];

export interface VenueAccount {
  venue: string;
  address: string;
}

const PLACEHOLDER = /^(0x0{40}|IndirizzoSolana.*|nomeaccount)$/i;

const ADDRESS_FORMAT: Record<WalletFamily, RegExp> = {
  evm: /^0x[0-9a-fA-F]{40}$/,
  solana: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  steem: /^[a-z][a-z0-9.-]{2,15}$/,
  hive: /^[a-z][a-z0-9.-]{2,15}$/,
};

export interface LoadedWallets {
  wallets: Wallet[];
  venues: VenueAccount[];
  skipped: string[];
}

export function loadWallets(): LoadedWallets {
  const path = resolve(SPIKE_ROOT, 'wallets.yaml');
  if (!existsSync(path)) {
    throw new Error('spikes/providers/wallets.yaml non trovato: copia wallets.example.yaml in wallets.yaml');
  }
  // "failsafe" keeps every scalar as a string: an unquoted 0x… address would otherwise become a hex number.
  const config = ConfigSchema.parse(parse(readFileSync(path, 'utf8'), { schema: 'failsafe' }));
  const result: LoadedWallets = { wallets: [], venues: [], skipped: [] };
  for (const wallet of config.wallets) {
    const reason = rejectReason(wallet);
    if (reason) result.skipped.push(`${wallet.label}: ${reason}`);
    else result.wallets.push(normalize(wallet));
  }
  for (const [venue, entry] of Object.entries(config.perp_venues ?? {})) {
    for (const address of entry?.addresses ?? []) addVenue(result, venue, address);
  }
  return result;
}

function addVenue(result: LoadedWallets, venue: string, address: string): void {
  if (ADDRESS_FORMAT.evm.test(address)) result.venues.push({ venue, address: address.toLowerCase() });
  else result.skipped.push(`${venue}: indirizzo non valido`);
}

function rejectReason(wallet: Wallet): string | undefined {
  if (PLACEHOLDER.test(wallet.address)) return 'indirizzo di esempio';
  if (!ADDRESS_FORMAT[wallet.family].test(wallet.address)) return 'formato indirizzo non valido';
  if (wallet.privacy === 'rpc-only') return 'privacy rpc-only: escluso dal confronto con aggregatori';
  return undefined;
}

function normalize(wallet: Wallet): Wallet {
  return wallet.family === 'evm' ? { ...wallet, address: wallet.address.toLowerCase() } : wallet;
}

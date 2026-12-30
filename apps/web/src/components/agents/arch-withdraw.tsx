'use client';

import type {
  AgentOperationView,
  ArchAccountResponse,
  ArchChain,
  ArchWithdrawalBody,
  ManagedWalletView,
} from '@defigents/api-contract';
import { useCallback, useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button } from '@/components/ui.tsx';
import { allowedDestinations, fromBaseUnits, toBaseUnits, type Destination } from '@/lib/agents-send.ts';
import { api } from '@/lib/api.ts';
import { archFamily, archFree, archWithdrawProblem, USDC_DECIMALS, type ArchAccount } from '@/lib/arch.ts';
import { formatAmount } from '@/lib/format.ts';
import { withReauth } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { useCall } from '@/lib/use-call.ts';
import { ARCH_CHAIN_NAMES } from '@/lib/venues.ts';
import { NetworkSelect, UsdcAmount } from './arch-parts.tsx';
import { DestinationPicker } from './send.tsx';

/** The wallet itself first, then where its plain sends can go; while paused only the wallet itself. */
function useDestinations(
  tenantId: string,
  wallet: ManagedWalletView,
  wallets: readonly ManagedWalletView[],
  chain: ArchChain,
  paused: boolean,
): readonly Destination[] {
  const load = useCallback(() => api.withdrawalAddresses(tenantId), [tenantId]);
  const book = useApiData(load, cacheKey('withdrawal-addresses', tenantId));
  const family = archFamily(chain);
  const own = family === 'eip155' ? wallet.evmAddress : wallet.solanaAddress;
  const itself: Destination[] =
    own === null ? [] : [{ address: own, label: `${wallet.name} (this wallet)`, kind: 'wallet' }];
  return paused ? itself : [...itself, ...allowedDestinations(wallet, family, wallets, book.data?.addresses ?? [])];
}

/** USDC out of Arch: how much, on which network, and to whom. */
export function ArchWithdrawSheet({
  tenantId,
  wallet,
  wallets,
  data,
  account,
  paused,
  onWithdraw,
  onClose,
}: Readonly<{
  tenantId: string;
  wallet: ManagedWalletView;
  wallets: readonly ManagedWalletView[];
  data: ArchAccountResponse;
  account: ArchAccount;
  paused: boolean;
  onWithdraw: (body: ArchWithdrawalBody) => Promise<AgentOperationView>;
  onClose: () => void;
}>): JSX.Element {
  const [chain, setChain] = useState<ArchChain>(data.networks[0]?.chain ?? 'eip155:42161');
  const [typed, setTyped] = useState('');
  /** Null: the wallet itself. */
  const [picked, setPicked] = useState<string | null>(null);
  const { busy, error, run } = useCall();
  const destinations = useDestinations(tenantId, wallet, wallets, chain, paused);
  const own = destinations[0]?.address;
  const free = fromBaseUnits(archFree(account).toString(), USDC_DECIMALS);
  const fee = fromBaseUnits(data.withdrawalFee, USDC_DECIMALS);
  const units = toBaseUnits(typed, USDC_DECIMALS);
  const problem = units === null ? null : archWithdrawProblem(BigInt(units), account, data.minimum);
  const submit = (): void => {
    if (units === null) return;
    run(() => withReauth(() => onWithdraw({ chain, amount: units, destination: picked })));
  };
  return (
    <Sheet open onClose={onClose} title="Withdraw from Arch">
      <div className="space-y-4">
        <NetworkSelect
          networks={data.networks}
          value={chain}
          onChange={(next) => {
            setChain(next);
            // An address belongs to one kind of network.
            if (archFamily(next) !== archFamily(chain)) setPicked(null);
          }}
        />
        <DestinationPicker
          destinations={destinations}
          value={picked ?? own ?? ''}
          onChange={(address) => {
            setPicked(address === own ? null : address);
          }}
        />
        <UsdcAmount
          typed={typed}
          most={free}
          hint={`${formatAmount(free)} USDC free. At least ${fromBaseUnits(data.minimum, USDC_DECIMALS)}; Arch keeps ${fee}.`}
          onChange={setTyped}
        />
        {problem === null ? null : <Alert tone="warning">{problem}</Alert>}
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Button className="w-full" busy={busy} disabled={units === null || problem !== null} onClick={submit}>
          Withdraw
        </Button>
        <p className="text-center text-xs text-mute">
          It arrives in USDC on {ARCH_CHAIN_NAMES[chain]}. You confirm with your passkey.
        </p>
      </div>
    </Sheet>
  );
}

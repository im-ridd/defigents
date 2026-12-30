'use client';

import type {
  AgentOperationView,
  ArchAccountResponse,
  ArchDepositAddressesResponse,
  ArchDepositBody,
  ManagedWalletView,
  PortfolioResponse,
} from '@defigents/api-contract';
import { useCallback, useEffect, useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button } from '@/components/ui.tsx';
import { fromBaseUnits, toBaseUnits } from '@/lib/agents-send.ts';
import { api } from '@/lib/api.ts';
import { archFamily, archNetworks, bookEntry, makerRisk, USDC_DECIMALS, type ArchAccount } from '@/lib/arch.ts';
import { formatDateTime } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { useCall } from '@/lib/use-call.ts';
import { depositable, depositProblem } from '@/lib/venue-funds.ts';
import { ARCH_CHAIN_NAMES } from '@/lib/venues.ts';
import { NetworkSelect, UsdcAmount } from './arch-parts.tsx';
import { AddressLine } from './parts.tsx';
import { AddressPanel } from './receive.tsx';

/** The longest name an entry of the address book takes. */
const LABEL_LENGTH = 60;

/** Asked of Arch's bridge once, when the sheet opens. */
function useDepositAddresses(ask: () => Promise<ArchDepositAddressesResponse>): {
  addresses: ArchDepositAddressesResponse | undefined;
  error: string | null;
} {
  const [addresses, setAddresses] = useState<ArchDepositAddressesResponse>();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    ask().then(
      (given) => {
        if (active) setAddresses(given);
      },
      (failure: unknown) => {
        if (active) setError(errorMessage(failure));
      },
    );
    return () => {
      active = false;
    };
  }, [ask]);
  return { addresses, error };
}

type Network = ArchAccountResponse['networks'][number];

/** The amount to send from this wallet, once the address may receive from it. */
function DepositForm({
  network,
  minimum,
  walletName,
  holdings,
  onDeposit,
}: Readonly<{
  network: Network;
  minimum: string;
  walletName: string;
  holdings: PortfolioResponse['assets'] | undefined;
  onDeposit: (body: ArchDepositBody) => Promise<void>;
}>): JSX.Element {
  const [typed, setTyped] = useState('');
  const { busy, error, run } = useCall();
  const units = toBaseUnits(typed, USDC_DECIMALS);
  const chainName = ARCH_CHAIN_NAMES[network.chain];
  const route = { ...network, decimals: USDC_DECIMALS };
  const least = fromBaseUnits(minimum, USDC_DECIMALS);
  const tooSmall = units !== null && BigInt(units) < BigInt(minimum);
  const short = units === null ? null : depositProblem(BigInt(units), route, chainName, holdings);
  const problem = tooSmall ? `Deposit at least ${least} USDC.` : short;
  const held = depositable(network, holdings);
  return (
    <div className="space-y-3">
      <UsdcAmount
        typed={typed}
        most={held}
        hint={`${held ?? '…'} USDC in ${walletName} on ${chainName}.`}
        onChange={setTyped}
      />
      {problem === null ? null : <Alert tone="warning">{problem}</Alert>}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button
        className="w-full"
        busy={busy}
        disabled={units === null || problem !== null}
        onClick={() => {
          if (units !== null) run(() => onDeposit({ chain: network.chain, amount: units }));
        }}
      >
        Deposit with passkey
      </Button>
    </div>
  );
}

/**
 * Sending from this very wallet: like every address money can leave to, the deposit address must be in
 * the address book for 24 hours first (ADR 0060).
 */
function FromThisWallet({
  tenantId,
  wallet,
  address,
  form,
}: Readonly<{
  tenantId: string;
  wallet: ManagedWalletView;
  address: string;
  form: Omit<Parameters<typeof DepositForm>[0], 'walletName'>;
}>): JSX.Element {
  const load = useCallback(() => api.withdrawalAddresses(tenantId), [tenantId]);
  const book = useApiData(load, cacheKey('withdrawal-addresses', tenantId));
  const { busy, error, run } = useCall();
  const family = archFamily(form.network.chain);
  const entry = book.data ? bookEntry(book.data.addresses, family, address) : undefined;
  const save = async (): Promise<void> => {
    const label = `Arch · ${wallet.name}`.slice(0, LABEL_LENGTH).trim();
    await withReauth(() => api.addWithdrawalAddress(tenantId, { family, address, label }));
    await book.reload();
  };
  if (book.data === undefined) {
    return <p className="text-sm text-mute">{book.error === undefined ? 'Loading…' : errorMessage(book.error)}</p>;
  }
  if (entry?.active) return <DepositForm {...form} walletName={wallet.name} />;
  if (entry) {
    return (
      <Alert tone="info">
        Saved in your address book: this wallet can send to it from {formatDateTime(entry.activeFrom)}. From another app
        you can send already now.
      </Alert>
    );
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-sub">
        This wallet sends only to addresses of your address book, 24 hours after they are saved. Save this one once, and
        from tomorrow you deposit from here. From another app you can send already now.
      </p>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button
        variant="secondary"
        className="w-full"
        busy={busy}
        onClick={() => {
          run(save);
        }}
      >
        Save in the address book
      </Button>
    </div>
  );
}

/** The wallet's address on Arch's own chain, apart from the deposit address: USDC sent to it would not arrive. */
function OwnAddress({ address }: Readonly<{ address: string }>): JSX.Element {
  return (
    <section className="space-y-2 border-t border-line pt-4">
      <h3 className="text-sm font-semibold text-ink">This wallet&apos;s address on the Arch chain</h3>
      <p className="text-sm text-sub">
        Use it only from a wallet on Arch, to send the ARCH that pays the fees of withdrawals. Not for USDC from other
        networks: those go to the deposit address above.
      </p>
      <AddressLine label="On Arch" address={address} />
    </section>
  );
}

/** USDC into Arch: the address to send to, and the send from this wallet when it can. */
export function ArchDepositSheet({
  tenantId,
  wallet,
  data,
  account,
  holdings,
  ask,
  onDeposit,
  onClose,
}: Readonly<{
  tenantId: string;
  wallet: ManagedWalletView;
  data: ArchAccountResponse;
  account: ArchAccount;
  /** What the wallet holds on chain. */
  holdings: PortfolioResponse['assets'] | undefined;
  /** Stable: asks the bridge for the addresses. */
  ask: () => Promise<ArchDepositAddressesResponse>;
  onDeposit: (body: ArchDepositBody) => Promise<AgentOperationView>;
  onClose: () => void;
}>): JSX.Element {
  const { addresses, error } = useDepositAddresses(ask);
  const [chosen, setChosen] = useState(data.networks[0]?.chain);
  const network = data.networks.find((n) => n.chain === chosen);
  const least = fromBaseUnits(data.minimum, USDC_DECIMALS);
  if (error !== null || addresses === undefined || network === undefined) {
    return (
      <Sheet open onClose={onClose} title="Deposit to Arch">
        {error === null ? (
          <p className="text-sm text-mute">Asking Arch for the address…</p>
        ) : (
          <Alert tone="error">{error}</Alert>
        )}
      </Sheet>
    );
  }
  const family = archFamily(network.chain);
  const address = family === 'eip155' ? addresses.evm : addresses.solana;
  const networks = archNetworks(data.networks, family);
  return (
    <Sheet open onClose={onClose} title="Deposit to Arch">
      <div className="space-y-4">
        <Alert tone="warning">{makerRisk(account)}</Alert>
        <NetworkSelect networks={data.networks} value={network.chain} onChange={setChosen} />
        <AddressPanel entry={{ label: 'Arch deposit', address, networks }} name={wallet.name} />
        <Alert tone="info">
          Send only USDC, at least {least} at a time: Arch does not credit smaller amounts or other coins.
        </Alert>
        <section className="space-y-3 border-t border-line pt-4">
          <h3 className="text-sm font-semibold text-ink">From {wallet.name}</h3>
          <FromThisWallet
            key={family}
            tenantId={tenantId}
            wallet={wallet}
            address={address}
            form={{
              network,
              minimum: data.minimum,
              holdings,
              onDeposit: async (body) => {
                await withReauth(() => onDeposit(body));
              },
            }}
          />
        </section>
        <OwnAddress address={account.address} />
      </div>
    </Sheet>
  );
}

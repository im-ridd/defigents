import type {
  AddWithdrawalAddressBody,
  WithdrawalAddressesResponse,
  WithdrawalAddressView,
  WithdrawalFamily,
} from '@defigents/api-contract';
import { InvalidIdentifierError, walletAddress } from '@defigents/core';
import type { SessionContext } from '../auth/session.ts';
import { InvalidWalletError, NotFoundError } from '../errors.ts';
import type { AgentsAccess } from './agents-access.ts';
import type { AddressBookRepository, WithdrawalAddressRow } from './address-book-repository.ts';

export interface AddressBookDeps {
  readonly repository: AddressBookRepository;
  readonly access: AgentsAccess;
  readonly now?: () => Date;
}

export function withdrawalAddressView(row: WithdrawalAddressRow, now: Date): WithdrawalAddressView {
  return {
    id: row.id,
    family: row.family as WithdrawalFamily,
    address: row.address,
    label: row.label,
    walletId: row.walletId,
    activeFrom: row.activeFrom.toISOString(),
    active: row.activeFrom.getTime() <= now.getTime(),
    createdAt: row.createdAt.toISOString(),
  };
}

/** The address as stored everywhere else: EVM lowercase, Solana as given; anything else is refused. */
function normalized(family: WithdrawalFamily, address: string): string {
  try {
    return walletAddress(family, address).address;
  } catch (error) {
    if (error instanceof InvalidIdentifierError) {
      throw new InvalidWalletError(`Not a valid ${family === 'eip155' ? 'EVM' : 'Solana'} address`);
    }
    throw error;
  }
}

/**
 * The address book of withdrawals (ADR 0039, Agents 2). Any member sees it; owners and admins add
 * an address with a fresh passkey check (it can receive funds 24 hours later) and remove one
 * without (removing lowers the risk).
 */
export class AddressBookService {
  readonly #deps: AddressBookDeps;
  readonly #now: () => Date;

  constructor(deps: AddressBookDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async list(session: SessionContext, tenantId: string): Promise<WithdrawalAddressesResponse> {
    await this.#deps.access.member(session, tenantId);
    const rows = await this.#deps.repository.list({ tenantId, userId: session.userId });
    const now = this.#now();
    return { addresses: rows.map((row) => withdrawalAddressView(row, now)) };
  }

  async add(session: SessionContext, tenantId: string, body: AddWithdrawalAddressBody): Promise<WithdrawalAddressView> {
    const ctx = await this.#deps.access.manager(session, tenantId, true);
    const address = normalized(body.family, body.address);
    const row = await this.#deps.repository.add(
      ctx,
      { family: body.family, address, label: body.label },
      { action: 'withdrawal_address.added', data: { family: body.family, address, label: body.label } },
    );
    return withdrawalAddressView(row, this.#now());
  }

  async remove(session: SessionContext, tenantId: string, addressId: string): Promise<void> {
    const ctx = await this.#deps.access.manager(session, tenantId, false);
    const removed = await this.#deps.repository.remove(ctx, addressId);
    if (!removed) throw new NotFoundError('Address not found');
  }
}

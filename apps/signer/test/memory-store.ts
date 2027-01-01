import { KeyExistsError, WalletNotFoundError } from '../src/errors.ts';
import type { StoredPhrase, Ticket, TicketPurpose, TicketSignature, TicketStore } from '../src/deposits/tickets.ts';
import type { PriceRecord } from '../src/swaps/policy.ts';
import type {
  KeyStore,
  PlatformRecord,
  SignatureRecord,
  SigningContext,
  SigningFamily,
  StoredKey,
  StoredMandate,
  StoredVenueKey,
  VenueKeyState,
  VenueRef,
  WalletRef,
} from '../src/vault/key-store.ts';

/** In-memory key store with the same rules as the database: wallets must exist, keys never change hands. */
export interface MemoryStore extends KeyStore {
  addWallet(ref: WalletRef): void;
  keys: Map<string, StoredKey & WalletRef>;
  /** What signing checks (Agents 2): each wallet's state (absent: unavailable) and the usable book. */
  signing: {
    states: Map<string, SigningContext['wallet']>;
    book: { tenantId: string; family: SigningFamily; address: string }[];
  };
  /** Trading keys, whatever became of them, in the order they were made. */
  venueKeys: (StoredVenueKey & VenueRef & { state: VenueKeyState | 'replaced' })[];
  mandates: Map<string, StoredMandate>;
  signatures: SignatureRecord[];
  /** Newest prices by asset id, as the worker keeps them. */
  prices: Map<string, PriceRecord>;
  nonces: Map<string, number>;
  tickets: MemoryTickets;
}

/** The deposits' phrase and tickets, with what the tests look at. */
export interface MemoryTickets extends TicketStore {
  phrase: StoredPhrase | undefined;
  opened: Map<string, Ticket>;
  signed: TicketSignature[];
}

function createMemoryTickets(): MemoryTickets {
  let lastIndex = 0;
  const tickets: MemoryTickets = {
    phrase: undefined,
    opened: new Map(),
    signed: [],
    readPhrase: () => Promise.resolve(tickets.phrase),
    savePhrase(key) {
      if (tickets.phrase?.confirmedAt) return Promise.resolve(false);
      tickets.phrase = { pausedAt: null, ...tickets.phrase, ...key, confirmedAt: null };
      return Promise.resolve(true);
    },
    confirmPhrase(at) {
      if (tickets.phrase) tickets.phrase.confirmedAt ??= at;
      return Promise.resolve();
    },
    setPaused(at) {
      if (tickets.phrase) tickets.phrase.pausedAt = at;
      return Promise.resolve();
    },
    nextKeyIndex() {
      lastIndex += 1;
      return Promise.resolve(lastIndex);
    },
    insertTicket(ticket) {
      tickets.opened.set(ticket.id, ticket);
      return Promise.resolve();
    },
    readTicket: (id) => Promise.resolve(tickets.opened.get(id)),
    signaturesOf: (id) => Promise.resolve(tickets.signed.filter(({ ticketId }) => ticketId === id)),
    recordSignature(signature) {
      tickets.signed.push(signature);
      return Promise.resolve();
    },
    signedSince(since) {
      const recent = tickets.signed.filter(({ at }) => at.getTime() > since.getTime());
      const swapped = new Set(recent.filter(({ purpose }) => purpose === 'swap').map(({ ticketId }) => ticketId));
      const spentOn = (what: TicketPurpose): bigint =>
        recent.filter(({ purpose }) => purpose === what).reduce((sum, { gasValue }) => sum + gasValue, 0n);
      return Promise.resolve({
        swapped: [...swapped].reduce((sum, id) => sum + (tickets.opened.get(id)?.value ?? 0n), 0n),
        gas: spentOn('gas') + spentOn('account'),
        funded: spentOn('fund'),
      });
    },
  };
  return tickets;
}

export function createMemoryStore(): MemoryStore {
  let platform: PlatformRecord | undefined;
  const wallets = new Set<string>();
  const keys = new Map<string, StoredKey & WalletRef>();
  const id = (ref: WalletRef): string => `${ref.tenantId}:${ref.walletId}`;
  const signing: MemoryStore['signing'] = { states: new Map(), book: [] };
  const venueKeys: MemoryStore['venueKeys'] = [];
  const mandates = new Map<string, StoredMandate>();
  const prices = new Map<string, PriceRecord>();
  const signatures: SignatureRecord[] = [];
  const nonces = new Map<string, number>();
  const tickets = createMemoryTickets();
  const sameVenue = (a: VenueRef, b: VenueRef): boolean =>
    a.tenantId === b.tenantId && a.walletId === b.walletId && a.venue === b.venue && a.network === b.network;
  return {
    keys,
    signing,
    venueKeys,
    mandates,
    signatures,
    prices,
    nonces,
    tickets,
    latestPrices: (assets) =>
      Promise.resolve(
        new Map(
          assets.flatMap((asset) => {
            const price = prices.get(asset);
            return price === undefined ? [] : [[asset, price] as const];
          }),
        ),
      ),
    readVenueKey: (ref) => Promise.resolve(venueKeys.find((k) => k.state === 'active' && sameVenue(k, ref))),
    replaceVenueKey(ref, key, state) {
      if (!wallets.has(id(ref))) return Promise.reject(new WalletNotFoundError('no such wallet'));
      for (const k of venueKeys) if (sameVenue(k, ref)) k.state = 'replaced';
      venueKeys.push({ ...ref, ...key, state });
      return Promise.resolve();
    },
    confirmVenueKey(ref, address) {
      const key = venueKeys.find((k) => sameVenue(k, ref) && k.address === address && k.state !== 'replaced');
      if (key) key.state = 'active';
      return Promise.resolve(key !== undefined);
    },
    venueKeyAddresses: (ref, limit) =>
      Promise.resolve(
        venueKeys
          .filter((k) => sameVenue(k, ref))
          .map((k) => k.address)
          .reverse()
          .slice(0, limit),
      ),
    readMandate: (mandateId) => Promise.resolve(mandates.get(mandateId)),
    signedSoFar(ref, mandateId, now) {
      const own = signatures.filter((s) => s.ref.tenantId === ref.tenantId && s.ref.walletId === ref.walletId);
      const since = (ms: number): SignatureRecord[] => own.filter((s) => s.at.getTime() > now.getTime() - ms);
      const inMandate = own.filter((s) => mandateId !== null && s.mandateId === mandateId);
      return Promise.resolve({
        mandate: inMandate.reduce((n, s) => n + s.notional, 0n),
        mandateSold: inMandate.reduce((n, s) => n + s.amount, 0n),
        walletDay: since(86_400_000).reduce((n, s) => n + s.notional, 0n),
        walletMinute: since(60_000).filter((s) => s.opening > 0).length,
      });
    },
    recordSignature(record) {
      signatures.push(record);
      return Promise.resolve();
    },
    nextNonce(ref, signer, floor) {
      const key = `${ref.venue}:${ref.network}:${signer}`;
      const next = Math.max((nonces.get(key) ?? 0) + 1, floor);
      nonces.set(key, next);
      return Promise.resolve(next);
    },
    signingContext(ref, family) {
      const others = [...signing.states]
        .filter(([key, state]) => key.startsWith(`${ref.tenantId}:`) && key !== id(ref) && state !== 'unavailable')
        .map(([key]) => key.slice(ref.tenantId.length + 1));
      return Promise.resolve({
        wallet: signing.states.get(id(ref)) ?? 'unavailable',
        otherWallets: others,
        book: signing.book.filter((b) => b.tenantId === ref.tenantId && b.family === family).map((b) => b.address),
      });
    },
    addWallet: (ref) => wallets.add(id(ref)),
    readPlatform: () => Promise.resolve(platform),
    createPlatform(record) {
      if (platform) return Promise.resolve(false);
      platform = record;
      return Promise.resolve(true);
    },
    insertKey(ref, key) {
      if (!wallets.has(id(ref))) return Promise.reject(new WalletNotFoundError('no such wallet'));
      if (keys.has(id(ref))) return Promise.reject(new KeyExistsError('key exists'));
      keys.set(id(ref), { ...ref, ...key });
      return Promise.resolve();
    },
    readKey: (ref) => Promise.resolve(keys.get(id(ref))),
    rotatePlatform(record, rewrap) {
      const next = new Map([...keys].map(([k, v]) => [k, { ...v, dek: rewrap({ kind: 'wallet', ref: v }, v.dek) }]));
      for (const [k, v] of next) keys.set(k, v);
      for (const key of venueKeys) key.dek = rewrap({ kind: 'venue', ref: key, address: key.address }, key.dek);
      const { phrase } = tickets;
      if (phrase) phrase.dek = rewrap({ kind: 'deposits' }, phrase.dek);
      platform = record;
      return Promise.resolve(next.size + venueKeys.length + (phrase ? 1 : 0));
    },
  };
}

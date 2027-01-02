import {
  depositSwapCoin,
  DEPOSIT_SWAP_COINS,
  OWN_SWAP_SOLANA,
  ownSwapCoin,
  WAITING_DEPOSIT_SWAP as WAITING,
  type AssetId,
  type ChainId,
  type DepositSwapAlert,
  type OwnSwapPurpose,
} from '@defigents/core';
import type { PrepareOwnStepData, PrepareOwnStepResult } from '@defigents/jobs';
import { describe, expect, it, vi } from 'vitest';
import type { OwnSwapRef, OwnSwapStore, StoredOwnSwap, StoredTransaction } from '../src/own-swap-store.ts';
import { OwnSwaps } from '../src/own-swaps.ts';
import { SignerRefusedError, SignerUnavailableError, type DepositSigner } from '../src/signer-client.ts';
import { SwapNetworkUnavailableError, type OwnSwapNetwork } from '../src/swap-network.ts';

vi.mock('../src/log.ts', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  errorText: String,
}));

const { usdcArbitrum, ethArbitrum, usdcSolana, sol } = DEPOSIT_SWAP_COINS;
const ARBITRUM = 'eip155:42161' as ChainId;
const REF: OwnSwapRef = { tenantId: 'tenant', swapId: 'swap' };
const START = Date.UTC(2026, 11, 30, 10);
const MINUTE = 60_000;
const [DEPOSIT, GAS, USER, REFUND, US] = ['deposit', 'gas-wallet', 'user', 'refund', 'our-wallet'];
const GAS_NEEDED = 100n;
const NETWORK_FEE = 10n;
/** What each token account holds on Solana while it is open. */
const RENT = 30n;

interface Pair {
  chain: ChainId;
  sell: AssetId;
  buy: AssetId;
}
const TOKEN_FOR_ETH: Pair = { chain: ARBITRUM, sell: usdcArbitrum.asset, buy: ethArbitrum.asset };
const ETH_FOR_TOKEN: Pair = { chain: ARBITRUM, sell: ethArbitrum.asset, buy: usdcArbitrum.asset };
const TOKEN_FOR_SOL: Pair = { chain: OWN_SWAP_SOLANA as ChainId, sell: usdcSolana.asset, buy: sol.asset };
const TOKEN_FOR_TOKEN: Pair = { ...TOKEN_FOR_SOL, buy: `${OWN_SWAP_SOLANA}/token:Es9v` as AssetId };
const SOL_FOR_TOKEN: Pair = { chain: OWN_SWAP_SOLANA as ChainId, sell: sol.asset, buy: usdcSolana.asset };

/** What a transaction of this small world does, as its own bytes. */
interface Effect {
  purpose: OwnSwapPurpose;
  from: string;
  to: string;
  pays: { asset: AssetId; amount: string };
  gives?: { asset: AssetId; amount: string };
  /** Empty token accounts closed by it, whose rent leaves with the rest. */
  closes?: AssetId[];
  nonce: number;
}

/** What the signer signs once, and up to how much; of a sweep it counts the gas that was sent. */
const LIMITED = { fee: 1000n, repay: 1000n, fund: 10_000n, sweep: 0n, account: RENT };
const isLimited = (purpose: OwnSwapPurpose): purpose is keyof typeof LIMITED => purpose in LIMITED;

class CrashError extends Error {}

const no = (reason: 'no-gas' | 'price-moved' | 'not-worth'): PrepareOwnStepResult => ({
  status: 'refused',
  reason,
  message: '',
});

/** One network, one swap, a signer and a database, all in memory; any call to them may be the last of an engine. */
class World {
  now = START;
  readonly pair: Pair;
  readonly native: AssetId;
  readonly balances = new Map<string, bigint>();
  /** The token accounts open on the address (Solana), and how much of their rent was the sender's. */
  readonly accounts = new Set<AssetId>();
  rentGiven = 0n;
  /** A deposit that comes only then. */
  depositAt: number | undefined;
  readonly alerts: DepositSwapAlert['data'][] = [];
  readonly signed: OwnSwapPurpose[] = [];
  /** Why it waited, as "step reason", once each. */
  readonly hitches = new Set<string>();
  readonly landed = new Set<string>();
  readonly #failed = new Set<string>();
  /** What the route gives for each unit sold; under 95 it is less than agreed. */
  price = 100n;
  signer: 'ready' | 'locked' | 'paused' = 'ready';
  gasLeft = true;
  notes: 'kept' | 'lost' = 'kept';
  /** Bytes that the network loses. */
  lose: (effect: Effect) => boolean = () => false;
  fails: (effect: Effect) => boolean = () => false;
  /** What the signer refuses for good, and what the worker finds worth less than its gas. */
  never: OwnSwapPurpose | undefined;
  notWorth: OwnSwapPurpose | undefined;
  swap: StoredOwnSwap;
  nextStepAt: number | null = START;
  /** The call that kills the engine, counting from one, and whether it is done first. */
  crash: { at: number; done: boolean } | undefined;
  calls = 0;
  dead = false;
  /** The signer signs our part once, and our own deposit too. */
  readonly #slots = new Map<OwnSwapPurpose, Set<string>>();

  constructor(pair: Pair) {
    this.pair = pair;
    const native = ownSwapCoin(pair.chain);
    if (native === undefined) throw new Error('no coin');
    this.native = native;
    this.set(GAS, native, 100_000n);
    this.swap = {
      provider: 'kyberswap',
      sell: pair.sell,
      buy: pair.buy,
      sellAmount: 10_000n,
      expectedBuy: 1_000_000n,
      minBuy: 950_000n,
      seconds: 60,
      depositAddress: DEPOSIT,
      recipient: USER,
      refundTo: REFUND,
      known: WAITING,
      coin: depositSwapCoin,
      run: {
        id: REF.swapId,
        ...pair,
        sellAmount: 10_000n,
        keeps: null,
        repays: 0n,
        fromGasWallet: false,
        expiresAt: new Date(START + 60 * MINUTE),
        watchUntil: new Date(START + 30 * 24 * 60 * MINUTE),
        seenAt: null,
        missedAt: null,
        ignored: 0n,
        transactions: [],
      },
    };
  }

  of = (who: string, asset: AssetId): bigint => this.balances.get(`${who} ${asset}`) ?? 0n;
  set = (who: string, asset: AssetId, units: bigint): void => {
    this.balances.set(`${who} ${asset}`, units);
  };
  add = (who: string, asset: AssetId, units: bigint): void => {
    this.set(who, asset, this.of(who, asset) + units);
  };
  /** Agrees that this much of the deposit stays with us, and that this gas goes back to its wallet on its own. */
  keep(units: bigint, repays = 0n): void {
    this.swap = { ...this.swap, run: { ...this.swap.run, keeps: { amount: units, to: US }, repays } };
  }
  /** The tokens that came back to the gas wallet, sold for the coin that pays the gas. */
  refill(): void {
    this.set(GAS, this.pair.sell, 10_000n);
    const run = { ...this.swap.run, fromGasWallet: true, keeps: { amount: 100n, to: GAS } };
    this.swap = { ...this.swap, recipient: GAS, refundTo: GAS, run };
  }
  /** An asset that lives in an account of its own. */
  hasAccount = (asset: AssetId): boolean => this.pair.chain !== ARBITRUM && asset !== this.native;
  get emptyAccounts(): AssetId[] {
    return [...this.accounts].filter((asset) => this.of(DEPOSIT, asset) === 0n);
  }
  deposit(units: bigint): void {
    if (this.hasAccount(this.pair.sell) && !this.accounts.has(this.pair.sell)) {
      this.accounts.add(this.pair.sell);
      this.rentGiven += RENT;
    }
    this.add(DEPOSIT, this.pair.sell, units);
  }

  /** Every call goes through here: the one that kills the engine throws, and so does every one after it. */
  async call<T>(run: () => T | Promise<T>): Promise<T> {
    if (this.dead) throw new CrashError('the engine is dead');
    this.calls += 1;
    if (this.crash?.at !== this.calls) return run();
    this.dead = true;
    if (this.crash.done) await run();
    throw new CrashError('killed');
  }

  #land(signed: string): void {
    const effect = JSON.parse(signed) as Effect;
    if (this.landed.has(signed) || this.#failed.has(signed) || this.lose(effect)) return;
    const { from, to, pays, gives } = effect;
    const fee = from === DEPOSIT ? NETWORK_FEE : 0n;
    this.add(from, this.native, -fee);
    if (this.fails(effect)) {
      this.#failed.add(signed);
      return;
    }
    this.landed.add(signed);
    if (effect.purpose === 'account') {
      // Whoever sends may have opened it meanwhile: then it does nothing.
      if (!this.accounts.has(this.pair.sell)) this.add(from, this.native, -RENT);
      this.accounts.add(this.pair.sell);
      return;
    }
    for (const asset of effect.closes ?? []) {
      if (!this.accounts.delete(asset) || this.of(from, asset) > 0n) throw new Error('not an empty account');
      this.add(from, this.native, RENT);
    }
    for (const asset of [pays.asset, gives?.asset ?? pays.asset]) this.#openAt(to, asset, from);
    this.add(from, pays.asset, -BigInt(pays.amount));
    if (gives) this.add(to, gives.asset, BigInt(gives.amount));
    else this.add(to, pays.asset, BigInt(pays.amount));
    for (const units of this.balances.values()) if (units < 0n) throw new Error('spent twice');
  }

  /** What arrives on the address, or is bought there, opens its account at the cost of whoever pays. */
  #openAt(to: string, asset: AssetId, payer: string): void {
    if (to !== DEPOSIT || !this.hasAccount(asset) || this.accounts.has(asset) || asset === this.pair.sell) return;
    this.accounts.add(asset);
    this.add(payer, this.native, -RENT);
  }

  /** A transaction made by the worker, which costs what the network asks. */
  #ready(effect: Omit<Effect, 'nonce'>): PrepareOwnStepResult {
    const nonce = this.landed.size + this.#failed.size;
    return {
      status: 'ready',
      purpose: effect.purpose,
      provider: effect.purpose === 'swap' ? 'kyberswap' : null,
      amount: effect.pays.amount,
      fee: String(NETWORK_FEE),
      maxFee: String(NETWORK_FEE),
      transaction: JSON.stringify({ ...effect, nonce }),
    };
  }

  #prepareSwap(asked: PrepareOwnStepData): PrepareOwnStepResult {
    const { sell, buy, chain } = this.pair;
    const all = BigInt(asked.amount);
    const spare = this.of(DEPOSIT, this.native) - GAS_NEEDED - BigInt(asked.keep);
    const amount = sell === this.native && spare < all ? spare : all;
    if (all * this.price < BigInt(asked.minimum)) return no('price-moved');
    const gives = { asset: buy, amount: String(all * this.price) };
    const to = chain === ARBITRUM ? asked.to : DEPOSIT;
    return this.#ready({ purpose: 'swap', from: DEPOSIT, to, pays: { asset: sell, amount: String(amount) }, gives });
  }

  /** All the coin of the network, or `asked` of it, with the rent of the accounts that are empty. */
  #emptying(purpose: 'sweep' | 'refund', { to, amount: asked }: PrepareOwnStepData): PrepareOwnStepResult {
    const closes = this.emptyAccounts;
    const held = asked === 'max' ? this.of(DEPOSIT, this.native) - NETWORK_FEE : BigInt(asked);
    if (held < 0n && closes.length > 0 && purpose === 'sweep') return this.#sendGas();
    const amount = held + BigInt(closes.length) * RENT;
    if (held < 0n || amount < 3n * NETWORK_FEE) return no('not-worth');
    return this.#ready({ purpose, from: DEPOSIT, to, pays: { asset: this.native, amount: String(amount) }, closes });
  }

  #sendGas(): PrepareOwnStepResult {
    if (!this.gasLeft) return no('no-gas');
    const pays = { asset: this.native, amount: String(GAS_NEEDED) };
    return this.#ready({ purpose: 'gas', from: GAS, to: DEPOSIT, pays });
  }

  #prepare(asked: PrepareOwnStepData): PrepareOwnStepResult {
    const { sell, buy } = this.pair;
    const { step, to } = asked;
    if (step === 'fund') {
      const pays = { asset: sell, amount: asked.amount };
      return this.#ready({ purpose: 'fund', from: GAS, to, pays });
    }
    if (step === 'account') {
      if (!this.gasLeft) return no('no-gas');
      return this.#ready({ purpose: 'account', from: GAS, to, pays: { asset: this.native, amount: String(RENT) } });
    }
    if (step === 'sweep') return this.#emptying('sweep', asked);
    if (step === 'refund' && this.of(DEPOSIT, sell) <= NETWORK_FEE) return no('not-worth');
    if (step === 'refund' && sell === this.native) return this.#emptying('refund', asked);
    if (sell !== this.native && this.of(DEPOSIT, this.native) < GAS_NEEDED / 2n) return this.#sendGas();
    if (step === 'swap') return this.#prepareSwap(asked);
    const asset = step === 'deliver' ? buy : sell;
    const all = this.of(DEPOSIT, asset) - (asset === this.native ? NETWORK_FEE : 0n);
    const amount = asked.amount === 'max' ? String(all) : asked.amount;
    return this.#ready({ purpose: step, from: DEPOSIT, to, pays: { asset, amount } });
  }

  network(): OwnSwapNetwork {
    return {
      holdings: ({ address, assets }) =>
        this.call(() => ({
          native: String(this.of(address, this.native)),
          held: assets.map((asset) => String(this.of(address, asset as AssetId))),
          accounts: address === DEPOSIT ? this.emptyAccounts.length : 0,
        })),
      prepareOwn: (data) => this.call(() => (data.step === this.notWorth ? no('not-worth') : this.#prepare(data))),
      broadcast: ({ signed }) =>
        this.call(() => {
          this.#land(signed);
          return { status: 'sent' as const, hash: signed };
        }),
      status: ({ hash, sentAt }) =>
        this.call(() => {
          if (this.landed.has(hash)) return { status: 'confirmed' as const };
          if (this.#failed.has(hash)) return { status: 'failed' as const };
          return { status: this.now - Date.parse(sentAt) > 5 * MINUTE ? ('dropped' as const) : ('pending' as const) };
        }),
    };
  }

  signerOf(): DepositSigner {
    const ready = () => {
      if (this.signer === 'locked') throw new SignerUnavailableError('locked');
    };
    return {
      depositsStatus: () =>
        this.call(() => ({
          paused: this.signer === 'paused',
          gasWallet: this.signer === 'locked' ? null : { evm: GAS, solana: GAS },
        })),
      signDepositStep: (purpose, { transaction }) =>
        this.call(() => {
          ready();
          if (this.signer === 'paused' && (purpose === 'swap' || purpose in LIMITED))
            throw new SignerRefusedError('DEPOSITS_PAUSED', 'paused');
          if (purpose === this.never) throw new SignerRefusedError('TRANSACTION_REFUSED', purpose);
          if (isLimited(purpose)) {
            const { pays, nonce, closes = [] } = JSON.parse(transaction) as Effect;
            // On Solana every transaction made is a new one; an address of an EVM network has its numbers.
            const slot = this.pair.chain === ARBITRUM ? String(nonce) : String(this.signed.length);
            const rents = BigInt(closes.length) * RENT;
            const most = { ...LIMITED, sweep: this.gasSent + rents }[purpose];
            const times = purpose === 'sweep' && this.pair.chain !== ARBITRUM ? 3 : 1;
            const slots = (this.#slots.get(purpose) ?? new Set()).add(slot);
            if (BigInt(pays.amount) > most || slots.size > times) {
              throw new SignerRefusedError('TRANSACTION_REFUSED', purpose);
            }
            this.#slots.set(purpose, slots);
          }
          this.signed.push(purpose);
          return { signed: transaction, hash: transaction };
        }),
    };
  }

  store(): OwnSwapStore {
    const change = (run: Partial<StoredOwnSwap['run']>): void => {
      this.swap = { ...this.swap, run: { ...this.swap.run, ...run } };
    };
    return {
      claim: () =>
        this.call(() => {
          if (this.nextStepAt === null || this.nextStepAt > this.now) return [];
          this.nextStepAt = this.now + 5 * MINUTE;
          return [REF];
        }),
      read: () => this.call(() => this.swap),
      save: (_ref, { progress, seenAt, missedAt, ignored, nextStepAt, at }, alert, sending) =>
        this.call(() => {
          const { transactions } = this.swap.run;
          let id: number | undefined;
          let after: readonly StoredTransaction[] = transactions;
          if (sending) {
            if (transactions.some((t) => t.status === 'pending')) throw new Error('duplicate key');
            id = transactions.length + 1;
            after = [...transactions, { ...sending, id, status: 'pending', sentAt: at, endedAt: null }];
          }
          this.swap = { ...this.swap, known: progress };
          change({ seenAt, missedAt, ignored, transactions: after });
          this.nextStepAt = nextStepAt?.getTime() ?? null;
          if (alert) this.alerts.push(alert.data);
          return id;
        }),
      ended: (_ref, id, status, at) =>
        this.call(() => {
          change({
            transactions: this.swap.run.transactions.map((t) => (t.id === id ? { ...t, status, endedAt: at } : t)),
          });
        }),
      later: (_ref, at) =>
        this.call(() => {
          this.nextStepAt = at.getTime();
        }),
      note: (_ref, { step, reason }) => {
        this.hitches.add(`${step} ${reason}`);
        return this.notes === 'lost' ? Promise.reject(new Error('the database is away')) : Promise.resolve();
      },
    };
  }

  engine(): OwnSwaps {
    return new OwnSwaps({
      store: this.store(),
      network: this.network(),
      signer: this.signerOf(),
      now: () => new Date(this.now),
    });
  }

  /** The engine at work for some minutes; one that dies is started again. */
  async run(minutes: number): Promise<void> {
    let engine = this.engine();
    for (const end = this.now + minutes * MINUTE; this.now < end; this.now += 2000) {
      if (this.depositAt !== undefined && this.now >= this.depositAt) {
        this.depositAt = undefined;
        this.deposit(10_000n);
      }
      engine.kick();
      await engine.idle();
      if (this.dead) {
        this.dead = false;
        engine = this.engine();
      }
    }
  }

  /** All that left the gas wallet for the address, signed or not yet landed. */
  get gasSent(): bigint {
    const sent = this.swap.run.transactions.filter((t) => t.purpose === 'gas');
    return sent.reduce((sum, { amount }) => sum + amount, 0n);
  }

  get news(): string[] {
    return this.alerts.map((a) => a.news);
  }
}

describe('a swap through an address of ours', () => {
  it('waits for the deposit, sends gas, swaps to the recipient and tells how much arrived', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.set(USER, world.pair.buy, 7n);
    await world.run(3);
    expect(world.swap.known.stage).toBe('waiting');
    world.deposit(10_000n);
    await world.run(3);
    expect(world.signed).toEqual(['gas', 'swap', 'sweep']);
    expect(world.of(USER, world.pair.buy)).toBe(1_000_007n);
    expect(world.swap.known).toMatchObject({
      stage: 'delivered',
      received: 10_000n,
      delivered: 1_000_000n,
      refunded: null,
      trouble: null,
    });
    expect(world.swap.known.payoutTx).toContain('"swap"');
    expect(world.news).toEqual(['received', 'delivered']);
  });

  it('pays the network out of a deposit in its own coin, and sends back what is left of it', async () => {
    const world = new World(ETH_FOR_TOKEN);
    world.deposit(10_000n);
    await world.run(3);
    expect(world.signed).toEqual(['swap', 'refund']);
    expect(world.of(USER, world.pair.buy)).toBe(1_000_000n);
    expect(world.of(REFUND, world.pair.sell)).toBe(GAS_NEEDED - 2n * NETWORK_FEE);
    expect(world.of(GAS, world.native)).toBe(100_000n);
    expect(world.swap.known).toMatchObject({ stage: 'delivered', trouble: null });
    expect(world.news).toEqual(['received', 'delivered']);
  });

  it('delivers in a second step on Solana, and never the SOL that is ours', async () => {
    const world = new World(TOKEN_FOR_SOL);
    world.deposit(10_000n);
    await world.run(3);
    expect(world.signed).toEqual(['gas', 'swap', 'deliver', 'sweep']);
    expect(world.of(USER, world.pair.buy)).toBe(1_000_000n);
    expect(world.swap.known).toMatchObject({ stage: 'delivered', delivered: 1_000_000n });
    const other = new World(SOL_FOR_TOKEN);
    other.deposit(10_000n);
    await other.run(3);
    expect(other.signed).toEqual(['swap', 'deliver', 'refund']);
    expect(other.of(USER, other.pair.buy)).toBe(1_000_000n);
  });
});

describe('a swap that cannot be done', () => {
  it('looks for the price ten minutes, then sends everything back', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.price = 90n;
    world.deposit(10_000n);
    await world.run(9);
    expect(world.signed).toEqual(['gas']);
    expect([...world.hitches]).toEqual(['swap price-moved']);
    await world.run(4);
    expect(world.of(REFUND, world.pair.sell)).toBe(10_000n);
    expect(world.swap.known).toMatchObject({ stage: 'refunded', refunded: 10_000n, trouble: 'price-moved' });
    expect(world.news).toEqual(['received', 'refunding', 'refunded']);
    // Even if the price came back while the gas for the refund was on its way.
    expect(world.signed.filter((p) => p === 'swap')).toEqual([]);
  });

  it('swaps as soon as the price is back', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.price = 90n;
    world.deposit(10_000n);
    await world.run(5);
    world.price = 96n;
    await world.run(2);
    expect(world.swap.known).toMatchObject({ stage: 'delivered', delivered: 960_000n });
  });

  it('gives back less than agreed, and what comes too late or twice', async () => {
    const short = new World(TOKEN_FOR_ETH);
    short.deposit(9_000n);
    await short.run(13);
    expect(short.swap.known).toMatchObject({ stage: 'refunded', refunded: 9_000n, trouble: 'wrong-amount' });
    expect(short.news).toEqual(['received', 'rest-missing', 'refunding', 'refunded']);
    const late = new World(TOKEN_FOR_ETH);
    await late.run(61);
    expect(late.swap.known.stage).toBe('expired');
    late.deposit(10_000n);
    await late.run(20);
    expect(late.swap.known).toMatchObject({ stage: 'refunded', trouble: 'too-late' });
    late.deposit(500n);
    await late.run(20);
    expect(late.of(REFUND, late.pair.sell)).toBe(10_500n);
  });

  it('tells the delivery with the look that sees it, and does its own chores later', async () => {
    for (const pair of [TOKEN_FOR_ETH, ETH_FOR_TOKEN, TOKEN_FOR_SOL, SOL_FOR_TOKEN]) {
      const world = new World(pair);
      world.keep(100n);
      world.deposit(10_000n);
      while (world.swap.known.stage !== 'delivered') await world.run(1 / 30);
      const paid = world.swap.run.transactions.at(-1);
      expect(paid).toMatchObject({ purpose: pair.chain === ARBITRUM ? 'swap' : 'deliver', status: 'confirmed' });
      expect(paid?.endedAt?.getTime()).toBe(world.now - 2000);
      expect(world.swap.known.delivered).toBe(world.of(USER, pair.buy));
      await world.run(5);
      expect(world.news).toEqual(['received', 'delivered']);
    }
  });

  it('waits for the balance when it does not show the delivery yet', async () => {
    const world = new World(TOKEN_FOR_ETH);
    const network = world.network();
    const until = START + 5 * MINUTE;
    // A node that lags behind: what the recipient holds is the balance of before.
    const lagging = vi.fn(async (asked: Parameters<OwnSwapNetwork['holdings']>[0]) =>
      asked.address === USER && world.now < until ? { native: '0', held: ['0'], accounts: 0 } : network.holdings(asked),
    );
    vi.spyOn(world, 'network').mockReturnValue({ ...network, holdings: lagging });
    world.deposit(10_000n);
    await world.run(4);
    // Told at the latest once the balances are settled, then without the figure.
    expect(world.swap.known).toMatchObject({ stage: 'delivered', delivered: null });
    expect(world.news).toEqual(['received', 'delivered']);
  });

  it('swaps a deposit whose rest came in time', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.deposit(9_000n);
    await world.run(5);
    expect(world.swap.known).toMatchObject({ stage: 'incomplete', received: 9_000n });
    world.deposit(1_000n);
    await world.run(4);
    expect(world.swap.known).toMatchObject({ stage: 'delivered', received: 10_000n });
    expect(world.news).toEqual(['received', 'rest-missing', 'received', 'delivered']);
  });

  it('gives back what was sent beyond the amount agreed', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.deposit(12_000n);
    await world.run(4);
    expect(world.of(USER, world.pair.buy)).toBe(1_000_000n);
    expect(world.of(REFUND, world.pair.sell)).toBe(2_000n);
    expect(world.swap.known.stage).toBe('delivered');
  });

  it('swaps the deposit less our part, which comes to us once the recipient was paid', async () => {
    for (const pair of [TOKEN_FOR_ETH, ETH_FOR_TOKEN, TOKEN_FOR_SOL, SOL_FOR_TOKEN]) {
      const world = new World(pair);
      world.keep(100n);
      world.deposit(10_000n);
      await world.run(4);
      expect(world.of(US, pair.sell)).toBe(100n);
      expect(world.of(USER, pair.buy)).toBe(990_000n);
      expect(world.swap.known).toMatchObject({ stage: 'delivered', trouble: null });
      expect(world.news).toEqual(['received', 'delivered']);
      expect(world.signed.indexOf('fee')).toBeGreaterThan(world.signed.indexOf('swap'));
    }
  });

  it('takes our part, and no more, out of what was sent beyond the amount agreed', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.keep(100n);
    world.deposit(12_000n);
    await world.run(5);
    expect([world.of(US, world.pair.sell), world.of(REFUND, world.pair.sell)]).toEqual([100n, 2_000n]);
  });

  it('gives a deposit back whole, whatever was to stay with us', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.keep(100n);
    world.price = 90n;
    world.deposit(10_000n);
    await world.run(15);
    expect([world.of(US, world.pair.sell), world.of(REFUND, world.pair.sell)]).toEqual([0n, 10_000n]);
    expect(world.signed).not.toContain('fee');
  });

  it('gives our part back too when it cannot come to us', async () => {
    const undone = new World(TOKEN_FOR_ETH);
    undone.fails = ({ purpose }) => purpose === 'fee';
    const lost = new World(TOKEN_FOR_SOL);
    lost.lose = ({ purpose }) => purpose === 'fee';
    for (const world of [undone, lost]) {
      world.keep(100n);
      world.deposit(10_000n);
      await world.run(15);
      expect([world.of(US, world.pair.sell), world.of(REFUND, world.pair.sell)]).toEqual([0n, 100n]);
      expect(world.swap.known.stage).toBe('delivered');
      expect(world.signed.filter((purpose) => purpose === 'fee')).toHaveLength(1);
    }
  });

  it('sends the gas to its wallet and our fee to ours, one after the other', async () => {
    for (const pair of [TOKEN_FOR_ETH, TOKEN_FOR_SOL, TOKEN_FOR_TOKEN]) {
      const world = new World(pair);
      world.keep(100n, 40n);
      world.deposit(12_000n);
      await world.run(6);
      const { sell, buy } = pair;
      expect([world.of(US, sell), world.of(GAS, sell), world.of(REFUND, sell)]).toEqual([100n, 40n, 2_000n]);
      expect(world.of(USER, buy)).toBe(986_000n);
      expect(world.signed.filter((purpose) => purpose === 'repay' || purpose === 'fee')).toEqual(['repay', 'fee']);
      expect(world.swap.known).toMatchObject({ stage: 'delivered', trouble: null });
      expect(world.news).toEqual(['received', 'delivered']);
      expect([world.of(DEPOSIT, sell), world.of(DEPOSIT, world.native), world.accounts.size]).toEqual([0n, 0n, 0]);
    }
  });

  it('takes the one that can be had, and gives the other back', async () => {
    const parts: ['fee' | 'repay', bigint[]][] = [
      ['fee', [0n, 40n, 100n]],
      ['repay', [100n, 0n, 40n]],
    ];
    for (const [bad, expected] of parts) {
      const undone = new World(TOKEN_FOR_ETH);
      undone.fails = ({ purpose }) => purpose === bad;
      const unsigned = new World(TOKEN_FOR_ETH);
      unsigned.never = bad;
      const unbuilt = new World(TOKEN_FOR_SOL);
      unbuilt.notWorth = bad;
      for (const world of [undone, unsigned, unbuilt]) {
        world.keep(100n, 40n);
        world.deposit(10_000n);
        await world.run(15);
        const { sell } = world.pair;
        expect([world.of(US, sell), world.of(GAS, sell), world.of(REFUND, sell)]).toEqual(expected);
        expect(world.swap.known.stage).toBe('delivered');
      }
    }
  });

  it('gives both back when neither can be had, without asking again and again', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.fails = ({ purpose }) => purpose === 'fee' || purpose === 'repay';
    world.keep(100n, 40n);
    world.deposit(10_000n);
    await world.run(15);
    expect(world.of(REFUND, world.pair.sell)).toBe(140n);
    expect(world.signed.filter((purpose) => purpose === 'repay' || purpose === 'fee')).toHaveLength(2);
  });

  it('waits with our part while the signer is paused', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.keep(100n);
    world.lose = ({ purpose }) => {
      if (purpose === 'swap') world.signer = 'paused';
      return false;
    };
    world.deposit(10_000n);
    await world.run(5);
    expect(world.swap.known.stage).toBe('delivered');
    expect(world.of(US, world.pair.sell)).toBe(0n);
    expect([...world.hitches]).toEqual(['fee DEPOSITS_PAUSED']);
    world.signer = 'ready';
    await world.run(3);
    expect(world.of(US, world.pair.sell)).toBe(100n);
  });

  it('gives up after three swaps that the network undid', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.fails = ({ purpose }) => purpose === 'swap';
    world.deposit(10_000n);
    await world.run(10);
    expect(world.signed.filter((p) => p === 'swap')).toHaveLength(3);
    expect(world.swap.known).toMatchObject({ stage: 'refunded', trouble: 'other' });
  });

  it('tries again a refund the network undid, without wasting gas on it', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.price = 90n;
    world.fails = ({ purpose }) => purpose === 'refund';
    world.deposit(10_000n);
    await world.run(35);
    const tries = () => world.signed.filter((p) => p === 'refund').length;
    expect(world.swap.known.stage).toBe('refunding');
    expect(tries()).toBeLessThanOrEqual(3);
    world.fails = () => false;
    await world.run(12);
    expect(world.swap.known).toMatchObject({ stage: 'refunded', trouble: 'price-moved' });
  });

  it('leaves alone what is not worth its gas', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.deposit(5n);
    await world.run(70);
    expect(world.signed).toEqual([]);
    expect(world.swap.run.ignored).toBe(5n);
    expect(world.swap.known.stage).toBe('expired');
  });
});

describe('the gas that is left', () => {
  /** What the gas wallet has less than before. */
  const cost = (world: World): bigint => 100_000n - world.of(GAS, world.native);

  it('goes back to the gas wallet at the end, after a swap and after a refund', async () => {
    for (const pair of [TOKEN_FOR_ETH, TOKEN_FOR_SOL, TOKEN_FOR_TOKEN]) {
      const world = new World(pair);
      world.keep(100n);
      world.deposit(10_000n);
      await world.run(4);
      expect(world.signed.at(-1)).toBe('sweep');
      expect(world.of(DEPOSIT, world.native)).toBe(0n);
      // Only what the address paid the network with, for the swap, our part and this one, and on Solana the delivery.
      expect(cost(world) + world.rentGiven).toBe(NETWORK_FEE * BigInt(world.signed.length - 1));
      expect([...world.accounts]).toEqual([]);
      expect(world.swap.known.stage).toBe('delivered');
    }
    const refunded = new World(TOKEN_FOR_ETH);
    refunded.price = 90n;
    refunded.deposit(10_000n);
    await refunded.run(25);
    expect(refunded.signed).toEqual(['gas', 'refund', 'sweep']);
    expect(refunded.swap.known).toMatchObject({ stage: 'refunded', refunded: 10_000n });
    expect(refunded.news).toEqual(['received', 'refunding', 'refunded']);
    expect(cost(refunded)).toBe(2n * NETWORK_FEE);
  });

  it('leaves no account open on Solana, and the one of the deposit is ours to pay', async () => {
    for (const pair of [TOKEN_FOR_SOL, TOKEN_FOR_TOKEN]) {
      const world = new World(pair);
      await world.run(1);
      expect(world.signed).toEqual(['account']);
      expect(world.swap.known.stage).toBe('waiting');
      world.deposit(10_000n);
      await world.run(4);
      expect(world.signed).toEqual(['account', 'gas', 'swap', 'deliver', 'sweep']);
      expect([world.rentGiven, world.of(DEPOSIT, world.native), world.accounts.size]).toEqual([0n, 0n, 0]);
      expect(cost(world)).toBe(3n * NETWORK_FEE);
      expect(world.news).toEqual(['received', 'delivered']);
    }
  });

  it('comes back from an address where nothing was ever sent', async () => {
    const world = new World(TOKEN_FOR_TOKEN);
    await world.run(59);
    expect(world.signed).toEqual(['account']);
    await world.run(15);
    expect(world.signed).toEqual(['account', 'gas', 'sweep']);
    expect(world.swap.known.stage).toBe('expired');
    expect([cost(world), world.of(DEPOSIT, world.native), world.accounts.size]).toEqual([NETWORK_FEE, 0n, 0]);
    // What comes after that goes back, and leaves nothing either.
    world.deposit(500n);
    await world.run(25);
    expect(world.of(REFUND, world.pair.sell)).toBe(500n);
    expect([world.of(DEPOSIT, world.native), world.accounts.size]).toEqual([0n, 0]);
    expect(world.swap.known.stage).toBe('refunded');
  });

  it('gives back with a deposit in SOL the account it paid for', async () => {
    const world = new World(SOL_FOR_TOKEN);
    world.deposit(10_000n);
    await world.run(4);
    expect(world.signed).toEqual(['swap', 'deliver', 'refund']);
    expect(world.of(REFUND, world.native)).toBe(GAS_NEEDED - 3n * NETWORK_FEE);
    expect([world.of(DEPOSIT, world.native), world.accounts.size]).toEqual([0n, 0]);
  });

  it('closes the account of a swap that was over before this was done', async () => {
    const world = new World(TOKEN_FOR_SOL);
    world.deposit(10_000n);
    await world.run(4);
    world.accounts.add(world.pair.sell);
    await world.run(15);
    expect(world.signed).toEqual(['gas', 'swap', 'deliver', 'sweep', 'gas', 'sweep']);
    expect([world.of(DEPOSIT, world.native), world.accounts.size]).toEqual([0n, 0]);
  });

  it('never makes a deposit wait for an account that cannot be opened', async () => {
    for (const stop of ['gas', 'paused', 'lost'] as const) {
      const world = new World(TOKEN_FOR_SOL);
      world.gasLeft = stop !== 'gas';
      if (stop === 'paused') world.signer = 'paused';
      if (stop === 'lost') world.fails = ({ purpose }) => purpose === 'account';
      await world.run(2);
      expect(world.signed).toEqual(stop === 'lost' ? ['account'] : []);
      world.gasLeft = true;
      world.signer = 'ready';
      world.deposit(10_000n);
      await world.run(1.5);
      expect(world.swap.known.stage).toBe('delivered');
    }
  });

  it('is never more than we sent: what came by mistake stays there', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.deposit(10_000n);
    world.lose = ({ purpose }) => {
      if (purpose === 'swap') world.add(DEPOSIT, world.native, 5_000n);
      return false;
    };
    await world.run(4);
    expect(world.signed).toEqual(['gas', 'swap', 'sweep']);
    expect(world.of(DEPOSIT, world.native)).toBe(5_000n - NETWORK_FEE);
  });

  it('stays there when it is worth no more than sending it, and is not a hitch', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.deposit(10_000n);
    world.lose = ({ purpose }) => {
      if (purpose === 'swap') world.add(DEPOSIT, world.native, -70n);
      return false;
    };
    await world.run(30);
    expect(world.signed).toEqual(['gas', 'swap']);
    expect(world.swap.known.stage).toBe('delivered');
    expect([...world.hitches]).toEqual([]);
  });

  it('waits for a signer that is paused, without a word to the user', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.deposit(10_000n);
    world.lose = ({ purpose }) => {
      if (purpose === 'swap') world.signer = 'paused';
      return false;
    };
    await world.run(5);
    expect(world.swap.known.stage).toBe('delivered');
    expect([...world.hitches]).toEqual(['sweep DEPOSITS_PAUSED']);
    world.signer = 'ready';
    await world.run(12);
    expect(world.signed.at(-1)).toBe('sweep');
    expect(world.news).toEqual(['received', 'delivered']);
  });

  it('does not stop what is sent there later from going back', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.deposit(10_000n);
    await world.run(4);
    world.deposit(500n);
    await world.run(15);
    expect(world.of(REFUND, world.pair.sell)).toBe(500n);
    expect(world.signed).toEqual(['gas', 'swap', 'sweep', 'gas', 'refund']);
  });
});

describe('when something is missing', () => {
  it.each(['locked', 'paused'] as const)('waits for a signer that is %s, then goes on', async (state) => {
    const world = new World(TOKEN_FOR_ETH);
    world.signer = state;
    world.deposit(10_000n);
    await world.run(15);
    expect(world.landed.size).toBe(state === 'locked' ? 0 : 1);
    world.signer = 'ready';
    await world.run(3);
    expect(world.swap.known.stage).toBe('delivered');
  });

  it('gives the deposit back when the time runs out, also while paused', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.signer = 'paused';
    world.deposit(10_000n);
    await world.run(63);
    expect(world.swap.known).toMatchObject({ stage: 'refunded', trouble: 'too-late' });
  });

  it('waits for gas', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.gasLeft = false;
    world.deposit(10_000n);
    // What cannot be written about a wait stops nothing.
    world.notes = 'lost';
    await world.run(12);
    expect(world.signed).toEqual([]);
    expect([...world.hitches]).toEqual(['swap no-gas']);
    world.gasLeft = true;
    await world.run(4);
    expect(world.swap.known.stage).toBe('delivered');
  });

  it('sends the same bytes again when the network lost them', async () => {
    const world = new World(TOKEN_FOR_ETH);
    let lost = 0;
    world.lose = ({ purpose }) => purpose === 'swap' && lost++ < 1;
    world.deposit(10_000n);
    await world.run(3);
    expect(world.signed).toEqual(['gas', 'swap', 'sweep']);
    expect(world.swap.known.stage).toBe('delivered');
  });

  it('finds out that what it had given up went through after all', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.lose = ({ purpose }) => purpose === 'swap';
    world.deposit(10_000n);
    await world.run(1);
    const pending = world.swap.run.transactions.find((t) => t.purpose === 'swap');
    // The network answers "dropped", and takes it a moment later.
    world.swap = {
      ...world.swap,
      run: {
        ...world.swap.run,
        transactions: world.swap.run.transactions.map((t) =>
          t === pending ? { ...t, status: 'dropped', endedAt: new Date(world.now) } : t,
        ),
      },
    };
    world.lose = () => false;
    await world.network().broadcast({ chain: ARBITRUM, signed: pending?.signed ?? '' });
    await world.run(2);
    expect(world.signed).toEqual(['gas', 'swap', 'sweep']);
    expect(world.swap.known).toMatchObject({ stage: 'delivered', delivered: 1_000_000n });
  });

  it('asks again later when the worker does not answer', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.deposit(10_000n);
    const down = world.network();
    const engine = new OwnSwaps({
      store: world.store(),
      network: { ...down, holdings: () => Promise.reject(new SwapNetworkUnavailableError('down')) },
      signer: world.signerOf(),
      now: () => new Date(world.now),
    });
    engine.kick();
    await engine.idle();
    expect(world.nextStepAt).toBe(START + MINUTE);
    expect([...world.hitches]).toEqual(['look worker-away']);
  });
});

describe('the tokens of the gas wallet', () => {
  it('go to the address by themselves, and come back as the coin that pays the gas', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.refill();
    await world.run(5);
    expect(world.swap.known.stage).toBe('delivered');
    expect(world.signed).toEqual(['fund', 'gas', 'swap', 'fee', 'sweep']);
    // Our part of the token, and nothing left behind.
    expect([world.of(GAS, world.pair.sell), world.of(DEPOSIT, world.pair.sell)]).toEqual([100n, 0n]);
    expect(world.of(GAS, world.native)).toBeGreaterThan(900_000n);
  });

  it('come back as they are when no route gives the price agreed', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.refill();
    world.price = 90n;
    await world.run(20);
    expect(world.swap.known.stage).toBe('refunded');
    expect(world.of(GAS, world.pair.sell)).toBe(10_000n);
  });

  it('stay where they are when the network loses the deposit: it is not sent twice', async () => {
    const world = new World(TOKEN_FOR_ETH);
    world.refill();
    world.lose = ({ purpose }) => purpose === 'fund';
    await world.run(20);
    expect(world.swap.known.stage).toBe('expired');
    expect(world.signed).toEqual(['fund']);
    expect(world.of(GAS, world.pair.sell)).toBe(10_000n);
  });
});

describe('an engine that stops halfway', () => {
  const outcome = (world: World) => ({
    stage: world.swap.known.stage,
    user: world.of(USER, world.pair.buy),
    // Signed and lost before it was written down, on Solana our part goes back instead.
    left: [REFUND, US, GAS].reduce((sum, who) => sum + world.of(who, world.pair.sell), 0n),
    // The rent of an account that the sender opened comes to us.
    gas: world.of(GAS, world.native) - world.rentGiven,
    crumbs: [world.of(DEPOSIT, world.native), world.accounts.size],
  });
  const scenes: [string, Pair, (world: World) => void][] = [
    ['a token for ETH', TOKEN_FOR_ETH, () => undefined],
    ['ETH for a token', ETH_FOR_TOKEN, () => undefined],
    ['a token for SOL', TOKEN_FOR_SOL, () => undefined],
    ['a refund', TOKEN_FOR_ETH, (world) => (world.price = 90n)],
    [
      'the tokens of the gas wallet',
      TOKEN_FOR_ETH,
      (world) => {
        world.refill();
      },
    ],
    [
      'a token, with a part for us',
      TOKEN_FOR_ETH,
      (world) => {
        world.keep(100n);
      },
    ],
    [
      'a token for another on Solana, sent a little later',
      TOKEN_FOR_TOKEN,
      (world) => {
        world.depositAt = START + MINUTE;
      },
    ],
    ['SOL for a token', SOL_FOR_TOKEN, () => undefined],
    [
      'a token, with a fee and the gas apart',
      TOKEN_FOR_ETH,
      (world) => {
        world.keep(100n, 40n);
      },
    ],
    [
      'a token on Solana, with a fee and the gas apart',
      TOKEN_FOR_SOL,
      (world) => {
        world.keep(100n, 40n);
      },
    ],
    [
      'a token on Solana, with a part for us',
      TOKEN_FOR_SOL,
      (world) => {
        world.keep(100n);
      },
    ],
  ];

  it.each(scenes)('ends the same way wherever it stopped: %s', async (_name, pair, prepare) => {
    const play = async (crash?: World['crash']): Promise<World> => {
      const world = new World(pair);
      prepare(world);
      world.crash = crash;
      if (!world.swap.run.fromGasWallet && world.depositAt === undefined) world.deposit(10_000n);
      await world.run(35);
      return world;
    };
    const whole = await play();
    const expected = outcome(whole);
    expect(['delivered', 'refunded']).toContain(expected.stage);
    let stops = 0;
    // Every call until the swap came to its end, killed before it was done and right after.
    for (let at = 1; at <= Math.min(whole.calls, 120); at += 1) {
      for (const done of [false, true]) {
        const world = await play({ at, done });
        expect({ at, done, ...outcome(world) }).toEqual({ at, done, ...expected });
        expect(world.news).toEqual(whole.news);
        stops += 1;
      }
    }
    expect(stops).toBeGreaterThan(60);
  });
});

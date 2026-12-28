"""Research 15: markets, candles of any length, and the account. Rules in docs/research/15-strategie-su-piu-mercati.md.
A rule gives, at the close of every candle, the side it wants (-1 to 1); it is traded at the open of the next one."""
import json
from functools import lru_cache
from pathlib import Path
import numpy as np
import pandas as pd

OUT = Path(__file__).resolve().parent.parent / 'output'
R15 = OUT / 'r15'
HOUR, DAY = 3_600_000, 86_400_000
TF = {'5m': 300_000, '15m': 900_000, '30m': 1_800_000, '1h': HOUR, '4h': 4 * HOUR, '1d': DAY, '1w': 7 * DAY}
ms = lambda iso: int(pd.Timestamp(iso, tz='UTC').value // 1_000_000)
TRAD = ['SPX', 'GOLD', 'EURUSD']
MAJORS = ['BTC', 'ETH', 'SOL']
FAR = ['NDX', 'DAX', 'FTSE', 'NIKKEI', 'SILVER', 'OIL', 'GBPUSD', 'USDJPY']
# basis points per side; financing a year paid by longs and by shorts
COST = {'BTC': 6.5, 'ETH': 6.5, **dict.fromkeys(['SPX', 'NDX', 'DAX', 'FTSE', 'NIKKEI', 'GOLD', 'EURUSD'], 1.5), 'GBPUSD': 2., 'USDJPY': 2., 'SILVER': 4., 'OIL': 4.}
FX = {'EURUSD', 'GBPUSD', 'USDJPY'}
SESSION = {'SPX': ('America/New_York', 570, 960), 'NDX': ('America/New_York', 570, 960), 'DAX': ('Europe/Berlin', 540, 1050),
           'FTSE': ('Europe/London', 480, 990), 'NIKKEI': ('Asia/Tokyo', 540, 900)}


def local(t, zone):
    """The same instants on the wall clock of a zone, in ms."""
    x = pd.DatetimeIndex(pd.to_datetime(np.asarray(t, 'i8'), unit='ms', utc=True)).tz_convert(zone).tz_localize(None)
    return x.values.astype('datetime64[ms]').astype('i8')


class Bars:
    """Candles of one length. `end` is when each closes; `day` the trading day it belongs to; `long`/`short` the financing over it."""
    def __init__(self, name, tf, clock, t, end, o, h, l, c, v, buy, n):
        self.name, self.tf, self.clock, self.t, self.end = name, tf, clock, t, end
        self.o, self.h, self.l, self.c, self.v, self.buy = o, h, l, c, v, buy
        self.day = (clock // DAY).astype(int)
        self.n = n
        self.new = np.r_[True, self.day[1:] != self.day[:-1]]


class Market:
    """Five or fifteen minute candles of a market and everything built on them."""
    def __init__(self, name, raw, base, crypto, funding=None, live=None):
        self.name, self.raw, self.base, self.crypto, self.funding, self.live = name, raw, base, crypto, funding, live
        t = raw[:, 0]
        self.clock = t if crypto else local(t, 'America/New_York') + 7 * HOUR  # the day starts at 17:00 in New York
        self.cost = COST.get(name, 8.5) / 1e4
        self.cache = {}

    def bars(self, tf):
        if tf in self.cache: return self.cache[tf]
        r, size = self.raw, TF[tf]
        slot = (self.clock // DAY + 3) // 7 if tf == '1w' else self.clock // size
        s = np.flatnonzero(np.r_[True, slot[1:] != slot[:-1]])
        e = np.r_[s[1:], len(r)] - 1
        at = self.clock[s] if tf == '1w' else slot[s] * size
        b = Bars(self.name, tf, at, r[s, 0], r[e, 0] + self.base, r[s, 1], np.maximum.reduceat(r[:, 2], s), np.minimum.reduceat(r[:, 3], s),
                 r[e, 4], np.add.reduceat(r[:, 5], s), np.add.reduceat(r[:, 6], s), len(s))
        gap = np.diff(np.r_[b.t, b.end[-1]]) / DAY
        if self.funding is not None:
            level = self.funding(b, gap)
            b.long, b.short = level, -level
        elif self.name in FX: b.long = b.short = .02 * gap / 365
        else: b.long, b.short = .055 * gap / 365, np.zeros(b.n)
        self.cache[tf] = b
        return b

    @property
    def daily(self): return self.bars('1d')

    @lru_cache(maxsize=8)
    def size(self, n=30, cap=3., target=.20):
        """Per trading day: how much to hold, from the days before it only. Keys are day numbers."""
        d = self.daily
        r = pd.Series(np.diff(np.log(d.c), prepend=np.nan))
        vol = r.rolling(n, min_periods=int(n * .8)).std().to_numpy() * np.sqrt(365 if self.crypto else 252)
        k = np.minimum(cap, target / np.maximum(vol, 1e-9))
        return dict(zip(d.day[1:], k[:-1]))

    def scale(self, b, **o):
        """Known at the close of each candle: on the last candle of a day the day itself counts."""
        k = self.size(**o)
        per = pd.Series(k).reindex(np.r_[b.day, b.day[-1] + 1]).ffill().to_numpy()
        return per[:-1]


def daily_funding(symbol):
    rows = json.loads((OUT / 'daily' / f'{symbol}.json').read_text())
    paid = {int(r[0] // DAY): r[6] for r in rows}
    extra = json.loads((OUT / 'funding-december.json').read_text()).get(symbol, [])
    for t, rate in extra:
        d = int((round(t / 60_000) * 60_000 - 1) // DAY)
        if t >= ms('2026-12-01') + 60_000: paid[d] = (paid.get(d) or 0) + rate
    s = pd.Series(paid, dtype=float).fillna(0)
    def over(b, gap):
        if b.tf == '1w': return np.array([s.reindex(range(int(d), int(d) + 7)).sum() for d in b.day])
        return s.reindex(b.day).fillna(0).to_numpy() * np.minimum(gap, 1)
    return over


def true_time(raw):
    """HistData says its clock is EST all year; its weekly openings and its 8:30 and 9:30 peaks say New York's wall clock, summer time included."""
    wall = pd.DatetimeIndex(pd.to_datetime(raw[:, 0].astype('i8') - 5 * HOUR, unit='ms'))
    utc = wall.tz_localize('America/New_York', ambiguous=np.zeros(len(wall), bool), nonexistent='shift_forward').tz_convert('UTC').tz_localize(None)
    raw = raw.copy()
    raw[:, 0] = utc.values.astype('datetime64[ms]').astype('i8')
    return raw[np.r_[True, np.diff(raw[:, 0]) > 0]]


def study(name):
    raw = true_time(np.load(R15 / 'study' / f'{name}-5m.npy'))
    return Market(name, raw, TF['5m'], False)


def sealed(name, i_know):
    """The markets set aside: opened once, at the end."""
    assert i_know == 'final test', 'these prices are for the final test only'
    raw = true_time(np.load(R15 / 'sealed' / f'{name}-5m.npy'))
    if name == 'DAX':  # found after the opening: from 2020-06-15 to 2023-12-01 the file holds another index; the two jumps are taken out
        for i in np.flatnonzero(np.abs(np.log(raw[1:, 1] / raw[:-1, 4])) > .5) + 1: raw[:i, 1:5] *= raw[i, 1] / raw[i - 1, 4]
    return Market(name, raw, TF['5m'], False)


def major(coin):
    raw = np.fromfile(OUT / 'majors' / f'{coin}-5m.f64', '<f8').reshape(-1, 6)
    raw = np.column_stack([raw, np.zeros(len(raw))])
    return Market(coin, raw, TF['5m'], True, daily_funding(f'{coin}USDT'))


def universe(): return {int(y): v for y, v in json.loads((R15 / 'study' / 'universe.json').read_text()).items()}


def traded(symbol):
    """A coin of the yearly top ten, held only in the years it belongs to."""
    raw = np.load(R15 / 'study' / f'{symbol}-15m.npy')
    raw = raw[raw[:, 5] > 0]
    years = [y for y, v in universe().items() if symbol in v]
    m = Market(symbol[:-4], raw, TF['15m'], True, daily_funding(symbol))
    m.symbol = symbol
    m.live = [(ms(f'{y}-01-01'), ms(f'{y + 1}-01-01')) for y in years]
    return m


class Result:
    """What a rule did in a market: per trading day the gross return, the costs and the financing, plus its trades."""
    def __init__(self, day, gross, cost, fin, trades, hold=np.nan): self.day, self.gross, self.cost, self.fin, self.trades, self.hold = day, gross, cost, fin, trades, hold
    def net(self, costs=1.): return self.gross - costs * self.cost - (self.fin if costs else 0)


def follow(m, b, side, scale=None, steady=.25):
    """The account: size changes with the side or when the right size has moved by more than a quarter."""
    side = np.nan_to_num(np.asarray(side, float))
    if m.live is not None:
        ok = np.zeros(b.n, bool)
        for a, z in m.live: ok |= (b.end >= a) & (b.end < z)
        side = np.where(ok, side, 0.)
    k = np.nan_to_num(m.scale(b) if scale is None else scale)
    want = side * k
    look = np.flatnonzero(np.r_[True, (np.diff(want) != 0)])
    held, last, w = np.zeros(b.n), 0., 0.
    marks, values = [], []
    for i in look:
        x, s = want[i], side[i]
        if s != last or x == 0 or w == 0 or abs(x / w - 1) > steady:
            if x != w: marks.append(i); values.append(x)
            w, last = x, s
    if marks:
        at = np.searchsorted(marks, np.arange(b.n), 'right') - 1
        held = np.where(at >= 0, np.array(values)[np.maximum(at, 0)], 0.)
    pos = np.r_[0., held[:-1]]                    # held from the open of candle j
    move = np.r_[b.o[1:], b.c[-1]] / b.o - 1
    turn = np.abs(np.diff(np.r_[0., pos]))
    gross, cost = pos * move, turn * m.cost
    fin = np.where(pos > 0, pos * b.long, -pos * b.short)
    first = np.flatnonzero(b.new)
    sign = np.sign(pos)
    entries = int(((sign != 0) & (sign != np.r_[0., sign[:-1]])).sum())
    add = lambda x: np.add.reduceat(x, first)
    total = (sign != 0).sum()
    return Result(b.day[first], add(gross), add(cost), add(fin), entries, total / entries * TF[b.tf] / HOUR if entries else np.nan)


# ---- figures: calendar days, zero when nothing is open
def series(results, costs=1., members=None):
    """The mean of the markets, day by day, over those that exist on that day (or over a fixed number)."""
    s = [pd.Series(r.net(costs), index=r.day) for r in results]
    t = pd.concat(s, axis=1).sort_index()
    out = t.sum(axis=1) / members if members else t.mean(axis=1)
    return out.reindex(range(int(out.index[0]), int(out.index[-1]) + 1)).fillna(0.)


dayno = lambda iso: ms(iso) // DAY


def figures(s, since=None, until=None):
    s = s[(s.index >= (dayno(since) if since else -1)) & (s.index < (dayno(until) if until else 10**9))]
    if len(s) < 30: return dict(annual=np.nan, dd=np.nan, sharpe=np.nan, t=np.nan, vol=np.nan)
    r = np.maximum(s.to_numpy(), -.999)
    eq = np.cumprod(1 + r)
    dd = 1 - (eq / np.maximum.accumulate(np.r_[1., eq])[1:]).min()
    week = weekly(s).to_numpy()
    sd = week.std(ddof=1)
    return dict(annual=eq[-1] ** (365 / len(r)) - 1, dd=dd, sharpe=week.mean() / sd * np.sqrt(365 / 7) if sd else 0., t=week.mean() / sd * np.sqrt(len(week)) if sd else 0., vol=sd * np.sqrt(365 / 7))


def weekly(s): return (1 + s).groupby((s.index + 3) // 7).prod() - 1


def years(s):
    y = pd.to_datetime(s.index.to_numpy() * DAY, unit='ms').year
    return (1 + s).groupby(y).prod() - 1


@lru_cache
def eight_bots():
    parts = [('trend-following', c) for c in ('BTC', 'ETH')] + [(n, c) for n in ('breakout', 'support-resistance') for c in MAJORS]
    cols = []
    for n, c in parts:
        rows = json.loads((OUT / f'existing-{n}-{c}.json').read_text())['series']
        cols.append(pd.Series([r for _, r in rows], index=[int(t // DAY) for t, _ in rows]))
    return pd.concat(cols, axis=1).mean(axis=1)


def correlation(s):
    a, b = weekly(s), weekly(eight_bots())
    x = pd.concat([a, b], axis=1).dropna()
    return x.iloc[:, 0].corr(x.iloc[:, 1]) if len(x) >= 104 else np.nan

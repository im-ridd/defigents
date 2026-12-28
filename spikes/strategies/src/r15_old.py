"""Research 15, part A: the rules we already have, unchanged, on other markets.
python src/r15_old.py check | study <market...>"""
import json, pickle, sys, time
import numpy as np
import pandas as pd
from r15_lib import *
from r15_rules import above, daily_value, high_before, low_before, states
from r15_run import HERE


def ema(v, n):
    """Starts from the mean of the first n values, like the engine."""
    x = np.asarray(v, float)
    out = np.full(len(x), np.nan)
    if len(x) < n: return out
    y = np.r_[x[:n].mean(), x[n:]]
    out[n - 1:] = pd.Series(y).ewm(span=n, adjust=False).mean()
    return out


def wilder(v, n):
    x = np.asarray(v, float)
    out = np.full(len(x), np.nan)
    out[n:] = pd.Series(np.r_[x[1:n + 1].mean(), x[n + 1:]]).ewm(alpha=1 / n, adjust=False).mean()
    return out


def atr(b, n=14):
    p = np.r_[b.c[0], b.c[:-1]]
    return wilder(np.maximum(b.h, p) - np.minimum(b.l, p), n)


def rsi(c, n):
    d = np.diff(c, prepend=c[0])
    up, down = wilder(np.maximum(d, 0), n), wilder(np.maximum(-d, 0), n)
    with np.errstate(divide='ignore', invalid='ignore'): return 100 - 100 / (1 + up / down)


def other_length(m, b, tf, values):
    """A figure of the longer candles, known once they have closed."""
    x = m.bars(tf)
    ends = np.r_[x.t[1:], x.end[-1]] if tf != '1d' else np.r_[x.t[1:], x.end[-1]]
    full = b.clock + TF[b.tf]                       # the clock at which this candle is over
    k = np.searchsorted(x.clock + TF[tf], full, 'right') - 1
    return np.where(k >= 0, np.asarray(values, float)[np.maximum(k, 0)], np.nan)


def swings(b, strength=20, keep=12):
    """The nearest turning point above and below the last close, from the candles before this one."""
    size = 2 * strength + 1
    top, low = pd.Series(b.h).rolling(size).max().to_numpy(), pd.Series(b.l).rolling(size).min().to_numpy()
    res, sup = np.full(b.n, np.nan), np.full(b.n, np.nan)
    highs, lows = [], []
    for i in range(b.n - 1):
        if i >= size - 1:
            if b.h[i - strength] == top[i]: highs = (highs + [b.h[i - strength]])[-keep:]
            if b.l[i - strength] == low[i]: lows = (lows + [b.l[i - strength]])[-keep:]
        if i + 1 >= size * keep:
            c = b.c[i]
            up, down = [x for x in highs if x > c], [x for x in lows if x < c]
            res[i + 1], sup[i + 1] = min(up) if up else top[i], max(down) if down else low[i]
    return res, sup


def with_stops(m, b, long, short, leave_long, leave_short, stop, trail=None, longs_only=False):
    """One position at a time, 1% of the capital at risk, three times the capital at most; the stops are touched inside the candles."""
    a = atr(b)
    gross, cost, fin = np.zeros(b.n), np.zeros(b.n), np.zeros(b.n)
    o, h, l, c = b.o, b.h, b.l, b.c
    equity, side, trades, held, wins = 1., 0, 0, 0, 0
    units = level = best = 0.
    want, leave, ready = 0, False, np.isfinite(a)
    active = np.ones(b.n, bool)
    if m.live is not None:
        active[:] = False
        for x, z in m.live: active |= (b.end >= x) & (b.end < z)
    for j in range(1, b.n):
        i, before, now = j - 1, equity, equity
        if side and (leave or not active[i]):
            x = units * o[j] * m.cost; cost[j] += x / before
            now += side * units * (o[j] - c[i]); gross[j] += side * units * (o[j] - c[i]) / before; now -= x; side = 0
        if want and side == 0:
            distance = stop * a[i]
            units = min(3., .01 * c[i] / distance) * now / c[i]
            side, level, best, trades = want, c[i] - want * distance, 0., trades + 1
            x = units * o[j] * m.cost; cost[j] += x / before; now -= x
            mark = o[j]
        else: mark = c[i]
        if side:
            held += 1
            f = units * mark * (b.long[j] if side > 0 else b.short[j]); fin[j] = f / before; now -= f
            if trail and best: level = max(level, best - trail * a[i]) if side > 0 else min(level, best + trail * a[i])
            if (l[j] <= level) if side > 0 else (h[j] >= level):
                out = min(o[j], level) if side > 0 else max(o[j], level)
                x = units * out * m.cost * 1.5; cost[j] += x / before      # half a cost more: it runs with the price
                g = side * units * (out - mark); gross[j] += g / before; now += g - x; side = 0
            else:
                g = side * units * (c[j] - mark); gross[j] += g / before; now += g
                best = (max(best, h[j]) if side > 0 else min(best or 1e18, l[j]))
        equity = max(now, 1e-6)
        # the decision at this close
        leave = bool((side > 0 and (leave_long[j] or short[j])) or (side < 0 and (leave_short[j] or long[j])))
        want = 0
        if ready[j] and active[j]:
            if long[j] and side <= 0: want = 1
            elif short[j] and side >= 0 and not longs_only: want = -1
    first = np.flatnonzero(b.new)
    add = lambda x: np.add.reduceat(x, first)
    return Result(b.day[first], add(gross), add(cost), add(fin), trades, held / trades * TF[b.tf] / HOUR if trades else np.nan)


def cross(a, b, up=True):
    was = np.r_[np.nan, a[:-1]] <= np.r_[np.nan, b[:-1]] if up else np.r_[np.nan, a[:-1]] >= np.r_[np.nan, b[:-1]]
    return was & ((a > b) if up else (a < b))


def trend_following(m, tf='4h'):
    b = m.bars(tf); d = m.daily
    fast, slow = ema(b.c, 20), ema(b.c, 50)
    way = other_length(m, b, '1d', np.sign(d.c - ema(d.c, 50)))
    up, down = cross(fast, slow), cross(fast, slow, False)
    return with_stops(m, b, up & (way > 0), down & (way < 0), down, up, 2.5, 3)


def breakout(m, tf='1h', levels=False):
    b = m.bars(tf); x = m.bars('4h')
    way = other_length(m, b, '4h', np.sign(x.c - ema(x.c, 75)))
    if levels: (res, sup), out = swings(b), 48
    else: res, sup, out = high_before(b, 72), low_before(b, 72), 24
    return with_stops(m, b, (b.c > res) & (way > 0), (b.c < sup) & (way < 0), b.c < low_before(b, out), b.c > high_before(b, out), 2, 6)


def ichimoku_side(h, l, c):
    mid = lambda n: ((pd.Series(h).rolling(n).max() + pd.Series(l).rolling(n).min()) / 2).to_numpy()
    tenkan, kijun, slow = mid(9), mid(26), mid(52)
    a = (tenkan + kijun) / 2
    back = lambda x: np.r_[np.full(26, np.nan), x[:-26]]
    x, y = back(a), back(slow)
    up = (c > np.fmax(x, y)) & (tenkan > kijun) & (c > back(h)) & (a > slow) & (c > kijun) & np.isfinite(y)
    down = (c < np.fmin(x, y)) & (tenkan < kijun) & (c < back(l)) & (a < slow) & (c < kijun) & np.isfinite(y)
    fresh = lambda s: s & ~np.r_[False, s[:-1]]
    return fresh(up), fresh(down), c < kijun, c > kijun


def ichimoku(m, tf='1d'):
    b = m.bars(tf)
    return follow(m, b, states(*ichimoku_side(b.h, b.l, b.c)))


def back_to_mean(m, tf='4h'):
    b = m.bars(tf)
    mid, sd = pd.Series(b.c).rolling(20).mean().to_numpy(), pd.Series(b.c).rolling(20).std(ddof=0).to_numpy()
    r = rsi(b.c, 14)
    return with_stops(m, b, (b.c < mid - 2 * sd) & (r < 30), (b.c > mid + 2 * sd) & (r > 70), b.c >= mid, b.c <= mid, 3)


def rsi_two(m, tf='1d'):
    b = m.bars(tf)
    c = pd.Series(b.c)
    r, slow, quick = rsi(b.c, 2), c.rolling(200).mean().to_numpy(), c.rolling(5).mean().to_numpy()
    no = np.zeros(b.n, bool)
    return follow(m, b, states((r < 5) & (b.c > slow), no, b.c > quick, no))


OLD = {'A1': trend_following, 'A2': breakout, 'A3': lambda m: breakout(m, levels=True), 'A4': ichimoku, 'A6': back_to_mean, 'A7': rsi_two}


def check():
    """Against the engine's own runs (output/existing-*): yearly returns, side by side. The engine starts each year with its budget and stops at its limits."""
    for coin in MAJORS:
        m = major(coin)
        for key, name in (('A1', 'trend-following'), ('A2', 'breakout'), ('A3', 'support-resistance')):
            f = OUT / f'existing-{name}-{coin}.json'
            if not f.exists(): continue
            rows = json.loads(f.read_text())
            engine = pd.Series([r for _, r in rows['series']], index=[int(t // DAY) for t, _ in rows['series']])
            r = OLD[key](m)
            mine = pd.Series(r.net(), index=r.day)
            both = pd.concat([engine, mine], axis=1).dropna()
            y = years(mine)
            print(coin, name, 'daily correlation', round(both.iloc[:, 0].corr(both.iloc[:, 1]), 2), ' '.join(f"{x['year']}: {x['ret']:+.0%}/{y.get(x['year'], np.nan):+.0%} ({x['trades']})" for x in rows['rows']), 'trades', r.trades, flush=True)


if __name__ == '__main__':
    if sys.argv[1] == 'check': check()
    else:
        for name in sys.argv[2:]:
            t = time.time()
            m = major(name) if name in MAJORS else study(name)
            pickle.dump({(k, 'main'): f(m) for k, f in OLD.items()}, open(HERE / f'old-{name}.pkl', 'wb'))
            print(name, round(time.time() - t), 's', flush=True)

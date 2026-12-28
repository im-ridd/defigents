"""Research 14: buying at the bottom and selling at the top of a channel. Rules in docs/research/14-canali.md."""
import json, sys
from pathlib import Path
import numpy as np
from numpy.lib.stride_tricks import sliding_window_view as windows

OUT = Path(__file__).resolve().parent.parent / 'output'
DAY = 86_400_000
HOUR = 3_600_000
START_2024 = 1_704_067_200_000
MAIN = dict(tf=4, n=120, touches=2, zone=.15, enter=.10, stop=.20, target='far', only='all', fit='line', confirm=False, minw=.02, cost=1.0, held=False)
MAKER = 1.5e-4
TAKER = {'BTC': 6.5e-4, 'ETH': 6.5e-4}
CHUNK = 4000


def majors(coin):
    raw = np.fromfile(OUT / 'majors' / f'{coin}-5m.f64', dtype='<f8').reshape(-1, 6)
    paid = json.loads((OUT / 'majors' / f'{coin}-funding.json').read_text())['funding']
    return raw[:, :5].copy(), np.array(paid, dtype=float)


def hourly(symbol):
    data = (OUT / 'hourly' / f'{symbol}.f32').read_bytes()
    first = np.frombuffer(data[:8], '<f8')[0]
    rows = np.frombuffer(data[8:], '<f4').reshape(-1, 5).astype(float)
    t = first + np.arange(len(rows)) * HOUR
    good = np.isfinite(rows[:, :4]).all(axis=1) & (rows[:, :4] > 0).all(axis=1)
    return np.column_stack([t, rows[:, :4]])[good], np.zeros((0, 2))


def resample(fine, ms):
    """Candles of `ms` and, for each, where its fine candles start (one more at the end)."""
    slot = np.floor(fine[:, 0] / ms)
    start = np.flatnonzero(np.r_[True, slot[1:] != slot[:-1]])
    end = np.r_[start[1:], len(fine)]
    bars = np.column_stack([slot[start] * ms, fine[start, 1], np.maximum.reduceat(fine[:, 2], start),
                            np.minimum.reduceat(fine[:, 3], start), fine[end - 1, 4]])
    return bars, np.r_[start, len(fine)]


def touches(top, bot):
    """Visits of the two edges, one side after the other."""
    rows, n = top.shape
    last = np.zeros(rows, int)
    up, down = np.zeros(rows, int), np.zeros(rows, int)
    for k in range(n):
        a = top[:, k] & ~bot[:, k] & (last != 1)
        b = bot[:, k] & ~top[:, k] & (last != -1)
        up += a
        down += b
        last = np.where(a, 1, np.where(b, -1, last))
    return up, down


def turning(v, size):
    """Where a value is the highest of the  before and after it."""
    out = np.zeros(len(v), bool)
    out[size:len(v) - size] = v[size:len(v) - size] == windows(v, 2 * size + 1).max(axis=1)
    return np.flatnonzero(out)


def pivots(h, l, n, size=5):
    """A channel through the last three turning points of each side, known `size` candles later."""
    ph, pl = turning(h, size), turning(-l, size)
    at = np.arange(len(h))
    ka, kb = np.searchsorted(ph, at - size, 'right'), np.searchsorted(pl, at - size, 'right')
    out = np.full((len(h), 5), np.nan)
    for t in np.flatnonzero(np.r_[True, (np.diff(ka) != 0) | (np.diff(kb) != 0)]):
        if ka[t] < 3 or kb[t] < 3:
            continue
        a, b = ph[ka[t] - 3:ka[t]], pl[kb[t] - 3:kb[t]]
        xa, xb = a - a.mean(), b - b.mean()
        sa, sb = xa @ h[a] / (xa @ xa), xb @ l[b] / (xb @ xb)
        slope = (sa + sb) / 2
        width = (h[a] - slope * a).mean() - (l[b] - slope * b).mean()
        if width <= 0 or abs(sa - sb) * n >= .5 * width:
            continue
        end = t
        while end < len(h) and ka[end] == ka[t] and kb[end] == kb[t] and min(a[0], b[0]) >= end - n:
            end += 1
        x = np.arange(max(t, n), end)
        if len(x):
            out[x] = np.column_stack([np.full(len(x), slope), (l[b] - slope * b).mean() + slope * x, *(np.full(len(x), v) for v in (width, 9, 9))])
    return out


def channels(bars, n, zone, fit):
    """Per candle, known at its close: slope, log of the lower line at that candle, width, touches up and down."""
    h, l, c = np.log(bars[:, 2]), np.log(bars[:, 3]), np.log(bars[:, 4])
    if fit == 'pivots':
        return pivots(h, l, n)
    out = np.full((len(bars), 5), np.nan)
    x = np.arange(n) - (n - 1) / 2
    wh, wl, wc = windows(h, n), windows(l, n), windows(c, n)
    for i in range(0, len(wc), CHUNK):
        y = wc[i:i + CHUNK]
        slope = y @ x / (x @ x) if fit == 'line' else np.zeros(len(y))
        line = y.mean(axis=1)[:, None] + slope[:, None] * x
        rh, rl = wh[i:i + CHUNK] - line, wl[i:i + CHUNK] - line
        up, down = rh.max(axis=1), rl.min(axis=1)
        width = up - down
        nu, nd = touches(rh >= (up - zone * width)[:, None], rl <= (down + zone * width)[:, None])
        out[i + n - 1:i + n - 1 + len(y)] = np.column_stack([slope, line[:, -1] + down, width, nu, nd])
    return out


def usable(ch, o):
    slope, _, width, nu, nd = ch.T
    with np.errstate(invalid='ignore'):
        ok = (width >= o['minw']) & (nu >= o['touches']) & (nd >= o['touches'])
        if o['only'] == 'flat':
            ok &= np.abs(slope) * (o['n'] - 1) < .5 * width
    return ok


def first(mask):
    k = int(mask.argmax()) if len(mask) else 0
    return k if len(mask) and mask[k] else -1


def simulate(fine, bars, cut, ch, o):
    """The trades: side, times, prices, and how each ended. One at a time; prices followed on the fine candles."""
    ok = usable(ch, o)
    O, H, L = fine[:, 1], fine[:, 2], fine[:, 3]
    trades, t, last = [], 0, len(bars) - 1
    through = 1e-4
    good = np.flatnonzero(ok)
    while True:
        p = np.searchsorted(good, t)
        if p >= len(good) or good[p] >= last:
            return trades
        t = int(good[p])
        slope, base, width = ch[t, 0], ch[t, 1], ch[t, 2]
        nxt = t + 1
        low, high = np.exp(base + slope + o['enter'] * width), np.exp(base + slope + (1 - o['enter']) * width)
        a, b = cut[nxt], cut[nxt + 1]
        longs = o['only'] != 'trend' or slope > 0
        shorts = o['only'] != 'trend' or slope < 0
        side = 0
        if o['confirm']:
            edge_l, edge_h = np.exp(base + o['zone'] * width), np.exp(base + (1 - o['zone']) * width)
            _, bo, bh, bl, bc = bars[t]
            if bl <= edge_l < bc and bc > bo: side = 1
            elif bh >= edge_h > bc and bc < bo: side = -1
            i, price = a, O[a]
        elif low < O[a] < high:
            i1 = a + first(L[a:b] < low * (1 - through)) if longs and bars[nxt, 3] < low * (1 - through) else -1
            i2 = a + first(H[a:b] > high * (1 + through)) if shorts and bars[nxt, 2] > high * (1 + through) else -1
            if i1 >= 0 and (i2 < 0 or i1 <= i2): side, i, price = 1, i1, low
            elif i2 >= 0: side, i, price = -1, i2, high
        if side == 0:
            t += 1
            continue
        end = None
        stop0 = None
        for k in range(1, o['n'] + 1):
            j = t + k
            if j > last: break
            line = base + slope * k
            s = np.exp(line - o['stop'] * width) if side > 0 else np.exp(line + (1 + o['stop']) * width)
            goal = .5 if o['target'] == 'mid' else 1 - o['enter']
            g = np.exp(line + (goal if side > 0 else 1 - goal) * width)
            if stop0 is None: stop0 = s
            if o['held']: s = max(s, stop0) if side > 0 else min(s, stop0)
            f, z = (i, b) if k == 1 else (cut[j], cut[j + 1])
            hit_s = bars[j, 3] <= s if side > 0 else bars[j, 2] >= s
            hit_g = bars[j, 2] > g * (1 + through) if side > 0 else bars[j, 3] < g * (1 - through)
            if not (hit_s or hit_g): continue
            ks = first(L[f:z] <= s) if side > 0 else first(H[f:z] >= s)
            skip = 1 if k == 1 else 0
            kg = first(H[f + skip:z] > g * (1 + through)) if side > 0 else first(L[f + skip:z] < g * (1 - through))
            if kg >= 0: kg += skip
            if ks >= 0 and (kg < 0 or ks <= kg):
                m = f + ks
                at = min(s, O[m]) if side > 0 and m > i else max(s, O[m]) if side < 0 and m > i else s
                end = (m, at, 'stop', j)
            elif kg >= 0:
                end = (f + kg, g, 'target', j)
            if end: break
        if end is None:
            j = min(t + o['n'], last)
            end = (cut[j + 1] - 1, bars[j, 4], 'time', j)
        trades.append((side, i, price, stop0, *end))
        t = max(end[3], t + 1)


def account(fine, funding, trades, coin, o):
    """Daily returns of an account risking 1% per trade, marked at every midnight, and a row per trade."""
    taker = TAKER.get(coin, 8.5e-4)
    days = np.arange(np.floor(fine[0, 0] / DAY), np.floor(fine[-1, 0] / DAY) + 1)
    growth = np.zeros(len(days))
    rows = []
    for side, i, price, stop, e, out, why, _ in trades:
        cost_in = (taker if o['confirm'] else MAKER) * o['cost']
        cost_out = (MAKER if why == 'target' else taker) * o['cost']
        distance = abs(stop / price - 1)
        size = min(3., .01 / (distance + cost_in + taker * o['cost']))
        t0, t1 = fine[i, 0], fine[e, 0]
        paid = -side * funding[(funding[:, 0] > t0) & (funding[:, 0] <= t1), 1].sum() if len(funding) else 0.
        gross = side * (out / price - 1)
        net = size * (gross - cost_in - cost_out + paid)
        d0, d1 = int(t0 // DAY - days[0]), int(t1 // DAY - days[0])
        ends = [np.searchsorted(fine[:, 0], (days[0] + d + 1) * DAY) - 1 for d in range(d0, d1)]
        marks = np.r_[0., [size * (side * (fine[x, 4] / price - 1) - cost_in) for x in ends], net]
        growth[d0:d1 + 1] += np.diff(np.log1p(np.maximum(marks, -.99)))
        rows.append((t0, side, gross * 1e4, net * 100, why, distance, abs(gross), (t1 - t0) / HOUR))
    return days * DAY, np.expm1(growth), rows


def figures(t, r, since=0, until=9e15):
    r = r[(t >= since) & (t < until)]
    eq = np.cumprod(1 + r)
    peak = np.maximum.accumulate(np.r_[1., eq])[1:]
    sd = r.std()
    return dict(annual=eq[-1] ** (365 / len(r)) - 1, dd=float((1 - eq / peak).max()), t=float(r.mean() / sd * np.sqrt(len(r))) if sd else 0.)


class Market:
    def __init__(self, coin, fine=None, funding=None):
        self.coin = coin
        self.fine, self.funding = (fine, funding) if fine is not None else majors(coin)
        self.bars, self.ch = {}, {}

    def run(self, **change):
        o = {**MAIN, **change}
        tf = o['tf']
        if tf not in self.bars: self.bars[tf] = resample(self.fine, tf * HOUR)
        key = (tf, o['n'], o['zone'], o['fit'])
        bars, cut = self.bars[tf]
        if key not in self.ch: self.ch[key] = channels(bars, o['n'], o['zone'], o['fit'])
        trades = simulate(self.fine, bars, cut, self.ch[key], o)
        return account(self.fine, self.funding, trades, self.coin, o), usable(self.ch[key], o).mean()


def together(results):
    """The mean of the coins, each day over the ones already there."""
    days = np.unique(np.concatenate([t for t, _, _ in results]))
    table = np.full((len(results), len(days)), np.nan)
    for k, (t, r, _) in enumerate(results): table[k, np.searchsorted(days, t)] = r
    return days, np.nanmean(table, axis=0)

"""Research 25: classic chart figures, one definition each, fixed before the first result. python src/r25_figures.py <1h|4h> <coin>
Everything is written for the long side in logarithms; the short side is the same code on the price turned upside down.
Turning point: the highest (lowest) of 6 candles before and after, so known 6 candles later. Unit: ATR of 14 candles."""
import json, sys
import numpy as np
import pandas as pd
from r23_fetch import RAW

OUT = RAW.parent.parent / 'r25'
W, STOP, GOAL, LAST = 6, 2., 3., 72                        # turning point, stop and target in ATR, candles at most
COST = {'BTC': 13e-4, 'ETH': 13e-4}
FIGURES = ['double bottom', 'head and shoulders', 'cup and handle', 'triangle', 'range break', 'squeeze', 'divergence', 'range bounce']


def bars(coin, hours):
    x = np.load(RAW / f'{coin}-perp.npy')
    d = pd.DataFrame(x[:, 1:5], index=pd.to_datetime(x[:, 0], unit='ms'), columns=list('ohlc'))
    return d.resample(f'{hours}h').agg({'o': 'first', 'h': 'max', 'l': 'min', 'c': 'last'}).dropna()


def wilder(x, n): return pd.Series(x).ewm(alpha=1 / n, adjust=False).mean().to_numpy()


def turning(h, l):
    """Alternating highs and lows: (candle, value, +1 high or -1 low); of two in a row of the same kind the more extreme stays."""
    n = 2 * W + 1
    top = pd.Series(h).rolling(n, center=True).max().to_numpy() == h
    low = pd.Series(l).rolling(n, center=True).min().to_numpy() == l
    p = []
    for i in np.flatnonzero(top | low):
        for kind, yes, v in ((1, top[i], h[i]), (-1, low[i], l[i])):
            if yes: p.append((i, v, kind))
    return p


def alternate(p):
    """At each new turning point, the sequence as it was known then."""
    seq = []
    for q in p:
        if seq and seq[-1][2] == q[2]:
            if q[2] * (q[1] - seq[-1][1]) > 0: seq = seq[:-1] + [q]
            else: continue
        else: seq = seq + [q]
        seq = seq[-12:]
        yield seq


def broken(c, line, a, until, floor):
    """First close above the line from a on; the figure dies if a close falls under its floor first."""
    for i in range(a, min(until, len(c))):
        if c[i] < floor: return None
        if c[i] > line(i): return i
    return None


def flat(v): return lambda i: v


def through(p, q):
    slope = (q[1] - p[1]) / (q[0] - p[0])
    return lambda i: q[1] + slope * (i - q[0])


def long_signals(o, h, l, c):
    """{figure: [candle at whose close it is known]}"""
    a = wilder(np.maximum(h, np.r_[c[0], c[:-1]]) - np.minimum(l, np.r_[c[0], c[:-1]]), 14)
    r = np.diff(c, prepend=c[0]); up, down = wilder(np.maximum(r, 0), 14), wilder(np.maximum(-r, 0), 14)
    rsi = 100 * up / np.maximum(up + down, 1e-12)
    s = {f: set() for f in FIGURES}
    add = lambda f, i: s[f].add(i) if i is not None else None
    points = turning(h, l)
    for q in alternate(points):
        e = q[-1]; known = e[0] + W; u = a[min(known, len(a) - 1)]
        if known >= len(c) - 1: break
        if e[2] == -1 and len(q) >= 4:
            H0, L1, H1, L2 = q[-4:]
            life = 2 * (L2[0] - L1[0]) + known
            if abs(L1[1] - L2[1]) < u and H1[1] - max(L1[1], L2[1]) > 3 * u and H0[1] - L1[1] > 4 * u:
                add('double bottom', broken(c, flat(H1[1]), known, life, min(L1[1], L2[1])))
            if L2[1] < L1[1] - .5 * u and rsi[L2[0]] > rsi[L1[0]] + 5 and rsi[L1[0]] < 35: add('divergence', known)
            falling, rising = H1[1] < H0[1] + .25 * u, L2[1] > L1[1] - .25 * u
            wide, narrow = H0[1] - L1[1], H1[1] - L2[1]
            if falling and rising and narrow < .75 * wide and wide > 4 * u:
                add('triangle', broken(c, through(H0, H1), known, life, L2[1]))
            if abs(H0[1] - H1[1]) < u and abs(L1[1] - L2[1]) < u and narrow > 3 * u:
                add('range break', broken(c, flat(max(H0[1], H1[1])), known, life, min(L1[1], L2[1]) - u))
                edge = max(L1[1], L2[1])
                for i in range(known, min(life, len(c))):
                    if c[i] > max(H0[1], H1[1]) or c[i] < min(L1[1], L2[1]) - .5 * u: break
                    if l[i] <= edge + .25 * u: add('range bounce', i); break
        if e[2] == -1 and len(q) >= 6:
            H0, L1, H1, L2, H2, L3 = q[-6:]
            if L2[1] < min(L1[1], L3[1]) - u and abs(L1[1] - L3[1]) < 2 * u and abs(H1[1] - H2[1]) < 2 * u and H0[1] - L2[1] > 5 * u:
                add('head and shoulders', broken(c, through(H1, H2), known, known + (L3[0] - L1[0]), L2[1]))
    highs, lows = [p for p in points if p[2] == 1], [p for p in points if p[2] == -1]
    low_at = np.array([p[0] for p in lows])
    for j, R in enumerate(highs):                          # the right rim, looking back for the left one
        u = a[min(R[0] + W, len(a) - 1)]
        for S in reversed(highs[:j]):
            wide = R[0] - S[0]
            if wide > 240: break
            if wide < 30 or abs(R[1] - S[1]) > 1.5 * u: continue
            inside = slice(S[0] + 1, R[0]); bottom = S[0] + 1 + int(np.argmin(l[inside])); rim = max(R[1], S[1]); depth = min(R[1], S[1]) - l[bottom]
            if h[inside].max() > rim or depth < 5 * u or not S[0] + wide / 4 < bottom < R[0] - wide / 4: continue
            k = np.searchsorted(low_at, R[0] + 1)          # the handle: a shallow low after the right rim
            if k < len(lows):
                m = lows[k]; back = R[1] - m[1]
                if m[0] - R[0] <= wide / 2 and u < back < depth / 2 and h[R[0] + 1:m[0] + 1].max() <= rim:
                    add('cup and handle', broken(c, flat(rim), m[0] + W, m[0] + W + wide // 2, m[1] - .5 * u))
            break
    mean, sd = (getattr(pd.Series(c).rolling(20), k)().to_numpy() for k in ('mean', 'std'))
    rank = pd.Series(sd).rolling(240).rank(pct=True).to_numpy()
    tight = np.r_[False, rank[:-1] < .1]
    for i in np.flatnonzero(tight & (c > mean + 2 * sd)): add('squeeze', int(i))
    return s, a


def outcome(o, h, l, c, i, u):
    """Bought at the next opening; a candle that touches both counts as the stop. In logarithms, before costs, and candles held."""
    e = i + 1
    if e + LAST >= len(o): return None
    x = o[e]; lo = l[e:e + LAST] <= x - STOP * u; hi = h[e:e + LAST] >= x + GOAL * u
    a, b = (int(v.argmax()) if v.any() else LAST for v in (lo, hi))
    if a == b == LAST: return c[e + LAST - 1] - x, LAST
    if a <= b: return min(o[e + a], x - STOP * u) - x if a else -STOP * u, a
    return GOAL * u, b


if __name__ == '__main__':
    span, coin = sys.argv[1:3]; OUT.mkdir(exist_ok=True); rng = np.random.default_rng(25)
    d = bars(coin, int(span[0])); L = np.log(d.to_numpy()); rows = []
    for side in (1, -1):
        o, h, l, c = L.T if side == 1 else (-L[:, 0], -L[:, 2], -L[:, 1], -L[:, 3])
        s, a = long_signals(o, h, l, c)
        s['random'] = set(rng.integers(300, len(c) - LAST - 2, 4000).tolist())
        for f, at in s.items():
            for i in sorted(at):
                if i < 300: continue
                y = outcome(o, h, l, c, i, a[i])
                if y: rows.append((f, coin, side, d.index[i], y[0], COST.get(coin, 17e-4), a[i], y[1]))
    pd.DataFrame(rows, columns=['figure', 'coin', 'side', 't', 'gross', 'cost', 'atr', 'held']).to_pickle(OUT / f'{span}-{coin}.pkl')
    print(span, coin, len(d), 'candles', len(rows), 'signals')

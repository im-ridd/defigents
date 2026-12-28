"""Research 15: does a model know when to trust a strategy? The trades of the two breakouts (A2, A3) on BTC, ETH and SOL; every
year it learns from the trades closed before and keeps the better half; against filters that keep as many at random.
python src/r15_trust.py"""
import json
import numpy as np
import pandas as pd
from r15_lib import *
from r15_old import atr, ema, other_length, swings, high_before, low_before


def trades(m, levels):
    """Each trade with its result in units of the risk, and what was known at the close that asked for it."""
    b, x = m.bars('1h'), m.bars('4h')
    way = other_length(m, b, '4h', np.sign(x.c - ema(x.c, 75)))
    if levels: (res, sup), out = swings(b), 48
    else: res, sup, out = high_before(b, 72), low_before(b, 72), 24
    a, c, o, h, l = atr(b), b.c, b.o, b.h, b.l
    long, short, ll, ls = (c > res) & (way > 0), (c < sup) & (way < 0), c < low_before(b, out), c > high_before(b, out)
    r = pd.Series(np.log(c)).diff()
    day, week, month = (r.rolling(n).sum() / (r.rolling(720).std() * n ** .5) for n in (24, 168, 720))
    calm = np.log(r.rolling(24).std() / r.rolling(720).std())
    crowd = np.log(pd.Series(b.v).rolling(24).mean() / pd.Series(b.v).rolling(720).mean())
    paid = pd.Series(b.long).rolling(72).mean() * 24 * 365
    rows, last, j = [], [], 721
    while j < b.n - 1:
        side = 1 if long[j] else -1 if short[j] else 0
        if not side: j += 1; continue
        e, risk = o[j + 1], 2 * a[j]
        level, best, k, out_at = c[j] - side * risk, 0., j + 1, None
        cost, fin = e * m.cost, 0.
        while k < b.n:
            fin += side * e * b.long[k]
            if best: level = max(level, best - 6 * a[k - 1]) if side > 0 else min(level, best + 6 * a[k - 1])
            if (l[k] <= level) if side > 0 else (h[k] >= level): out_at = min(o[k], level) if side > 0 else max(o[k], level); cost += out_at * m.cost * 1.5; break
            best = max(best, h[k]) if side > 0 else min(best or 1e18, l[k])
            if (ll[k] or short[k]) if side > 0 else (ls[k] or long[k]):
                k = min(k + 1, b.n - 1); out_at = o[k]; cost += out_at * m.cost; break
            k += 1
        if out_at is None: break
        gain = (side * (out_at - e) - cost - fin) / risk
        recent = np.mean([g for t, g in last[-10:] if t <= b.end[j]] or [0.])
        rows.append((b.end[j], b.end[k], gain, side * day[j], side * week[j], side * month[j], calm[j], crowd[j], side * paid[j], risk / e * 100, recent, abs(c[j] - (res if side > 0 else sup)[j]) / a[j], side))
        last.append((b.end[k], gain)); j = max(k, j + 1)
    return rows


def learn(x, y, strength=1.):
    """Logistic regression with a penalty, on standardised columns."""
    mu, sd = x.mean(0), x.std(0) + 1e-9
    z = np.column_stack([np.ones(len(x)), np.clip((x - mu) / sd, -4, 4)])
    w = np.zeros(z.shape[1]); ridge = np.eye(len(w)) * strength * 10; ridge[0, 0] = 0
    for _ in range(25):
        p = 1 / (1 + np.exp(-z @ w))
        w += np.linalg.solve((z * (p * (1 - p))[:, None]).T @ z + ridge, z.T @ (y - p) - ridge @ w)
    return lambda q: np.column_stack([np.ones(len(q)), np.clip((q - mu) / sd, -4, 4)]) @ w


if __name__ == '__main__':
    rng = np.random.default_rng(0)
    markets = [major(c) for c in MAJORS]
    for name, levels in (('A2 breakout, 3-day high', False), ('A3 breakout, nearest level', True)):
        t = np.array([r for m in markets for r in trades(m, levels)], float)
        t = t[np.isfinite(t).all(1)]; t = t[np.argsort(t[:, 0])]
        year = pd.to_datetime(t[:, 0].astype('i8'), unit='ms').year.to_numpy()
        kept, all_, luck, line = [], [], [np.zeros(0)] * 500, []
        for y in range(2022, 2027):
            start = ms(f'{y}-01-01')
            past, now = t[t[:, 1] < start], t[year == y]
            s = learn(past[:, 3:], (past[:, 2] > 0).astype(float))
            cut = np.median(s(past[:, 3:])); keep = s(now[:, 3:]) > cut
            kept.append(now[keep, 2]); all_.append(now[:, 2])
            luck = [np.r_[q, rng.choice(now[:, 2], keep.sum(), replace=False)] for q in luck]
            line.append(f'{y}: all {now[:, 2].mean():+.2f} kept {now[keep, 2].mean():+.2f} ({keep.sum()} of {len(now)})')
        k, a = np.concatenate(kept), np.concatenate(all_)
        lucky = np.array([q.mean() for q in luck])
        print(f'{name}: {len(t)} trades, tested {len(a)}; average result all {a.mean():+.3f}, kept {k.mean():+.3f} (in units of the risk); better than {np.mean(k.mean() > lucky):.0%} of 500 random filters; sum all {a.sum():+.0f}, kept {k.sum():+.0f}')
        print('   ', '  '.join(line))

"""Research 22, second verdict: the tree of r22_rule.py on every similar moment of the prices already used, at least 72 hours from the questions.
It lost there, so the coins never looked at stayed closed. python src/r22_open.py check | known | fake | phases"""
import json, sys
WHAT = sys.argv[1:]
sys.argv = ['x']
import numpy as np
import pandas as pd
import r15_lib as lib
from r15_lib import HOUR, MAJORS, TF, Market, major
from r20_open import RATIO, atr_of, fair, funding, t_of
from r22_rule import OUT, measures, say, turned
from r22_score import LIMIT, PAST, PLANS
from r22_sheets import questions, wilder

FAR = 72 * HOUR
CUT = lib.ms('2024-01-01')
END = lib.ms('2026-12-20')
TREE = json.loads((OUT / 'tree.json').read_text())


def rsi_parts(c):
    d = np.diff(c, prepend=c[0])
    return wilder(np.maximum(d, 0)), wilder(np.maximum(-d, 0))


def score(up, down): return 100 * up / np.maximum(up + down, 1e-12)


def table(m):
    """`measures` at the close of every hour, with the 4 hour candle still open as the charts showed it."""
    b, q = m.bars('1h'), m.bars('4h')
    a, s = atr_of(b), pd.Series(b.c)
    top, low = (pd.Series(x).rolling(72).agg(f).shift(1).to_numpy() for x, f in ((b.h, 'max'), (b.l, 'min')))
    j = np.searchsorted(q.t, b.end, 'left') - 1               # the 4 hour candle that holds this hour
    sums = np.r_[0., np.cumsum(q.c)]
    whole = lambda n: np.where(j >= n, (sums[j] - sums[np.maximum(j - n + 1, 0)] + b.c) / n, np.nan)
    m50 = mean_of(q.c, 50)
    up, down = rsi_parts(q.c)
    step = b.c - q.c[np.maximum(j - 1, 0)]
    last = lambda w, x: w[np.maximum(j - 1, 0)] * 13 / 14 + np.maximum(x, 0) / 14
    v = pd.Series(b.v)
    X = np.column_stack([score(*rsi_parts(b.c)), score(last(up, step), last(down, -step)), (b.c - whole(50)) / a, (b.c - whole(200)) / a, (whole(50) - np.where(j >= 12, m50[np.maximum(j - 12, 0)], np.nan)) / a,
                         (b.c - s.shift(4)) / a, (b.c - low) / (top - low), (b.c - s.rolling(50).mean()) / a, v.rolling(3).mean() / v.rolling(100).mean()])
    return b, a, X


def mean_of(c, n): return pd.Series(c).rolling(n).mean().to_numpy()


def moments(m, b):
    """Hours in which one of the kinds of moment of the two decks started."""
    starts = lambda x: x & ~np.r_[False, x[:-1]]
    hi, lo = pd.Series(b.h).rolling(72).max().shift(1).to_numpy(), pd.Series(b.l).rolling(72).min().shift(1).to_numpy()
    r = score(*rsi_parts(b.c))
    out = starts((b.c > hi) | (b.c < lo)) | starts((r < 25) | (r > 75))
    f = m.bars('15m')
    move = pd.Series(f.c).pct_change(4)
    usual = np.sqrt((move ** 2).shift(4).rolling(2880).mean())
    r = score(*rsi_parts(f.c))
    fast = starts((move.abs() > 4 * usual).to_numpy()) | starts((r < 20) | (r > 80))
    out[np.clip(np.searchsorted(b.end, f.end[fast]), 0, b.n - 1)] = True
    return out


def trade(m, b, a, i, side, plan):
    """One position from the first five-minute candle after hour `i`: gross, cost, financing, risk, last instant."""
    raw, (goal, stop) = m.raw, PLANS[plan]
    k = int(np.searchsorted(raw[:, 0], b.end[i]))
    z = int(np.searchsorted(raw[:, 0], b.end[i] + 48 * HOUR))
    if k >= z or z >= len(raw): return None
    p, entry = b.c[i], raw[k, 1]
    g, s = p + side * goal * a[i], p - side * stop * a[i]
    f = raw[k:z]
    worst, best = (f[:, 3], f[:, 2]) if side > 0 else (f[:, 2], f[:, 3])
    lost, won = (worst - s) * side <= 0, (best - g * (1 + side * PAST)) * side >= 0
    L, W = (int(x.argmax()) if x.any() else len(f) for x in (lost, won))
    if L < len(f) and L <= W: out, fee, e = (f[L, 1] if (f[L, 1] - s) * side < 0 else s), 2 * m.cost, L
    elif W < len(f): out, fee, e = g, m.cost + LIMIT, W
    else: out, fee, e = f[-1, 4], 2 * m.cost, len(f) - 1
    done = f[e, 0] + m.base
    return side * (out / entry - 1), fee, funding(m, b.end[i], done, side), stop * a[i] / p, done


def run(m, live, avoid=()):
    """The trades of the tree in one market, one position at a time."""
    b, a, X = table(m)
    ok = np.isfinite(X).all(axis=1) & moments(m, b) & (b.end >= live[0]) & (b.end < live[1])
    for t in avoid: ok &= np.abs(b.end - t) >= FAR
    hits = np.flatnonzero(ok)
    T, way = turned(X[hits]) if TREE['view'] == 'turned' else (X[hits], np.ones(len(hits)))
    said = say(TREE['tree'], T)
    rows, busy = [], -1
    for i, s, w in zip(hits, way, said):
        if w == 'P' or b.end[i] < busy: continue
        side = (s if w.startswith('with') else -s) if TREE['view'] == 'turned' else (1 if w[0] == 'L' else -1)
        got = trade(m, b, a, i, side, w[-1])
        if got is None: continue
        rows.append((b.end[i], m.name, side, w, *got[:4])); busy = got[4]
    return pd.DataFrame(rows, columns=['t', 'coin', 'side', 'say', 'gross', 'cost', 'fin', 'risk']), len(hits)


def show(name, x):
    if len(x) < 20: return print(f'{name:22}{len(x):6} too few')
    v, d = ((x.gross - k * x.cost - x.fin) / x.risk for k in (1, 2))
    per = x.gross - x.cost - x.fin
    print(f'{name:22}{len(x):6} trades, won {(v > 0).mean():.0%}, mean {v.mean():+.3f} risks, doubled costs {d.mean():+.3f}, before costs {(x.gross / x.risk).mean():+.3f}, t {t_of(v, x.t):+.2f} | {per.mean():+.3%} of the value')


def report(x, n):
    print(n, 'moments looked at,', len(x), 'trades')
    show('all', x); show('2021-23', x[x.t < CUT]); show('2024-26', x[x.t >= CUT])
    for w in sorted(x.say.unique()): show(w, x[x.say == w]); show('  2021-23', x[(x.say == w) & (x.t < CUT)]); show('  2024-26', x[(x.say == w) & (x.t >= CUT)])
    show('longs', x[x.side > 0]); show('shorts', x[x.side < 0])


def known():
    """The prices the questions came from: (market, years)."""
    for c in MAJORS: yield major(c), (lib.ms('2021-01-01'), END)
    for f in sorted((lib.OUT / 'r16' / 'coins').glob('*.npy')):
        s, y, z = f.stem.split('-')
        yield Market(s[:-4], np.load(f), TF['5m'], True, lib.daily_funding(s)), (lib.ms(f'{y}-01-01'), min(lib.ms(f'{int(z) + 1}-01-01'), END))


if __name__ == '__main__':
    asked = {}
    for q in questions(): asked.setdefault(q[2], []).append(q[3])
    if WHAT[0] == 'check':       # the fast table against the charts themselves, at the questions that fall on the hour
        worst, n = np.zeros(9), 0
        for m, live in known():
            if m.name not in ('BTC', 'ETH', 'SOL', 'XRP'): continue
            b, a, X = table(m)
            for q in questions():
                if q[2] != m.name or q[3] % HOUR or not live[0] <= q[3] < live[1]: continue
                i = int(np.searchsorted(b.end, q[3]))
                worst = np.maximum(worst, np.abs(X[i] - measures(*(np.array(q[5]['past'][k], float) for k in ('1h', '4h'))))); n += 1
        print(n, 'questions, largest differences', worst.round(3))
    if WHAT[0] == 'known':
        got = [run(m, live, asked.get(m.name, ())) for m, live in known()]
        x = pd.concat([g[0] for g in got if len(g[0])], ignore_index=True)
        x.to_pickle(OUT / 'known.pkl'); report(x, sum(g[1] for g in got))
    if WHAT[0] == 'fake':        # made-up prices: before costs nothing must be left
        got = [run(fair(major(c), 2200 + 10 * k + n), (lib.ms('2021-01-01'), END)) for k in range(4) for n, c in enumerate(MAJORS)]
        x = pd.concat([g[0] for g in got], ignore_index=True)
        for w in sorted(x.say.unique()):
            v = (x.gross / x.risk)[x.say == w]; print(f'{w}: {len(v)} trades, before costs {v.mean():+.3f} risks, t {v.mean() / v.std() * np.sqrt(len(v)):+.2f}')
    if WHAT[0] == 'phases':      # after the verdict, a description only
        x = pd.read_pickle(OUT / 'known.pkl')
        wild = RATIO.reindex(x.t // lib.DAY).to_numpy() > 1
        for n, on in (('calm', ~wild), ('agitated', wild)):
            for w in sorted(x.say.unique()): show(f'{n}, {w}', x[on & (x.say == w)]); show('  2024-26', x[on & (x.say == w) & (x.t >= CUT)])

"""Research 15, daily baskets: many coins or many shares at once.
python src/r15_panel.py build | check | coins | shares"""
import csv, json, pickle, sys, time
import numpy as np
import pandas as pd
from r15_lib import *
from r15_old import ichimoku_side, rsi
from r15_run import HERE

SKIP = set('USDCUSDT BUSDUSDT TUSDUSDT FDUSDUSDT USDPUSDT USDEUSDT EURUSDT PAXGUSDT XAUTUSDT XAUUSDT BTCDOMUSDT DEFIUSDT FOOTBALLUSDT BLUEBIRDUSDT ALLUSDT'.split())
REUSED = {'LITUSDT': ms('2025-12-23'), 'PUMPUSDT': ms('2025-07-10')}


class Panel:
    """Tables day x name: open, high, low, close, dollars traded, financing of the day for a long; `ok` where it may be chosen."""
    def __init__(self, days, names, o, h, l, c, v, f, cost, crypto, short_year=0.):
        self.days, self.names, self.o, self.h, self.l, self.c, self.v, self.f = days, np.array(names), o, h, l, c, v, f
        self.cost, self.crypto, self.short_year = cost, crypto, short_year
        self.next = np.vstack([o[1:], c[-1:]])
        self.next = np.where(np.isfinite(self.next), self.next, c)             # the last day of a name ends at its close
        x = pd.DataFrame(c)
        self.vol = np.log(x).diff().rolling(30, min_periods=24).std().shift(1).to_numpy()
        self.money = pd.DataFrame(np.nan_to_num(v)).rolling(30).median().shift(1).to_numpy()
        self.age = np.cumsum(np.isfinite(c), axis=0)
        self.here = np.isfinite(o) & np.isfinite(c) & np.vstack([np.zeros((1, len(names)), bool), np.isfinite(c[:-1])])


def build():
    """The coins' daily files as one table."""
    first, count = dayno('2020-01-01'), dayno('2026-12-23') - dayno('2020-01-01')
    december = json.loads((OUT / 'funding-december.json').read_text())
    names, cols = [], []
    for f in sorted((OUT / 'daily').glob('*.json')):
        if f.stem in SKIP: continue
        rows = np.array([[x if x is not None else np.nan for x in r[:7]] for r in json.loads(f.read_text())], float).reshape(-1, 7)
        cut = REUSED.get(f.stem, 9e15)
        for tag, part in ((f.stem, rows[rows[:, 0] < cut]), (f'{f.stem}#2', rows[rows[:, 0] >= cut])):
            if not len(part): continue
            t = np.full((count, 6), np.nan, 'f4')
            i = (part[:, 0] // DAY - first).astype(int)
            ok = (i >= 0) & (i < count) & (part[:, 5] > 0)
            t[i[ok]] = part[ok][:, 1:7]
            if tag == f.stem or tag.endswith('#2'):
                if not (tag == f.stem and cut < 9e15):
                    for x, rate in december.get(f.stem, []):
                        d = int((round(x / 60_000) * 60_000 - 1) // DAY) - first
                        if 0 <= d < count and x >= ms('2026-12-01') + 60_000: t[d, 5] = np.nan_to_num(t[d, 5]) + rate
            names.append(tag); cols.append(t)
    t = np.stack(cols, axis=1)
    np.savez(R15 / 'study' / 'coins-daily.npz', names=np.array(names), first=first, **{k: t[:, :, i] for i, k in enumerate('ohlcvf')})
    print(t.shape)


def coins():
    z = np.load(R15 / 'study' / 'coins-daily.npz')
    t = {k: z[k].astype(float) for k in 'ohlcvf'}
    cost = np.array([6.5 if n in ('BTCUSDT', 'ETHUSDT') else 8.5 for n in z['names']]) / 1e4
    return Panel(int(z['first']) + np.arange(len(t['o'])), z['names'], t['o'], t['h'], t['l'], t['c'], t['v'], np.nan_to_num(t['f']), cost, True)


def shares(where='study', i_know=None):
    """S&P 500 names, usable only while they were in the index."""
    assert where == 'study' or i_know == 'final test', 'these prices are for the final test only'
    z = np.load(R15 / where / 'shares.npz')
    days, close = z['days'], z['c'].astype(float)
    # Some tickers mix two companies, one day each: over five moves past the double are an error of the file, not a failure.
    with np.errstate(invalid='ignore'): sound = (np.abs(np.diff(np.log(close), axis=0)) > np.log(2)).sum(0) <= 5
    names = [str(n) for n in z['names'][sound]]
    t = {k: z[k][:, sound].astype(float) for k in 'ohlcv'}
    # a price that jumps ten times in a day and back is an error of the file, not a gain
    r = np.abs(np.diff(np.log(t['c']), axis=0, prepend=np.nan))
    bad = r > np.log(5)
    member = np.zeros(t['c'].shape, bool)
    at = {n: i for i, n in enumerate(names)}
    for row in csv.DictReader(open(R15 / 'raw' / 'members.csv')):
        i = at.get(row['ticker'].replace('.', '-'), at.get(row['ticker']))
        if i is not None: member[(days >= row['start_date']) & (days < (row['end_date'] or '9999')), i] = True
    p = Panel(np.array([dayno(str(d)) for d in days]), names, t['o'], t['h'], t['l'], t['c'], t['v'], np.zeros_like(t['c']), np.full(len(names), 5e-4), False, .01)
    p.member, p.errors, p.unsound = member, int(bad.sum()), int((~sound).sum())
    p.here &= member & ~bad
    return p


def ranked(p, score, every=7, top=32, share=1 / 3, least=15, age=60, money=5e6, weekday=0, equal=False):
    """Long the highest scores and short the lowest, half of the capital a side, set again every `every` days at the open."""
    n = len(p.days)
    gross, cost, fin, orders = np.zeros(n), np.zeros(n), np.zeros(n), 0
    w = np.zeros(len(p.names))
    dow = (p.days + 3) % 7
    new_week = np.r_[True, (p.days[1:] + 3) // 7 != (p.days[:-1] + 3) // 7]     # Monday, or the first session after it
    since = 0
    for d in range(1, n):
        if every == 1 or (new_week[d] and ((p.days[d] + 3) // 7) % (every // 7) == 0):
            ok = p.here[d] & (p.age[d - 1] >= age) & (p.money[d] >= money) & np.isfinite(score[d]) & (p.vol[d] > 0)
            k = np.flatnonzero(ok)
            if len(k) >= least:
                k = k[np.argsort(-p.money[d, k], kind='stable')[:top]] if top else k
                k = k[np.argsort(-score[d, k], kind='stable')]
                m = int(len(k) * share)
                x = np.zeros(len(w))
                for side, g in ((1, k[:m]), (-1, k[-m:])):
                    q = np.ones(m) if equal else 1 / p.vol[d, g]
                    x[g] = side * .5 * q / q.sum()
                cost[d] = (np.abs(x - w) * p.cost).sum(); orders += int((np.abs(x - w) > 1e-9).sum())
                w = x
        on = np.flatnonzero(w)
        if not len(on): continue
        move = np.nan_to_num(p.next[d, on] / p.o[d, on] - 1)
        g = w[on] * move
        gross[d] = g.sum()
        fin[d] = (w[on] * p.f[d, on]).sum() + np.abs(w[on][w[on] < 0]).sum() * p.short_year * (p.days[d] - p.days[d - 1]) / 365
        total = 1 + gross[d] - cost[d] - fin[d]
        w[on] = w[on] * (1 + move) / total
        gone = on[~np.isfinite(p.o[min(d + 1, n - 1), on])]
        cost[d] += (np.abs(w[gone]) * p.cost[gone]).sum(); w[gone] = 0
    return Result(p.days, gross, cost, fin, orders)


def slots(p, up, down, out_long, out_short, top=50, places=10, size=None):
    """At most ten positions, the most traded first; signals at the close, orders at the next open. `size` is the share of the capital of each."""
    n = len(p.days)
    gross, cost, fin, trades, held, won = np.zeros(n), np.zeros(n), np.zeros(n), 0, 0, 0
    pos = {}
    order = np.where(p.here, p.money, -1)
    limit = -np.sort(-order, axis=1)[:, min(top, order.shape[1]) - 1]
    for d in range(1, n):
        y = d - 1
        for i in [i for i, q in pos.items() if (out_long[y, i] if q[0] > 0 else out_short[y, i]) or not np.isfinite(p.o[d, i])]:
            q = pos.pop(i); cost[d] += abs(q[1]) * p.cost[i]
        want = np.flatnonzero((up[y] | down[y]) & p.here[d] & (order[d] >= max(limit[d], 1)))
        for i in want[np.argsort(-order[d, want])]:
            if len(pos) >= places: break
            if i in pos: continue
            s = min(.2, size[y, i]) if size is not None else 1 / places
            if not np.isfinite(s): continue
            pos[i] = [1 if up[y, i] else -1, s, p.o[d, i]]; trades += 1; cost[d] += s * p.cost[i]
        total = 0.
        for i, q in pos.items():
            move = p.next[d, i] / p.o[d, i] - 1
            move = 0. if not np.isfinite(move) else move
            g = q[0] * q[1] * move; total += g
            fin[d] += q[0] * q[1] * p.f[d, i] + (q[1] * p.short_year * (p.days[d] - p.days[d - 1]) / 365 if q[0] < 0 else 0)
            q[1] *= 1 + move
            held += 1
        gross[d] = total
        for q in pos.values(): q[1] /= 1 + total
    return Result(p.days, gross, cost, fin, trades, held / trades * 24 if trades else np.nan)


def past_change(p, n): return np.vstack([np.full((n + 1, len(p.names)), np.nan), p.c[n:-1] / p.c[:-n - 1] - 1])


def own_strength(p, n, market, window=60):
    """The last `n` days without the market's part (60 days of beta), over how much what is left swings."""
    r = pd.DataFrame(np.log(p.c)).diff()
    m = pd.Series(market)
    cov = r.rolling(window, min_periods=50).cov(m)
    beta = cov.div(m.rolling(window, min_periods=50).var(), axis=0)
    left = r - beta.mul(m, axis=0)
    return (left.rolling(n).sum() / (left.rolling(window, min_periods=50).std() * n ** .5)).shift(1).to_numpy()


def market_of(p):
    if p.crypto: return np.log(pd.Series(p.c[:, list(p.names).index('BTCUSDT')])).diff().to_numpy()
    with np.errstate(all='ignore'):
        r = np.diff(np.log(p.c), axis=0, prepend=np.nan)
        return np.nanmean(np.where(p.here, r, np.nan), axis=1)


def strength(p):
    """B10 and its neighbours, plus the plain version already known (A5)."""
    m = market_of(p)
    near = (p.c / pd.DataFrame(p.h).rolling(90, min_periods=60).max().to_numpy())
    near = np.vstack([np.full((1, near.shape[1]), np.nan), near[:-1]])
    out = {('A5', 'main'): ranked(p, past_change(p, 21))}
    s = own_strength(p, 21, m)
    out['B10', '1w main'] = ranked(p, s)
    out['B10', '1w 14 days'] = ranked(p, own_strength(p, 14, m))
    out['B10', '1w 42 days'] = ranked(p, own_strength(p, 42, m))
    out['B10', '1d main'] = ranked(p, s, every=1)
    out['B10', '1w near the top of 90 days'] = ranked(p, near)
    return out


def table(p, f, *cols):
    """A function of one name's candles, on every name (only on the days it traded)."""
    outs = None
    for i in range(len(p.names)):
        k = np.flatnonzero(np.isfinite(p.c[:, i]))
        if len(k) < 100: continue
        got = f(*(x[k, i] for x in cols))
        if outs is None: outs = [np.zeros(p.c.shape, g.dtype) if g.dtype == bool else np.full(p.c.shape, np.nan) for g in got]
        for o, g in zip(outs, got): o[k, i] = g
    return outs


def kijun(p):
    def f(h, l, c):
        q = np.r_[c[0], c[:-1]]
        a = pd.Series(np.maximum(h, q) - np.minimum(l, q)).ewm(alpha=1 / 14, adjust=False).mean().to_numpy()
        return *ichimoku_side(h, l, c), .01 / (3 * a / c)
    return slots(p, *(g := table(p, f, p.h, p.l, p.c))[:4], size=g[4])


def dips(p):
    def f(c):
        s = pd.Series(c)
        return (rsi(c, 2) < 5) & (c > s.rolling(200).mean().to_numpy()), c > s.rolling(5).mean().to_numpy()
    up, out = table(p, f, p.c)
    no = np.zeros_like(up)
    return slots(p, up, no, out, no)


def basket(p):
    """All the members in equal parts, as one market."""
    with np.errstate(all='ignore'):
        r = np.nanmean(np.where(p.here, p.next / p.o - 1, np.nan), axis=1)
    return np.nan_to_num(r)


def on_basket(p, name, o, tf='1d'):
    from r15_rules import IDEAS, play
    r = basket(p)
    c = 100 * np.cumprod(1 + r); op = np.r_[100, c[:-1]]
    raw = np.column_stack([p.days * float(DAY), op, np.maximum(op, c), np.minimum(op, c), c, np.ones(len(c)), np.zeros(len(c))])
    m = Market('SHARES', raw, DAY, False); m.cost = 5e-4
    m.clock = raw[:, 0]
    b = m.bars('1d'); b.long = b.short = np.zeros(b.n)
    return play(m, name, tf, o)


def check():
    """The plain strength of research 10 (idea G) and its Ichimoku, done again here."""
    p = coins()
    g = json.loads((OUT / 'result-second-G.json').read_text())['series']
    old = pd.Series([r for _, r in g], index=[int(t // DAY) for t, _ in g])
    new = series([ranked(p, past_change(p, 21))])
    x = pd.concat([old, new], axis=1).dropna()
    print('G: correlation', round(x.iloc[:, 0].corr(x.iloc[:, 1]), 3), 'from 2023', {k: round(v, 3) for k, v in figures(old, '2023-01-01').items()}, {k: round(v, 3) for k, v in figures(new, '2023-01-01').items()})
    k = series([kijun(p)])
    print('Ichimoku: was +28% a year, fall 27%:', {a: round(b, 3) for a, b in figures(k, '2020-03-23').items()}, years(k).round(2).to_dict())


if __name__ == '__main__':
    t = time.time()
    what = sys.argv[1]
    if what in ('build', 'check'): {'build': build, 'check': check}[what]()
    else:
        p = coins() if what == 'coins' else shares()
        if what == 'shares': print(len(p.names), 'names, members a day', int(p.member.sum(1).mean()), 'with a price', int(p.here.sum(1).mean()), 'jumps left out', p.errors, 'names left out', p.unsound)
        out = strength(p)
        out['A4', 'main'] = kijun(p)
        if what == 'shares':
            from r15_rules import versions
            out['A7', 'main'] = dips(p)
            for idea in ('B12', 'B14'):
                for label, tf, o, _ in versions(idea): out[idea, label] = on_basket(p, idea, o)
            r = basket(p); out['hold', 'main'] = Result(p.days, r, np.zeros(len(r)), np.zeros(len(r)), 1)
        pickle.dump(out, open(HERE / f'panel-{what}.pkl', 'wb'))
    print(what, round(time.time() - t), 's')

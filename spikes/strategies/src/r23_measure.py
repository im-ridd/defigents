"""Research 23, step 1: how far the order of every input follows the order of the moves after it. python src/r23_measure.py"""
import sys
import numpy as np
import pandas as pd
from r23_fetch import RAW

OUT = RAW.parent
SPANS = ['15m', '1h', '4h', '24h']
MAJORS = ['BTC', 'ETH', 'SOL']


def ranks(x):
    """Order of the values, mean 0 and size 1; NaN stays."""
    r = pd.Series(x).rank().to_numpy()
    return (r - np.nanmean(r)) / np.nanstd(r)


def one(coin):
    """Per input and span: for each week the sum of rank products and how many; ranks are made inside each year."""
    d = np.load(OUT / 'table' / f'{coin}.npz')
    t, X, y, sd, names = d['t'], d['X'], d['y'], d['sd'], d['names']
    year = pd.to_datetime(t, unit='ms').year.to_numpy()
    week = (t // 86_400_000 + 3) // 7
    rows = []
    for q in range(2021, 2027):
        m = year == q
        Y = [ranks(y[m, k] / sd[m]) for k in range(4)]
        w = week[m]
        for i, n in enumerate(names):
            x = X[m, i]
            if np.isfinite(x).mean() < .5 or np.nanstd(x) == 0: continue
            r = ranks(x)
            for k in range(4):
                p = r * Y[k]; ok = np.isfinite(p)
                g = pd.Series(p[ok]).groupby(w[ok]).agg(['sum', 'count'])
                rows.append(pd.DataFrame(dict(name=str(n), span=k, year=q, coin=coin, week=g.index, s=g['sum'].to_numpy(), n=g['count'].to_numpy())))
    return pd.concat(rows)


def tails(coin):
    """Mean move after the highest tenth less after the lowest, halved, in basis points; tenths made year by year."""
    d = np.load(OUT / 'table' / f'{coin}.npz')
    t, X, y, names = d['t'], d['X'], d['y'], d['names']
    year = pd.to_datetime(t, unit='ms').year.to_numpy()
    out = {}
    for i, n in enumerate(names):
        r = pd.Series(X[:, i]).groupby(year).rank(pct=True).to_numpy()
        for k in range(4): out[str(n), k] = 5000 * (np.nanmean(y[r > .9, k]) - np.nanmean(y[r < .1, k]))
    return pd.Series(out)


if __name__ == '__main__':
    x = pd.concat([one(c) for c in MAJORS])
    edge = pd.concat([tails(c) for c in MAJORS], axis=1).mean(axis=1)
    rows = []
    for (n, k), g in x.groupby(['name', 'span']):
        ic = g.s.sum() / g.n.sum()
        w = g.groupby('week')[['s', 'n']].sum()
        se = np.sqrt(((w.s - ic * w.n) ** 2).sum()) / w.n.sum()
        per = g.groupby('year')[['s', 'n']].sum(); per = per.s / per.n
        coins = g.groupby('coin')[['s', 'n']].sum(); coins = coins.s / coins.n
        rows.append((n, SPANS[k], ic, ic / se, int((np.sign(per) == np.sign(ic)).sum()), len(per), int((np.sign(coins) == np.sign(ic)).sum()), edge[n, k]))
    r = pd.DataFrame(rows, columns=['name', 'span', 'ic', 't', 'same', 'years', 'coins', 'bp'])
    r['alive'] = (r.t.abs() >= 4) & (r.same >= r.years - 1)
    r.to_pickle(OUT / 'measure.pkl')
    print(len(r), 'measures;', r.alive.sum(), 'alive; by chance about', round(len(r) * 6e-5, 2))
    pd.set_option('display.width', 200)
    for s in SPANS:
        q = r[r.span == s].sort_values('t', key=np.abs, ascending=False).head(14)
        print(f'\nafter {s}'); print(q.drop(columns='span').round(dict(ic=4, t=1, bp=1)).to_string(index=False))

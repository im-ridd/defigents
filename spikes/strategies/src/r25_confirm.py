"""Research 25, confirmation. The one figure that stood out, the range break at 4 hours, unchanged, on coins and markets it was not found on; and its neighbours on the first ten.
Written before running: it holds if on the other coins it earns after costs in both halves with t at least 2.
python src/r25_confirm.py others <part> <parts> | markets | near <W> <touch> <height>   then   tell"""
import re, sys
import numpy as np
import pandas as pd
import r25_figures as F
from r25_figures import FIGURES, LAST, OUT, RAW

TEN = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'ADA', 'AVAX', 'LINK', 'LTC']
R15 = RAW.parent.parent / 'r15'


def signals(d, name, cost):
    L = np.log(d.to_numpy()); rows = []; rng = np.random.default_rng(25)
    for side in (1, -1):
        o, h, l, c = L.T if side == 1 else (-L[:, 0], -L[:, 2], -L[:, 1], -L[:, 3])
        if len(c) < 800: return rows
        s, a = F.long_signals(o, h, l, c)
        s['random'] = set(rng.integers(300, len(c) - LAST - 2, 1000).tolist())
        for f, at in s.items():
            for i in sorted(at):
                if i < 300: continue
                y = F.outcome(o, h, l, c, i, a[i])
                if y: rows.append((f, name, side, d.index[i], y[0], cost, a[i], y[1]))
    return rows


def four_hours(path):
    x = np.load(path, mmap_mode='r'); x = np.array(x[:, :5])
    return pd.DataFrame(x[:, 1:], index=pd.to_datetime(x[:, 0], unit='ms'), columns=list('ohlc')).resample('4h').agg({'o': 'first', 'h': 'max', 'l': 'min', 'c': 'last'}).dropna()


def t_of(v, t):
    w = (v - v.mean()).groupby(t.dt.to_period('W')).sum()
    return v.mean() * len(v) / np.sqrt((w ** 2).sum())


def tell(name, x, only=('range break',)):
    x = x.assign(r=(x.gross - x.cost) / (F.STOP * x.atr)); half = x.t >= '2024-01-01'
    for f in only:
        m = x.figure == f; y = x[m]
        if len(y) < 30: print(f'{name:26}{f:20}{len(y)} too few'); continue
        k = half[m]; per = y.groupby('coin').r.mean()
        print(f'{name:26}{f:20}{len(y):5} won {(y.r > 0).mean():.0%} net {y.r.mean():+.3f} t {t_of(y.r, y.t):+.1f} | before 2024 {y.r[~k].mean():+.3f} ({(~k).sum()}) after {y.r[k].mean():+.3f} ({k.sum()}) | long {y.r[y.side == 1].mean():+.3f} short {y.r[y.side == -1].mean():+.3f} | in profit {(per > 0).sum()} of {len(per)}')


what = sys.argv[1]
cols = ['figure', 'coin', 'side', 't', 'gross', 'cost', 'atr', 'held']
if what == 'others':
    a, n = int(sys.argv[2]), int(sys.argv[3])
    files = [p for p in sorted((R15 / 'study').glob('*USDT-15m.npy')) if p.stem.split('USDT')[0] not in TEN][a::n]
    pd.DataFrame([r for p in files for r in signals(four_hours(p), p.stem.split('USDT')[0], 17e-4)], columns=cols).to_pickle(OUT / f'others-{a}.pkl')
if what == 'markets':
    pd.DataFrame([r for p in sorted((R15 / 'sealed').glob('*-5m.npy')) for r in signals(four_hours(p), p.stem[:-3], 4e-4)], columns=cols).to_pickle(OUT / 'markets.pkl')
if what == 'near':
    F.W = int(sys.argv[2]); code = open(F.__file__, encoding='utf8').read()
    old = "abs(H0[1] - H1[1]) < u and abs(L1[1] - L2[1]) < u and narrow > 3 * u"; assert code.count(old) == 1
    code = code.replace(old, f"abs(H0[1] - H1[1]) < {sys.argv[3]} * u and abs(L1[1] - L2[1]) < {sys.argv[3]} * u and narrow > {sys.argv[4]} * u").replace('W, STOP, GOAL, LAST = 6,', f'W, STOP, GOAL, LAST = {F.W},')
    exec(compile(code.split("if __name__ == '__main__'")[0], F.__file__, 'exec'), F.__dict__)
    tell(' '.join(sys.argv[2:5]), pd.DataFrame([r for c in TEN for r in signals(F.bars(c, 4), c, F.COST.get(c, 17e-4))], columns=cols))
if what == 'tell':
    tell('the first ten', pd.concat(pd.read_pickle(OUT / f'4h-{c}.pkl') for c in TEN))
    tell('other coins', pd.concat(pd.read_pickle(p) for p in OUT.glob('others-*.pkl')), [*FIGURES, 'random'])
    tell('indices, gold, currencies', pd.read_pickle(OUT / 'markets.pkl'), [*FIGURES, 'random'])

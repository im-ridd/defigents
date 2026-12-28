"""Research 15, looked at after the final test, to explain it (nothing here changes a verdict).
python src/r15_after.py dax | bench | shares | ichimoku | all"""
import json, pickle, sys
import numpy as np
import pandas as pd
from r15_lib import *
from r15_verdict import line, singles, trim, series, figures, years

F = R15 / 'final'
load = lambda f, d=F: pickle.load(open(d / f'{f}.pkl', 'rb'))
show = lambda n, s, since=None: print(f"{n:34s}", {k: round(float(v), 3) for k, v in figures(s, since).items()}, flush=True)


def dax():
    for n in FAR + TRAD:
        raw = sealed(n, 'final test').raw
        r = np.log(raw[:, 4] / np.r_[raw[0, 1], raw[:-1, 4]]); wick = np.maximum(raw[:, 2] / np.maximum(raw[:, 1], raw[:, 4]), np.minimum(raw[:, 1], raw[:, 4]) / raw[:, 3]) - 1
        k = np.argsort(-np.maximum(np.abs(r), wick))[:4]
        print(n, 'closes over 5%:', int((np.abs(r) > .05).sum()), 'wicks over 5%:', int((wick > .05).sum()), [(str(pd.to_datetime(raw[i, 0], unit='ms')), raw[i, 1:5].round(2).tolist()) for i in k])


def bench():
    for n, w in (('eight Lab bots', eight_bots()),):
        show(n, w); show(n + ' from 2024', w, '2024-01-01')
    c = json.loads((OUT / 'result-carry.json').read_text()); c = c['series'] if isinstance(c, dict) else c
    c = pd.Series([x for _, x in c], index=[int(t // DAY) for t, _ in c]); show('Crowded coins', c); show('Crowded coins from 2024', c, '2024-01-01')
    from r15_rules import trend
    h = []
    for coin in MAJORS:
        b = major(coin).bars('1d'); h.append(pd.Series(b.o[1:] / b.o[:-1] - 1, index=b.day[:-1]))
    h = pd.concat(h, axis=1).mean(axis=1); show('hold BTC ETH SOL', h); show('hold BTC ETH SOL from 2024', h, '2024-01-01')
    from r15_judge import everything, joined, is_main
    a = everything()
    for g in ('majors', 'top', 'trad', 'shares', 'coins'):
        rows = {k: joined(g, k[1], v) for k, v in a.items() if k[0] == g and k[1] != 'hold' and is_main(k[1], k[2])}
        t = pd.concat(rows, axis=1).sort_index(); q = (t.fillna(0) * (.10 / 365 ** .5 / t.std())).mean(axis=1)
        show(f'B15 all together, {g} ({len(rows)})', q); show('   from 2024 / 2018', q, '2024-01-01' if g in ('majors', 'top', 'coins') else '2018-01-01')


def shares_():
    from r15_panel import shares, dips, basket
    out = load('shares'); hold, a7, b14 = (series([out[k, 'all']]) for k in ('hold', 'A7', 'B14'))
    for n, s in (('A7', a7), ('B14', b14)):
        x = pd.concat([weekly(s), weekly(hold)], axis=1).dropna(); late = x[x.index >= (dayno('2018-01-01') + 3) // 7]
        for tag, q in (('whole', x), ('from 2018', late)):
            beta = q.iloc[:, 0].cov(q.iloc[:, 1]) / q.iloc[:, 1].var(); left = q.iloc[:, 0] - beta * q.iloc[:, 1]
            print(n, tag, 'part of the market held', round(beta, 2), 'left a year', round(left.mean() * 52.14, 3), 't', round(left.mean() / left.std() * len(left) ** .5, 2))
        print(n, years(s).round(2).to_dict())
    r = out['A7', 'all']; h = pickle.load(open(R15 / 'results' / 'panel-shares.pkl', 'rb'))['A7', 'main']
    for tag, q in (('sealed', r), ('study', h)): print('A7', tag, 'days held', round(q.hold / 24, 1), 'average capital in use', round(q.trades * q.hold / 24 / len(q.day) / 10, 2))


def ichimoku():
    x = singles()
    for k in ('A4', 'B1'):
        a, l = series([v[k, 'all'] for v in x.values()]), series([v[k, 'longs'] for v in x.values()])
        show(k, a); show(k + ' from 2024', a, '2024-01-01'); show(k + ' longs from 2024', l, '2024-01-01')
    e = series([v['A4', 'all'] for v in x.values()])
    for cost in (15, 30, 45, 60): show(f'A4 at {cost} points a side', series([Result(r.day, r.gross, r.cost * cost / 15, r.fin, r.trades) for r in (v['A4', 'all'] for v in x.values())]))
    b = trim(load('panel')['A4 basket', 'all']); show('A4 basket from 2024', series([b]), '2024-01-01'); print(years(series([b])).round(2).to_dict())
    w = pd.concat([weekly(e), weekly(series([b])), weekly(series([v['B1', 'all'] for v in x.values()]))], axis=1).dropna(); print(w.corr().round(2).to_numpy())


if __name__ == '__main__': {'shares': shares_}.get(sys.argv[1], globals().get(sys.argv[1]))()

"""Research 15: reads the results of the final test. python src/r15_verdict.py coins|shares|trad|ai|trust [rehearsal]"""
import pickle, sys
import numpy as np
import pandas as pd
from r15_lib import *
from r15_judge import NAMES
from r15_trust import learn, trades

PLACE = R15 / ('rehearsal' if sys.argv[-1] == 'rehearsal' else 'final')
load = lambda f: pickle.load(open(PLACE / f'{f}.pkl', 'rb'))
pct = lambda x: f'{x * 100:7.1f}'
NEED = 2.50


def line(name, results, since=None, extra=''):
    s, two, free = (series(results, c) for c in (1., 2., 0.))
    a, b, c = figures(s, since), figures(two, since), figures(free, since)
    n = sum(r.trades for r in results)
    print(f"{name:26s} {n:8.0f} trades  real {pct(a['annual'])} fall {pct(a['dd'])} sharpe {a['sharpe']:5.2f} t {a['t']:5.2f} | double {pct(b['annual'])} free {pct(c['annual'])} {extra}", flush=True)
    return a, b


def good_years(s):
    days = pd.Series(1, index=s.index).groupby(pd.to_datetime(s.index.to_numpy() * DAY, unit='ms').year).size()
    y = years(s)[days >= 180]
    return int((y > 0).sum()), len(y)


def span(results): s = series(results); return ' .. '.join(str(pd.to_datetime(x * DAY, unit='ms').date()) for x in (s.index[0], s.index[-1]))


def trim(r):
    """The days before the first position are not part of the test."""
    k = np.flatnonzero((r.gross != 0) | (r.cost != 0))
    return Result(r.day[k[0]:], r.gross[k[0]:], r.cost[k[0]:], r.fin[k[0]:], r.trades, r.hold) if len(k) else r


def verdict(a, b, share, more=True):
    marks = dict(positive=a['annual'] > 0, t=a['t'] > NEED, places=share >= 2 / 3, double=b['annual'] > 0, **({} if more is None else {'beats holding': more}))
    print('      ', 'PASSED' if all(marks.values()) else 'not passed', {k: bool(v) for k, v in marks.items()})


def singles():
    out = {}
    for f in sorted(PLACE.glob('single-*.pkl')): out.update(load(f.stem))
    return out


def coins():
    x = singles(); print(len(x), 'coins', span([v['hold', 'all'] for v in x.values()]))
    hold, _ = line('hold, same size', [v['hold', 'all'] for v in x.values()])
    for k in ('B1', 'A4', 'A2'):
        rows = [v[k, 'all'] for v in x.values()]
        a, b = line(k, rows)
        each = [(1 + r.net()).prod() > 1 for r in rows if len(r.day) >= 365]
        l, _ = line(f'{k} longs only', [v[k, 'longs'] for v in x.values()])
        print('       coins positive', sum(each), 'of', len(each), '| years', years(series(rows)).round(2).to_dict())
        verdict(a, b, np.mean(each), l['sharpe'] > hold['sharpe'])
    for tf in ('1h', '4h', '1w'): line(f'B1 {tf}', [v[f'B1 {tf}', 'all'] for v in x.values()])
    p = {k: trim(r) for k, r in load('panel').items()}
    print('baskets', span([p['B10', 'all']])); hold, _ = line('hold the basket', [p['hold', 'all']])
    for k in ('B10', 'A5', 'A4 basket'):
        a, b = line(k, [p[k, 'all']]); l, _ = line(f'{k} longs only', [p[k, 'longs']])
        s = series([p[k, 'all']]); g, n = good_years(s)
        print('       years positive', g, 'of', n, years(s).round(2).to_dict()); verdict(a, b, g / n, l['sharpe'] > hold['sharpe'])
    for d in range(7): line(f'B10 weekday {d}', [p['B10 days', d]])


def shares():
    p = {k: trim(r) for k, r in load('shares').items()}; print(span([p['hold', 'all']]))
    for k in ('hold', 'B14', 'A7', 'A5', 'A4 basket', 'B12'):
        a, b = line(k, [p[k, 'all']]); line('   from 2018', [p[k, 'all']], '2018-01-01')
        s = series([p[k, 'all']]); g, n = good_years(s); print('       years positive', g, 'of', n)
        if k in ('B14', 'A7'): verdict(a, b, g / n, None)


def trad():
    x = {f.stem[5:]: load(f.stem) for f in sorted(PLACE.glob('trad-*.pkl'))}; print(list(x))
    keys = [k for k in dict.fromkeys(k for v in x.values() for k in v)]
    net = {}
    for k in keys:
        rows = [v[k] for v in x.values() if k in v]
        good = sum((1 + r.net()).prod() > 1 for r in rows)
        line(k[0], rows, extra=f'positive {good} of {len(rows)}')
        net[k] = series(rows)
    mains = [net[k] for k in keys if k[0] != 'hold' and ' ' not in k[0]]
    t = pd.concat(mains, axis=1).sort_index().fillna(0); all_ = (t * (.10 / 365 ** .5 / t.std())).mean(axis=1)
    print('B15 all together', {k: round(v, 3) for k, v in figures(all_).items()})
    for n, v in x.items(): print(f'{n:7s} {span([v["hold", "all"]])}', '  '.join(f"{k[0]} {figures(series([v[k]]))['annual'] * 100:.0f}" for k in keys if k in v))


def ai():
    x = {}
    for f in sorted(PLACE.glob('ai-*.pkl')):
        for k, v in load(f.stem).items(): x[k, 'trad' if 'trad' in f.stem else 'spot'] = v
    t = lambda s: figures(s)['t']
    for who in ('claude', 'random', 'genetic'):
        got = []
        for i in range(5):
            row = []
            for place in ('trad', 'spot'):
                rows = [v for (k, q), v in x.items() if q == place and k[0] == who and k[1] == i]
                net, free = (pd.concat([r[j] for r in rows], axis=1).sort_index().mean(axis=1) for j in (0, 1))
                full = range(int(net.index[0]), int(net.index[-1]) + 1)
                net, free = net.reindex(full).fillna(0), free.reindex(full).fillna(0)
                row += [t(net), t(free), figures(net)['annual'] * 100, sum(r[2] for r in rows)]
            got.append(row); print(f'{who:8s}{i}  traditional t {row[0]:5.2f} free {row[1]:5.2f} annual {row[2]:6.1f} trades {row[3]:6d} | spot coins t {row[4]:5.2f} free {row[5]:5.2f} annual {row[6]:6.1f} trades {row[7]:6d}')
        g = np.array(got, float); print(f'{who:8s} mean: traditional {g[:, 0].mean():.2f}, spot {g[:, 4].mean():.2f}, vote {(g[:, 0].mean() + g[:, 4].mean()) / 2:.2f}', flush=True)


def trust():
    clean = lambda t: (lambda q: q[np.argsort(q[:, 0])])(t[np.isfinite(t).all(1)])
    t = clean(np.array([r for c in MAJORS for r in trades(major(c), False)], float))
    o = clean(np.concatenate([r for f in sorted(PLACE.glob('trades-*.pkl')) for r in load(f.stem).values()]))
    year = pd.to_datetime(o[:, 0].astype('i8'), unit='ms').year.to_numpy()
    rng = np.random.default_rng(0); kept, every, luck = [], [], [np.zeros(0)] * 500
    for y in range(2022, 2027):
        past, now = t[t[:, 1] < ms(f'{y}-01-01')], o[year == y]
        s = learn(past[:, 3:], (past[:, 2] > 0).astype(float)); keep = s(now[:, 3:]) > np.median(s(past[:, 3:]))
        kept.append(now[keep, 2]); every.append(now[:, 2]); luck = [np.r_[q, rng.choice(now[:, 2], keep.sum(), replace=False)] for q in luck]
        print(y, f'all {now[:, 2].mean():+.3f} kept {now[keep, 2].mean():+.3f} ({keep.sum()} of {len(now)})')
    k, a = np.concatenate(kept), np.concatenate(every)
    print(f'all {a.mean():+.3f} ({len(a)}), kept {k.mean():+.3f} ({len(k)}), better than {np.mean(k.mean() > np.array([q.mean() for q in luck])):.0%} of 500 random filters')


if __name__ == '__main__': globals()[sys.argv[1]]()

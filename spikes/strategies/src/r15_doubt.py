"""Research 15, decided after the results: does B10 (strength between coins, without BTC's part) survive a closer look?
python src/r15_doubt.py future | placebo | parts | delay"""
import sys, time
from r15_panel import *

p = coins()
m = market_of(p)
s = own_strength(p, 21, m)
say = lambda name, x: print(f"{name:34s} {'  '.join(f'{k} {v:7.3f}' for k, v in x.items())}", flush=True)
both = lambda name, r: (say(name, figures(series([r]))), say('   from 2024', figures(series([r]), '2024-01-01')))


def future():
    for cut in (1200, 2000):
        q = coins()
        for k in 'ohlcvf': setattr(q, k, getattr(q, k)[:cut])
        h = Panel(q.days[:cut], q.names, q.o, q.h, q.l, q.c, q.v, q.f, q.cost, True)
        a, b = ranked(p, s), ranked(h, own_strength(h, 21, market_of(h)))
        print('future', cut, 'largest difference before the cut', np.abs(a.net()[:cut - 2] - b.net()[:cut - 2]).max())


def placebo():
    """The same coins, days and weights, with the ranking drawn at random."""
    real = figures(series([ranked(p, s)]), '2021-01-01')['sharpe']
    got = []
    for k in range(60):
        rng = np.random.default_rng(k)
        got.append(figures(series([ranked(p, np.where(np.isfinite(s), rng.random(s.shape), np.nan))]), '2021-01-01')['sharpe'])
    got = np.array(got)
    print(f'placebo: real {real:.2f}; random rankings mean {got.mean():.2f}, best {got.max():.2f}; the real one beats {np.mean(real > got):.0%} of 60')


def parts():
    r = ranked(p, s)
    both('main', r); print({k: round(float(v), 2) for k, v in years(series([r])).items()})
    print('a year: gross', round(r.gross.mean() * 365, 3), 'costs', round(r.cost.mean() * 365, 3), 'funding paid', round(r.fin.mean() * 365, 3))
    for day in (0, 5): both(f'{(p.age[-1] > 0).sum()} coins' if False else f'top {32 if day == 0 else 50}', ranked(p, s, top=32 if day == 0 else 50))
    both('top 20', ranked(p, s, top=20)); both('equal weights', ranked(p, s, equal=True)); both('fifths', ranked(p, s, share=.2))
    # who made the money
    old = []
    for i in np.argsort(-np.isfinite(s).sum(0))[:0]: pass
    crowded = json.loads((OUT / 'result-carry.json').read_text())
    c = crowded['series'] if isinstance(crowded, dict) else crowded
    c = pd.Series([x for _, x in c], index=[int(t // DAY) for t, _ in c])
    w = pd.concat([weekly(series([r])), weekly(c), weekly(series([ranked(p, past_change(p, 21))]))], axis=1).dropna()
    print('weekly correlation with Crowded coins', round(w.iloc[:, 0].corr(w.iloc[:, 1]), 2), 'and with the plain strength', round(w.iloc[:, 0].corr(w.iloc[:, 2]), 2))


def delay():
    late = np.vstack([np.full((1, s.shape[1]), np.nan), s[:-1]])
    both('a day late', ranked(p, late))
    for k in range(1, 7):
        x = p.days.copy(); p.days = p.days - k; r = ranked(p, s); p.days = x; r.day = x
        both(f'weekday +{k}', r)


def without():
    """The coins that gave the most since 2024 taken away."""
    names = {}
    base = figures(series([ranked(p, s)]), '2024-01-01')['annual']
    k = np.argsort(-np.nan_to_num(p.money[1460:]).mean(0))[:80]
    for i in k:
        q = s.copy(); q[:, i] = np.nan
        names[i] = base - figures(series([ranked(p, q)]), '2024-01-01')['annual']
    best = sorted(names, key=names.get, reverse=True)
    for n in (3, 10):
        q = s.copy(); q[:, best[:n]] = np.nan
        both(f'without {" ".join(str(p.names[i])[:-4] for i in best[:n])}'[:60], ranked(p, q))


if __name__ == '__main__':
    t = time.time(); globals()[sys.argv[1]](); print(round(time.time() - t), 's')

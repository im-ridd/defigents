"""Research 16, third round: five fixed rules on coins that chose nothing. python src/r16_confirm.py fetch | <timeframe>"""
import re, sys
from concurrent.futures import ThreadPoolExecutor
from r16_search import *

HERE = OUT / 'r16' / 'coins'
O = lambda move=0, rsi=None, panic='none', zone='none', long_view='none', way='longs': dict(move=move, rsi=rsi, panic=panic, zone=zone, long_view=long_view, way=way)
RULES = {'5m': {'1': (O(6., 20, 'volume', long_view='stretched'), 'market', .1, 2.)},
         '15m': {'2': (O(rsi=20, zone='levels', long_view='trend'), 'limit', .1, 2.), '4': (O(4., long_view='stretched'), 'limit', .25, 2.), '5': (O(6.), 'limit', .25, 2.)},
         '1h': {'3': (O(4., zone='averages', way='both'), 'market', .1, 1.)}}


def spells():
    """For every coin its runs of years: (coin, first year, last year)."""
    have = {}
    for y, coins in universe().items():
        for c in coins:
            if c[:-4] not in MAJORS: have.setdefault(c, []).append(y)
    for c, ys in sorted(have.items()):
        a = b = ys[0]
        for y in ys[1:]:
            if y > b + 1: yield c, a, b; a = y
            b = y
        yield c, a, b


def fetch():
    from r15_fetch import csv_of, get
    HERE.mkdir(parents=True, exist_ok=True)
    def month(job):
        c, m = job
        blob = get(f'https://data.binance.vision/data/futures/um/monthly/klines/{c}/5m/{c}-5m-{m}.zip')
        if blob is None: return np.zeros((0, 7))
        rows = [l.split(',') for l in csv_of(blob).split('\n') if l[:1].isdigit()]
        return np.array([[float(p[k]) for k in (0, 1, 2, 3, 4, 7, 10)] for p in rows])
    for c, a, b in spells():
        done = HERE / f'{c}-{a}-{b}.npy'
        if done.exists(): continue
        months = [str(p) for p in pd.period_range(f'{a - 1}-05', min(f'{b}-12', '2026-11'), freq='M')]
        with ThreadPoolExecutor(8) as pool: rows = np.concatenate(list(pool.map(month, [(c, m) for m in months])))
        rows = rows[np.r_[True, np.diff(rows[:, 0]) > 0] & (rows[:, 5] > 0)]
        np.save(done, rows)
        print(c, a, b, len(rows), 'candles, longest hole', int(np.diff(rows[:, 0]).max() / HOUR), 'hours', flush=True)


def confirm(tf):
    fs, parts = [], {e: [] for e in ENTRIES}
    for c, a, b in spells():
        m = Market(c[:-4], np.load(HERE / f'{c}-{a}-{b}.npy'), TF['5m'], True, lambda b, gap: np.zeros(b.n))
        m.live = [(ms(f'{a}-01-01'), ms(f'{b + 1}-01-01'))]
        bars, i, f = events(m, tf, None)
        f['coin'] = f'{c[:-4]} {a}'
        fs.append(f)
        for e in {x[1] for x in RULES[tf].values()}: parts[e].append(results(m, tf, bars, i, f, e))
    f = pd.concat(fs, ignore_index=True)
    got = {e: [np.concatenate(x) for x in zip(*p)] for e, p in parts.items() if p}
    for name, (o, entry, goal, stop) in RULES[tf].items():
        x = one_at_a_time(f, *got[entry], EXITS.index((goal, stop)), mask(f, o)).sort_values('t', kind='stable')
        x.to_pickle(OUT / 'r16' / f'confirm-{name}.pkl')
        print(f'\nrule {name}, {tf}'); show('all', x); show('2021-23', x[x.t < CUT]); show('2024-26', x[x.t >= CUT])
        v = net(x)
        per, day = v.groupby(x.coin).mean(), v.groupby(x.t // DAY).sum()
        print(f'coins positive {(per > 0).sum()} of {len(per)}; without the best day {1e4 * (v.sum() - day.max()) / max(1, len(v) - 1):.1f}; days {len(day)}; worst day {1e4 * day.min():.0f}, '
              f'by year { {int(k): (len(y), round(1e4 * float(y.mean()), 1)) for k, y in v.groupby(pd.to_datetime(x.t, unit="ms").dt.year)} }')


if __name__ == '__main__': fetch() if sys.argv[1] == 'fetch' else confirm(sys.argv[1])

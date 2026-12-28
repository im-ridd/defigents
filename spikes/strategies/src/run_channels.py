"""python src/run_channels.py main|random|coins|grid"""
import itertools, json, sys, time
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from channels import *

COINS = ['BTC', 'ETH', 'SOL']
NEAR = {
    'candles 1h': dict(tf=1), 'candles 1d': dict(tf=24), '60 candles': dict(n=60), '240 candles': dict(n=240),
    '3 touches': dict(touches=3), 'target middle': dict(target='mid'), 'stop 10%': dict(stop=.10), 'stop 35%': dict(stop=.35),
    'with the slope': dict(only='trend'), 'flat only': dict(only='flat'), 'horizontal': dict(fit='box'),
    'enter at edge': dict(enter=0.), 'enter 20%': dict(enter=.2), 'confirmed': dict(confirm=True), 'turning points': dict(fit='pivots'),
}


def one_coin(coin):
    m = Market(coin)
    todo = {'main': {}, 'costs x2': dict(cost=2.), 'no costs': dict(cost=0.), **NEAR, '(stop held)': dict(held=True)}
    return {name: m.run(**o) for name, o in todo.items()}


def describe(rows):
    net = np.array([r[3] for r in rows])
    why = [r[4] for r in rows]
    gross = np.array([r[2] for r in rows])
    risk = np.array([r[5] for r in rows]) * 1e4
    return (f'{len(rows):5d} trades  target {why.count("target") / len(rows):4.0%} stop {why.count("stop") / len(rows):4.0%}'
            f'  gross {gross.mean():6.1f}bp  net {net.mean():6.3f}%  risk {risk.mean():4.0f}bp')


def pct(x): return f'{x * 100:6.1f}%'


def main():
    with ProcessPoolExecutor(3) as pool: got = dict(zip(COINS, pool.map(one_coin, COINS)))
    for name in got['BTC']:
        t, r = together([got[c][name][0] for c in COINS])
        every, late = figures(t, r), figures(t, r, START_2024)
        rows = sum((got[c][name][0][2] for c in COINS), [])
        print(f'{name:15s} all {pct(every["annual"])} dd {pct(every["dd"])} t {every["t"]:5.2f} | 2024+ {pct(late["annual"])} dd {pct(late["dd"])} | {describe(rows)} in channel {np.mean([got[c][name][1] for c in COINS]):.0%}')
    t, r = together([got[c]['main'][0] for c in COINS])
    y = np.array([time.gmtime(x / 1000).tm_year for x in t])
    print('years', {int(k): pct(np.prod(1 + r[y == k]) - 1).strip() for k in np.unique(y)})
    for c in COINS:
        tt, rr, rows = got[c]['main'][0]
        print(c, 'all', pct(figures(tt, rr)['annual']), '2024+', pct(figures(tt, rr, START_2024)['annual']), describe(rows))
        for s in (1, -1): print('   ', 'long ' if s > 0 else 'short', describe([x for x in rows if x[1] == s]))
    (OUT / 'channels-main.json').write_text(json.dumps([[float(a), float(b)] for a, b in zip(t, r)]))


def shuffled(seed):
    rng, out = np.random.default_rng(seed), []
    for coin in COINS:
        fine, _ = majors(coin)
        full = len(fine) // 288 * 288
        f = fine[:full]
        prev = np.r_[f[0, 1], f[:-1, 4]]
        order = rng.permutation(full // 288)
        rel = np.log(f[:, 1:5] / prev[:, None]).reshape(-1, 288, 4)[order].reshape(-1, 4)
        rel[:, :] -= rel[:, 3:].mean()
        close = np.cumsum(rel[:, 3])
        base = np.r_[0., close[:-1]]
        g = np.column_stack([f[:, 0], np.exp(rel + base[:, None]) * 1000])
        m = Market(coin, g, np.zeros((0, 2)))
        out += m.run(cost=0.)[0][2]
    return [(r[2], r[4], r[2] / 1e4 / r[5]) for r in out]


def random():
    with ProcessPoolExecutor(6) as pool: got = list(pool.map(shuffled, range(12)))
    for name, rows in [*((str(i), g) for i, g in enumerate(got)), ('all', sum(got, []))]:
        R = np.array([r[2] for r in rows])
        print(f'{name:4s} {len(rows)} trades gross {np.mean([r[0] for r in rows]):6.1f}bp  target {np.mean([r[1] == "target" for r in rows]):.0%}  {R.mean():6.3f}R t {R.mean() / R.std() * len(R) ** .5:5.2f}')


def coin_rows(symbol):
    fine, funding = hourly(symbol)
    if len(fine) < 24 * 180: return []
    out = []
    m = Market(symbol, fine, funding)
    for name, o in [('main', {}), ('candles 1d', dict(tf=24)), ('flat only', dict(only='flat')), ('with the slope', dict(only='trend')), ('confirmed', dict(confirm=True)), ('3 touches', dict(touches=3)), ('enter 20%', dict(enter=.2)), ('target middle', dict(target='mid')), ('turning points', dict(fit='pivots')), ('horizontal', dict(fit='box'))]:
        for r in m.run(**o)[0][2]: out.append((name, r[0], r[1], r[2], r[3], r[4], r[5]))
    return out


def coins():
    names = sorted(p.stem for p in (OUT / 'hourly').glob('*.f32'))
    with ProcessPoolExecutor(8) as pool: rows = sum(pool.map(coin_rows, names, chunksize=6), [])
    for name in dict.fromkeys(r[0] for r in rows):
        for label, a, b in [('2020-23', 0, START_2024), ('2024-26', START_2024, 9e15)]:
            x = [r for r in rows if r[0] == name and a <= r[1] < b]
            net = np.array([r[4] for r in x])
            week = np.array([r[1] // (7 * DAY) for r in x])
            sums = np.array([net[week == w].sum() for w in np.unique(week)])
            print(f'{name:15s} {label} {len(x):6d} trades target {np.mean([r[5] == "target" for r in x]):.0%} stop {np.mean([r[5] == "stop" for r in x]):.0%} gross {np.mean([r[3] for r in x]):6.1f}bp net {net.mean():6.3f}R t(weeks) {sums.mean() / sums.std() * len(sums) ** .5:5.2f}')


def grid_coin(job):
    coin, tf = job
    m = Market(coin)
    out = {}
    for n, k, target, stop, only in itertools.product((60, 120, 240), (2, 3), ('far', 'mid'), (.1, .2, .35), ('all', 'trend', 'flat')):
        t, r, rows = m.run(tf=tf, n=n, touches=k, target=target, stop=stop, only=only)[0]
        out[(tf, n, k, target, stop, only)] = (t, r, len(rows))
    return out


def grid():
    jobs = [(c, tf) for tf in (1, 4, 24) for c in COINS]
    with ProcessPoolExecutor(9) as pool: got = dict(zip(jobs, pool.map(grid_coin, jobs)))
    table = []
    for tf in (1, 4, 24):
        for key in got[('BTC', tf)]:
            parts = [got[(c, tf)][key] for c in COINS]
            t, r = together(parts)
            table.append((key, figures(t, r, 0, START_2024)['annual'], figures(t, r, START_2024)['annual'], sum(p[2] for p in parts)))
    for tf in (1, 4, 24):
        x = [q for q in table if q[0][0] == tf]
        a, b = np.array([q[1] for q in x]), np.array([q[2] for q in x])
        print(f'{tf:2d}h  {len(x)} combos  2020-23 positive {(a > 0).sum()} median {pct(np.median(a))} | 2024+ positive {(b > 0).sum()} median {pct(np.median(b))} | both {((a > 0) & (b > 0)).sum()} | both > 5.2% {((a > .052) & (b > .052)).sum()}')
    a, b = np.array([q[1] for q in table]), np.array([q[2] for q in table])
    print('correlation between the two periods', round(float(np.corrcoef(a, b)[0, 1]), 2))
    for q in sorted(table, key=lambda q: -q[1])[:10]: print(q[0], '2020-23', pct(q[1]), '2024+', pct(q[2]), q[3], 'trades')


SHORT = {
    'main': {}, 'costs x2': dict(cost=2.), 'no costs': dict(cost=0.), '60 candles': dict(n=60), '240 candles': dict(n=240),
    '3 touches': dict(touches=3), 'target middle': dict(target='mid'), 'stop 35%': dict(stop=.35), 'with the slope': dict(only='trend'),
    'flat only': dict(only='flat'), 'horizontal': dict(fit='box'), 'enter 20%': dict(enter=.2), 'confirmed': dict(confirm=True),
    'turning points': dict(fit='pivots'), 'width 0.4%': dict(minw=.004), 'width 1.5%': dict(minw=.015),
}
KINDS = [k for k in SHORT if k not in ('60 candles', '240 candles', 'horizontal', 'turning points')]


def short_job(job):
    coin, tf, names = job
    m = Market(coin)
    out = {}
    for name in names:
        t, r, rows = m.run(**{'minw': .008, **SHORT[name], 'tf': tf})[0]
        out[name] = (t, r, [x[:7] for x in rows])
    return out


def intraday():
    parts = [KINDS[:6], KINDS[6:], ['60 candles', '240 candles', 'horizontal', 'turning points']]
    jobs = [(c, tf, p) for tf in (1 / 12, .25, .5) for p in parts for c in COINS]
    got = {}
    with ProcessPoolExecutor(8) as pool:
        for (c, tf, _), out in zip(jobs, pool.map(short_job, jobs)):
            for name, x in out.items(): got[(c, tf, name)] = x
    for tf in (1 / 12, .25, .5):
        print(f'--- {tf * 60:.0f} minutes')
        for name in SHORT:
            x = [got[(c, tf, name)] for c in COINS]
            t, r = together(x)
            every, late = figures(t, r), figures(t, r, START_2024)
            rows = sum((q[2] for q in x), [])
            print(f'{name:15s} all {pct(every["annual"])} dd {pct(every["dd"])} t {every["t"]:6.2f} | 2024+ {pct(late["annual"])} | {describe(rows)}')


def coin_toss(job):
    """The same candles, each one turned upside down or not at random."""
    coin, tf = job
    fine, _ = majors(coin)
    prev = np.r_[fine[0, 1], fine[:-1, 4]]
    rel = np.log(fine[:, 1:5] / prev[:, None])
    flip = np.random.default_rng(int(tf * 60)).random(len(rel)) < .5
    rel[flip] = -rel[flip][:, [0, 2, 1, 3]]
    close = np.cumsum(rel[:, 3])
    g = np.column_stack([fine[:, 0], np.exp(rel + np.r_[0., close[:-1]][:, None]) * 1000])
    rows = Market(coin, g, np.zeros((0, 2))).run(tf=tf, minw=.008, cost=0.)[0][2]
    return tf, [r[2] / 1e4 / r[5] for r in rows], [r[4] == 'target' for r in rows]


def tosses():
    with ProcessPoolExecutor(6) as pool: got = list(pool.map(coin_toss, [(c, tf) for tf in (1 / 12, .25, .5) for c in COINS]))
    for tf in (1 / 12, .25, .5):
        R = np.array(sum((g[1] for g in got if g[0] == tf), []))
        hit = np.mean(sum((g[2] for g in got if g[0] == tf), []))
        print(f'{tf * 60:.0f} minutes: {len(R)} trades, target {hit:.0%}, {R.mean():.3f}R, t {R.mean() / R.std() * len(R) ** .5:.2f}')


def perfect():
    """A made-up price that really bounces inside a sloping channel: here the rules must earn."""
    rng = np.random.default_rng(1)
    n = 288 * 400
    k = np.arange(n + 1)
    for period in (3, 5, 7, 10):
        y = 8 + k * 1e-6 + .04 * np.sin(k * 2 * np.pi / (288 * period)) + np.r_[0, rng.normal(0, 3e-4, n)]
        o, c = y[:-1], y[1:]
        fine = np.column_stack([START_2024 + k[:-1] * 300_000., np.exp(o), np.exp(np.maximum(o, c)), np.exp(np.minimum(o, c)), np.exp(c)])
        m = Market('BTC', fine, np.zeros((0, 2)))
        for name, o in [('main', {}), ('enter 20%', dict(enter=.2)), ('target middle', dict(target='mid')), ('turning points', dict(fit='pivots')), ('horizontal', dict(fit='box'))]:
            (t, r, rows), share = m.run(**o)
            print(f'{period:2d} days {name:15s}', describe(rows) if rows else 'no trades', f'in channel {share:.0%}', pct(figures(t, r)['annual']))


def likeness():
    """Weekly correlation of the main version with the strategies already in the Lab."""
    ours = dict(json.loads((OUT / 'channels-main.json').read_text()))
    for path in sorted(OUT.glob('existing-*.json')):
        data = json.loads(path.read_text())
        series = data['series'] if isinstance(data, dict) else data
        theirs = {float(a[0]): float(a[1]) for a in series}
        week = {}
        for d in ours.keys() & theirs.keys():
            w = week.setdefault(d // (7 * DAY), [0., 0.])
            w[0] += ours[d]
            w[1] += theirs[d]
        x = np.array(list(week.values()))
        print(path.stem, len(x), 'weeks', round(float(np.corrcoef(x.T)[0, 1]), 2))


if __name__ == '__main__':
    started = time.time()
    globals()[sys.argv[1]]()
    print(f'{time.time() - started:.0f}s')

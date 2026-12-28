"""Research 15: is the program honest? python src/r15_checks.py account | future | random <market> days|tosses | planted"""
import sys, time
import numpy as np
from r15_lib import *
from r15_rules import *


def fake(c, crypto=True, base=TF['5m'], start=ms('2020-01-01'), noise=0., seed=0, buy=None):
    """A market whose five-minute candles open at the last close; every length is built from these."""
    rng = np.random.default_rng(seed)
    o = np.r_[c[0], c[:-1]]
    wide = np.abs(rng.normal(0, noise, (2, len(c)))) if noise else np.zeros((2, len(c)))
    h, l = np.maximum(o, c) * (1 + wide[0]), np.minimum(o, c) * (1 - wide[1])
    raw = np.column_stack([start + np.arange(len(c)) * base, o, h, l, c, np.ones(len(c)), np.full(len(c), .5) if buy is None else buy])
    m = Market('SPX' if not crypto else 'BTC', raw, base, crypto)
    if crypto: m.funding = lambda b, gap: np.zeros(b.n)
    return m


def account():
    """Ten days by hand: +1% a day from open to close, always long, size 1: gross must be 1% a day less one cost to enter."""
    c = 100 * 1.01 ** np.arange(1, 41)
    m = fake(c, base=DAY)
    b = m.bars('1d')
    r = follow(m, b, np.ones(b.n), np.ones(b.n))
    assert np.allclose(r.gross[1:], .01) and r.gross[0] == 0, r.gross[:4]
    assert np.isclose(r.cost.sum(), 6.5e-4) and r.trades == 1
    s = np.where(np.arange(b.n) % 2 == 0, 1., -1.)  # turns over every day: two costs a day, gains and losses cancel
    r = follow(m, b, s, np.ones(b.n))
    assert np.isclose(r.cost[2:].mean(), 13e-4) and abs(r.gross[1:39].sum()) < 1e-9 and r.trades == 39
    f = fake(c, base=DAY); f.funding = lambda b, gap: np.full(b.n, .001)
    b = f.bars('1d')
    assert np.isclose(follow(f, b, -np.ones(b.n), np.ones(b.n)).fin[1:].mean(), -.001)
    print('account: gains, costs, turnover and funding as by hand')


def future():
    """Candles after a point are thrown away: what was decided before must not change."""
    bad = []
    for name in ('SPX', 'BTCUSDT'):
        full = study('SPX') if name == 'SPX' else traded(name)
        n = int(len(full.raw) * .25)
        full.raw = full.raw[:n]; full.clock = full.clock[:n]
        for part in (.61, .8):
            cut = int(n * part)
            half = Market(full.name, full.raw[:cut], full.base, full.crypto, full.funding); half.symbol = getattr(full, 'symbol', None)
            for idea, i in IDEAS.items():
                if (i['on'] == 'SPX') != (name == 'SPX') and i['on'] not in (BOTH,) and not (name != 'SPX' and i['on'] in (TOP, 'majors')): continue
                if name == 'SPX' and i['on'] in (TOP, 'majors'): continue
                for label, tf, o, _ in versions(idea):
                    if tf == '5m' and name != 'SPX': continue
                    a, b = i['f'](full, tf, **o), i['f'](half, tf, **o)
                    # the last candles may be unfinished, and the month's length is known from a calendar, not from the data
                    k = b[0].n - (40 if idea == 'B12' else 3)
                    if k > 10 and not np.array_equal(np.nan_to_num(a[1][:k]), np.nan_to_num(b[1][:k])): bad.append((name, idea, label, int((np.nan_to_num(a[1][:k]) != np.nan_to_num(b[1][:k])).sum())))
                    sa, sb = full.scale(a[0])[:k], half.scale(b[0])[:k]
                    if k > 10 and not np.allclose(np.nan_to_num(sa), np.nan_to_num(sb)): bad.append((name, idea, label, 'size'))
    print('future: decisions that change', bad or 'none')


def random(name, how):
    """Real candles without their direction: no costs, no gain. `days`: whole days shuffled, the mean taken away (what happens
    inside a day survives). `tosses`: every five-minute candle in its place, its side drawn at random (nothing survives)."""
    m = study(name) if name in TRAD else major(name)
    raw, out = m.raw, {}
    x0 = np.log(raw[:, 1:5] / np.r_[raw[0, 1], raw[:-1, 4]][:, None])
    _, start = np.unique(m.clock // DAY, return_index=True)
    sizes = np.diff(np.r_[start, len(raw)])
    for seed in range(4):
        rng = np.random.default_rng(seed)
        if how == 'tosses':
            up = rng.random(len(raw)) < .5
            x = np.where(up[:, None], x0, -x0[:, [0, 2, 1, 3]])
        else:
            order = np.arange(len(start))
            for n in np.unique(sizes):                              # only between days of the same length: the hours stay in place
                k = np.flatnonzero(sizes == n); order[k] = rng.permutation(k)
            x = x0[np.concatenate([np.arange(start[k], start[k] + sizes[k]) for k in order])]
            x = x - x[:, 3].mean()
        x = x - .5 * x[:, 3].var()                                   # no gain in price, not in its logarithm
        base = np.r_[0., np.cumsum(x[:, 3])[:-1]]
        new = np.column_stack([raw[:, 0], 100 * np.exp(x + base[:, None]), raw[:, 5:]])
        f = Market(name, new, m.base, m.crypto, m.funding)
        for idea in ('B1', 'B2', 'B3', 'B12', 'B14') + (('B4', 'B5', 'B6') if name == 'SPX' else ()):
            for label, tf, o, _ in versions(idea):
                if tf == '5m' or '1h main*' in label: continue
                out.setdefault(f'{idea} {label}', []).append(series([play(f, idea, tf, o)], 0.))
    ts = {}
    for k, v in out.items():
        w = np.concatenate([weekly(s).to_numpy() for s in v])
        ts[k] = float(w.mean() / w.std() * len(w) ** .5) if w.std() else 0.
    x, rank = np.array(list(ts.values())), sorted((round(v, 1), k) for k, v in ts.items())
    print(f'random {name} {how}: {len(x)} versions, mean t {x.mean():.2f}, over 2: {(x > 2).sum()}, under -2: {(x < -2).sum()}, extremes', rank[:2], rank[-3:])


def planted():
    """Invented prices where each family must win, without costs."""
    rng = np.random.default_rng(1)
    n = 288 * 365 * 3
    slow = np.repeat(rng.choice([-1, 1], n // (288 * 40) + 1), 288 * 40)[:n]
    up = fake(100 * np.exp(np.cumsum(.00004 * slow + rng.normal(0, .0012, n))), noise=.0004)
    for idea in ('B1', 'B2'): print('planted trend', idea, round(figures(series([play(up, idea, IDEAS[idea]['main'], {})], 0.))['t'], 1))
    push = np.repeat(rng.choice([-1, 1], n // 12 + 1), 12)[:n]                       # an hour of buyers comes before an hour of rises
    late = np.r_[np.zeros(12), push[:-12]]
    m = fake(100 * np.exp(np.cumsum(.0003 * late + rng.normal(0, .0012, n))), buy=.5 + .1 * push, noise=.0004)
    print('planted buyers', round(figures(series([play(m, 'B7', '1h', dict(use='alone'))], 0.))['t'], 1))
    drift = np.zeros(n)
    day = m.bars('5m')
    mon = pd.to_datetime(day.day * DAY, unit='ms')
    drift[(mon.day <= 3)] = .00005
    m = fake(100 * np.exp(np.cumsum(drift + rng.normal(0, .0008, n))))
    print('planted month', round(figures(series([play(m, 'B12', '1d', {})], 0.))['t'], 1))
    t = study('SPX'); raw = t.raw.copy(); b = t.bars('5m'); d, mi, a, z = session(t, b)
    r = rng.normal(0, .0005, len(raw)); r[(mi > z) | (mi <= a)] += .00002
    c = 100 * np.exp(np.cumsum(r)); o = np.r_[100, c[:-1]]
    f = Market('SPX', np.column_stack([raw[:, 0], o, np.maximum(o, c), np.minimum(o, c), c, raw[:, 5:]]), TF['5m'], False)
    print('planted night', round(figures(series([play(f, 'B5', '30m', {})], 0.))['t'], 1), 'by day', round(figures(series([play(f, 'B5', '30m', dict(which='day'))], 0.))['t'], 1))
    x = pd.DataFrame(dict(d=d, k=(mi > a) & (mi <= z)))
    way = pd.Series(rng.choice([-1, 1], d.max() + 1)); r = rng.normal(0, .0005, len(raw)) + np.where(x.k, .00008 * way.reindex(d).to_numpy(), 0)
    c = 100 * np.exp(np.cumsum(r)); o = np.r_[100, c[:-1]]
    f = Market('SPX', np.column_stack([raw[:, 0], o, np.maximum(o, c), np.minimum(o, c), c, raw[:, 5:]]), TF['5m'], False)
    print('planted day', {k: round(figures(series([play(f, k, IDEAS[k]['main'], o)], 0.))['t'], 1) for k, o in (('B3', {}), ('B4', {}), ('B4', dict(noise=True)), ('B6', {}))})


if __name__ == '__main__':
    t = time.time()
    {'account': account, 'future': future, 'random': lambda: random(sys.argv[2], sys.argv[3]), 'planted': planted}[sys.argv[1]]()
    print(sys.argv[1:], round(time.time() - t), 's')

"""Research 20: the two frozen rules, on known prices, on made-up ones, or on the coins never looked at. python src/r20_open.py known | random <seeds> | part <k> <of> | verdict"""
import json, pickle, sys
import numpy as np
import pandas as pd
WHAT = sys.argv[1:]
sys.argv = ['x']
from r20_fast import *
from r20_fetch import HERE as UNSEEN
from r16_search import EXITS, Setup, events, mask, one_at_a_time, results
from r16_confirm import RULES

PLACE = UNSEEN.parent
MAKER, THROUGH, HOURS = 1.5e-4, 1e-4, 48
CUT = lib.ms('2024-01-01')
on_wild = lambda day: RATIO.reindex(day).to_numpy() > 1
on_fade = lambda day: on_wild(day) & (FAST.reindex(day).to_numpy() >= .8)


def atr_of(b, n=14):
    """Wilder's, started from the plain mean, as in the app."""
    p = np.r_[b.c[0], b.c[:-1]]
    r = np.maximum(b.h, p) - np.minimum(b.l, p)
    out = np.full(b.n, np.nan)
    v = r[1:n + 1].mean(); out[n] = v
    for i in range(n + 1, b.n): v += (r[i] - v) / n; out[i] = v
    return out


def exits(raw, a, side, atr, wait=0):
    """From candle `a`: 2 ATR to win, 6 to lose, 48 hours; the stop first when both are touched. Gross, costs in sides (market, limit), last candle."""
    a += wait
    z = int(np.searchsorted(raw[:, 0], raw[a, 0] + HOURS * lib.HOUR))
    if z >= len(raw): return None
    price = raw[a, 1]
    goal, stop = price + side * 2 * atr, price - side * 6 * atr
    top, low = (raw[a:z, 2], raw[a:z, 3]) if side > 0 else (raw[a:z, 3], raw[a:z, 2])
    lost, won = side * (stop - low) >= 0, side * (top - goal * (1 + side * THROUGH)) >= 0
    L, W = lost.argmax() if lost.any() else 10**9, won.argmax() if won.any() else 10**9
    if L <= W and L < 10**9:
        out = min(raw[a + L, 1], stop) if side > 0 else max(raw[a + L, 1], stop)
        return side * (out / price - 1), (2.5, 0), a + L
    if W < L: return side * (goal / price - 1), (1, 1), a + W
    return side * (raw[z, 1] / price - 1), (2, 0), z


def fade(m, on, live, delay=0, chance=None):
    """Rows of every trade; with `chance` the same number of entries at random hours of the same days, same sides."""
    b, raw = m.bars('1h'), m.raw
    atr = atr_of(b)
    top, low = pd.Series(b.h).rolling(72).max().shift(1).to_numpy(), pd.Series(b.l).rolling(72).min().shift(1).to_numpy()
    side = np.where(b.c > top, -1, np.where(b.c < low, 1, 0))
    ok = on(b.day) & (b.end >= live[0]) & (b.end < live[1]) & (atr > 0) & (np.arange(b.n) < b.n - 1)
    hits = np.flatnonzero((side != 0) & ok)
    start = np.searchsorted(raw[:, 0], b.end)
    if chance is not None:
        rng, allowed = np.random.default_rng(chance), pd.Series(np.flatnonzero(ok)).groupby(b.day[ok]).apply(np.array)
        moved = sorted((int(rng.choice(allowed[b.day[i]])), side[i]) for i in hits)
        hits, sides = [i for i, _ in moved], [s for _, s in moved]
    else: sides = side[hits]
    rows, busy = [], -1
    for i, s in zip(hits, sides):
        a = start[i]
        if a < busy or a + delay >= len(raw): continue
        got = exits(raw, a, s, atr[i], delay)
        if got is None: continue
        gross, (market, limit), z = got
        rows.append((b.end[i], s, m.name, gross, market * m.cost + limit * MAKER, funding(m, b.end[i], raw[z, 0], s), (raw[z, 0] - b.end[i]) / lib.HOUR)); busy = z
    return pd.DataFrame(rows, columns=['t', 'side', 'coin', 'gross', 'cost', 'fin', 'hours'])


def funding(m, a, z, side):
    d = m.daily
    paid = np.r_[0., np.cumsum(d.long)]
    where = lambda t: np.interp(t, np.r_[d.t, d.end[-1]], paid)
    return side * (where(z) - where(a))


NONE = pd.DataFrame(columns=['t', 'side', 'coin', 'gross', 'cost', 'fin', 'hours'])


def panic(m, on, live, delay=0, chance=None):
    """Rule 1 of research 16. `delay` waits that many candles; `chance` moves every entry to a random candle of its day. The exits do not change."""
    o, entry, goal, stop = RULES['5m']['1']
    if not hasattr(m, 'seen'):
        m.live = [live]
        m.seen = events(m, '5m', None)
    b, i, f = m.seen
    keep = mask(f, o) & on(b.day[i])
    i, f = i[keep], f[keep].reset_index(drop=True)
    if not len(i): return NONE
    if chance is not None:
        rng = np.random.default_rng(chance)
        i = np.array([rng.integers(*np.searchsorted(b.day, [b.day[k], b.day[k] + 1])) for k in i])
        order = np.argsort(i, kind='stable')
        i, f = i[order], f.iloc[order].reset_index(drop=True)
    i = np.minimum(i + delay, b.n - 1)
    f = f.assign(t=b.end[i], coin=m.name)
    return one_at_a_time(f, *results(m, '5m', b, i, f, entry), EXITS.index((goal, stop)), np.ones(len(f), bool))


def fair(m, seed):
    """Each candle turned up or down at random, and shifted so that its two outcomes are worth exactly nothing on average."""
    raw = m.raw
    x = np.log(raw[:, 1:5] / np.r_[raw[0, 1], raw[:-1, 4]][:, None])
    x = np.where((np.random.default_rng(seed).random(len(raw)) < .5)[:, None], x, -x[:, [0, 2, 1, 3]])
    x = x - np.log(np.cosh(x[:, 3]))[:, None]
    base = np.r_[0., np.cumsum(x[:, 3])[:-1]]
    return Market(m.name, np.column_stack([raw[:, 0], 100 * np.exp(x + base[:, None]), raw[:, 5:]]), m.base, m.crypto, m.funding)


def t_of(v, t):
    e = (v - v.mean()).groupby(t // lib.DAY).sum()
    return v.mean() * len(v) / np.sqrt((e ** 2).sum())


def show(label, x):
    if len(x) < 5: return print(f'{label:30}{len(x):5} too few')
    if 'made-up' in label:
        for n, k in (('longs', x.side > 0), ('shorts', x.side < 0), ('all', x.side != 0)): print(f'{label} {n}: free {x.gross[k].mean():+.3%} t {t_of(x.gross[k], x.t[k]):.2f}')
    v = x.gross - x.cost - x.fin
    print(f'{label:30}{len(x):5} trades, won {(v > 0).mean():.0%}, net {v.mean():+.3%}, doubled costs {(v - x.cost).mean():+.3%}, free {x.gross.mean():+.3%}, t {t_of(v, x.t):5.2f}, win {v[v > 0].mean():+.2%} loss {v[v <= 0].mean():+.2%} worst {v.min():+.1%}, hours {x.hours.mean():.1f}')


if __name__ == '__main__':
    if WHAT[0] == 'known':
        for name, rule, on in (('A panic', panic, on_wild), ('B fade', fade, on_fade)):
            show(name, pd.concat([rule(major(c), on, (lib.ms('2020-01-01'), lib.ms('2026-12-20'))) for c in MAJORS], ignore_index=True))
    if WHAT[0] == 'random':
        for name, rule, on in (('A panic', panic, on_wild), ('B fade', fade, on_fade))[1 if 'fade' in WHAT else 0:]:
            show(name + ', made-up prices', pd.concat([rule(fair(major(c), 1000 * int(s) + k), on, (lib.ms('2020-01-01'), lib.ms('2026-12-20'))) for s in WHAT[1].split(',') for k, c in enumerate(MAJORS)], ignore_index=True))
    if WHAT[0] == 'scale':  # one t for every made-up history: they must spread like luck, about 1
        for s in range(int(WHAT[1]), int(WHAT[2])):
            x = pd.concat([fade(fair(major(c), 1000 * s + k), on_fade, (lib.ms('2020-01-01'), lib.ms('2026-12-20'))) for k, c in enumerate(MAJORS)], ignore_index=True)
            week = (x.gross - x.gross.mean()).groupby(x.t // (7 * lib.DAY)).sum()
            print(f'{s} {len(x)} {x.gross.mean():.5f} {t_of(x.gross, x.t):.2f} {x.gross.mean() * len(x) / np.sqrt((week ** 2).sum()):.2f}', flush=True)
    if WHAT[0] == 'part':     # one coin-year at a time; nothing about the results is printed
        jobs = [(c, int(y)) for y, v in json.loads((PLACE / 'unseen.json').read_text()).items() for c in v if (UNSEEN / f'{c}-{y}.npy').exists()][int(WHAT[1])::int(WHAT[2])]
        rows, luck = [], []
        for c, y in jobs:
            raw = np.load(UNSEEN / f'{c}-{y}.npy')
            live = (lib.ms(f'{y}-01-01'), lib.ms(f'{y + 1}-01-01'))
            if (raw[:, 0] >= live[0]).sum() < 5000: continue
            m = Market(c[:-4], raw, TF['5m'], True, lib.daily_funding(c))
            for name, rule, on in (('A', panic, on_wild), ('B', fade, on_fade)):
                off = lambda day: RATIO.reindex(day).to_numpy() <= 1
                for kind, x in (('real', rule(m, on, live)), ('later', rule(m, on, live, delay=1)), ('calm', rule(m, off, live))): rows.append(x.assign(rule=name, kind=kind, year=y))
                for k in range(100):
                    x = rule(m, on, live, chance=k)
                    luck.append((name, k, len(x), float((x.gross - x.cost - x.fin).sum()) if len(x) else 0.))
        pd.concat(rows, ignore_index=True).to_pickle(PLACE / f'part-{WHAT[1]}.pkl')
        pd.DataFrame(luck, columns=['rule', 'k', 'n', 'sum']).to_pickle(PLACE / f'luck-{WHAT[1]}.pkl')
        print(WHAT[1], len(jobs), 'coin-years done')
    if WHAT[0] == 'verdict':
        x = pd.concat([pd.read_pickle(f) for f in sorted(PLACE.glob('part-*.pkl'))], ignore_index=True)
        luck = pd.concat([pd.read_pickle(f) for f in sorted(PLACE.glob('luck-*.pkl'))])
        for c in ('t', 'gross', 'cost', 'fin', 'hours', 'side'): x[c] = x[c].astype(float)
        for name in 'AB':
            r = x[(x.rule == name) & (x.kind == 'real')].reset_index(drop=True)
            v = r.gross - r.cost - r.fin
            print(f'\n=== {name}'); show('all', r); show('2021-23', r[r.t < CUT]); show('2024-26', r[r.t >= CUT])
            show('five minutes later', x[(x.rule == name) & (x.kind == 'later')]); show('calm market', x[(x.rule == name) & (x.kind == 'calm')])
            show('longs', r[r.side > 0]); show('shorts', r[r.side < 0])
            week = (v - v.mean()).groupby(r.t // (7 * lib.DAY)).sum()
            per, day = v.groupby(r.coin + r.year.astype(str)).mean(), v.groupby(r.t // lib.DAY).sum()
            z = luck[luck.rule == name].groupby('k')[['n', 'sum']].sum()
            chance = z['sum'] / z.n
            print(f'by week t {v.mean() * len(v) / np.sqrt((week ** 2).sum()):.2f}; coin-years up {(per > 0).sum()} of {len(per)}, coins up {(v.groupby(r.coin).mean() > 0).sum()} of {r.coin.nunique()}; without the best day {(v.sum() - day.max()) / (len(v) - (r.t // lib.DAY == day.idxmax()).sum()):+.3%}, without the worst {(v.sum() - day.min()) / (len(v) - (r.t // lib.DAY == day.idxmin()).sum()):+.3%} ({pd.to_datetime(day.idxmin() * lib.DAY, unit="ms").date()}); at random {chance.mean():+.3%}, beats {(v.mean() > chance).mean():.0%}')
            print('by year', {int(y): (len(q), f'{q.mean():+.2%}') for y, q in v.groupby(r.year)})

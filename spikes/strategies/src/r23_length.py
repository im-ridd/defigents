"""Research 23, for the paper trial: how often the chosen version trades today and how long a verdict takes. python src/r23_length.py"""
from r23_stop import *

STOP = tuple(json.loads((OUT / 'stop.json').read_text()))
rng = np.random.default_rng(23)


def describe(name, coins, tail, share):
    x = trades(coins, tail, STOP, FROM, TO)
    v = x.gross - x.cost - x.fin
    when = pd.to_datetime(x.t, unit='ms')
    print(name, 'trades a quarter', v.groupby(when.dt.to_period('Q')).size().tolist())
    print('  net a quarter, % of the capital', (v.groupby(when.dt.to_period('Q')).sum() * share * 100).round(1).tolist())
    print('  hours in a trade', x.hours.describe()[['mean', '50%', 'max']].round(1).tolist(), 'sd', round(v.std() * 100, 2), '% worst', round(v.min() * 100, 1))
    weeks = (v * share).groupby((x.t // DAY + 3) // 7).sum()
    full = weeks.reindex(range(int((ms('2025-01-01') // DAY + 3) // 7), int((TO // DAY + 3) // 7)), fill_value=0.)
    for months in (3, 6, 9, 12, 18):
        n = round(months * 52 / 12)
        draw = lambda y: rng.choice(y.to_numpy(), (20000, n)).sum(1)
        real, none = draw(full), draw(full - full.mean())
        print(f'  {months:2} months, weeks of 2025-26: real edge gives {np.percentile(real, [5, 50, 95]).round(3).tolist()}, below zero {np.mean(real < 0):.0%}; without edge above zero {np.mean(none > 0):.0%}')


describe('BTC ETH SOL', MAJORS, '', 1 / 3)
describe('seven others', OTHERS, '-others', 1 / 7)
h = hopes(MAJORS, '', SPAN)
for i, c in enumerate(MAJORS):                       # the forecast itself, every fifteen minutes, right or wrong
    d = np.load(OUT / 'table' / f'{c}.npz'); t, y, sd = d['t'], d['y'][:, 1], d['sd']
    s = np.load(OUT / f'said-{SPAN}-all.npz'); m = s['who'] == i; f = s['trees'][m] * sd * np.sqrt(12)
    ok = np.isfinite(f) & np.isfinite(y) & (t >= ms('2025-01-01'))
    q = pd.DataFrame({'f': f[ok], 'y': y[ok], 'm': pd.to_datetime(t[ok], unit='ms').to_period('Q')})
    print(c, 'rank link of forecast and move a quarter', q.groupby('m')[['f', 'y']].apply(lambda g: round(g.f.rank().corr(g.y.rank()), 3)).tolist())
print('the same by half year, mean of the coins, with its error from whole weeks')
for name, coins, tail in (('three', MAJORS, ''), ('seven', OTHERS, '-others')):
    s = np.load(OUT / f'said-{SPAN}-all{tail}.npz'); parts = []
    for i, c in enumerate(coins):
        d = np.load(OUT / 'table' / f'{c}.npz'); t = d['t']; f = s['trees'][s['who'] == i]; z = d['y'][:, 1] / d['sd']
        ok = np.isfinite(f) & np.isfinite(z) & (t >= FROM) & (t < TO)
        q = pd.DataFrame({'t': t[ok], 'f': f[ok], 'z': z[ok]}); q['c'] = c
        q['half'] = pd.to_datetime(q.t, unit='ms').dt.year.astype(str) + np.where(pd.to_datetime(q.t, unit='ms').dt.month <= 6, 'a', 'b')
        for k in 'fz':
            r = q.groupby('half')[k].rank(pct=True) - .5; q[k] = r / r.std()
        parts.append(q)
    q = pd.concat(parts); q['p'] = q.f * q.z; q['w'] = (q.t // DAY + 3) // 7
    g = q.groupby(['half', 'w']).p.mean().groupby('half')
    print(name, {k: f'{a:+.3f} ± {b:.3f}' for k, a, b in zip(g.mean().index, g.mean(), g.std() / np.sqrt(g.size()))})

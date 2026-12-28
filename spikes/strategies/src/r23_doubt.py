"""Research 23: trying to break the chosen version. python src/r23_doubt.py majors | others"""
from r23_second import *


def later(x, coins, wait, slip=0.):
    """The same trades, in and out `wait` candles after the first possible one, at the worst price of that candle when slip is 1."""
    out = []
    for c in coins:
        o, h, l, _ = np.load(OUT / 'table' / f'{c}-bars.npy').T
        d = np.load(OUT / 'table' / f'{c}.npz'); at = dict(zip(d['t'], d['row']))
        q = x[x.coin == c].copy()
        a = q.t.map(at).to_numpy() + 1 + wait; z = np.minimum(a + np.round(q.hours * 12).astype(int), len(o) - 1)
        s = q.side.to_numpy()
        p = lambda i, way: o[i] + slip * (np.where(way > 0, h[i], l[i]) - o[i])
        q['gross'] = s * (p(z, -s) / p(a, s) - 1); out.append(q)
    return pd.concat(out)


def one(name, x, times=1.):
    v = x.gross - times * x.cost - x.fin
    print(f'{name:44}{len(x):5} won {(v > 0).mean():.0%} net {v.mean() * 1e4:+6.1f} bp t {weekly(v, x.t):+.2f}')


if __name__ == '__main__':
    coins, tail = (MAJORS, '') if sys.argv[1] == 'majors' else (OTHERS, '-others')
    s, k, e = json.loads((OUT / 'chosen.json').read_text())
    x = run(coins, tail, s, k, e, ms('2022-01-01'), ms('2026-12-01'))
    one('as chosen', x)
    for w in (1, 2, 3): one(f'{5 * w} minutes later, in and out', later(x, coins, w))
    one('at the worst price of the 5 minutes, both ways', later(x, coins, 0, 1.)); one('a third of the way to the worst price', later(x, coins, 0, 1 / 3))
    for m in (1.5, 2, 3): one(f'costs times {m}', x, m)
    day = x.t // DAY; net = x.gross - x.cost - x.fin
    big = net.groupby(day).sum().sort_values(ascending=False)
    for n in (5, 20): one(f'without the {n} best days', x[~day.isin(big.index[:n])])
    q = pd.DataFrame(dict(h=pd.cut(x.hope / (2 * x.cost / 2), [0, 2, 3, 5, 99]), net=net * 1e4)); print(q.groupby('h', observed=True).net.agg(['size', 'mean']).round(1).T.to_string())
    for n, m in (('longs', x.side > 0), ('shorts', x.side < 0)): one(n, x[m])
    turn = {(c, t): -s_ for c, t, s_ in zip(x.coin, x.t, x.side)}
    daily = (net / len(coins)).groupby(day).sum().reindex(range(int(ms('2022-01-01') // DAY), int(ms('2026-12-01') // DAY))).fillna(0)
    cum = daily.cumsum(); yrs = len(daily) / 365
    print(f'one third (or one seventh) of the capital a trade, no leverage: {cum.iloc[-1] / yrs:+.1%} a year, worst fall {(cum.cummax() - cum).max():.1%}, Sharpe {daily.mean() / daily.std() * 365 ** .5:.2f}, days with a trade {(daily != 0).mean():.0%}, time in the market {x.hours.sum() / len(coins) / 24 / len(daily):.1%}')
    print('worst days', (daily.nsmallest(5) * 100).round(1).to_dict())

"""Research 16, after the third round: the worst days, and what leverage does to rule 1. Descriptive only. python src/r16_explain.py"""
from r16_confirm import *


def leverage(label, x):
    v = net(x).to_numpy()
    lost = {k: int((v * k <= -.9).sum()) for k in (1, 3, 5, 10, 20)}
    print(f'{label}: {len(v)} trades, worst {100 * v.min():.1f}%; trades that lose 90% or more of the margin, by leverage: {lost}')
    print('   10 trades of 1,000 at 1x: wins', round(1000 * v[v > 0].mean(), 1), 'losses', round(1000 * v[v <= 0].mean(), 1), 'share won', round(100 * (v > 0).mean(), 1), 'total of all', round(1000 * v.sum()))


for name in '12345':
    x = pd.read_pickle(OUT / 'r16' / f'confirm-{name}.pkl')
    d = net(x).groupby(pd.to_datetime(x.t, unit='ms').dt.date).agg(['sum', 'size']).sort_values('sum')
    print('rule', name, [(str(k), round(100 * float(r['sum']), 1), int(r['size'])) for k, r in d.head(4).iterrows()], 'without the worst day', round(1e4 * (net(x).sum() - d['sum'].iloc[0]) / (len(x) - d['size'].iloc[0]), 1))
    if name == '1': leverage('rule 1, other coins', x)
f, got = load('5m')
o, entry, goal, stop = RULES['5m']['1']
x = one_at_a_time(f, *got[entry], EXITS.index((goal, stop)), mask(f, o))
x.to_pickle(OUT / 'r16' / 'rule1-majors.pkl')
leverage('rule 1, BTC ETH SOL 2020-26', x); leverage('rule 1, BTC ETH SOL 2024-26', x[x.t >= CUT])
print({int(k): (len(y), round(1e4 * float(net(y).mean()), 1)) for k, y in x.groupby(pd.to_datetime(x.t, unit='ms').dt.year)})
new = x[x.t >= CUT]; print(net(new).sort_values().head(3).round(4).tolist(), pd.to_datetime(new.t[net(new).sort_values().index[:3]], unit='ms').astype(str).tolist())

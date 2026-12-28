"""Research 20, after the verdict: the fade on BTC, ETH and SOL in money, alone and beside the calm Breakout. It describes known prices, it proves nothing. python src/r20_after.py"""
import sys
sys.argv = ['x', 'none']
from r20_open import *

A, Z = lib.dayno('2020-01-01'), lib.dayno('2026-12-20')
days = range(A, Z)
rows = []
for c in MAJORS:
    m = major(c); b = m.bars('1h'); atr = pd.Series(atr_of(b), index=b.end)
    x = fade(m, on_fade, (lib.ms('2020-01-01'), lib.ms('2026-12-20')))
    price = pd.Series(b.c, index=b.end)
    risk = 6 * atr.reindex(x.t.astype('int64')).to_numpy() / price.reindex(x.t.astype('int64')).to_numpy()
    rows.append(x.assign(k=np.minimum(3, .01 / risk)))                        # 1% of the capital at the stop
x = pd.concat(rows, ignore_index=True)
x['net'] = x.gross - x.cost - x.fin
x['year'] = pd.to_datetime(x.t, unit='ms').dt.year
show('all', x); show('longs', x[x.side > 0]); show('shorts', x[x.side < 0])
for name, q in (('longs 24-26', x[(x.side > 0) & (x.year >= 2024)]), ('shorts 24-26', x[(x.side < 0) & (x.year >= 2024)])): show(name, q)
print('per coin', {c: (len(q), f'{q.net.mean():+.2%}') for c, q in x.groupby('coin')}, 'size of a position', f'{x.k.median():.0%} of the capital')
print('year: trades, percent of the value, percent of the capital', {int(y): (len(q), f'{q.net.mean():+.2%}', f'{(q.net * q.k).sum() / 3:+.1%}') for y, q in x.groupby('year')})
book = lambda t, v: pd.Series(v).groupby(np.asarray(t) // lib.DAY).sum().reindex(days).fillna(0.) / 3
one = book(x.t + x.hours * lib.HOUR, x.net.to_numpy() * x.k.to_numpy())
ts = [(t['close'], t['net'] / 1000, int(t['open'] // lib.DAY)) for c in MAJORS for t in json.loads((lib.OUT / 'r17' / f'trades-breakout-{c}-1.json').read_text())['trades']]
calm = RATIO.reindex([d for *_, d in ts]).to_numpy() <= 1
two = book([t for t, *_ in np.array(ts)[calm]], [n for _, n, _ in np.array(ts)[calm]])
fall = lambda s: float((s.cumsum().cummax() - s.cumsum()).max())
for name, s in (('fade when agitated', one), ('Breakout when calm', two), ('both, half each', (one + two) / 2), ('both, on the same capital', one + two)):
    new = s[s.index >= lib.dayno('2024-01-01')]
    print(f'{name:28} a year {s.sum() / len(s) * 365:+.1%}, worst fall {fall(s):.1%} | 2024-26 a year {new.sum() / len(new) * 365:+.1%}, worst fall {fall(new):.1%}')
print('since November 2026', x[x.t >= lib.ms('2026-11-01')][['coin', 'side', 'net', 'hours']].assign(when=pd.to_datetime(x.t, unit='ms')).round(4).to_string())

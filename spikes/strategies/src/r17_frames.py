"""Research 17, asked by the user after the results: the 55/20 break on every timeframe, in calm and agitated markets (BTC, ETH, SOL, 2020-2026),
and how long the trades of the two bots last. python src/r17_frames.py"""
import pickle
from r17_doubt import *
from r15_lib import R15, MAJORS

c = calm()
res = [pickle.load(open(R15 / 'results' / f'majors-{m}.pkl', 'rb')) for m in MAJORS]
print('break 55/20, a year on the capital, net (t) | without costs')
for tf in ('5m', '15m', '30m', '1h', '4h', '1d'):
    k = 'B1', f'{tf} break 55/20'
    row = []
    for costs in (1, 0):
        s = pd.concat([pd.Series(r[k].net(costs), index=r[k].day) for r in res], axis=1).mean(axis=1); q = c.reindex(s.index)
        row += [f'{name} {x.mean() * 36500:7.1f}% (t {x.mean() / x.std() * np.sqrt(len(x)):5.2f})' for name, x in (('calm', s[q == 1]), ('agitated', s[q == 0]))]
    print(f'{tf:4s}', ' '.join(row[:2]), '|', ' '.join(row[2:]), '| trades', sum(r[k].trades for r in res))
for n in ('breakout', 'support-resistance'):
    t = trades(n, MAJORS); h = (t.close - t.open) / 3.6e6; on = t.day.map(c) == 1; months = (t.day.max() - t.day.min()) / 30.4
    print(n, f'hours open: median {h.median():.0f}, winners {h[t.r > 0].median():.0f}, losers {h[t.r <= 0].median():.0f}; trades a month on the three: {len(t) / months:.0f}, calm only {on.sum() / months:.0f}')

"""Research 17: the four year cycle, and what the filter would change for the bots of the app. python src/r17_end.py"""
import json
from r17_lib import *
from r17_doubt import calm, trades, DAYMS
from r17_known import from_file, sharpe, fall

all_ = {l.name: l for l in lines()}
b, u = all_['BTC'], all_['USA']
print('BTC, calendar years: price; hold and trend longs of the test (net)')
for y in range(2011, 2027):
    q = b.year == y; g = lambda x: np.prod(1 + x[q]) - 1
    print(f'  {y} year {(y - 1) % 4 + 1}: price {g(b.r):8.0%}, trend longs {g(b.net[:, 2]):6.0%}, trend {g(b.net[:, 1]):6.0%}')
s = lambda x: x.mean() / x.std() * np.sqrt(365)
use = (b.year >= 2011)
out2 = np.where((b.year - 1) % 4 == 1, 0, 1)
r = np.array([b.account(b.held[:, 0] * out2), b.net[:, 0], b.net[:, 2], b.account(b.held[:, 2] * out2)])
print('Sharpe since 2011: hold out of year 2 %.2f, hold %.2f, trend longs %.2f, trend longs out of year 2 %.2f' % tuple(s(x[use]) for x in r))
q = b.year >= 2018
print('Sharpe since 2018: hold out of year 2 %.2f, hold %.2f, trend longs %.2f, trend longs out of year 2 %.2f' % tuple(s(x[q]) for x in r))
rules = sorted(((s(b.account(b.held[:, 0] * ((b.year % k) != o))[use]), k, o) for k in range(2, 7) for o in range(k)), reverse=True)
print('hold, out one year every k: best', [(f'{a:.2f}', f'every {k}') for a, k, o in rules[:6]], 'of', len(rules))
print('USA by year of the presidential cycle, since 1926 and since 2000, mean a year above the interest')
for a in (1926, 2000):
    print('  since', a, ' '.join(f'year {k + 1}: {np.mean([np.prod(1 + u.r[u.year == y]) - 1 for y in range(a, 2026) if (y - 1) % 4 == k]):.1%}' for k in range(4)))
by = {k: [np.prod(1 + u.r[u.year == y]) - 1 for y in range(1927, 2026) if (y - 1) % 4 == k] for k in range(4)}
rest = np.concatenate([by[0], by[1], by[3]]); z = (np.mean(by[2]) - rest.mean()) / np.sqrt(np.var(by[2], ddof=1) / len(by[2]) + rest.var(ddof=1) / len(rest)); print(f'  third year against the others t {z:.2f}')

print('\nthe bots of the app, entering only when BTC is calm (the open trades keep their own exit), 1% of risk, no compounding, 2020-04 to 2026-12')
days = np.arange(dayno('2020-04-01'), dayno('2026-12-23')); c = calm()


def account(name, coins, only, fees=1):
    t = trades(name, coins, fees)
    if only: t = t[t.day.map(c) == 1]
    close = (t.close // DAYMS).astype(int)
    return t.r.groupby(close.to_numpy()).sum().reindex(days).fillna(0).to_numpy() / 100 / len(coins)


def tell(name, x):
    e = 1 + np.cumsum(x); dd = (np.maximum.accumulate(np.maximum(e, 1)) - e).max()
    print(f'  {name:38s} {x.sum() / len(x) * 365:6.1%} a year, worst fall {dd:5.1%} of the capital, Sharpe {sharpe(x):5.2f}, since 2024 {x[days >= dayno("2024-01-01")].mean() * 365:6.1%}')


three = ['BTC', 'ETH', 'SOL']
for name in ('breakout', 'support-resistance'):
    for only in (False, True): tell(name + (' only calm' if only else ' always'), account(name, three, only))
for only in (False, True): tell('breakout, costs doubled' + (' only calm' if only else ' always'), account('breakout', three, only, 2))
for co in three:
    for only in (False, True): tell(f'breakout {co}' + (' only calm' if only else ' always'), account('breakout', [co], only))
v = pd.Series(np.log(np.cumprod(1 + b.r))).diff().rolling(30).std(); m = v.rolling(1095, min_periods=365).median()
last = c.dropna(); run = 1
while last.iloc[-run - 1] == last.iloc[-1]: run += 1
print(f'\ntoday ({np.datetime64(int(b.day[-1]), "D")}): oscillation {v.iloc[-1] * np.sqrt(365):.0%} a year, usual {m.iloc[-1] * np.sqrt(365):.0%}: {"calm" if last.iloc[-1] else "agitated"} for {run} days; F1 {MAPS["F1 direction"][phases(b.day, np.cumprod(1 + b.r), 365)["F1 direction"][-1]]}')

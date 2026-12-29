"""Research 25, after the confirmation: the range break entered four hours late, with double costs, and how many a month. python src/r25_late.py"""
import sys
sys.argv = ['x', 'none']
from r25_confirm import *

first = lambda: [(c, F.bars(c, 4), F.COST.get(c, 17e-4)) for c in TEN]
other = lambda: [(p.stem.split('USDT')[0], four_hours(p), 17e-4) for p in sorted((R15 / 'study').glob('*USDT-15m.npy')) if p.stem.split('USDT')[0] not in TEN]
data = [('ten', first()), ('others', other())]
real = F.outcome
for name, late, times in (('as it is', 0, 1), ('four hours late', 1, 1), ('costs doubled', 0, 2)):
    F.outcome = lambda o, h, l, c, i, u, k=late: real(o, h, l, c, i + k, u)
    for group, coins in data:
        x = pd.DataFrame([r for c, d, cost in coins for r in signals(d, c, cost * times)], columns=cols)
        tell(f'{group}, {name}', x)
        if name == 'as it is':
            y = x[(x.figure == 'range break') & (x.t >= '2024-01-01')]
            print('   a month since 2024', round(len(y) / y.t.dt.to_period('M').nunique(), 1), 'median days held', round(float(y.held.median()) / 6, 1), 'usual stop', f'{(2 * y.atr).median():.1%}', 'losses in a row at most', int(max((g.sum() for _, g in (y.sort_values('t').gross < 0).groupby((y.sort_values('t').gross >= 0).cumsum())))))

"""Research 15, after the final test: the verdicts counted only where there were enough coins alive."""
import sys; sys.argv = ['x']
from r15_verdict import *
from r15_final import panel
x = singles()
m = pd.concat([pd.Series(1, index=v['A4', 'all'].day) for v in x.values()], axis=1).sum(axis=1).sort_index()
print('coins alive, median by year', m.groupby(pd.to_datetime(m.index.to_numpy() * DAY, unit='ms').year).median().astype(int).to_dict())
for k in ('B1', 'A4', 'A2', 'hold'):
    for part in ('all', 'longs'):
        if (k, part) not in next(iter(x.values())): continue
        s = series([v[k, part] for v in x.values()]); s = s[m.reindex(s.index).fillna(0) >= 10]
        print(k, part, 'days with 10 coins', len(s), pd.to_datetime(s.index[-1] * DAY, unit='ms').date(), {a: round(float(b), 3) for a, b in figures(s).items()})
p = panel(); n = ((p.money >= 1e6) & p.here & (np.vstack([np.zeros((1, len(p.names))), p.age[:-1]]) >= 60)).sum(1); mon = (p.days + 3) % 7 == 0
y = pd.to_datetime(p.days * DAY, unit='ms').year
print('Mondays with 15 coins', {int(a): f'{int((n[mon & (y == a)] >= 15).sum())}/{int((mon & (y == a)).sum())}' for a in sorted(set(y))})
last = p.days[mon & (n >= 15)]; print('last', pd.to_datetime(last[-1] * DAY, unit='ms').date(), 'first', pd.to_datetime(last[0] * DAY, unit='ms').date())
q = {k: trim(r) for k, r in load('panel').items()}
ok = pd.Series(n >= 15, index=p.days)
weekok = ok.where(pd.Series(mon, index=p.days)).ffill().fillna(False).astype(bool)
for k in ('B10', 'A5', 'hold', 'A4 basket'):
    s = series([q[k, 'all']]); s = s[weekok.reindex(s.index).fillna(False).to_numpy()]
    print(k, 'only weeks set again', len(s) // 7, {a: round(float(b), 3) for a, b in figures(s).items()})

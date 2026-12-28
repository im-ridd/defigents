"""Research 17, decided AFTER block 2: do breakouts and trends really do better when the market is calm? The same split on histories that the
strategies of the app never saw: indices from 1926, Bitcoin before 2020. python src/r17_calm.py"""
from r17_lib import *


def split(ls, k, a=-10**9, z=10**9, m='F2 agitation'):
    out = []
    for q in (0, 1):
        x = np.concatenate([l.net[(l.phase[m] == q) & (l.day >= a) & (l.day < z), k] for l in ls])
        out.append(x.mean() / x.std() * np.sqrt(365 if ls[0].crypto else 252))
    return out


all_ = lines()
usa, btc, rest = [l for l in all_ if l.name == 'USA'], [l for l in all_ if l.name == 'BTC'], [l for l in all_ if l.name not in ('USA', 'BTC')]
d = dayno
sets = [('BTC 2011-2019', btc, d('2011-01-01'), d('2020-01-01')), ('BTC 2020-2026', btc, d('2020-01-01'), 10**9), ('USA 1926-1974', usa, -10**9, d('1975-01-01')),
        ('USA 1975-1999', usa, d('1975-01-01'), d('2000-01-01')), ('USA 2000-2026', usa, d('2000-01-01'), 10**9), ('12 others to 1999', rest, -10**9, d('2000-01-01')), ('12 others 2000-2026', rest, d('2000-01-01'), 10**9)]
print(f"{'Sharpe calm / agitated':24s}" + ''.join(f'{c:>16s}' for c in CHOICES[:-1]))
for name, ls, a, z in sets: print(f'{name:24s}' + ''.join(f'{x:8.2f}/{y:5.2f}  ' for x, y in (split(ls, k, a, z) for k in range(6))))
better = lambda k: sum(split([l], k)[0] > split([l], k)[1] for l in rest)
print('others where calm is better, of 12:', {c: better(k) for k, c in enumerate(CHOICES[:-1])})

print('\nis the gap (calm minus agitated) more than luck? the same dates moved at random, 300 times')
rng = np.random.default_rng(5)
moves = rng.uniform(.03, .97, 300)
for name, ls in (('USA', usa), ('12 others', rest), ('BTC 2011-2019', btc)):
    for k in (1, 3):
        use = [(l.phase['F2 agitation'], l.net[:, k], (l.day < d('2020-01-01')) if name.startswith('BTC') else np.ones(len(l.day), bool)) for l in ls]

        def gap(shift):
            s = []
            for q in (0, 1):
                x = np.concatenate([r[ok][np.roll(p[ok], int(shift * ok.sum())) == q] for p, r, ok in use]); s.append(x.mean() / x.std() * np.sqrt(252))
            return s[0] - s[1]
        fake = np.array([gap(m) for m in moves])
        print(f'{name:14s} {CHOICES[k]:12s} gap {gap(0):5.2f}, beats {np.mean(gap(0) > fake):.1%}')

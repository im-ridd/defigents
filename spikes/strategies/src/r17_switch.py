"""Research 17, block 3, long histories: the choice of the year for each phase, from the past only.
python src/r17_switch.py stocks|btc|btc-from-stocks [fakes] -> tables, and the share of fake calendars beaten"""
import sys
from r17_lib import *

what, fakes = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 0
BTC = what.startswith('btc')
FIRST = 4 if BTC else 10                                      # years of history before a market is traded


def prepare(late=0): return lines(['BTC'], late) if BTC else [l for l in lines(None, late) if l.name != 'BTC']


market, slow = prepare(), prepare(1)
teachers = [l for l in lines() if l.name != 'BTC'] if what == 'btc-from-stocks' else market
years = np.arange(min(l.year[0] for l in market + teachers), 2027)


def learn(phase_of, n):
    parts = [sums(l, phase_of(l), n, years) for l in teachers]
    count, one, two = (sum(p[i] for p in parts) for i in range(3))
    alone = best(count.sum(1), one.sum(1), two.sum(1))[0]
    return best(count, one, two)[0], np.where(alone < 0, len(CHOICES) - 1, alone)


def live(l): return l.day >= max(l.day[0] + FIRST * 365.25, dayno('2015-01-01') if BTC else -10**9)


def account(positions, costs=1, of=None):
    """The mean of the markets that are traded on each day."""
    cols = [pd.Series(l.account(p, costs), index=l.day)[live(l)] for l, p in zip(of or market, positions)]
    s = (pd.concat(cols, axis=1).mean(axis=1) if len(cols) > 1 else cols[0]).sort_index()
    return s.reindex(range(int(s.index[0]), int(s.index[-1]) + 1)).fillna(0.)


def switched(phase_of, table, always, of=None):
    out = []
    for l in of or market:
        pick = switch(l, phase_of(l), table, always, years)
        out.append(l.held[np.arange(len(pick)), pick])
    return out


def shifted(m, k):
    """The same phases on other dates: every market moves by the same part of its history."""
    return lambda l: np.roll(l.phase[m], int(k * len(l.day)))


def show(name, make):
    s, d, slowly = account(make(market)), account(make(market), 2), account(make(slow), 1, slow)
    half = (s.index[0] + s.index[-1]) // 2
    cut = lambda a, b: figures(s[(s.index >= a) & (s.index < b)])['annual']
    f, t = figures(s), figures(at_ten(s))
    print(f"{name:26s} Sharpe {f['sharpe']:5.2f} twice {figures(d)['sharpe']:5.2f} late {figures(slowly)['sharpe']:5.2f} | at 10%: a year {t['annual']:6.1%} fall {t['dd']:5.1%} | halves {cut(-10**9, half):6.1%} {cut(half, 10**9):6.1%}"
          f" since 2000 {figures(s[s.index >= dayno('2000-01-01')])['sharpe']:5.2f}")
    return f['sharpe']


if __name__ == '__main__':
    none = lambda l: np.zeros(len(l.day), int)
    _, always = learn(none, 1)
    first = account([l.held[:, 0] for l in market])
    print(what, 'from', np.datetime64(int(first.index[0]), 'D'), 'to', np.datetime64(int(first.index[-1]), 'D'))
    for k, c in enumerate(CHOICES[:-1]): show(c, lambda of, k=k: [l.held[:, k] for l in of])
    show('ALL TOGETHER', lambda of: [l.held[:, :-1].mean(1) for l in of])
    show('ALWAYS THE BEST SO FAR', lambda of: switched(none, always[:, None], always, of))
    rng = np.random.default_rng(17)
    for m, labels in MAPS.items():
        table, _ = learn(lambda l: l.phase[m], len(labels))
        real = show('SWITCH ' + m, lambda of: switched(lambda l: l.phase[m], table, always, of))
        marks = [y for y in range(max(years[0] + FIRST, 2015 if BTC else 1936), 2027) if y in (1936, 1960, 1980, 2000, 2015, 2020, 2026)]
        print('      ', ' || '.join(f'{y}: ' + ', '.join(f'{l}={CHOICES[table[y - years[0], k]]}' for k, l in enumerate(labels)) for y in marks[-3:]))
        if fakes:
            got = []
            for k in rng.uniform(.03, .97, fakes):
                f = shifted(m, k)
                got.append(figures(account(switched(f, learn(f, len(labels))[0], always)))['sharpe'])
            print(f'       fake calendars beaten {np.mean(real > np.array(got)):.1%} of {fakes}; their Sharpe: median {np.median(got):.2f}, best 1% {np.quantile(got, .99):.2f}', flush=True)

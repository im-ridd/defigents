"""Research 22, first verdict: how the answers saved in r22_answers.txt went. python src/r22_score.py"""
import json
from pathlib import Path
import numpy as np
from r22_sheets import OUT, atr, questions

LIMIT, PAST, HOLD = 1.5e-4, 2e-4, 48 * 60
PLANS = {'M': (5, 2), 'B': (2, 4)}


def answers():
    """One answer a chart, in the order they were shown."""
    lines = (Path(__file__).parent / 'r22_answers.txt').read_text().split('\n')
    return [a for l in lines if l and l[0] != '#' for a in l.split()[1:]]


def follow(bars, plan, cost, twice=1):
    """The result in units of what was at risk, as packages/eye-test/src/trade.ts: market entry, the stop first, 48 hours."""
    side, (goal, stop) = (1 if plan[0] == 'L' else -1), PLANS[plan[1]]
    h1, f = np.array(bars['past']['1h'], float), np.array(bars['future'], float)
    price, a = h1[-1, 4], atr(h1)[-1]
    f = f[f[:, 0] < f[0, 0] + HOLD]
    g, s, entry = price + side * goal * a, price - side * stop * a, f[0, 1]
    worst, best = (f[:, 3], f[:, 2]) if side > 0 else (f[:, 2], f[:, 3])
    lost, won = (worst - s) * side <= 0, (best - g * (1 + side * PAST)) * side >= 0
    L, W = (int(x.argmax()) if x.any() else len(f) for x in (lost, won))
    if L < len(f) and L <= W: out, fee = (f[L, 1] if (f[L, 1] - s) * side < 0 else s), 2 * cost
    elif W < len(f): out, fee = g, cost + LIMIT
    else: out, fee = f[-1, 4], 2 * cost
    return (side * (out / entry - 1) - twice * fee) / (abs(price - s) / price)


def line(name, v):
    v = np.asarray(v)
    if len(v) < 2: return f'{name:34s} {len(v):4d}'
    return f'{name:34s} {len(v):4d} won {(v > 0).mean():4.0%} mean {v.mean():+.3f} t {v.mean() / v.std(ddof=1) * np.sqrt(len(v)):+.2f}'


if __name__ == '__main__':
    qs, seq, said = questions(), json.loads((OUT / 'order.json').read_text()), answers()
    first, again = {}, {}
    for i, a in zip(seq, said): (again if i in first else first)[i] = a
    assert len(first) == 200 and len(again) == 24
    same = [first[i] == again[i] for i in again]
    print(f'repeats: same answer {sum(same)} of 24, opposite sides', sum({first[i][0], again[i][0]} == {'L', 'S'} for i in again), [(first[i], again[i]) for i in again if first[i] != again[i]])
    traded = [i for i in first if first[i] != 'P']
    go = lambda i, plan, k=1: follow(qs[i][5], plan, qs[i][4], k)
    net, double = (np.array([go(i, first[i], k) for i in traded]) for k in (1, 2))
    table = np.array([[go(i, p) for i in range(200)] for p in ('LM', 'LB', 'SM', 'SB')])
    kind = np.array([['LM', 'LB', 'SM', 'SB'].index(first[i]) for i in traded])
    rng = np.random.default_rng(22)
    luck = np.array([table[kind, rng.permutation(200)[:len(traded)]].mean() for _ in range(5000)])
    print(line('all', net)); print(line('double costs', double)); print(line('without the best 3', np.sort(net)[:-3]))
    print(f'better than {(luck < net.mean()).mean():.1%} of the same trades on random questions (their mean {luck.mean():+.3f})')
    deck = np.array([qs[i][0] for i in traded])
    for k, p in enumerate(('LM', 'LB', 'SM', 'SB')): print(line(p, net[kind == k]))
    for d in ('bounces-1', 'breakouts-1'): print(line(d, net[deck == d]))
    year = np.array([int(1970 + qs[i][3] / 31_556_952_000) for i in traded])
    for y in np.unique(year): print(line(str(y), net[year == y]))
    print('not chosen, for comparison')
    way = [1 if (h := np.array(qs[i][5]['past']['1h'], float))[-1, 4] > h[-5, 4] else -1 for i in range(200)]
    for n, side, p in (('with the last 4 hours, move', 1, 'M'), ('with the last 4 hours, bounce', 1, 'B'), ('against, move', -1, 'M'), ('against, bounce', -1, 'B')):
        v = np.array([go(i, ('L' if way[i] * side > 0 else 'S') + p) for i in range(200)]); print(line(n, v), '| on my passes', f'{v[[i for i in first if first[i] == "P"]].mean():+.3f}')

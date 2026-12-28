"""Research 23, check 1: a stop for the chosen version. python src/r23_stop.py choose | prove"""
from r23_second import *

SPAN, TIMES = '1h', 1.5
STOPS = [('swings', 4), ('swings', 6), ('swings', 8), ('swings', 12), ('fixed', .05), ('fixed', .10)]
SLIP = 1e-3
FROM, HALF, TO = ms('2022-01-01'), ms('2025-01-01'), ms('2026-12-01')


def bot_stop(coin, t, hope, stop, funding, market):
    """As r23_second.bot with 'turn'; after a stop nothing opens until the forecast has changed its sign."""
    o, h, l, _ = np.load(OUT / 'table' / f'{coin}-bars.npy').T
    d = np.load(OUT / 'table' / f'{coin}.npz'); row, sd = d['row'], d['sd']
    turn = {s: np.flatnonzero(hope * s <= 0) for s in (1, -1)}
    rows, busy = [], -1
    for i in np.flatnonzero(np.abs(hope) > TIMES * 2 * market):
        a = row[i] + 1
        if a <= busy: continue
        s = 1 if hope[i] > 0 else -1
        k = np.searchsorted(turn[s], i + 1)
        z = min(row[turn[s][k]] + 1 if k < len(turn[s]) else len(o) - 1, a + 8640, len(o) - 1)
        out, end, hit = o[z], z, False
        if stop:
            far = stop[1] * (sd[i] * np.sqrt(12) if stop[0] == 'swings' else 1)
            level = o[a] * (1 - s * far)
            lost = (l[a:z] <= level) if s > 0 else (h[a:z] >= level)
            if lost.any():
                j = a + int(lost.argmax()); hit, end = True, j
                out = (min(o[j], level) if s > 0 else max(o[j], level)) * (1 - s * SLIP)
        rows.append((t[i], coin, s, s * (out / o[a] - 1), 2 * market, s * funding.get(int(t[i] // DAY), 0.) * (end - a) / 288, abs(hope[i]), (end - a) / 12, hit)); busy = z
    return pd.DataFrame(rows, columns=['t', 'coin', 'side', 'gross', 'cost', 'fin', 'hope', 'hours', 'hit'])


def trades(coins, tail, stop, since, until):
    h = hopes(coins, tail, SPAN); out = []
    for c in coins:
        t, v = h[c]; m = (t >= since) & (t < until)
        out.append(bot_stop(c, t, np.where(m, v[SPAN], 0), stop, paid(c), MARKET.get(c, 8.5e-4)))
    return pd.concat(out, ignore_index=True)


def fall(x, n):
    net = ((x.gross - x.cost - x.fin) / n).groupby(x.t // DAY).sum().cumsum()
    return float((net.cummax().clip(lower=0) - net).max())


def tell(name, x, n):
    v = x.gross - x.cost - x.fin
    print(f'{name:22}{len(x):5} won {(v > 0).mean():.0%} stopped {x.hit.mean():4.1%} net {v.mean() * 1e4:+5.1f} bp, costs x1.5 {(v - .5 * x.cost).mean() * 1e4:+5.1f}, t {weekly(v, x.t):+.2f}, total {v.sum() / n:+.1%}, worst fall {fall(x, n):.1%}, worst trade {v.min():.1%}')
    return v.sum() / n, fall(x, n)


if __name__ == '__main__':
    pick = OUT / 'stop.json'
    if sys.argv[1] == 'choose':
        base = tell('none', trades(MAJORS, '', None, FROM, HALF), 3)[0]; best = (9, None)
        for s in STOPS:
            total, worst = tell(f'{s[0]} {s[1]}', trades(MAJORS, '', s, FROM, HALF), 3)
            if total >= .8 * base and worst < best[0]: best = (worst, s)
        print('chosen', best); pick.write_text(json.dumps(best[1]))
    if sys.argv[1] == 'prove':
        s = json.loads(pick.read_text()); print(s)
        for q in (None, s):
            tell(f'majors 25-26 {q}', trades(MAJORS, '', q, HALF, TO), 3); tell(f'seven others {q}', trades(OTHERS, '-others', q, FROM, TO), 7); tell(f'majors all {q}', trades(MAJORS, '', q, FROM, TO), 3)

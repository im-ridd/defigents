"""Research 23, second round: the same forecasts used less often. choose: 32 versions on BTC, ETH and SOL in 2022-2024; prove: the chosen one where it chose nothing.
python src/r23_second.py choose | prove"""
import json, sys
import numpy as np
import pandas as pd
from r23_model import DAY, MAJORS, MARKET, OUT, SPANS, judge, paid, weekly

OTHERS = ['XRP', 'BNB', 'DOGE', 'ADA', 'AVAX', 'LINK', 'LTC']
ms = lambda d: int(pd.Timestamp(d).value // 1_000_000)
USES, TIMES, EXITS = ['1h', '4h', '24h', 'mean'], [1, 1.5, 2, 3], ['time', 'turn']


def hopes(coins, tail, only=None):
    """Expected move of every use, a row a decision, coin by coin."""
    if only: d = np.load(OUT / f'said-{only}-all{tail}.npz'); h = d['trees'] * d['sd'] * np.sqrt(SPANS[only][1]); return {c: (d['t'][d['who'] == i], {only: np.nan_to_num(h[d['who'] == i])}) for i, c in enumerate(coins)}
    d = {s: np.load(OUT / f'said-{s}-all{tail}.npz') for s in SPANS}
    t, who = d['1h']['t'], d['1h']['who']
    h = {s: d[s]['trees'] * d[s]['sd'] * np.sqrt(n) for s, (_, n) in SPANS.items()}
    h['mean'] = np.mean([h[s] / n for s, (_, n) in SPANS.items()], 0) * 48             # a speed, told as a move of four hours
    return {c: (t[who == i], {s: np.nan_to_num(v[who == i]) for s, v in h.items()}) for i, c in enumerate(coins)}


def bot(coin, t, hope, span, times, exit_, funding, market):
    """At market, one position at a time; with 'turn' it stays while the forecast keeps its sign, thirty days at most."""
    bars = np.load(OUT / 'table' / f'{coin}-bars.npy', mmap_mode='r')
    row = np.load(OUT / 'table' / f'{coin}.npz')['row']
    o = np.array(bars[:, 0]); n = SPANS.get(span, (0, 48))[1]
    strong = np.flatnonzero(np.abs(hope) > times * 2 * market)
    turn = {s: np.flatnonzero(hope * s <= 0) for s in (1, -1)}
    rows, busy = [], -1
    for i in strong:
        a = row[i] + 1
        if a <= busy: continue
        s = 1 if hope[i] > 0 else -1
        if exit_ == 'time': z = a + n
        else:
            k = np.searchsorted(turn[s], i + 1)
            z = min(row[turn[s][k]] + 1 if k < len(turn[s]) else len(o) - 1, a + 8640)
        z = min(z, len(o) - 1)
        rows.append((t[i], coin, s, s * (o[z] / o[a] - 1), 2 * market, s * funding.get(int(t[i] // DAY), 0.) * (z - a) / 288, abs(hope[i]), (z - a) / 12)); busy = z
    return pd.DataFrame(rows, columns=['t', 'coin', 'side', 'gross', 'cost', 'fin', 'hope', 'hours'])


def run(coins, tail, span, times, exit_, since, until):
    h, out = hopes(coins, tail, span if span in SPANS else None), []
    for c in coins:
        t, v = h[c]
        m = (t >= since) & (t < until)
        # the rows outside the period have no forecast, so nothing opens there
        out.append(bot(c, t, np.where(m, v[span], 0), span, times, exit_, paid(c), MARKET.get(c, 8.5e-4)))
    return pd.concat(out, ignore_index=True)


if __name__ == '__main__':
    pick = OUT / 'chosen.json'
    if sys.argv[1] == 'choose':
        best = (-9, None)
        for s in USES:
            for k in TIMES:
                for e in EXITS:
                    x = run(MAJORS, '', s, k, e, ms('2022-01-01'), ms('2025-01-01'))
                    v = x.gross - x.cost - x.fin
                    print(f'{s:5}{k:4} {e} ', end=''); judge('', x)
                    if len(x) >= 300 and weekly(v, x.t) > best[0]: best = (weekly(v, x.t), (s, k, e))
        print('chosen', best); pick.write_text(json.dumps(best[1]))
    if sys.argv[1] == 'prove':
        s, k, e = json.loads(pick.read_text()); print('version', s, k, e)
        judge('majors 2025-26', run(MAJORS, '', s, k, e, ms('2025-01-01'), ms('2026-12-01')))
        x = run(OTHERS, '-others', s, k, e, ms('2022-01-01'), ms('2026-12-01')); judge('other coins', x)
        x.to_pickle(OUT / 'second-others.pkl')

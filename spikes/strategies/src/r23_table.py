"""Research 23: what was known every fifteen minutes, one row a decision. python src/r23_table.py <coin>   writes output/r23/table/<coin>.npz
Every row uses only candles already closed; open interest and positions are taken five minutes late."""
import json, sys
import numpy as np
import pandas as pd
from r23_fetch import RAW, SHELVES, STEP

OUT = RAW.parent
A, Z = (int(pd.Timestamp(x, tz='UTC').value // 1_000_000) for x in ('2020-08-01', '2026-12-01'))
GRID = np.arange(A + STEP, Z + STEP, STEP)            # when each candle closes
HOURS = {'15m': 3, '1h': 12, '4h': 48, '24h': 288}
LEADERS = ['BTC', 'ETH']
np.seterr(divide='ignore', invalid='ignore')              # holes become NaN


def load(coin, kind):
    """On the grid of closings; NaN where the archive has a hole."""
    x = np.load(RAW / f'{coin}-{kind}.npy')
    t = x[:, 0] + (STEP if kind in ('perp', 'spot', 'premium') else 0)
    if kind == 'metrics': t = np.ceil(t / STEP) * STEP + STEP
    d = pd.DataFrame(x[:, 1:], index=t.astype('i8'))
    return d[~d.index.duplicated(keep='last')].reindex(GRID)


def rolling(x, n, how='mean'): return getattr(pd.Series(x).rolling(n, min_periods=max(2, int(n * .9))), how)().to_numpy()


def back(x, n): return np.r_[np.full(n, np.nan), x[:-n]]


def rsi(r, n):
    e = lambda v: pd.Series(np.nan_to_num(v)).ewm(alpha=1 / n, adjust=False).mean().to_numpy()
    up, down = e(np.maximum(r, 0)), e(np.maximum(-r, 0))
    return 100 * up / np.maximum(up + down, 1e-12)


def price(coin):
    d = load(coin, 'perp')
    c = d[3].ffill().to_numpy()
    o, h, l = (d[k].fillna(pd.Series(c, GRID)).to_numpy() for k in (0, 1, 2))
    return o, h, l, c, d[4].fillna(0).to_numpy(), d[5].fillna(0).to_numpy(), d[6].fillna(0).to_numpy()


def moves(c, spans):
    """Moves in units of the usual size of the last seven days."""
    x = np.log(c); sd = rolling(np.diff(x, prepend=np.nan), 2016, 'std')
    return x, sd, {n: (x - back(x, n)) / (sd * np.sqrt(n)) for n in spans}


def table(coin):
    o, h, l, c, v, buy, count = price(coin)
    x, sd, m = moves(c, (1, 3, 12, 48, 288, 864, 2016))
    r = np.diff(x, prepend=np.nan)
    f = {}
    names = {1: '5m', 3: '15m', 12: '1h', 48: '4h', 288: '1d', 864: '3d', 2016: '7d', 8640: '30d'}
    for n, y in m.items(): f['price', f'move {names[n]}'] = y
    for n in (12, 48, 288, 864, 2016):
        top, low = rolling(h, n, 'max'), rolling(l, n, 'min')
        f['price', f'place in {names[n]}'] = (c - low) / np.maximum(top - low, 1e-12)
    for n in (48, 288, 2016): f['price', f'gap from mean {names[n]}'] = (x - np.log(rolling(c, n))) / (sd * np.sqrt(n))
    for n in (288, 2016): f['price', f'gap from vwap {names[n]}'] = (x - np.log(rolling((h + l + c) / 3 * v, n, 'sum') / rolling(v, n, 'sum'))) / (sd * np.sqrt(n))
    f['price', 'rsi 5m'], f['price', 'rsi 1h'] = rsi(r, 14), rsi(r, 168)
    swing = {n: rolling(r, n, 'std') for n in (12, 288, 8640)}
    f['swings', 'hour over day'] = np.log(np.maximum(swing[12], 1e-6) / swing[288])
    f['swings', 'day over month'] = np.log(swing[288] / swing[8640])
    ratio = pd.Series(json.loads((OUT / 'ratio.json').read_text())); ratio.index = ratio.index.astype(int)
    f['swings', 'phase of BTC'] = ratio.reindex(GRID // 86_400_000).to_numpy()
    s = load(coin, 'spot')
    sv, sb, sc = (s[k].fillna(0).to_numpy() for k in (4, 5, 3))
    week = rolling(v, 2016)
    for n in (3, 12, 288): f['trades', f'volume {names[n]}'] = np.log(np.maximum(rolling(v, n), 1) / week)
    f['trades', 'size of a trade 1h'] = np.log(rolling(v, 12, 'sum') / np.maximum(rolling(count, 12, 'sum'), 1)) - np.log(rolling(v, 2016, 'sum') / rolling(count, 2016, 'sum'))
    for n in (3, 12, 48, 288, 2016):
        f['trades', f'bought at market {names[n]}'] = 2 * rolling(buy, n, 'sum') / np.maximum(rolling(v, n, 'sum'), 1) - 1
        f['trades', f'bought on spot {names[n]}'] = 2 * rolling(sb, n, 'sum') / np.maximum(rolling(sv, n, 'sum'), 1) - 1
    share = np.log(np.maximum(rolling(sv, 12), 1) / np.maximum(rolling(v, 12), 1))
    f['trades', 'share of spot 1h'] = share - rolling(share, 2016)
    p = load(coin, 'premium')[3].ffill(limit=36).to_numpy()
    f['perp', 'premium now'] = p
    f['perp', 'premium 8h'], f['perp', 'premium 7d'] = rolling(p, 96), rolling(p, 2016)
    f['perp', 'premium against 1d'] = rolling(p, 3) - rolling(p, 288)
    gap = np.log(c / np.where(sc > 0, sc, np.nan))
    f['perp', 'perp over spot against 1d'] = rolling(gap, 3) - rolling(gap, 288)
    k = load(coin, 'metrics').ffill(limit=36)
    oi = np.log(k[0].where(k[0] > 0).to_numpy())
    for n in (12, 48, 288, 2016): f['perp', f'open interest {names[n]}'] = oi - back(oi, n)
    for q, name in ((1, 'big accounts by number'), (2, 'big accounts by size'), (3, 'all accounts')):
        y = np.log(k[q].where(k[q] > 0).to_numpy())
        f['others', f'{name}, against 7d'] = y - rolling(y, 2016)
        f['others', f'{name}, change 1h'] = y - back(y, 12)
        f['others', f'{name}, change 1d'] = y - back(y, 288)
        if q > 1: f['others', f'{name}, level'] = y
    f['others', 'big against all'] = np.log((k[2] / k[3]).to_numpy())
    if (RAW / f'{coin}-book.npy').exists():
        b = load(coin, 'book').ffill(limit=6).to_numpy()
        last, mid = b[:, :6], b[:, 6:]
        lean = lambda w, k: (w[:, k] - w[:, 5 - k]) / (w[:, k] + w[:, 5 - k])
        for k_, d in ((2, '1%'), (1, '2%'), (0, '5%')): f['book', f'lean {d} now'] = lean(last, k_)
        one = lean(mid, 2)
        f['book', 'lean 1% of 1h'], f['book', 'lean 1% of 1d'] = rolling(one, 12), rolling(one, 288)
        f['book', 'lean 1% against 1d'] = rolling(one, 3) - rolling(one, 288)
        near = np.log(mid[:, 2] + mid[:, 3])
        f['book', 'depth 1% against 7d'] = rolling(near, 3) - rolling(near, 2016)
    lead = [moves(price(q)[3], (1, 3, 12, 48, 288))[2] for q in LEADERS if q != coin]
    for n in (1, 3, 12, 48, 288):
        y = np.mean([q[n] for q in lead], axis=0)
        f['coins', f'leaders {names[n]}'] = y
        if n > 3: f['coins', f'own less leaders {names[n]}'] = m[n] - y
    minute = GRID // 60_000 % 1440
    f['clock', 'hour'], f['clock', 'day of the week'] = minute // 60, (GRID // 86_400_000 + 3) % 7
    f['clock', 'minutes to funding'] = 480 - minute % 480
    return f, (o, h, l, c), sd


if __name__ == '__main__':
    coin = sys.argv[1]
    f, (o, h, l, c), sd = table(coin)
    keep = np.flatnonzero((GRID % (3 * STEP) == 0) & (GRID >= A + 153 * 86_400_000) & (np.arange(len(GRID)) < len(GRID) - 300))
    y = np.column_stack([np.log(c[keep + n] / o[keep + 1]) for n in HOURS.values()])
    X = np.column_stack([v[keep] for v in f.values()]).astype('f4')
    X[~np.isfinite(X)] = np.nan
    (OUT / 'table').mkdir(exist_ok=True)
    np.savez(OUT / 'table' / f'{coin}.npz', t=GRID[keep], row=keep, X=X, y=y.astype('f4'), sd=sd[keep].astype('f4'), names=np.array([f'{a}: {b}' for a, b in f]))
    np.save(OUT / 'table' / f'{coin}-bars.npy', np.column_stack([o, h, l, c]))
    print(coin, X.shape, 'known share of the worst columns', sorted(((round(float(np.isfinite(X[:, i]).mean()), 3), n[1]) for i, n in enumerate(f)))[:4])

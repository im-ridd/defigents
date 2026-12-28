"""Research 23: every free five-minute input of a coin from Binance's public archive. python src/r23_fetch.py <coin> perp|spot|premium|metrics|book
Prints rows and holes only."""
import io, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
import pandas as pd
from r15_fetch import csv_of, get

RAW = Path(__file__).resolve().parent.parent / 'output' / 'r23' / 'raw'
SITE = 'https://data.binance.vision/data'
STEP = 300_000
SHELVES = [-5, -2, -1, 1, 2, 5]


def candles(kind, coin, month):
    """Opening time in ms, open, high, low, close, volume in dollars, bought at market in dollars, trades."""
    where = {'perp': 'futures/um/monthly/klines', 'spot': 'spot/monthly/klines', 'premium': 'futures/um/monthly/premiumIndexKlines'}[kind]
    blob = get(f'{SITE}/{where}/{coin}USDT/5m/{coin}USDT-5m-{month}.zip')
    if blob is None: return np.zeros((0, 8))
    x = np.array([[float(p[k]) for k in (0, 1, 2, 3, 4, 7, 10, 8)] for p in (l.split(',') for l in csv_of(blob).split('\n') if l[:1].isdigit())])
    x[:, 0] = np.where(x[:, 0] > 1e14, x[:, 0] / 1000, x[:, 0])      # the spot archive changed to microseconds in 2025
    return x


def metrics(coin, day):
    """Instant, open interest in coins, long/short of the largest accounts (by number and by size), of all accounts, taker buys over sells."""
    blob = get(f'{SITE}/futures/um/daily/metrics/{coin}USDT/{coin}USDT-metrics-{day}.zip')
    if blob is None: return np.zeros((0, 6))
    d = pd.read_csv(io.StringIO(csv_of(blob)))
    t = pd.to_datetime(d.iloc[:, 0]).to_numpy().astype('datetime64[ms]').astype('i8')
    return np.column_stack([t, *(pd.to_numeric(d[c], errors='coerce') for c in ('sum_open_interest', 'count_toptrader_long_short_ratio', 'sum_toptrader_long_short_ratio', 'count_long_short_ratio', 'sum_taker_long_short_vol_ratio'))])


def book(coin, day):
    """End of each five minutes, dollars waiting at each distance in the last picture before it, and their mean over the five minutes."""
    blob = get(f'{SITE}/futures/um/daily/bookDepth/{coin}USDT/{coin}USDT-bookDepth-{day}.zip')
    if blob is None: return np.zeros((0, 13))
    d = pd.read_csv(io.BytesIO(blob), compression='zip', usecols=[0, 1, 3])
    d.columns = ['t', 'p', 'n']
    d = d[d.p.isin(SHELVES)]
    d['t'] = pd.to_datetime(d.t).to_numpy().astype('datetime64[ms]').astype('i8')
    w = d.pivot_table(index='t', columns='p', values='n', aggfunc='last').reindex(columns=SHELVES)
    g = w.groupby(w.index // STEP * STEP + STEP)
    return np.column_stack([g.size().index.to_numpy(), g.last().to_numpy(), g.mean().to_numpy()])


def patient(one):
    def run(job):
        for wait in (20, 60, 0):
            try: return one(job)
            except RuntimeError:
                if not wait: raise
                time.sleep(wait)
    return run


if __name__ == '__main__':
    coin, kind = sys.argv[1:3]
    RAW.mkdir(parents=True, exist_ok=True)
    out = RAW / f'{coin}-{kind}.npy'
    if out.exists(): sys.exit(print(out.name, 'already here'))
    if kind in ('metrics', 'book'):
        jobs = [str(d.date()) for d in pd.date_range('2020-09-01' if kind == 'metrics' else '2023-01-01', '2026-12-20')]
        one = lambda d: (metrics if kind == 'metrics' else book)(coin, d)
    else:
        jobs = [str(p) for p in pd.period_range('2020-08', '2026-11', freq='M')]
        one = lambda m: candles(kind, coin, m)
    parts = RAW / 'parts'; parts.mkdir(exist_ok=True)
    got = []
    with ThreadPoolExecutor(10) as pool:                # in pieces kept on disk: an interrupted download goes on from where it was
        for a in range(0, len(jobs), 90):
            f = parts / f'{coin}-{kind}-{jobs[a]}.npy'
            if not f.exists(): np.save(f, np.concatenate(list(pool.map(patient(one), jobs[a:a + 90]))))
            got.append(np.load(f))
    x = np.concatenate(got)
    x = x[np.argsort(x[:, 0], kind='stable')]
    x = x[np.r_[True, np.diff(x[:, 0]) > 0]]
    np.save(out, x)
    print(coin, kind, len(x), 'rows,', 'pieces', len(got), ', longest hole', round(np.diff(x[:, 0]).max() / 3.6e6, 1), 'hours, first', pd.to_datetime(x[0, 0], unit='ms'))

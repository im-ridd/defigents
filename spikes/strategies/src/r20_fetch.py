"""Research 20: five-minute candles of coins never looked at, the 11th to 40th most traded of the year before. python src/r20_fetch.py list | <k> <of>
Prints names, rows and holes only."""
import json, sys
import numpy as np
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import pandas as pd
from r15_fetch import csv_of, get, universe

HERE = Path(__file__).resolve().parent.parent / 'output' / 'r20' / 'unseen'
DAILY = HERE.parent.parent / 'daily'


def ranked():
    """{year: coins}: the ranking of r15_fetch.universe, going on from the 11th; a coin of any top ten is left out in every year."""
    import re, r15_fetch
    top = {c for v in universe().values() for c in v}
    files = [f for f in sorted(DAILY.glob('*USDT.json'))]
    rows = {f.stem: json.loads(f.read_text()) for f in files}
    out = {}
    for y in range(2021, 2027):
        a, z = (int(pd.Timestamp(f'{y + d}-01-01', tz='UTC').value // 1_000_000) for d in (-1, 0))
        sums = {s: sum(r[5] for r in x if a <= r[0] < z) for s, x in rows.items() if x and any(r[0] >= z for r in x)}
        best = sorted(sums, key=sums.get, reverse=True)
        fixed = re.compile(r'^(USDC|BUSD|TUSD|FDUSD|DAI|USTC?|EUR|PAXG|XAUT?|XAG|DEFI|BTCDOM|BTCST|FOOTBALL|BLUEBIRD)')
        out[y] = [s for s in best[:60] if s not in top and not fixed.match(s)][:30]
    return out


def month(job):
    c, m = job
    blob = get(f'https://data.binance.vision/data/futures/um/monthly/klines/{c}/5m/{c}-5m-{m}.zip')
    if blob is None: return np.zeros((0, 7))
    rows = [l.split(',') for l in csv_of(blob).split('\n') if l[:1].isdigit()]
    return np.array([[float(p[k]) for k in (0, 1, 2, 3, 4, 7, 10)] for p in rows])


if __name__ == '__main__':
    HERE.mkdir(parents=True, exist_ok=True)
    if sys.argv[1] == 'list':
        u = ranked()
        (HERE.parent / 'unseen.json').write_text(json.dumps(u))
        for y, v in u.items(): print(y, len(v), ' '.join(c[:-4] for c in v))
        sys.exit()
    jobs = [(c, int(y)) for y, v in json.loads((HERE.parent / 'unseen.json').read_text()).items() for c in v][int(sys.argv[1])::int(sys.argv[2])]
    for c, y in jobs:
        done = HERE / f'{c}-{y}.npy'
        if done.exists(): continue
        months = [str(p) for p in pd.period_range(f'{y - 1}-10', min(f'{y}-12', '2026-11'), freq='M')]
        with ThreadPoolExecutor(5) as pool: got = list(pool.map(month, [(c, m) for m in months]))
        rows = np.concatenate(got)
        if not len(rows): print(c, y, 'nothing', flush=True); continue
        rows = rows[np.r_[True, np.diff(rows[:, 0]) > 0] & (rows[:, 5] > 0)]
        np.save(done, rows.astype('<f8'))
        print(c, y, len(rows), 'longest hole', int(np.diff(rows[:, 0]).max() / 3_600_000), 'hours', flush=True)

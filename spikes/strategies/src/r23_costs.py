"""Research 23, check 2: what 10,000 dollars at market really paid, twenty seconds after the candle, on 36 trades drawn at random. python src/r23_costs.py trades [seed] [per coin] | gaps | book
gaps: Hyperliquid's candles against Binance's in agitated hours. book: Hyperliquid's book now."""
import io, sys, time, urllib.request, zipfile
from concurrent.futures import ThreadPoolExecutor
from r15_fetch import get
from r23_stop import *

SEE, WAIT_S = 10_000, 20_000


def paid_price(coin, at, way):
    """Mean price of the first 10,000 dollars traded at market on our side, from twenty seconds after `at`; and the seconds it took."""
    day = pd.to_datetime(at + WAIT_S, unit='ms').date()
    blob = get(f'https://data.binance.vision/data/futures/um/daily/aggTrades/{coin}USDT/{coin}USDT-aggTrades-{day}.zip', timeout=300)
    if blob is None: return np.nan, np.nan
    z = zipfile.ZipFile(io.BytesIO(blob)); money = coins = 0.
    head = z.open(z.namelist()[0]).readline()[:1].isdigit()
    for q in pd.read_csv(z.open(z.namelist()[0]), header=None if head else 0, usecols=[1, 2, 5, 6], chunksize=400_000):
        q.columns = ['p', 'n', 't', 'maker']
        if q.t.iloc[-1] < at + WAIT_S: continue
        buys = q.maker.astype(str).str.lower() == 'false'
        for p, n, t in q[(q.t >= at + WAIT_S) & (buys if way > 0 else ~buys)][['p', 'n', 't']].itertuples(index=False):
            use = min(n, (SEE - money) / p); money += use * p; coins += use
            if money >= SEE - 1: return money / coins, (t - at) / 1000
    return np.nan, np.nan


def ask(body):
    r = urllib.request.Request('https://api.hyperliquid.xyz/info', json.dumps(body).encode(), {'content-type': 'application/json'})
    return json.loads(urllib.request.urlopen(r, timeout=30).read())


if __name__ == '__main__':
    if sys.argv[1] == 'trades':
        seed, each = (int(v) for v in (sys.argv[2:4] or (23, 12)))
        x = trades(MAJORS, '', None, FROM, TO)
        x = pd.concat([x[x.coin == c].sample(each, random_state=seed) for c in MAJORS]); jobs = []
        for r in x.itertuples():
            o = np.load(OUT / 'table' / f'{r.coin}-bars.npy', mmap_mode='r')[:, 0]
            d = np.load(OUT / 'table' / f'{r.coin}.npz'); a = int(d['row'][np.searchsorted(d['t'], r.t)]) + 1; z = a + round(r.hours * 12)
            jobs += [(r.coin, 'in', int(r.t), r.side, float(o[a])), (r.coin, 'out', int(r.t + round(r.hours * 12) * 300_000), -r.side, float(o[z]))]
        def one(j):
            p, s = paid_price(j[0], j[2], j[3]); y = (*j, p, s, j[3] * (p / j[4] - 1) * 1e4)
            print(*j[:3], j[3], f'{y[-1]:+.1f} bp in {s:.0f} s', flush=True); return y
        with ThreadPoolExecutor(3) as pool: rows = list(pool.map(one, jobs))
        q = pd.DataFrame(rows, columns=['coin', 'what', 't', 'way', 'used', 'paid', 'seconds', 'bp']); q.to_pickle(OUT / f'paid-{seed}.pkl')
        print(q.groupby(['coin', 'what']).bp.agg(['size', 'mean', 'median', 'max']).round(2)); print('all', q.bp.mean().round(2), '+-', (q.bp.std() / len(q) ** .5).round(2))
    if sys.argv[1] == 'gaps':
        for c in MAJORS:
            k = pd.DataFrame(ask(dict(type='candleSnapshot', req=dict(coin=c, interval='1h', startTime=int(time.time() * 1000) - 5000 * 3_600_000, endTime=int(time.time() * 1000)))))
            hl = pd.Series(k.o.astype(float).to_numpy(), k.t.astype('int64').to_numpy())
            o = np.load(OUT / 'table' / f'{c}-bars.npy')[:, 0]
            from r23_table import GRID
            bn = pd.Series(o, GRID - 300_000).reindex(hl.index).dropna(); gap = (np.log(hl.reindex(bn.index) / bn) * 1e4)
            move = np.log(bn / bn.shift(1)).abs() * 1e4; way = np.sign(np.log(bn / bn.shift(1)))
            wild = move >= move.quantile(.95)
            usual = gap.rolling(24).median().shift(1)
            print(f'{c}: {len(gap)} hours; distance from its usual gap, median {(gap - usual).abs().median():.1f} bp, in the wildest 5% of hours {(gap - usual).abs()[wild].median():.1f}; there the edge lost entering against the move {((gap - usual) * -way)[wild].mean():+.1f} bp')
    if sys.argv[1] == 'book':
        got = {c: [] for c in MAJORS}
        for _ in range(20):
            for c in MAJORS:
                b = ask(dict(type='l2Book', coin=c))['levels']; mid = (float(b[0][0]['px']) + float(b[1][0]['px'])) / 2; row = []
                for size in (1000, 10_000):
                    left = size; coins = 0.
                    for lv in b[1]:
                        use = min(left, float(lv['px']) * float(lv['sz'])); coins += use / float(lv['px']); left -= use
                        if left <= 0: break
                    row.append((size / coins / mid - 1) * 1e4)
                got[c].append(row)
            time.sleep(1.5)
        for c, r in got.items(): print(c, 'over the middle price: 1,000 dollars %.2f bp, 10,000 dollars %.2f bp' % tuple(np.mean(r, 0)), 'worst %.2f' % np.max(r))

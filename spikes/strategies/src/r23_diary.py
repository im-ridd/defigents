"""Research 23, the diary of the forecast (docs/piani/fase-agents-13.md): the frozen model on days it never saw.
python src/r23_diary.py <first day> <last day>     the same rules as r23_table, r23_model and r23_stop; the files of the research are only read.
November 2026 is always made again too: its forecasts must be those the research saved."""
import json, sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import pandas as pd
import r23_fetch, r23_model, r23_stop, r23_table
from r15_fetch import csv_of, get
from r23_model import DAY, MAJORS, MARKET, OUT, quarters
from r23_fetch import RAW, SITE, STEP, metrics

ms = lambda d: int(pd.Timestamp(d).value // 1_000_000)
FIRST, LAST = sys.argv[1:3]
HOME = OUT / 'diary'; NEW = HOME / 'raw'
CHECK, WARM = ms('2026-11-01'), ms('2026-08-01')
KINDS = {'perp': 'futures/um/daily/klines', 'spot': 'spot/daily/klines', 'premium': 'futures/um/daily/premiumIndexKlines'}


def candles(kind, coin, day):
    blob = get(f'{SITE}/{KINDS[kind]}/{coin}USDT/5m/{coin}USDT-5m-{day}.zip')
    if blob is None: return np.zeros((0, 8))
    x = np.array([[float(p[k]) for k in (0, 1, 2, 3, 4, 7, 10, 8)] for p in (l.split(',') for l in csv_of(blob).split('\n') if l[:1].isdigit())])
    x[:, 0] = np.where(x[:, 0] > 1e14, x[:, 0] / 1000, x[:, 0])
    return x


def gather(coin, kind):
    """What the research saved, and after it the new days, each kept on disk."""
    old = np.load(RAW / f'{coin}-{kind}.npy'); old = old[old[:, 0] >= WARM]
    def one(day):
        f = NEW / 'days' / f'{coin}-{kind}-{day}.npy'
        if not f.exists():
            x = metrics(coin, day) if kind == 'metrics' else candles(kind, coin, day)
            if not len(x): return x
            np.save(f, x)
        return np.load(f)
    days = [str(d.date()) for d in pd.date_range(pd.to_datetime(old[-1, 0], unit='ms').normalize(), LAST)]
    with ThreadPoolExecutor(6) as pool: x = np.concatenate([old, *pool.map(one, days)])
    x = x[np.argsort(x[:, 0], kind='stable')]; x = x[np.r_[True, np.diff(x[:, 0]) > 0]]
    np.save(NEW / f'{coin}-{kind}.npy', x)
    return pd.to_datetime(x[-1, 0], unit='ms'), round(np.diff(x[:, 0]).max() / 3.6e6, 1)


def phase():
    """The swings of Bitcoin against its three years, carried on from the saved ones."""
    old = pd.Series(json.loads((OUT / 'ratio.json').read_text())); old.index = old.index.astype(int); old = old.sort_index()
    b = np.load(NEW / 'BTC-perp.npy'); c = pd.Series(b[:, 4], (b[:, 0] // DAY).astype(int)).groupby(level=0).last()
    sd = np.log(c).diff().rolling(30).std(); sd.index += 1                        # known the day after
    last = old.index[-1]
    more = sd[sd.index > last] / sd[last] * old[last]
    (HOME / 'ratio.json').write_text(json.dumps({**{str(k): v for k, v in old.items()}, **{str(k): float(v) for k, v in more.items()}}))


def funding(coin):
    rows = json.loads(get(f'https://fapi.binance.com/fapi/v1/fundingRate?symbol={coin}USDT&startTime={CHECK}&limit=1000'))
    return pd.Series([float(r['fundingRate']) for r in rows], [r['fundingTime'] // DAY for r in rows]).groupby(level=0).sum().to_dict()


def link(q):
    """Rank link of forecast and move, mean of the coins, with its error from whole weeks."""
    q = q.copy()
    for k in 'fz':
        r = q.groupby('coin')[k].rank(pct=True) - .5; q[k] = r / r.groupby(q.coin).transform('std')
    w = (q.f * q.z).groupby((q.t // DAY + 3) // 7).agg(['mean', 'size'])
    mean = (q.f * q.z).mean(); per = (q.f * q.z).groupby(q.coin).mean()
    return mean, np.sqrt(((w['mean'] - mean) ** 2 * w['size'] ** 2).sum()) / len(q), per.round(3).to_dict()


if __name__ == '__main__':
    import lightgbm as lgb
    (NEW / 'days').mkdir(parents=True, exist_ok=True); (HOME / 'table').mkdir(exist_ok=True)
    print({f'{c} {k}': gather(c, k) for c in MAJORS for k in ('perp', 'spot', 'premium', 'metrics')})
    phase()
    end = ms(LAST) + DAY
    r23_table.RAW, r23_table.OUT = NEW, HOME
    r23_table.GRID = GRID = np.arange(WARM + STEP, end + STEP, STEP)
    saved = np.load(OUT / 'said-1h-all.npz'); allrows, x = [], []
    for i, c in enumerate(MAJORS):
        f, bars, sd = r23_table.table(c)
        keep = np.flatnonzero((GRID % (3 * STEP) == 0) & (GRID >= CHECK)); t = GRID[keep]
        X = np.column_stack([v[keep] for v in f.values()]).astype('f4'); X[~np.isfinite(X)] = np.nan
        said = np.full(len(t), np.nan)
        for a, b in quarters('2022Q1'):
            m = (t >= a) & (t < b); p = OUT / 'models' / f'1h-all-{a}.txt'
            if m.any(): said[m] = lgb.Booster(model_file=str(p)).predict(X[m], num_threads=4)
        m = saved['who'] == i; old = pd.Series(saved['trees'][m], saved['t'][m]).reindex(t[t < ms('2026-11-30')])
        new = said[:len(old)]; both = np.isfinite(old.to_numpy()) & np.isfinite(new)
        print(c, 'known inputs', round(float(np.isfinite(X).mean()), 3), 'saved forecasts of November made again', int(both.sum()), 'of', len(old), 'largest gap', round(float(np.abs(old.to_numpy() - new)[both].max()), 5), 'usual size', round(float(np.abs(new[both]).mean()), 3))
        o, h, l, cl = bars
        ok = keep + 12 < len(GRID)
        z = np.full(len(t), np.nan); z[ok] = np.log(cl[keep[ok] + 12] / o[keep[ok] + 1]) / sd[keep[ok]]
        allrows.append(pd.DataFrame({'t': t, 'coin': c, 'f': said, 'z': z, 'hope': said * sd[keep] * np.sqrt(12)}))
        np.save(HOME / 'table' / f'{c}-bars.npy', np.column_stack(bars)); np.savez(HOME / 'table' / f'{c}.npz', t=t, row=keep, sd=sd[keep])
    rows = pd.concat(allrows)
    r23_stop.OUT = HOME; stop = tuple(json.loads((OUT / 'stop.json').read_text()))
    for name, a, b in (('November', CHECK, ms('2026-12-01')), (f'{FIRST} to {LAST}', ms(FIRST), end)):
        q = rows[(rows.t >= a) & (rows.t < b)]; q = q[np.isfinite(q.f) & np.isfinite(q.z)]
        mean, err, per = link(q)
        print(f'{name}: {len(q)} forecasts, link {mean:+.3f} ± {err:.3f}, coins {per}, right side {np.mean(np.sign(q.f) == np.sign(q.z)):.1%}')
        y = []
        for c in MAJORS:
            d = rows[rows.coin == c]
            y.append(r23_stop.bot_stop(c, d.t.to_numpy(), np.where((d.t >= a) & (d.t < b), d.hope.fillna(0), 0), stop, funding(c), MARKET.get(c, 8.5e-4)))
        y = pd.concat(y, ignore_index=True); v = y.gross - y.cost - y.fin
        y.to_csv(HOME / f'trades-{name[:3]}.csv', index=False)
        print(f'   {len(y)} trades, won {int((v > 0).sum())}, net a trade {v.mean():+.2%}, on the capital {v.sum() / 3:+.2%}, stopped {int(y.hit.sum())}, coins {y.coin.value_counts().to_dict()}')

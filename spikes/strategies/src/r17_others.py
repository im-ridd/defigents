"""Research 17, decided AFTER block 2: the hourly breakout of the app, in calm and agitated markets, where the calm idea was never looked at.
python src/r17_others.py run <k> <of> (the coins of the yearly top ten, without BTC, ETH and SOL), then python src/r17_others.py"""
import pickle, sys
from r17_lib import *
from r15_lib import R15, FAR, series, study, traded, universe, weekly
import r15_lib as lib
from r15_old import breakout
from r17_doubt import calm

if len(sys.argv) > 1:
    k, of = int(sys.argv[2]), int(sys.argv[3])
    names = sorted({s for v in universe().values() for s in v} - {'BTCUSDT', 'ETHUSDT', 'SOLUSDT'})[k::of]
    out = {}
    for n in names:
        m = traded(n); r = breakout(m)
        ok = np.zeros(len(r.day), bool)
        for a, z in m.live: ok |= (r.day >= a // lib.DAY) & (r.day < z // lib.DAY)
        out[n] = lib.Result(r.day[ok], r.gross[ok], r.cost[ok], r.fin[ok], r.trades)
    pickle.dump(out, open(HERE / f'others-{k}.pkl', 'wb')); sys.exit()

load = lambda f: pickle.load(open(f, 'rb'))
top = {k: v for f in sorted(HERE.glob('others-*.pkl')) for k, v in load(f).items()}
spot = {k: v['A2', 'all'] for f in sorted((R15 / 'final').glob('single-*.pkl')) for k, v in load(f).items()}
btc = calm()


def tell(name, s, c, bars=365):
    q = c.reindex(s.index)
    row = []
    for v in (1, 0):
        x = s[q == v]; row.append((x.mean() * 365 * 100, x.mean() / x.std() * np.sqrt(len(x)), len(x)))
    use = q.to_numpy(); r = s.to_numpy(); rng = np.random.default_rng(3)
    gap = lambda p: np.nanmean(r[p == 1]) - np.nanmean(r[p == 0])
    fake = np.array([gap(np.roll(use, int(k))) for k in rng.uniform(60, len(s) - 60, 1000)])
    print(f'{name:34s} calm {row[0][0]:6.1f}% a year (t {row[0][1]:5.2f}, {row[0][2]} days) | agitated {row[1][0]:6.1f}% (t {row[1][1]:5.2f}, {row[1][2]}) | gap beats {np.mean(gap(use) > fake):.1%}')


print('coins, calm and agitated by BTC')
for name, group in ((f'{len(top)} other top ten coins', top), (f'{len(spot)} small spot coins, never perps', spot)):
    for costs, label in ((1, ''), (0, ', no costs')):
        s = pd.concat([pd.Series(r.gross - (r.cost + r.fin if costs else 0), index=r.day) for r in group.values()], axis=1).sort_index().mean(axis=1)
        tell(name + label, s, btc)
    good = [np.nanmean(x[c == 1]) > np.nanmean(x[c == 0]) for x, c in ((r.net(), btc.reindex(r.day).to_numpy()) for r in group.values()) if (c == 1).sum() > 100 and (c == 0).sum() > 100]
    print(f'   coins that do better when calm: {sum(good)} of {len(good)}')
print('traditional markets, each by its own agitation')
for n in ['SPX', 'GOLD', 'EURUSD'] + FAR:
    r = load(R15 / 'results' / f'old-{n}.pkl')['A2', 'main'] if n in ('SPX', 'GOLD', 'EURUSD') else load(R15 / 'final' / f'trad-{n}.pkl')['A2', 'all']
    m = study(n) if n in ('SPX', 'GOLD', 'EURUSD') else lib.sealed(n, 'final test')
    d = m.daily
    v = pd.Series(np.log(d.c)).diff().rolling(21).std(); u = v.rolling(756, min_periods=250).median()
    c = pd.Series(np.r_[np.nan, (v <= u).astype(float).where(u.notna()).to_numpy()[:-1]], index=d.day)
    c = c[~c.index.duplicated()]
    tell(n, pd.Series(r.net(), index=r.day), c)
    del m, d

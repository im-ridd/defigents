"""Research 20, before the rules: what the strategies already tried do when BTC is agitated, and whether all agitated days are alike. python src/r20_look.py"""
import sys
sys.argv = ['x', 'none']
from r17_known import *
from r18_bars import RATIO, btc, close

names, net, twice = table()
ratio = RATIO.reindex(DAYS).to_numpy()
wild = ratio > 1
t = lambda x: np.nanmean(x) / np.nanstd(x) * np.sqrt(np.isfinite(x).sum()) if np.isfinite(x).sum() > 60 else np.nan
runs = spans(wild.astype(int), 1)
print(f'agitated {wild[np.isfinite(ratio)].mean():.0%} of the days, {len(runs)} stretches, longest {max(j - i for i, j in runs)} days; by year', {y: f"{wild[pd.to_datetime(DAYS * 86_400_000, unit='ms').year == y].mean():.0%}" for y in range(2020, 2027)})
rows = []
for k, n in enumerate(names):
    w, c = np.where(wild, net[:, k], np.nan), np.where(~wild, net[:, k], np.nan)
    rows.append((t(w), n, t(w[:SPLIT]), t(w[SPLIT:]), np.nanmean(w) * 365, np.nanmean(np.where(wild, twice[:, k], np.nan)) * 365, sharpe(w[:, None])[0], sharpe(c[:, None])[0]))
print('t agitated | strategy | t 2020-23 | t 2024-26 | a year | costs doubled | sharpe agitated | sharpe calm')
for r in sorted(rows, key=lambda r: -np.nan_to_num(r[0], nan=-9))[:30]: print(f'{r[0]:6.2f} {r[1]:28s} {r[2]:6.2f} {r[3]:6.2f} {r[4]:8.1%} {r[5]:8.1%} {r[6]:6.2f} {r[7]:6.2f}')

# Inside the agitated days: is the market still getting wilder, and which way is it going?
r = pd.Series(np.log(close)).diff()
fast = (r.rolling(7).std() / r.rolling(30).std()).to_numpy()
mean200 = pd.Series(close).rolling(200).mean().to_numpy()
at = lambda x: pd.Series(x, index=btc.day + 1).reindex(DAYS).to_numpy()
fast, up = at(fast), at(close > mean200).astype(float) > 0
parts = {'last week calmer than the month (<0.8)': wild & (fast < .8), 'last week alike (0.8-1.2)': wild & (fast >= .8) & (fast <= 1.2), 'last week wilder (>1.2)': wild & (fast > 1.2), 'above the 200-day mean': wild & up, 'below it': wild & ~up, 'ratio 1-1.3': wild & (ratio < 1.3), 'ratio 1.3-1.7': (ratio >= 1.3) & (ratio < 1.7), 'ratio over 1.7': ratio >= 1.7}
import glob
for bot in ('breakout', 'support-resistance'):
    ts = [(int(x['open'] // 86_400_000), x['side'], x['net'] / 10) for c in MAJORS for x in json.loads((OUT / 'r17' / f'trades-{bot}-{c}-1.json').read_text())['trades']]
    d = np.array([x[0] for x in ts]) - A; v = np.array([x[2] for x in ts]); s = np.array([x[1] == 'long' for x in ts])
    ok = (d >= 0) & (d < len(DAYS)); d, v, s = d[ok], v[ok], s[ok]
    print(bot)
    for n, on in parts.items():
        m = on[d]; h = d < SPLIT
        print(f'  {n:40s} days {on.mean():4.0%} trades {m.sum():4d} net {v[m].mean():+.3f} t {v[m].mean() / v[m].std() * np.sqrt(m.sum()):5.2f} | 20-23 {v[m & h].mean():+.3f} 24-26 {v[m & ~h].mean():+.3f} | long {v[m & s].mean():+.3f} short {v[m & ~s].mean():+.3f}')

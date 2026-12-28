"""Research 17, decided AFTER block 2: is "breakout only when calm" solid? Trades of the real engine, entered only when the phase known the day
before is calm and kept to their own exit. python src/r17_doubt.py"""
import json
from r17_lib import *

DAYMS = 86_400_000
btc = lines(['BTC'])[0]
close = np.cumprod(1 + btc.r)
vol = lambda n: pd.Series(np.log(close)).diff().rolling(n).std()


def calm(window=30, years=3, close_=None, day=None):
    v = pd.Series(np.log(close if close_ is None else close_)).diff().rolling(window).std()
    m = v.rolling(int(365 * years), min_periods=365).median()
    s = pd.Series((v <= m).astype(float).where(m.notna()).to_numpy(), index=(btc.day if day is None else day) + 1)      # known the day after
    return s


def trades(name, coins, fees=1):
    out = []
    for c in coins:
        x = pd.DataFrame(json.loads((HERE / f'trades-{name}-{c}-{fees}.json').read_text())['trades']); x['coin'] = c; out.append(x)
    t = pd.concat(out); t['day'] = (t.open // DAYMS).astype(int); t['r'] = t.net / 10        # percent of the starting thousand, risk 1% a trade
    return t.sort_values('open').reset_index(drop=True)


def say(name, x): print(f'{name:40s} {len(x):5d} trades  mean {x.r.mean():6.3f}%  won {(x.r > 0).mean():4.0%}  sum {x.r.sum():7.1f}%  t {x.r.mean() / x.r.std() * np.sqrt(len(x)):5.2f}')


if __name__ == '__main__':
    for name, coins in (('breakout', ['BTC', 'ETH', 'SOL']), ('support-resistance', ['BTC', 'ETH', 'SOL']), ('trend-following', ['BTC', 'ETH'])):
        t = trades(name, coins); q = t.day.map(calm())
        print('\n' + name); say('always', t); say('opened when calm', t[q == 1]); say('opened when agitated', t[q == 0])
        if name != 'breakout': continue
        two = trades(name, coins, 2); say('calm, costs doubled', two[two.day.map(calm()) == 1]); say('agitated, costs doubled', two[two.day.map(calm()) == 0])
        for c in coins: say(f'  {c} calm', t[(q == 1) & (t.coin == c)]); say(f'  {c} agitated', t[(q == 0) & (t.coin == c)])
        for s in ('long', 'short'): say(f'  {s} calm', t[(q == 1) & (t.side == s)]); say(f'  {s} agitated', t[(q == 0) & (t.side == s)])
        year = pd.Series(year_of(t.day.to_numpy()))
        for y in range(2020, 2027): print(f'  {y}: calm {t.r[(q == 1) & (year == y)].sum():6.1f}% on {((q == 1) & (year == y)).sum()}, agitated {t.r[(q == 0) & (year == y)].sum():6.1f}% on {((q == 0) & (year == y)).sum()}')
        print('  other ways to say calm (days of the oscillation, years of the usual): mean per trade calm / agitated')
        for w in (10, 20, 30, 45, 60, 90): print('   ', w, 'days', ' '.join(f'{yy}y {t.r[t.day.map(calm(w, yy)) == 1].mean():6.3f}/{t.r[t.day.map(calm(w, yy)) == 0].mean():6.3f}' for yy in (1, 2, 3, 4)))
        rng = np.random.default_rng(9); base = calm(); known = base.dropna()
        gap = lambda s: t.r[t.day.map(s) == 1].mean() - t.r[t.day.map(s) == 0].mean()
        use = base[(base.index >= t.day.min()) & (base.index <= t.day.max())]
        fake = np.array([gap(pd.Series(np.roll(use.to_numpy(), int(k)), index=use.index)) for k in rng.uniform(60, len(use) - 60, 1000)])
        print(f'  gap calm - agitated {gap(base):.3f}% a trade, beats {np.mean(gap(base) > fake):.1%} of 1,000 fake calendars')

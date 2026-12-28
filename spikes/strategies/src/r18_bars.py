"""Research 18: candles of every length with what a decision needs (phase ratio, slow trend, funding), as flat files for r18.ts.
python src/r18_bars.py majors | coins <k> <of> | trad <k> <of> | fake <seed>"""
import sys
from r17_doubt import *
import r15_lib as lib
from r15_lib import FAR, MAJORS, TF, Market, major, study, traded, universe
from r15_old import ema, other_length

TF['2h'] = 2 * lib.HOUR
FRAMES = ['15m', '30m', '1h', '2h', '4h', '1d']
PLACE = HERE.parent / 'r18' / 'bars'
_close = pd.Series(np.log(close)).diff().rolling(30).std()
RATIO = pd.Series((_close / _close.rolling(1095, min_periods=365).median()).to_numpy(), index=btc.day + 1)


def own_ratio(m):
    d = m.daily
    v = pd.Series(np.log(d.c)).diff().rolling(21).std()
    r = pd.Series(np.r_[np.nan, (v / v.rolling(756, min_periods=250).median()).to_numpy()[:-1]], index=d.day)
    return r[~r.index.duplicated()]


def write(m, tag, ratio, frames=FRAMES):
    """Columns: day, open, high, low, close, financing of longs and of shorts, slow trend, phase ratio, tradable."""
    slow4, slow1 = m.bars('4h'), m.daily
    for tf in frames:
        b = m.bars(tf)
        way = other_length(m, b, '1d', np.sign(slow1.c - ema(slow1.c, 50))) if tf in ('4h', '1d') else other_length(m, b, '4h', np.sign(slow4.c - ema(slow4.c, 75)))
        live = np.ones(b.n)
        if m.live is not None:
            live[:] = 0
            for a, z in m.live: live[(b.end >= a) & (b.end < z)] = 1
        x = np.column_stack([b.day, b.o, b.h, b.l, b.c, b.long, b.short, np.nan_to_num(way), ratio.reindex(b.day).to_numpy(), live])
        x.astype('<f8').tofile(PLACE / f'{tag}-{tf}.f64')


def toss(m, seed):
    """The same candles, each turned up or down at random: what is left is luck, with the same swings."""
    raw = m.raw
    x = np.log(raw[:, 1:5] / np.r_[raw[0, 1], raw[:-1, 4]][:, None])
    x = np.where((np.random.default_rng(seed).random(len(raw)) < .5)[:, None], x, -x[:, [0, 2, 1, 3]])
    x = x - np.log(np.cosh(x[:, 3]))[:, None]      # each candle worth nothing on average: one shift for all left a drift in calm and in wild times
    base = np.r_[0., np.cumsum(x[:, 3])[:-1]]
    return Market(m.name, np.column_stack([raw[:, 0], 100 * np.exp(x + base[:, None]), raw[:, 5:]]), m.base, m.crypto, m.funding)


if __name__ == '__main__':
    what, *a = sys.argv[1:]
    if what == 'majors':
        for c in MAJORS: write(major(c), c, RATIO)
    if what == 'fake':
        for i, c in enumerate(MAJORS): write(toss(major(c), 100 * int(a[0]) + i), f'fake{a[0]}-{c}', RATIO)
    if what == 'coins':
        for s in sorted({s for v in universe().values() for s in v} - {'BTCUSDT', 'ETHUSDT', 'SOLUSDT'})[int(a[0])::int(a[1])]: write(traded(s), f'coin-{s[:-4]}', RATIO)
    if what == 'trad':
        for n in (['SPX', 'GOLD', 'EURUSD'] + FAR)[int(a[0])::int(a[1])]:
            m = lib.sealed(n, 'final test')
            if n in ('SPX', 'GOLD', 'EURUSD'):
                raw = np.vstack([study(n).raw, m.raw]); m = Market(n, raw[np.r_[True, np.diff(raw[:, 0]) > 0]], TF['5m'], False)
            write(m, f'trad-{n}', own_ratio(m))

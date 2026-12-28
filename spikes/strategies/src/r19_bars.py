"""Research 19: the one-hour candles of r18_bars.py plus the short candles inside them. python src/r19_bars.py majors | coins <k> <of> | trad <k> <of> | fake <seed>"""
import r18_bars as r18
from r18_bars import *

_write = r18.write


def write(m, tag, ratio):
    """`<tag>-fast.f64` holds, for each short candle, the hour it belongs to and its open, high, low, close."""
    _write(m, tag, ratio, ['1h'])
    raw, size = m.raw, TF['1h']
    slot = m.clock // size
    hour = np.cumsum(np.r_[0, slot[1:] != slot[:-1]])
    assert hour[-1] + 1 == m.bars('1h').n
    np.column_stack([hour, raw[:, 1:5]]).astype('<f8').tofile(PLACE / f'{tag}-fast.f64')


if __name__ == '__main__':
    what, *a = sys.argv[1:]
    if what == 'majors':
        for c in MAJORS: write(major(c), c, RATIO)
    if what == 'coins':
        for s in sorted({s for v in universe().values() for s in v} - {'BTCUSDT', 'ETHUSDT', 'SOLUSDT'})[int(a[0])::int(a[1])]: write(traded(s), f'coin-{s[:-4]}', RATIO)
    if what == 'trad':
        for n in (['SPX', 'GOLD', 'EURUSD'] + FAR)[int(a[0])::int(a[1])]:
            m = lib.sealed(n, 'final test')
            if n in ('SPX', 'GOLD', 'EURUSD'):
                raw = np.vstack([study(n).raw, m.raw]); m = Market(n, raw[np.r_[True, np.diff(raw[:, 0]) > 0]], TF['5m'], False)
            write(m, f'trad-{n}', own_ratio(m))
    if what == 'fake':
        for i, c in enumerate(MAJORS): write(toss(major(c), 100 * int(a[0]) + i), f'fake{a[0]}-{c}', RATIO)

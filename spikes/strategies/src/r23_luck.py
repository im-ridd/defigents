"""Research 23: the same forecasts moved to other dates, 60 times: what the way out alone earns. python src/r23_luck.py"""
from concurrent.futures import ProcessPoolExecutor
from r23_second import *


def shifted(seed):
    s, k, e = json.loads((OUT / 'chosen.json').read_text())
    rng = np.random.default_rng(seed); h, out = hopes(MAJORS, ''), []
    for c in MAJORS:
        t, v = h[c]; m = (t >= ms('2022-01-01')) & (t < ms('2026-12-01'))
        w = np.zeros(len(t)); w[m] = np.roll(v[s][m], int(rng.integers(30, 1700)) * 96)
        out.append(bot(c, t, w, s, k, e, {}, MARKET.get(c, 8.5e-4)))
    x = pd.concat(out); return x.gross.mean() * 1e4, weekly(x.gross, x.t)


if __name__ == '__main__':
    with ProcessPoolExecutor(4) as pool: r = np.array(list(pool.map(shifted, range(60))))
    print(f'before costs, on average {r[:, 0].mean():+.1f} bp, from {r[:, 0].min():+.1f} to {r[:, 0].max():+.1f}; t mean {r[:, 1].mean():+.2f}, spread {r[:, 1].std():.2f}, highest {r[:, 1].max():.2f}')

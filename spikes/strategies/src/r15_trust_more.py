"""Research 15, decided after the results: the filter of r15_trust.py on coins it never learned from, and with shuffled lessons.
python src/r15_trust_more.py others | shuffled | parts"""
import sys
from concurrent.futures import ProcessPoolExecutor
from r15_trust import *

COLS = ['day move', 'week move', 'month move', 'calm', 'crowd', 'funding', 'risk %', 'last ten', 'distance', 'side']


def of(symbol):
    m = traded(symbol)
    rows = np.array(trades(m, False), float).reshape(-1, 13)
    ok = np.zeros(len(rows), bool)
    for a, z in m.live: ok |= (rows[:, 0] >= a) & (rows[:, 0] < z)
    return rows[ok & np.isfinite(rows).all(1)]


def clean(t): t = t[np.isfinite(t).all(1)]; return t[np.argsort(t[:, 0])]


if __name__ == '__main__':
    t = clean(np.array([r for c in MAJORS for r in trades(major(c), False)], float))
    yr = lambda x: pd.to_datetime(x[:, 0].astype('i8'), unit='ms').year.to_numpy()
    rng = np.random.default_rng(1)
    if sys.argv[1] == 'others':
        names = [s for s in sorted({s for v in universe().values() for s in v}) if s[:-4] not in MAJORS]
        with ProcessPoolExecutor(3) as pool: o = clean(np.concatenate(list(pool.map(of, names))))
        kept, every, luck = [], [], [np.zeros(0)] * 500
        for y in range(2022, 2027):
            past, now = t[t[:, 1] < ms(f'{y}-01-01')], o[yr(o) == y]
            s = learn(past[:, 3:], (past[:, 2] > 0).astype(float)); keep = s(now[:, 3:]) > np.median(s(past[:, 3:]))
            kept.append(now[keep, 2]); every.append(now[:, 2]); luck = [np.r_[q, rng.choice(now[:, 2], keep.sum(), replace=False)] for q in luck]
            print(y, f'all {now[:, 2].mean():+.2f} kept {now[keep, 2].mean():+.2f} ({keep.sum()} of {len(now)})')
        k, a = np.concatenate(kept), np.concatenate(every)
        print(f'other coins: all {a.mean():+.3f}, kept {k.mean():+.3f}, better than {np.mean(k.mean() > np.array([q.mean() for q in luck])):.0%} of random filters')
    if sys.argv[1] == 'shuffled':
        got = []
        for _ in range(60):
            k = []
            for y in range(2022, 2027):
                past, now = t[t[:, 1] < ms(f'{y}-01-01')], t[yr(t) == y]
                s = learn(past[:, 3:], rng.permutation((past[:, 2] > 0).astype(float))); k.append(now[s(now[:, 3:]) > np.median(s(past[:, 3:])), 2])
            got.append(np.concatenate(k).mean())
        print(f'lessons shuffled: kept {np.mean(got):+.3f} on average, best of 60 {np.max(got):+.3f} (real +0.353, everything +0.182)')
    if sys.argv[1] == 'parts':
        x = t[yr(t) >= 2022]; past = t[yr(t) < 2022]
        for i, c in enumerate(COLS):
            q = np.median(past[:, 3 + i]); hi, lo = x[x[:, 3 + i] > q, 2], x[x[:, 3 + i] <= q, 2]
            print(f'{c:11s} above {hi.mean():+.2f} ({len(hi)})  below {lo.mean():+.2f} ({len(lo)})')
        for y in (2022, 2026):
            p = t[t[:, 1] < ms(f'{y}-01-01')]; f = learn(p[:, 3:], (p[:, 2] > 0).astype(float)); mu, sd = p[:, 3:].mean(0), p[:, 3:].std(0)
            print(y, 'weights', {c: round(float(f((mu + sd * np.eye(10)[i])[None])[0] - f(mu[None])[0]), 2) for i, c in enumerate(COLS)})

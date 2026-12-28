"""Research 16: against a sharp move, near a moving average, with a stretched RSI. Rules in docs/research/16-rimbalzi-dopo-movimenti-bruschi.md.
python src/r16_bounce.py majors | top | check"""
import sys
from r15_lib import *

NEAR = {'move 3.5': dict(sharp=3.5), 'RSI 20/80': dict(rsi=20), 'half zone': dict(zone=.1), 'exit on average 20': dict(leave='mean'),
        'no stop, 24 candles': dict(leave='time'), 'after a turn': dict(turn=True), 'with the 200 days': dict(side='trend')}
PARTS = {'move only': dict(rsi=None, zone=None), 'move and RSI': dict(zone=None), 'far from averages': dict(far=True),
         'RSI and zone': dict(sharp=None), 'RSI only': dict(sharp=None, zone=None)}
VERSIONS = {'main': {}, **NEAR, **PARTS}


def wilder(x, n=14): return pd.Series(x).ewm(alpha=1 / n, adjust=False, min_periods=n).mean().to_numpy()


def rsi_of(c):
    d = np.diff(c, prepend=c[0])
    up, down = wilder(np.maximum(d, 0)), wilder(np.maximum(-d, 0))
    return 100 * up / np.maximum(up + down, 1e-12)


def true_range(b):
    p = np.r_[b.o[0], b.c[:-1]]
    return np.maximum(b.h, p) - np.minimum(b.l, p)


def known(b, x, end):
    """The last value of a longer candle already closed at `end`."""
    k = np.searchsorted(b.end, end, 'right') - 1
    return np.where(k >= 0, x[np.maximum(k, 0)], np.nan)


class Setup:
    """All a decision at the close of a candle may know."""
    def __init__(self, m, tf):
        b = self.b = m.bars(tf)
        mean = lambda b, n: pd.Series(b.c).rolling(n).mean().to_numpy()
        self.move = np.r_[np.full(4, np.nan), b.c[4:] / b.c[:-4] - 1]
        month = int(30 * DAY / TF[tf])
        self.z = self.move / pd.Series(self.move).rolling(month, min_periods=month // 2).std().shift(4).to_numpy()
        self.rsi = rsi_of(b.c)
        h4, d = m.bars('4h'), m.daily
        lines = [mean(b, 200)] + [known(x, mean(x, n), b.end) for x in (h4, d) for n in (50, 100, 200)]
        self.day200 = lines[-1]
        with np.errstate(all='ignore'): gap = np.fmin.reduce([np.abs(b.c - x) for x in lines])
        self.gap = gap / known(d, wilder(true_range(d)), b.end)
        self.mean20 = mean(b, 20)
        first = int(np.searchsorted(b.end, b.end[0] + 60 * DAY))
        self.ok = np.arange(b.n) >= first
        if m.live is not None:
            self.ok &= np.logical_or.reduce([(b.end >= a) & (b.end < z) for a, z in m.live])


    def wide(self, hit):
        """How far the price is from the extreme of the last 24 candles, on the side it comes from."""
        b = self.b
        top, low = pd.Series(b.h).rolling(24).max().to_numpy(), pd.Series(b.l).rolling(24).min().to_numpy()
        return np.where(hit > 0, top / b.c - 1, 1 - low / b.c)


def signals(s, sharp=2.5, rsi=30, zone=.2, far=False, turn=False, side=None, leave='half'):
    hit = np.where(s.z < -sharp, 1, np.where(s.z > sharp, -1, 0)) if sharp else np.where(s.rsi < 50, 1, -1)
    if rsi is not None: hit = np.where(((hit > 0) & (s.rsi < rsi)) | ((hit < 0) & (s.rsi > 100 - rsi)), hit, 0)
    if zone is not None: hit = np.where((s.gap > .2) if far else (s.gap <= zone), hit, 0)
    if side == 'trend': hit = np.where(np.sign(s.b.c - s.day200) == hit, hit, 0)
    hit = np.where(s.ok, hit, 0)
    move = np.abs(s.move) if sharp else s.wide(hit)
    if turn:  # the first candle, within four, that closes the way of the bounce
        out, size = np.zeros(len(hit), int), move.copy()
        for i in np.flatnonzero(hit):
            for j in range(i + 1, min(i + 5, len(hit))):
                if (s.b.c[j] - s.b.o[j]) * hit[i] > 0:
                    out[j], size[j] = hit[i], move[i]; break
        hit, move = out, size
    return hit, move


def trades(m, s, hit, move, leave='half', hold=24):
    """One at a time. Rows: entry time, side, gross return, financing, hours."""
    r, b = m.raw, s.b
    t, o, h, l = r[:, 0], r[:, 1], r[:, 2], r[:, 3]
    fund = pd.Series(m.daily.long, index=m.daily.day)
    start = np.searchsorted(t, b.end)
    out, busy = [], -1
    for i in np.flatnonzero(hit):
        a = start[i]
        if a >= len(t) - 1 or a < busy: continue
        z = min(int(np.searchsorted(t, b.end[i] + hold * TF[b.tf])), len(t) - 1)
        if z <= a: continue
        side, p = hit[i], o[a]
        x, at = o[z], z
        if leave != 'time':
            d = move[i] / 2
            goal, stop = p * (1 + side * d), p * (1 - side * d)
            if leave == 'mean':
                goal = s.mean20[i]
                if (goal - p) * side <= 0: continue
            hs, ls = h[a:z], l[a:z]
            lost = (ls <= stop) if side > 0 else (hs >= stop)
            won = (hs >= goal) if side > 0 else (ls <= goal)
            k = np.flatnonzero(lost | won)
            if len(k):
                at = a + k[0]
                x = (min(stop, o[at]) if side > 0 else max(stop, o[at])) if lost[k[0]] else goal
        length = (t[at] - t[a]) / DAY
        out.append((t[a], side, side * (x / p - 1), side * float(fund.get(int(t[a] // DAY), 0.)) * length, length * 24))
        busy = at + 1
    return pd.DataFrame(out, columns=['t', 'side', 'gross', 'fin', 'hours'])


def play(m, s, o):
    hit, move = signals(s, **o)
    x = trades(m, s, hit, move, o.get('leave', 'half'))
    x['cost'], x['coin'] = 2 * m.cost, m.name
    return x


def net(x, k=1.): return x.gross - k * x.cost - (x.fin if k else 0)


def t_of(x, k=1.):
    """Trades of the same day are one observation."""
    v = net(x, k)
    e = (v - v.mean()).groupby(x.t // DAY).sum()
    return v.mean() / (np.sqrt((e ** 2).sum()) / len(v)) if len(e) > 2 else np.nan


HEAD = f'{"":27}{"n":>6}{"win%":>6}{"real":>8}{"double":>8}{"free":>8}{"t":>7}{"20-23":>8}{"24-26":>8}{"long":>8}{"short":>8}{"hours":>7}'


def line(label, x):
    if len(x) < 5: return f'{label:27}{len(x):6}'
    v, cut = net(x), ms('2024-01-01')
    f = lambda k: 1e4 * v[k].mean() if k.any() else np.nan
    return (f'{label:27}{len(x):6}{100 * (v > 0).mean():6.0f}{1e4 * v.mean():8.1f}{1e4 * net(x, 2).mean():8.1f}{1e4 * net(x, 0).mean():8.1f}{t_of(x):7.2f}'
            f'{f(x.t < cut):8.1f}{f(x.t >= cut):8.1f}{f(x.side > 0):8.1f}{f(x.side < 0):8.1f}{x.hours.mean():7.1f}')


def placebo(ms_, setups, x, runs=200):
    """The same sides and distances at random moments: how often chance does as well."""
    rng, got, found = np.random.default_rng(16), [], [signals(s) for s in setups]
    for _ in range(runs):
        parts = []
        for m, s, (hit, move) in zip(ms_, setups, found):
            i = np.flatnonzero(hit)
            j = rng.choice(np.flatnonzero(s.ok), len(i), replace=False)
            h2, v2 = np.zeros_like(hit), np.zeros_like(move)
            h2[j], v2[j] = hit[i], move[i]
            y = trades(m, s, h2, v2); y['cost'] = 2 * m.cost
            parts.append(y)
        got.append(net(pd.concat(parts)).mean())
    return np.mean(np.array(got) < net(x).mean())


def report(markets, tfs, chance=False):
    for tf in tfs:
        setups = [Setup(m, tf) for m in markets]
        print(f'\n{tf}  (basis points a trade)\n{HEAD}')
        for label, o in VERSIONS.items():
            x = pd.concat([play(m, s, o) for m, s in zip(markets, setups)], ignore_index=True)
            print(line(label, x), flush=True)
            if label == 'main':
                main = x
                x.to_pickle(R15.parent / f'r16-{len(markets)}-{tf}.pkl')
                if len(markets) <= 3:
                    for c, y in x.groupby('coin'): print(line(f'   {c}', y))
                    print('   by year:', {int(k): (len(y), round(1e4 * net(y).mean(), 1)) for k, y in x.groupby(pd.to_datetime(x.t, unit='ms').dt.year)})
        if chance: print(f'   better than {100 * placebo(markets, setups, main):.0f}% of random moments')


def tossed(m, seed, bounce=0.):
    """BTC's own 5 minute candles with the direction of each one drawn by chance; with `bounce`, sharp falls and rises are partly given back."""
    rng, r = np.random.default_rng(seed), m.raw
    lo, lh, ll = np.zeros(len(r)), np.log(r[:, 2] / r[:, 1]), np.log(r[:, 3] / r[:, 1])
    lc, flip = np.log(r[:, 4] / r[:, 1]), rng.random(len(r)) < .5
    body = np.where(flip, -lc, lc)
    top, low = np.where(flip, -ll, lh), np.where(flip, -lh, ll)
    if bounce:
        four = pd.Series(body).rolling(48).sum().to_numpy()
        usual = pd.Series(four).rolling(8640).std().shift(48).to_numpy()
        push = np.where(np.abs(four / usual) > 2.5, -np.sign(four) * bounce, 0.)
        extra = np.nan_to_num(pd.Series(push).shift(1).rolling(12, min_periods=1).mean().to_numpy())
        body = body + extra; top = np.maximum(top, np.maximum(body, 0)); low = np.minimum(low, np.minimum(body, 0))
    # drift taken out so that a side is worth nothing by itself
    body = body - (np.exp(body).mean() - 1) if not bounce else body
    top, low = np.maximum(top, np.maximum(body, 0)), np.minimum(low, np.minimum(body, 0))
    base = 1e4 * np.exp(np.r_[0, np.cumsum(body)[:-1]])
    raw = np.column_stack([r[:, 0], base, base * np.exp(top), base * np.exp(low), base * np.exp(body), r[:, 5], r[:, 6]])
    return Market('BTC', raw, m.base, True, lambda b, gap: np.zeros(b.n))


if __name__ == '__main__':
    what, *tfs = sys.argv[1:]
    if what == 'majors': report([major(c) for c in MAJORS], tfs or ['5m', '15m', '1h', '4h'], True)
    if what == 'top': report([traded(s) for s in sorted({s for v in universe().values() for s in v})], tfs or ['15m', '1h', '4h'])
    if what == 'check':
        btc = major('BTC')
        if tfs:  # more draws of the versions with few trades
            for label in ('main', 'no stop, 24 candles', 'RSI and zone'):
                x = pd.concat([play(m, Setup(m, '1h'), VERSIONS[label]) for m in (tossed(btc, k) for k in range(10, 22))], ignore_index=True)
                print(line(f'1h {label}', x), 't free', round(t_of(x, 0), 2), flush=True)
            sys.exit()
        for bounce in (0., .0006):
            print('planted bounce' if bounce else 'random prices', '\n' + HEAD)
            for tf in ('15m', '1h'):
                for label in ('main', 'move only', 'no stop, 24 candles'):
                    parts = [play(m, Setup(m, tf), VERSIONS[label]) for m in (tossed(btc, k, bounce) for k in range(4))]
                    print(line(f'{tf} {label}', pd.concat(parts, ignore_index=True)), flush=True)
        m, s = btc, Setup(btc, '1h')   # nothing after the decision may change it
        cut = len(m.raw) // 2
        short = Market('BTC', m.raw[:cut], m.base, True, m.funding)
        a, b = signals(s)[0], signals(Setup(short, '1h'))[0]
        print('same signals without the future:', np.array_equal(a[:len(b) - 1], b[:-1]), int(np.abs(b).sum()))

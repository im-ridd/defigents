"""Research 16, second round: the data choose the parameters on 2020-2023, then one look at 2024-2026.
python src/r16_search.py <timeframe> [random <seed>] ; a seed from 900 on plants a real bounce"""
import itertools, sys
from r15_rules import interest
from r16_bounce import *

GOALS, STOPS, ENTRIES = (.1, .25, .5, 1.), (.5, 1., 2.), ('market', 'limit', 'turn')
EXITS = list(itertools.product(GOALS, STOPS))
MAKER, THROUGH, HOLD, WAIT = 1.5e-4, 2e-4, 24, 4
CUT = ms('2024-01-01')
FILTERS = dict(move=(0, 2.5, 4., 6.), rsi=(None, 30, 20), panic=('none', 'volume', 'interest'), zone=('none', 'levels', 'averages'),
               long_view=('none', 'trend', 'stretched'), way=('both', 'longs'))


def pivots(b, side=10, keep=12):
    """The last turning points known at the close of each candle: one row a candle."""
    top = pd.Series(b.h).rolling(2 * side + 1).max().to_numpy()
    low = pd.Series(b.l).rolling(2 * side + 1).min().to_numpy()
    at = np.arange(b.n) - side
    is_top = (at >= 0) & (b.h[np.maximum(at, 0)] == top)
    is_low = (at >= 0) & (b.l[np.maximum(at, 0)] == low)
    out, last = np.full((b.n, keep), np.nan), np.full(keep, np.nan)
    for i in range(b.n):
        for yes, x in ((is_top[i], b.h), (is_low[i], b.l)):
            if yes: last = np.r_[last[1:], x[at[i]]]
        out[i] = last
    return out


def events(m, tf, coin):
    """Every candle with a sharp move or a stretched RSI, with all that was known at its close."""
    s = Setup(m, tf); b = s.b
    side = np.where(np.isfinite(s.z) & (np.abs(s.z) > 2.5), -np.sign(np.nan_to_num(s.z)), np.where(s.rsi < 30, 1, np.where(s.rsi > 70, -1, 0))).astype(int)
    i = np.flatnonzero((side != 0) & s.ok)
    side, end = side[i], b.end[i]
    h4, d = m.bars('4h'), m.daily
    atr = known(d, wilder(true_range(d)), end)
    gap = np.full(len(i), np.inf)
    for x in (h4, d):
        k = np.searchsorted(x.end, end, 'right') - 1
        gap = np.fmin(gap, np.nanmin(np.nan_to_num(np.abs(pivots(x)[np.maximum(k, 0)] - b.c[i][:, None]), nan=np.inf), axis=1))
    month = int(30 * DAY / TF[tf])
    volume = pd.Series(b.v).rolling(4).sum()
    volume = (volume / volume.rolling(month).mean().shift(4)).to_numpy()[i]
    fell = np.zeros(len(i))
    if coin:
        raw = interest(coin)
        def at(t):
            k = np.maximum(np.searchsorted(raw[:, 0], t, 'right') - 1, 0)
            return np.where(np.abs(t - raw[k, 0]) < HOUR, raw[k, 1], np.nan)
        fell = np.nan_to_num(at(end - 300_000) / at(end - 300_000 - 4 * TF[tf]) - 1)
    r4 = known(h4, rsi_of(h4.c), end)
    up = known(d, d.c - pd.Series(d.c).rolling(50).mean().to_numpy(), end)
    wide = np.where(side > 0, s.wide(np.ones(b.n))[i], s.wide(-np.ones(b.n))[i])
    return b, i, pd.DataFrame(dict(t=end, side=side, z=np.nan_to_num(-s.z[i] * side), rsi=np.where(side > 0, s.rsi[i], 100 - s.rsi[i]), volume=np.nan_to_num(volume), fell=fell,
        levels=gap / atr, averages=s.gap[i], trend=np.sign(np.nan_to_num(up)) == side, stretched=np.where(side > 0, r4, 100 - r4) < 35, size=np.maximum(np.abs(s.move[i]), wide)))


def results(m, tf, b, i, f, entry):
    """Net of real costs, for every event and every exit: return, costs, and when it was over (5 minute candle)."""
    r, per = m.raw, TF[tf] // m.base
    o, h, l = r[:, 1], r[:, 2], r[:, 3]
    n, E = len(i), len(EXITS)
    gross, cost, over = np.full((n, E), np.nan), np.full((n, E), np.nan), np.zeros((n, E), 'i8')
    first = np.searchsorted(r[:, 0], b.end[i])
    side, size = f.side.to_numpy(), f['size'].to_numpy()
    if entry == 'turn':
        shift = np.zeros(n, int)
        for k in range(1, WAIT + 1):
            j = np.minimum(i + k, b.n - 1)
            shift = np.where((shift == 0) & ((b.c[j] - b.o[j]) * side > 0), k, shift)
        ok = shift > 0
        first = np.searchsorted(r[:, 0], b.end[np.minimum(i + shift, b.n - 1)])
    else: ok = np.ones(n, bool)
    length = HOLD * per
    ok &= first + length + WAIT * per + 1 < len(r)
    for part in np.array_split(np.flatnonzero(ok), max(1, ok.sum() * length // 400_000)):
        a, sd, sz = first[part], side[part][:, None], size[part][:, None]
        price = o[a]
        paid = np.full(len(part), m.cost)
        if entry == 'limit':
            price = o[a] * (1 - sd[:, 0] * sz[:, 0] / 4)
            w = a[:, None] + np.arange(WAIT * per)
            hit = np.where(sd > 0, l[w] < price[:, None] * (1 - THROUGH), h[w] > price[:, None] * (1 + THROUGH))
            got = hit.any(1)
            part, a, sd, sz, price = part[got], (a + hit.argmax(1))[got], sd[got], sz[got], price[got]
            if not len(part): continue
            paid = np.full(len(part), MAKER)
        w = a[:, None] + np.arange(length)
        good = np.where(sd > 0, h[w] / price[:, None] - 1, 1 - l[w] / price[:, None])   # best and worst of each candle, our way
        bad = np.where(sd > 0, l[w] / price[:, None] - 1, 1 - h[w] / price[:, None])
        start = np.where(sd > 0, o[w] / price[:, None] - 1, 1 - o[w] / price[:, None])
        if entry == 'limit': good[:, 0] = -1; start[:, 0] = 0
        end = sd[:, 0] * (o[a + length] / price - 1)
        rows = np.arange(len(part))
        lost = {q: bad <= -q * sz for q in STOPS}
        won = {g: good >= g * sz + THROUGH for g in GOALS}
        find = lambda x: np.where(x.any(1), x.argmax(1), length)
        lost, won = {q: find(x) for q, x in lost.items()}, {g: find(x) for g, x in won.items()}
        for e, (g, q) in enumerate(EXITS):
            L, W = lost[q], won[g]
            x = np.where((L <= W) & (L < length), np.minimum(-q * sz[:, 0], start[rows, np.minimum(L, length - 1)]), np.where(W < L, g * sz[:, 0], end))
            gross[part, e] = x
            cost[part, e] = paid + np.where((W < L), MAKER, m.cost)
            over[part, e] = a + np.minimum(np.minimum(L, W), length)
    return gross, cost, over, first


def mask(f, o):
    k = f.z.to_numpy() > o['move'] if o['move'] else np.ones(len(f), bool)
    if o['rsi']: k &= f.rsi.to_numpy() < o['rsi']
    if o['panic'] == 'volume': k &= f.volume.to_numpy() >= 3
    if o['panic'] == 'interest': k &= f.fell.to_numpy() <= -.02
    if o['zone'] != 'none': k &= f[o['zone']].to_numpy() <= .2
    if o['long_view'] != 'none': k &= f[o['long_view']].to_numpy()
    if o['way'] == 'longs': k &= f.side.to_numpy() > 0
    return k


def grid():
    for v in itertools.product(*FILTERS.values()):
        o = dict(zip(FILTERS, v))
        if o['move'] or o['rsi']: yield o


def score(x, day):
    """Mean and t of every column; the trades of a day are one observation. Rows in order of day."""
    ok = np.isfinite(x)
    n = ok.sum(0)
    x = np.where(ok, x, 0)
    mean = x.sum(0) / np.maximum(n, 1)
    e = np.add.reduceat(np.where(ok, x - mean, 0), np.flatnonzero(np.r_[True, day[1:] != day[:-1]]), axis=0)
    return n, mean, mean / (np.sqrt((e ** 2).sum(0)) / np.maximum(n, 1) + 1e-12)


def one_at_a_time(f, gross, cost, over, first, e, keep):
    rows = []
    for c in f.coin.unique():
        busy = -1
        for j in np.flatnonzero(keep & (f.coin == c).to_numpy() & np.isfinite(gross[:, e])):
            if first[j] < busy: continue
            rows.append(j); busy = over[j, e]
    x = f.iloc[rows][['t', 'side', 'coin']].copy()
    x['gross'], x['cost'], x['fin'], x['hours'] = gross[rows, e], cost[rows, e] / 1, 0., (over[rows, e] - first[rows]) / 12
    return x


def show(label, x):
    if len(x) < 5: return print(f'{label:12}{len(x):6} too few')
    v = net(x)
    coins = {c: (len(y), round(1e4 * net(y).mean(), 1)) for c, y in x.groupby('coin')}
    print(f'{label:12}{len(x):6} trades, won {100 * (v > 0).mean():.0f}%, real {1e4 * v.mean():.1f}, double {1e4 * net(x, 2).mean():.1f}, free {1e4 * net(x, 0).mean():.1f}, '
          f't {t_of(x):.2f}, average win {1e4 * v[v > 0].mean():.0f}, average loss {1e4 * v[v <= 0].mean():.0f}, worst {1e4 * v.min():.0f}, {coins}')


def load(tf, seed=None):
    markets = [major(c) for c in MAJORS] if seed is None else [tossed(major('BTC'), seed + k, .0006 if seed >= 900 else 0.) for k in range(3)]
    fs, parts = [], {e: [] for e in ENTRIES}
    for c, m in zip(MAJORS, markets):
        b, i, f = events(m, tf, c if seed is None else None)
        f['coin'] = c
        fs.append(f)
        for e in ENTRIES: parts[e].append(results(m, tf, b, i, f, e))
        m.cache.clear()
    f = pd.concat(fs, ignore_index=True)
    order = np.argsort(f.t.to_numpy(), kind='stable')
    return f.iloc[order].reset_index(drop=True), {e: [np.concatenate(x)[order] for x in zip(*p)] for e, p in parts.items()}


def search(tf, seed=None):
    f, got = load(tf, seed)
    day = (f.t // DAY).to_numpy()
    old = (f.t < CUT).to_numpy()
    rows = []
    for o in grid():
        k = mask(f, o)
        a, z = k & old, k & ~old
        if a.sum() < 100: continue
        for entry in ENTRIES:
            g, c = got[entry][:2]
            n, mean, t = score((g - c)[a], day[a])
            n2, mean2, t2 = score((g - c)[z], day[z]) if z.sum() > 5 else (np.zeros(len(EXITS)),) * 3
            free = score(g[a], day[a])[1]
            for e, (goal, stop) in enumerate(EXITS):
                if n[e] >= 100: rows.append(dict(**o, entry=entry, goal=goal, stop=stop, e=e, n=n[e], mean=1e4 * mean[e], t=t[e], free=1e4 * free[e], n2=n2[e], mean2=1e4 * mean2[e], t2=t2[e]))
    r = pd.DataFrame(rows).sort_values('t', ascending=False).reset_index(drop=True)
    free_by = {k: round(float(v), 1) for k, v in r.groupby('entry').free.mean().items()}
    print(f'{tf} {"random prices " + str(seed) if seed is not None else "BTC, ETH, SOL"}: {len(f)} events, {len(r)} versions; positive in 2020-23 {100 * (r["mean"] > 0).mean():.0f}%, '
          f'in 2024-26 {100 * (r.mean2 > 0).mean():.0f}%, in both {100 * ((r["mean"] > 0) & (r.mean2 > 0)).mean():.1f}%; best t {r.t[0]:.2f}; without costs, by entry: {free_by}')
    top = r.head(100)
    print(f'the best 100: 2020-23 mean {top["mean"].mean():.1f}, 2024-26 mean {top.mean2.mean():.1f}, still positive {(top.mean2 > 0).sum()}')
    if seed is not None: return
    r.to_pickle(OUT / 'r16' / f'search-{tf}.pkl')
    pd.set_option('display.width', 250); pd.set_option('display.max_columns', 30)
    print(top.head(5).round(2).to_string())
    best = r.iloc[0]
    k = mask(f, {**best[list(FILTERS)], 'rsi': None if pd.isna(best.rsi) else best.rsi})
    x = one_at_a_time(f, *got[best.entry], int(best.e), k)
    show('chosen on', x[x.t < CUT]); show('VERIFIED', x[x.t >= CUT])
    small = r[(r.goal == .1) & (r.stop == 2.) & (r.entry == 'market') & (r.move == 2.5) & (r.rsi == 30) & (r.panic == 'none') & (r.zone == 'levels') & (r.long_view == 'none') & (r.way == 'both')]
    if len(small):
        s = small.iloc[0]
        show('small goal', one_at_a_time(f, *got['market'], int(s.e), mask(f, s)))


if __name__ == '__main__':
    search(sys.argv[1], int(sys.argv[3]) if len(sys.argv) > 3 else None)

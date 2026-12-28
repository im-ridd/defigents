"""Research 15, part B: the sides each idea wants. Every function gets a market and a candle length and returns (candles, side, scale or None).
MAIN is the version that decides; NEAR its neighbours, all listed in the document before the first result."""
import json
import numpy as np
import pandas as pd
from r15_lib import *

roll = lambda x, n: pd.Series(x).rolling(n)
high_before = lambda b, n: roll(b.h, n).max().shift(1).to_numpy()
low_before = lambda b, n: roll(b.l, n).min().shift(1).to_numpy()
per_day = lambda m, b: DAY / TF[b.tf] if m.crypto else (23 if m.name not in FX else 24) * HOUR / TF[b.tf]


def past(c, n):
    out = np.full(len(c), np.nan)
    out[n:] = np.sign(c[n:] - c[:-n])
    return out


def states(enter_long, enter_short, leave_long, leave_short):
    """-1, 0 or 1 through time: an entry wins over an exit on the same candle."""
    out, s, last = np.zeros(len(enter_long)), 0, 0
    for i in np.flatnonzero(enter_long | enter_short | leave_long | leave_short):
        new = 1 if enter_long[i] else -1 if enter_short[i] else 0 if (s > 0 and leave_long[i]) or (s < 0 and leave_short[i]) else s
        if new != s: out[last:i] = s; s, last = new, i
    out[last:] = s
    return out


def breaks(b, n=55, x=20, up=True, down=True):
    c = b.c
    return states((c > high_before(b, n)) & up, (c < low_before(b, n)) & down, c < low_before(b, x), c > high_before(b, x))


def daily_value(m, b, values):
    """A figure of each closed day, known from the close of that day's last candle."""
    d = pd.Series(values, index=m.daily.day)
    closed = np.r_[b.day[1:] != b.day[:-1], True]
    before = d.shift(1).reindex(b.day).to_numpy()
    return np.where(closed, d.reindex(b.day).to_numpy(), before)


def above(m, b, n=200):
    d = m.daily
    return np.nan_to_num(daily_value(m, b, (d.c > roll(d.c, n).mean().to_numpy()).astype(float))) > 0


# ---- B1 to B3
def trend(m, tf, mult=1, longs=False, how='signs'):
    b = m.bars(tf)
    if how == 'break': s = breaks(b)
    elif how == 'ema':
        e = lambda n: pd.Series(b.c).ewm(span=n, adjust=False).mean().to_numpy()
        s = np.sign(e(16) - e(64)); s[:64] = 0
    else:
        s = np.mean([past(b.c, n * mult) for n in ((4, 12, 24) if tf == '1w' else (20, 60, 120))], axis=0)
        if tf == '1w' and mult == 1: pass
    return b, np.maximum(s, 0) if longs else s


def agree(m, tf, mult=1, week=True, longs=False):
    b, d = m.bars(tf), m.daily
    s = past(b.c, 30 * mult) + np.nan_to_num(daily_value(m, b, past(d.c, 20 * mult)))
    need = 2
    if week:
        w = m.bars('1w')
        known = pd.Series(past(w.c, 8 * mult), index=(w.clock // DAY + 3) // 7).shift(1).reindex((b.day + 3) // 7).to_numpy()
        s, need = s + np.nan_to_num(known), 3
    s = np.where(s >= need, 1, np.where(s <= -need, -1, 0))
    return b, np.maximum(s, 0) if longs else s


def yesterday(m, tf, k=.5, longs=False, more=False):
    b, d = m.bars(tf), m.daily
    span = pd.Series(d.h - d.l, index=d.day).shift(1).reindex(b.day).to_numpy()
    start = pd.Series(d.o, index=d.day).reindex(b.day).to_numpy()
    hit = np.where(b.c > start + k * span, 1., np.where(b.c < start - k * span, -1., np.nan))
    if longs: hit[hit < 0] = 0
    last = np.r_[b.day[1:] != b.day[:-1], True]
    if more:  # kept through the day after, unless a new break comes
        s = pd.Series(hit).ffill()
        when = pd.Series(np.where(np.isfinite(hit), b.day, np.nan)).ffill().to_numpy()
        order = pd.Series(d.day, index=d.day).shift(1).reindex(b.day).to_numpy()
        return b, np.where((when == b.day) | ((when == order) & ~last), s, 0)
    s = pd.Series(hit).groupby(b.day).ffill().fillna(0).to_numpy(copy=True)
    s[last] = 0
    return b, s


# ---- the stock exchange's hours
def session(m, b):
    zone, a, z = SESSION[m.name]
    w = local(b.end, zone)
    return (w // DAY).astype(int), (w % DAY) // 60_000, a, z


def opening(m, tf, first=30, longs=False, other=True, noise=False):
    b = m.bars(tf)
    day, minute, a, z = session(m, b)
    inside = (minute > a) & (minute <= z)
    s = np.zeros(b.n)
    f = pd.DataFrame(dict(d=day, m=minute, o=b.o, h=b.h, l=b.l, c=b.c))[inside]
    if noise:
        start = f.groupby('d').o.transform('first')
        close = f.groupby('d').c.last().shift(1).reindex(f.d).to_numpy()
        move = (f.c / start - 1).abs().to_frame('x').assign(d=f.d, m=f.m)
        usual = move.pivot_table(index='d', columns='m', values='x').rolling(14, min_periods=12).mean().shift(1)
        u = usual.stack(future_stack=True).reindex(pd.MultiIndex.from_arrays([f.d, f.m])).to_numpy()
        up, low = np.fmax(start, close) * (1 + u), np.fmin(start, close) * (1 - u)
        x = np.where(f.c > up, 1., np.where(f.c < low, -1., 0.))
        x[(f.m == z).to_numpy()] = 0
        s[f.index] = x
        return b, s
    early = f.m <= a + first
    top = f.h.where(early).groupby(f.d).transform('max').to_numpy()
    low = f.l.where(early).groupby(f.d).transform('min').to_numpy()
    full = f.m.where(early).groupby(f.d).transform('max').to_numpy() == a + first
    c, late, d, end = f.c.to_numpy(), ~early.to_numpy() & full, f.d.to_numpy(), (f.m >= z).to_numpy()
    out, side, today, done = np.zeros(len(f)), 0, None, False
    for i in range(len(f)):
        if d[i] != today: side, today, done = 0, d[i], False
        if late[i]:
            if side == 0 and not done:
                side = 1 if c[i] > top[i] else -1 if c[i] < low[i] and not longs else 0
                done = side != 0
            elif side and other and ((side > 0 and c[i] < low[i]) or (side < 0 and c[i] > top[i])): side = 0
        out[i] = 0 if end[i] else side
        if end[i]: side, done = 0, True
    s[f.index] = out
    return b, s


def night(m, tf, which='night'):
    b = m.bars(tf)
    day, minute, a, z = session(m, b)
    out = (minute >= z) | (minute < a)
    if which == 'day': return b, (~out & (minute >= a)).astype(float)
    if which == 'weekend':
        wd = (day + 3) % 7
        return b, (((wd == 4) & (minute >= z)) | (wd > 4) | ((wd == 0) & (minute < a))).astype(float)
    s = out.astype(float)
    if which == 'after a fall':
        f = pd.Series(b.c)[minute == z]; f.index = day[minute == z]
        fell = (f.diff() < 0).astype(float).where(f.diff().notna())
        key = np.where(minute >= z, day, day - 1)
        s *= np.nan_to_num(fell.reindex(range(int(day[0]) - 1, int(day[-1]) + 1)).ffill(limit=4).reindex(key).to_numpy())
    if which == 'above 200': s *= above(m, b)
    return b, s


def last_half_hour(m, tf, by='first', start=30, big=False, longs=False):
    b = m.bars(tf)
    day, minute, a, z = session(m, b)
    at = lambda x: pd.Series(b.c[minute == x], index=day[minute == x])
    close = at(z).shift(1) if len(at(z)) else at(z)
    t = pd.concat([close, at(a + 30), at(z - start)], axis=1, keys=['p', 'f', 'l']).sort_index()
    t['p'] = at(z).reindex(t.index).ffill().shift(1)
    move = (t.f if by == 'first' else t.l) / t.p - 1
    s = np.sign(move)
    if big: s = s.where(move.abs() > move.abs().rolling(30).mean().shift(1), 0)
    if longs: s = s.clip(lower=0)
    out = np.zeros(b.n)
    k = (minute >= z - start) & (minute < z)
    out[k] = s.reindex(day[k]).to_numpy()
    return b, out


# ---- B7 to B9: what the price does not say
def buyers(m, b, n=5):
    share = roll(b.buy, n).sum() / roll(b.v, n).sum()
    k = int(30 * DAY / TF[b.tf])
    return ((share - share.rolling(k).mean()) / share.rolling(k).std()).to_numpy()


def taker(m, tf, use='with', n=55, x=20):
    b = m.bars(tf)
    if use == 'none': return b, breaks(b, n, x)
    z = np.nan_to_num(buyers(m, b))
    if use == 'alone':
        hit = pd.Series(np.where(z > 1.5, 1., np.where(z < -1.5, -1., np.nan)))
        return b, hit.ffill(limit=7).fillna(0).to_numpy()
    if use == 'against': return b, breaks(b, n, x, z < -1, z > 1)
    return b, breaks(b, n, x, z > 1, z < -1)


@lru_cache(maxsize=3)
def interest(coin):
    raw = np.fromfile(OUT / 'context' / f'{coin}-interest.f64', '<f8').reshape(-1, 3)
    raw = raw[(raw[:, 1] > 0)]
    return raw[np.argsort(raw[:, 0], kind='stable')]


def open_interest(m, tf, use='up', n=55, x=20):
    b = m.bars(tf)
    raw = interest(m.name)
    def at(t):
        k = np.searchsorted(raw[:, 0], t, 'right') - 1
        ok = (k >= 0) & (t - raw[np.maximum(k, 0), 0] < 2 * HOUR)
        return np.where(ok, raw[np.maximum(k, 0), 1], np.nan)
    end = b.end - 300_000  # the last reading surely public at the close
    change = at(end) / at(end - DAY) - 1
    known = np.isfinite(change)
    ok = {'up': change > 0, 'down': change < 0, 'over 2%': change > .02, 'none': known}[use]
    return b, breaks(b, n, x, ok, ok)


@lru_cache(maxsize=2)
def premium_of(symbol): return np.load(R15 / 'study' / f'{symbol}-premium.npy')


def premium(m, tf, hours=24, level=2., follow_it=False, longs=False):
    b = m.bars(tf)
    raw = premium_of(m.symbol)
    s = pd.Series(raw[:, 4], index=(raw[:, 0] // HOUR).astype(int) + 1)
    s = s[~s.index.duplicated()].reindex(range(int(s.index[0]) if len(s) else 0, int(raw[-1, 0] // HOUR) + 2))
    a = s.rolling(hours, min_periods=int(hours * .8)).mean()
    z = ((a - a.rolling(720, min_periods=600).mean()) / a.rolling(720, min_periods=600).std()).reindex(b.end // HOUR).to_numpy()
    z = np.nan_to_num(z)
    s = states(z < -level, z > level, z >= 0, z <= 0)
    if follow_it: s = -s
    return b, np.maximum(s, 0) if longs else s


# ---- B11 to B14
def fed(m, tf, when='before'):
    b = m.bars(tf)
    days = json.loads((R15 / 'study' / 'events.json').read_text())['fed']
    # The hour of the statement: 14:00 in New York since 2013; until 2012 it could be 12:30, so the position closes at 12:00.
    at = np.array([pd.Timestamp(f'{d} {"14:00" if d >= "2013" else "12:00"}', tz='America/New_York').value // 1_000_000 for d in days])
    s = np.zeros(b.n)
    for t in at:
        if when == 'before': s[(b.end >= t - DAY) & (b.end < t)] = 1
        else:
            i, j = np.searchsorted(b.end, t, 'right') - 1, np.searchsorted(b.end, t + HOUR, 'right') - 1
            if i < 0 or j <= i or b.end[j] - t > 3 * HOUR: continue
            s[(b.end >= b.end[j]) & (b.end < t + 25 * HOUR)] = np.sign(b.c[j] - b.c[i])
    return b, s


def month_end(m, tf, before=1, after=3, only=None):
    b = m.bars(tf)
    month = pd.to_datetime(b.day * DAY, unit='ms')
    key = month.year * 12 + month.month
    g = pd.Series(1, index=range(b.n)).groupby(key)
    rank, left = g.cumsum().to_numpy(), g.transform('size').to_numpy() - g.cumsum().to_numpy()
    # `held` days: the last `before` of a month and the first `after` of the next; the side is known the evening before each.
    held = (rank <= after) | (left < before)
    if len(held) < 40: held[:] = False
    s = np.r_[held[1:], False].astype(float)
    if only == 'rest': s = 1 - s
    if only == 'above 200': s *= above(m, b)
    return b, s


def calm(m, tf, only=None, days=30, cap=3.):
    b = m.bars(tf)
    s = np.ones(b.n)
    if only == 'above 200': s *= above(m, b)
    return b, s, m.scale(b, n=days, cap=cap)


SPX = {}


def wall_street(m, tf, against=False, level=1., keep=1, overnight=False):
    """The last S&P 500 candle inside New York's hours, traded on a coin."""
    b = m.bars(tf)
    if tf not in SPX:
        spx = SPX.setdefault('market', study('SPX'))
        x = spx.bars(tf)
        day, minute, a, z = session(spx, x)
        inside = (minute > a) & (minute <= z)
        r = pd.Series(np.log(x.c / x.o))[inside]
        per = int(30 * (z - a) / (TF[tf] / 60_000))
        hour = pd.Series((r / r.rolling(per).std()).to_numpy(), index=x.end[inside])
        f = pd.DataFrame(dict(d=day, e=x.end, c=x.c, m=minute))
        f = f[f.m == z].set_index('e').c
        SPX[tf] = hour, np.log(f).diff()
    hour, whole = SPX[tf]
    if overnight:  # from New York's close to its next opening, 17 and a half hours at most
        x = whole.dropna()
        k = np.searchsorted(x.index, b.end, 'right') - 1
        fresh = (k >= 0) & (b.end - x.index.to_numpy()[np.maximum(k, 0)] < 17 * HOUR)
        return b, np.where(fresh, np.sign(x.to_numpy()[np.maximum(k, 0)]), 0)
    z = hour.reindex(b.end).to_numpy()
    if tf == '1h': # New York's sessions start at the half hour: the S&P candle of the clock hour is used, all inside the session
        pass
    s = pd.Series(np.where(z > level, 1., np.where(z < -level, -1., np.nan)))
    s = (s.ffill(limit=keep - 1) if keep > 1 else s).fillna(0).to_numpy()
    return b, -s if against else s


BOTH, COINS, TOP = 'both', 'coins', 'top'
IDEAS = {
    'B1': dict(f=trend, main='1d', tfs=['5m', '15m', '30m', '1h', '4h', '1d', '1w'], on=BOTH,
               near={'windows x2': dict(mult=2), 'longs only': dict(longs=True), 'break 55/20': dict(how='break'), 'averages 16/64': dict(how='ema')}),
    'B2': dict(f=agree, main='4h', tfs=['4h'], on=BOTH, near={'no week': dict(week=False), '1h candles': dict(tf='1h'), 'longs only': dict(longs=True), 'windows x2': dict(mult=2)}),
    'B3': dict(f=yesterday, main='1h', tfs=['15m', '30m', '1h'], on=BOTH, near={'0.3': dict(k=.3), '0.8': dict(k=.8), 'longs only': dict(longs=True), 'a day more': dict(more=True)}),
    'B4': dict(f=opening, main='15m', tfs=['5m', '15m', '30m'], on='SPX', near={'60 minutes': dict(first=60), 'longs only': dict(longs=True), 'no other side': dict(other=False), 'noise area': dict(noise=True)}),
    'B5': dict(f=night, main='30m', tfs=['30m'], on='SPX', near={'by day': dict(which='day'), 'after a fall': dict(which='after a fall'), 'above 200': dict(which='above 200'), 'weekend': dict(which='weekend')}),
    'B6': dict(f=last_half_hour, main='30m', tfs=['30m'], on='SPX', near={'by the day so far': dict(by='day'), 'last hour': dict(start=60), 'big moves': dict(big=True), 'longs only': dict(longs=True)}),
    'B7': dict(f=taker, main='1h', tfs=['15m', '1h', '4h'], on=TOP, near={'no filter': dict(use='none'), 'against': dict(use='against'), '20/10': dict(n=20, x=10), 'buyers alone': dict(use='alone')}),
    'B8': dict(f=open_interest, main='1h', tfs=['1h', '4h'], on='majors', near={'falling': dict(use='down'), 'over 2%': dict(use='over 2%'), '20/10': dict(n=20, x=10), 'no filter': dict(use='none')}),
    'B9': dict(f=premium, main='1h', tfs=['1h', '4h'], on=TOP, near={'with the crowd': dict(follow_it=True), '1 deviation': dict(level=1.), 'longs only': dict(longs=True), '72 hours': dict(hours=72)}),
    'B11': dict(f=fed, main='1h', tfs=['1h'], on=BOTH, near={'after, first hour': dict(when='after')}),
    'B12': dict(f=month_end, main='1d', tfs=['1d'], on=BOTH, near={'from the day before': dict(before=2), 'to the fifth': dict(after=5), 'above 200': dict(only='above 200'), 'rest of the month': dict(only='rest')}),
    'B13': dict(f=wall_street, main='1h', tfs=['15m', '1h'], on=TOP, near={'against': dict(against=True), '2 deviations': dict(level=2.), '4 candles': dict(keep=4), 'overnight': dict(overnight=True)}),
    'B14': dict(f=calm, main='1d', tfs=['1d'], on=BOTH, near={'above 200': dict(only='above 200'), '10 days': dict(days=10), '60 days': dict(days=60), 'at most once': dict(cap=1.)}),
}


def versions(name):
    """Every version of an idea: (label, candle length, options, is it the main one)."""
    i = IDEAS[name]
    for tf in i['tfs']:
        yield f'{tf} main', tf, {}, tf == i['main']
        for label, o in i['near'].items():
            if 'tf' in o: yield f'{o["tf"]} main*', o['tf'], {}, False
            else: yield f'{tf} {label}', tf, o, False


def play(m, name, tf, o):
    got = IDEAS[name]['f'](m, tf, **o)
    return follow(m, *got)

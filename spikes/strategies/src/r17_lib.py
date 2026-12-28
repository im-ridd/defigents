"""Research 17: phases of the market, seven simple choices on daily closes, and the account that changes choice with the phase."""
import pickle
import numpy as np
import pandas as pd
from r15_lib import OUT, daily_funding, dayno, figures

HERE = OUT / 'r17'
MAPS = {'F1 direction': ['fall', 'side', 'rise'], 'F2 agitation': ['calm', 'agitated'],
        'F3 both': ['below calm', 'below agitated', 'above calm', 'above agitated'], 'F4 four years': ['year 1', 'year 2', 'year 3', 'year 4']}
CHOICES = ['hold', 'trend', 'trend longs', 'break 55/20', 'dips RSI2', 'reversion', 'nothing']
roll = lambda x, n, k=None: pd.Series(x).rolling(n, min_periods=k)
year_of = lambda day: day.astype('datetime64[D]').astype('datetime64[Y]').astype(int) + 1970


def phases(day, close, per_year):
    """{map: phase at each close, -1 while unknown}, from closes up to that one; F4 is the phase of the day itself."""
    f, s = roll(close, 50).mean().to_numpy(), roll(close, 200).mean().to_numpy()
    r = pd.Series(np.log(close)).diff()
    vol = r.rolling(30).std()
    usual = vol.rolling(3 * per_year, min_periods=per_year).median().to_numpy()
    vol = vol.to_numpy()
    known, moved = np.isfinite(s), np.isfinite(usual)
    one = np.where((close > s) & (f > s), 2, np.where((close < s) & (f < s), 0, 1))
    two = (vol > usual).astype(int)
    return {'F1 direction': np.where(known, one, -1), 'F2 agitation': np.where(moved, two, -1),
            'F3 both': np.where(known & moved, 2 * (close > s) + two, -1), 'F4 four years': (year_of(day) - 1) % 4}


def rsi(c, n):
    d = np.diff(c, prepend=c[0])
    e = lambda x: pd.Series(x).ewm(alpha=1 / n, adjust=False).mean().to_numpy()
    return 100 - 100 / (1 + e(np.maximum(d, 0)) / np.maximum(e(np.maximum(-d, 0)), 1e-12))


def states(up, down, leave_up, leave_down):
    out, s = np.zeros(len(up)), 0
    for i in range(len(up)):
        s = 1 if up[i] else -1 if down[i] else 0 if (s > 0 and leave_up[i]) or (s < 0 and leave_down[i]) else s
        out[i] = s
    return out


def sides(c):
    sign = lambda n: np.r_[np.zeros(n), np.sign(c[n:] - c[:-n])]
    trend = (sign(20) + sign(60) + sign(120)) / 3
    top, low = (lambda n: roll(c, n).max().shift(1).to_numpy()), (lambda n: roll(c, n).min().shift(1).to_numpy())
    breaks = states(c > top(55), c < low(55), c < low(20), c > top(20))
    quick, no = rsi(c, 2), np.zeros(len(c), bool)
    dips = states((quick < 5) & (c > roll(c, 200).mean().to_numpy()), no, c > roll(c, 5).mean().to_numpy(), no)
    mid, sd, slow = roll(c, 20).mean().to_numpy(), roll(c, 20).std(ddof=0).to_numpy(), rsi(c, 14)
    back = states((c < mid - 2 * sd) & (slow < 30), (c > mid + 2 * sd) & (slow > 70), c >= mid, c <= mid)
    return np.column_stack([np.ones(len(c)), trend, np.maximum(trend, 0), breaks, dips, back, np.zeros(len(c))])


def steady(want, side):
    """Size is touched when the side changes or the right size has moved by more than a quarter."""
    out, w, last = np.empty(len(want)), 0., 0.
    for i in range(len(want)):
        x, s = want[i], side[i]
        if s != last or x == 0 or w == 0 or abs(x / w - 1) > .25: w, last = x, s
        out[i] = w
    return out


class Line:
    """A market on daily closes: what each choice holds during each day (decided at the close before) and what the day gave."""
    def __init__(self, name, ret, late=0):
        self.name, self.crypto = name, name == 'BTC'
        self.day, self.r = ret.index.to_numpy().astype(int), ret.to_numpy()
        close, per = np.cumprod(1 + self.r), 365 if self.crypto else 252
        vol = pd.Series(np.log(close)).diff().rolling(30, min_periods=24).std().to_numpy() * np.sqrt(per)
        size = np.nan_to_num(np.minimum(3, .20 / np.maximum(vol, 1e-9)))
        s = np.nan_to_num(sides(close))
        held = np.column_stack([steady(s[:, k] * size, s[:, k]) for k in range(s.shape[1])])
        lag = 1 + late
        self.held = np.vstack([np.zeros((lag, held.shape[1])), held[:-lag]])
        self.cost = 6.5e-4 if self.crypto else 2e-4
        self.fin = np.zeros(len(self.r))
        if self.crypto:
            self.fin[:] = .10 / 365
            class B: tf, day = '1d', self.day
            new = self.day >= dayno('2020-01-01')
            self.fin[new] = daily_funding('BTCUSDT')(B, np.ones(len(self.day)))[new]
        self.year = year_of(self.day)
        at = phases(self.day, close, per)
        self.phase = {k: (v if k.startswith('F4') else np.r_[-1, v[:-1]]) for k, v in at.items()}  # known the day before
        self.net = np.column_stack([self.account(self.held[:, k]) for k in range(held.shape[1])])
        self.twice = np.column_stack([self.account(self.held[:, k], 2) for k in range(held.shape[1])])

    def account(self, pos, costs=1):
        """Shorts of BTC pay nothing and get nothing before 2020; the real funding after."""
        paid = np.where((pos < 0) & (self.day < dayno('2020-01-01')), 0, pos * self.fin)
        return pos * self.r - np.abs(np.diff(pos, prepend=0.)) * self.cost * costs - paid


def lines(names=None, late=0):
    d = pickle.load(open(HERE / 'daily.pkl', 'rb'))['markets']
    return [Line(k, s, late) for k, s in d.items() if names is None or k in names]


def sums(line, phase, n, years, table=None):
    """Per year, phase and choice: days, sum and sum of squares of the net returns."""
    table = line.net if table is None else table
    ok = phase >= 0
    key = (line.year[ok] - years[0]) * n + phase[ok]
    size = len(years) * n
    add = lambda x: np.column_stack([np.bincount(key, x[ok, k], size) for k in range(table.shape[1])]).reshape(len(years), n, -1)
    return np.bincount(key, minlength=size).reshape(len(years), n), add(table), add(table ** 2)


def best(count, one, two, least=250):
    """For every year the best choice of the days before it (-1: none can be made); `nothing` is the last one and has a Sharpe of 0."""
    c, a, b = (np.cumsum(x, axis=0) - x for x in (count, one, two))
    with np.errstate(all='ignore'):
        mean = a / c[..., None]
        s = mean / np.sqrt(np.maximum(b / c[..., None] - mean ** 2, 1e-18))
    s[..., -1] = 0
    return np.where(c >= least, np.argmax(np.where(np.isfinite(s), s, -9), axis=-1), -1), s


def switch(line, phase, by_phase, always, years):
    y = line.year - years[0]
    pick = np.where(phase >= 0, by_phase[y, np.maximum(phase, 0)], -1)
    return np.where(pick < 0, always[y], pick)


def spans(phase, which, least=10):
    """The stretches of a phase of at least so many days, as (first, last + 1)."""
    on = np.r_[False, phase == which, False].astype(int)
    a, z = np.flatnonzero(np.diff(on) == 1), np.flatnonzero(np.diff(on) == -1)
    return [(i, j) for i, j in zip(a, z) if j - i >= least]


def at_ten(s):
    """The same series with a volatility of 10% a year."""
    f = figures(s)
    return s * (.10 / f['vol']) if f['vol'] else s

"""Research 15, data. Rules in docs/research/15-strategie-su-piu-mercati.md.
python src/r15_fetch.py histdata [market...] | coins15 | premium | spot | shares | french | events
Files go to output/r15/study or output/r15/sealed as .npy, rows of [start ms UTC, open, high, low, close, volume, taker buys].
A file that exists is kept. Of sealed files only dates, rows and holes are ever printed here."""
import calendar, datetime as dt, io, json, re, sys, time, urllib.error, urllib.parse, urllib.request, zipfile, zlib
from concurrent.futures import ThreadPoolExecutor
from http.cookiejar import CookieJar
from pathlib import Path
import numpy as np

OUT = Path(__file__).resolve().parent.parent / 'output'
R15 = OUT / 'r15'
DAY, MIN5 = 86_400_000, 300_000
UA = {'User-Agent': 'Mozilla/5.0'}
END = int(dt.datetime(2026, 12, 23, tzinfo=dt.timezone.utc).timestamp() * 1000)
CUT = int(dt.datetime(2024, 1, 1, tzinfo=dt.timezone.utc).timestamp() * 1000)
STUDY = {'spxusd': 'SPX', 'xauusd': 'GOLD', 'eurusd': 'EURUSD'}
SEALED = {'nsxusd': 'NDX', 'grxeur': 'DAX', 'ukxgbp': 'FTSE', 'jpxjpy': 'NIKKEI', 'xagusd': 'SILVER', 'wtiusd': 'OIL', 'gbpusd': 'GBPUSD', 'usdjpy': 'USDJPY'}


def get(url, data=None, headers=None, opener=None, timeout=60):
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, data=data, headers={**UA, **(headers or {})})
            return (opener.open if opener else urllib.request.urlopen)(req, timeout=timeout).read()
        except urllib.error.HTTPError as e:
            if e.code == 404: return None
        except Exception:
            pass
        time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f'gave up on {url}')


def csv_of(blob):
    z = zipfile.ZipFile(io.BytesIO(blob))
    return z.read(next(n for n in z.namelist() if n.endswith('.csv'))).decode()


# ---- HistData: one minute, bid prices, fixed EST clock
def minutes(pair, year, month=None):
    page = f'https://www.histdata.com/download-free-forex-historical-data/?/ascii/1-minute-bar-quotes/{pair}/{year}' + (f'/{month}' if month else '')
    for attempt in range(4):
        opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))
        html = (get(page, opener=opener) or b'').decode('latin1')
        tk = re.search(r'name="tk"[^>]*value="([^"]+)"', html)
        if not tk: return None
        when = f'{year}{month:02d}' if month else str(year)
        form = dict(tk=tk[1], date=year, datemonth=when, platform='ASCII', timeframe='M1', fxpair=pair.upper())
        blob = get('https://www.histdata.com/get.php', urllib.parse.urlencode(form).encode(), {'Referer': page}, opener)
        if blob and blob[:2] == b'PK':
            rows = []
            for line in csv_of(blob).split('\n'):
                p = line.strip().split(';')
                if len(p) < 5: continue
                s = p[0]
                t = calendar.timegm((int(s[:4]), int(s[4:6]), int(s[6:8]), int(s[9:11]), int(s[11:13]), 0)) * 1000 + 5 * 3_600_000
                rows.append((t, float(p[1]), float(p[2]), float(p[3]), float(p[4])))
            return np.array(rows)
        time.sleep(2 + attempt * 3)
    return None


def five(m):
    m = m[np.argsort(m[:, 0], kind='stable')]
    m = m[np.r_[True, np.diff(m[:, 0]) > 0]]
    slot = m[:, 0] // MIN5
    s = np.flatnonzero(np.r_[True, slot[1:] != slot[:-1]])
    e = np.r_[s[1:], len(m)] - 1
    n = np.add.reduceat(np.ones(len(m)), s)
    return np.column_stack([slot[s] * MIN5, m[s, 1], np.maximum.reduceat(m[:, 2], s), np.minimum.reduceat(m[:, 3], s), m[e, 4], n, np.zeros(len(s))])


def histdata(pair):
    name = {**STUDY, **SEALED}[pair]
    done = R15 / ('study' if pair in STUDY else 'sealed') / f'{name}-5m.npy'
    if done.exists(): return f'{name} kept'
    missing = []
    def part(job):
        cache = R15 / 'raw' / f'{pair}-{job[0]}-{job[1] or 0}.npy'
        if cache.exists(): return np.load(cache)
        m = minutes(pair, *job)
        if m is None or not len(m):
            missing.append(job)
            return np.zeros((0, 7))
        f = five(m)
        np.save(cache, f)
        return f
    jobs = [(y, None) for y in range(2011, 2026)] + [(2026, m) for m in range(1, 12)]
    with ThreadPoolExecutor(3) as pool: rows = np.concatenate(list(pool.map(part, jobs)))
    rows = rows[np.argsort(rows[:, 0], kind='stable')]
    rows = rows[np.r_[True, np.diff(rows[:, 0]) > 0]]
    if missing: return f'{name}: missing {missing}, run again'
    if pair in STUDY:
        np.save(done, rows[rows[:, 0] < CUT])
        np.save(R15 / 'sealed' / f'{name}-5m.npy', rows[rows[:, 0] >= CUT])
    else: np.save(done, rows)
    d = np.unique(rows[:, 0] // DAY)
    day = lambda x: dt.datetime.fromtimestamp(x / 1000, dt.timezone.utc).date()
    return f'{name}: {len(rows)} candles, {day(rows[0, 0])} to {day(rows[-1, 0])}, {len(d)} days, longest hole {int(np.diff(rows[:, 0]).max() / 3_600_000)} hours'


# ---- Binance's public archive
def listing(prefix, tag='Key'):
    out, mark = [], ''
    while True:
        x = get(f'https://s3-ap-northeast-1.amazonaws.com/data.binance.vision?delimiter=/&prefix={urllib.parse.quote(prefix)}&marker={urllib.parse.quote(mark)}').decode()
        got = re.findall(r'<Key>([^<]+)</Key>' if tag == 'Key' else r'<CommonPrefixes><Prefix>([^<]+)', x)
        out += got
        if '<IsTruncated>true' not in x or not got: return out
        mark = got[-1]


def klines(folder, value=7, taker=10, since='2020'):
    rows = []
    for key in listing(folder):
        month = re.search(r'(\d{4}-\d{2})\.zip$', key)
        if not month or month[1] < since: continue
        blob = get(f'https://data.binance.vision/{urllib.parse.quote(key)}')
        if blob is None: continue
        for line in csv_of(blob).split('\n'):
            if not line[:1].isdigit(): continue
            p = line.split(',')
            t = float(p[0])
            rows.append((t / 1000 if t > 1e14 else t, *map(float, p[1:5]), float(p[value]), float(p[taker])))
    a = np.array(rows).reshape(-1, 7)
    a = a[np.argsort(a[:, 0], kind='stable')]
    return a[(a[:, 0] < END) & np.r_[True, np.diff(a[:, 0]) > 0][:len(a)]] if len(a) else a


def universe():
    """The ten perps traded the most in the 30 days before each 1 January, delisted ones included."""
    skip = set('USDCUSDT BUSDUSDT TUSDUSDT FDUSDUSDT USDPUSDT USDEUSDT EURUSDT PAXGUSDT XAUTUSDT XAUUSDT BTCDOMUSDT DEFIUSDT FOOTBALLUSDT BLUEBIRDUSDT ALLUSDT'.split())
    volume = {y: [] for y in range(2021, 2027)}
    for f in (OUT / 'daily').glob('*.json'):
        if f.stem in skip: continue
        rows = json.loads(f.read_text())
        for y in volume:
            at = calendar.timegm((y, 1, 1, 0, 0, 0)) * 1000
            v = [r[5] for r in rows if at - 30 * DAY <= r[0] < at]
            if len(v) == 30: volume[y].append((sorted(v)[15], f.stem))
    return {y: [s for _, s in sorted(v, reverse=True)[:10]] for y, v in volume.items()}


def save_coin(folder, name, path):
    if path.exists(): return f'{name} kept'
    a = klines(folder)
    if not len(a): return f'{name}: empty'
    np.save(path, a.astype('<f8'))
    return f'{name}: {len(a)}'


def many(jobs, size):
    with ThreadPoolExecutor(size) as pool:
        for text in pool.map(lambda j: guarded(*j), jobs): print(text, flush=True)


def guarded(work, *args):
    try: return work(*args)
    except Exception as e: return f'{args[-1]} failed: {str(e)[:120]}'


STABLE = set('AEUR AUD BFUSD BKRW BUSD DAI EUR EURI FDUSD GBP KGST PAX RLUSD RWUSD SUSD TUSD U USD1 USDE USDP USDS USDSB USDSOLD UST XUSD BETH BNSOL WBETH WBTC NBT IDRT BIDR VAI USDC PAXG XAUT'.split())


def spot_only():
    pairs = {p.rstrip('/').split('/')[-1][:-4] for p in listing('data/spot/monthly/klines/', 'folder') if p.endswith('USDT/')}
    pairs = {p for p in pairs if not re.search(r'(UP|DOWN|BULL|BEAR)$', p)}
    perps = {re.sub(r'^(1000000|1000|1M)', '', f.stem[:-4]) for f in (OUT / 'daily').glob('*.json')} | {f.stem[:-4] for f in (OUT / 'daily').glob('*.json')}
    never = {p for p in pairs - perps if p.isascii()}
    # Binance's tokenised shares end in B and began in 2026: the ones that existed earlier as coins stay.
    return sorted(p for p in never - STABLE if not p.endswith('B') or p in {'BNB', 'ARB', 'HNB'})


if __name__ == '__main__':
    what, rest = sys.argv[1], sys.argv[2:]
    if what == 'histdata':
        many([(histdata, p) for p in (rest or [*STUDY, *SEALED])], 3)
    if what in ('coins15', 'premium'):
        u = universe()
        (R15 / 'study' / 'universe.json').write_text(json.dumps(u))
        coins = sorted({s for v in u.values() for s in v} | {'BTCUSDT', 'ETHUSDT', 'SOLUSDT'})
        print(len(coins), 'coins', {y: ' '.join(x[:-4] for x in v) for y, v in u.items()}, flush=True)
        kind, tf = ('klines', '15m') if what == 'coins15' else ('premiumIndexKlines', '1h')
        many([(save_coin, f'data/futures/um/monthly/{kind}/{s}/{tf}/', s, R15 / 'study' / f'{s}-{"15m" if what == "coins15" else "premium"}.npy') for s in coins], 8)
    if what == 'spot':
        names = spot_only()
        print(len(names), 'coins', ' '.join(names), flush=True)
        many([(save_coin, f'data/spot/monthly/klines/{s}USDT/1h/', s, R15 / 'sealed' / f'spot-{s}.npy') for s in names], 8)

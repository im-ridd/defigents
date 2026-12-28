"""Research 23, check 4: eight coins a year drawn between the 41st and the 70th most traded of the year before, never looked at. python src/r23_last.py draw | fetch <k> <of> | table <k> <of> | verdict"""
import re, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
import r15_lib as lib
import r23_table as tab
from r15_fetch import universe
from r23_fetch import SITE, candles, metrics, patient
from r23_stop import *

YEARS, EACH = range(2022, 2027), 8
LIST, LAST = OUT / 'last.json', OUT / 'last'


def there(url):
    try: return urllib.request.urlopen(urllib.request.Request(url, method='HEAD', headers={'User-Agent': 'Mozilla/5.0'}), timeout=30).status == 200
    except urllib.error.HTTPError: return False


def draw():
    """A coin of any top ten, of research 20 or of this one is left out in every year; 1000-coins too, their spot has another price."""
    seen = {c for v in universe().values() for c in v} | {c for v in json.loads((lib.OUT / 'r20' / 'unseen.json').read_text()).values() for c in v} | {f'{c}USDT' for c in OTHERS}
    fixed = re.compile(r'^(1000|USDC|BUSD|TUSD|FDUSD|DAI|USTC?|EUR|PAXG|XAUT?|XAG|DEFI|BTCDOM|BTCST|FOOTBALL|BLUEBIRD)')
    rows = {f.stem: json.loads(f.read_text()) for f in sorted((lib.OUT / 'daily').glob('*USDT.json'))}
    rng, out = np.random.default_rng(23), {}
    for y in YEARS:
        a, z = lib.ms(f'{y - 1}-01-01'), lib.ms(f'{y}-01-01')
        sums = {s: sum(r[5] for r in x if a <= r[0] < z) for s, x in rows.items() if x and any(r[0] >= z for r in x)}
        best = [s for s in sorted(sums, key=sums.get, reverse=True) if not fixed.match(s)]
        pool = [s for s in best[40:70] if s not in seen]
        got = []
        for s in rng.permutation(pool):
            c = str(s)[:-4]
            if all(there(u) for u in (f'{SITE}/spot/monthly/klines/{s}/5m/{s}-5m-{y - 1}-11.zip', f'{SITE}/futures/um/daily/metrics/{s}/{s}-metrics-{y - 1}-12-01.zip', f'{SITE}/futures/um/monthly/premiumIndexKlines/{s}/5m/{s}-5m-{y - 1}-11.zip')): got.append(c)
            if len(got) == EACH: break
        out[y] = got; print(y, len(pool), 'possible,', len(got), 'drawn:', *got)
    LIST.write_text(json.dumps(out))


def jobs(): return [(c, int(y)) for y, v in json.loads(LIST.read_text()).items() for c in v][int(sys.argv[2])::int(sys.argv[3])]


def fetch(c, y):
    LAST.mkdir(exist_ok=True)
    months = [str(p) for p in pd.period_range(f'{y - 1}-11', min(f'{y}-12', '2026-11'), freq='M')]
    days = [str(d.date()) for d in pd.date_range(f'{y - 1}-11-20', min(f'{y}-12-31', '2026-11-30'))]
    with ThreadPoolExecutor(8) as pool:
        for kind in ('perp', 'spot', 'premium', 'metrics'):
            f = LAST / f'{c}{y}-{kind}.npy'
            if f.exists(): continue
            one = patient(lambda j: metrics(c, j) if kind == 'metrics' else candles(kind, c, j))
            x = np.concatenate(list(pool.map(one, days if kind == 'metrics' else months)))
            x = x[np.argsort(x[:, 0], kind='stable')]; np.save(f, x[np.r_[True, np.diff(x[:, 0]) > 0]] if len(x) else x)
    print(c, y, flush=True)


def make(c, y):
    """The table of one coin-year with the same code; its files stand in for those of the coin."""
    real = tab.RAW
    tag = f'{c}{y}'
    load = tab.load
    def from_last(coin, kind):
        tab.RAW = LAST if coin == tag else real
        try: return load(coin, kind)
        finally: tab.RAW = real
    tab.load = from_last
    f, (o, h, l, cl), sd = tab.table(tag)
    tab.load = load
    g = tab.GRID
    keep = np.flatnonzero((g % (3 * tab.STEP) == 0) & (g >= lib.ms(f'{y}-01-01')) & (g < lib.ms(f'{y + 1}-01-01')) & (np.arange(len(g)) < len(g) - 300) & np.isfinite(sd) & (sd > 0))
    X = np.column_stack([v[keep] for v in f.values()]).astype('f4'); X[~np.isfinite(X)] = np.nan
    np.savez(OUT / 'table' / f'{tag}.npz', t=g[keep], row=keep, X=X, y=np.zeros((len(keep), 4), 'f4'), sd=sd[keep].astype('f4'), names=np.array([f'{a}: {b}' for a, b in f]))
    np.save(OUT / 'table' / f'{tag}-bars.npy', np.column_stack([o, h, l, cl])); print(tag, len(keep), flush=True)


if __name__ == '__main__':
    if sys.argv[1] == 'draw': draw()
    if sys.argv[1] == 'fetch':
        for j in jobs(): fetch(*j)
    if sys.argv[1] == 'table':
        for j in jobs(): make(*j)
    if sys.argv[1] == 'verdict':
        tags = [f'{c}{y}' for y, v in json.loads(LIST.read_text()).items() for c in v]
        d = np.load(OUT / 'said-1h-all-last.npz'); out = {n: [] for n in ('with the stop', 'without')}
        stop = json.loads((OUT / 'stop.json').read_text())
        for i, tag in enumerate(tags):
            m = d['who'] == i; hope = np.nan_to_num(d['trees'][m] * d['sd'][m] * np.sqrt(12)); b = np.load(OUT / 'table' / f'{tag}-bars.npy'); row = np.load(OUT / 'table' / f'{tag}.npz')['row']
            live = pd.Series(b[:, 1] > b[:, 2]).rolling(12).sum().to_numpy()[row] > 0     # a coin whose price has not moved for an hour is no longer traded
            for n, s in (('with the stop', stop), ('without', None)): out[n].append(bot_stop(tag, d['t'][m], hope * live, s, paid(tag[:-4]), 8.5e-4))
        for n, xs in out.items():
            x = pd.concat(xs, ignore_index=True); tell(n, x, EACH); v = x.gross - x.cost - x.fin
            per = v.groupby(x.coin).mean(); print('  blocks up', int((per > 0).sum()), 'of', len(tags), '; years', (v.groupby(x.coin.str[-4:]).mean() * 1e4).round(1).to_dict(), '; before costs', round(x.gross.mean() * 1e4, 1), '; median block', round(per.median() * 1e4, 1))
            x.to_pickle(OUT / f'last-{n[:4]}.pkl')

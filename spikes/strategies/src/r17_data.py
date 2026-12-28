"""Research 17: long daily histories (US stocks and industries from 1926, world indices, Bitcoin from 2010), closes only.
python src/r17_data.py -> output/r17/daily.pkl, a series of daily returns for every market. Rules in docs/research/17-fasi-di-mercato.md."""
import io, json, pickle, zipfile
import numpy as np
import pandas as pd
from r15_lib import OUT, DAY, daily_funding, dayno

HERE = OUT / 'r17'
RAW = HERE / 'raw'
WORLD = {'NASDAQ': 'IXIC', 'FTSE': 'FTSE', 'DAX': 'GDAXI', 'NIKKEI': 'N225', 'HANG SENG': 'HSI', 'CAC': 'FCHI', 'AUSTRALIA': 'AXJO', 'CANADA': 'GSPTSE',
         'SHANGHAI': 'SSMI', 'INDIA': 'BSESN', 'KOREA': 'KS11', 'SINGAPORE': 'STI'}


def french(name, table=0):
    """The first table of a daily file of the French library, in fractions; -99.99 and below are missing."""
    z = zipfile.ZipFile(RAW / 'french' / f'{name}.zip')
    lines = z.read(z.namelist()[0]).decode('latin1').splitlines()
    ok = lambda l: l.split(',')[0].strip().isdigit() and len(l.split(',')[0].strip()) == 8
    start = next(i for i, l in enumerate(lines) if ok(l))
    end = next((i for i in range(start, len(lines)) if not ok(lines[i])), len(lines))
    head = [h.strip() for h in lines[start - 1].split(',')][1:]
    t = pd.read_csv(io.StringIO('\n'.join(lines[start:end])), header=None, index_col=0)
    t.columns, t.index = head, days(t.index.astype(str))
    return t.where(t > -99) / 100


def days(labels): return (pd.to_datetime(labels).values.astype('datetime64[D]').astype(int))


def yahoo(name):
    r = json.loads((RAW / 'yahoo' / f'{name}.json').read_text())['chart']['result'][0]
    shift = r['meta'].get('gmtoffset', 0)
    s = pd.Series(r['indicators']['quote'][0]['close'], index=[(t + shift) // 86400 for t in r['timestamp']], dtype=float).dropna()
    return s[(s > 0) & ~s.index.duplicated(keep='last')].sort_index()


def bitcoin():
    """Daily returns: Coin Metrics from 2010-07, Binance's perp where it stops."""
    t = pd.read_csv(RAW / 'btc.csv', usecols=['time', 'PriceUSD'])
    s = pd.Series(t.PriceUSD.to_numpy(), index=days(t.time)).dropna().pct_change().iloc[1:]
    raw = np.fromfile(OUT / 'majors' / 'BTC-5m.f64', '<f8').reshape(-1, 6)
    perp = pd.Series(raw[:, 4], index=(raw[:, 0] // DAY).astype(int)).groupby(level=0).last().pct_change().iloc[1:]
    return pd.concat([s, perp[perp.index > s.index[-1]]])


def everything():
    ff = french('F-F_Research_Data_Factors_daily')
    out = {'USA': ff['Mkt-RF']}                                     # above the interest of the day: what a future earns
    for k, v in WORLD.items(): out[k] = yahoo(v).pct_change().iloc[1:]
    out['BTC'] = bitcoin()
    ind = french('49_Industry_Portfolios_daily').sub(ff['RF'], axis=0).dropna(how='all')
    more = pd.concat([french('F-F_Momentum_Factor_daily').iloc[:, 0].rename('momentum'), french('F-F_ST_Reversal_Factor_daily').iloc[:, 0].rename('reversal')], axis=1).sort_index()
    return dict(markets=out, industries=ind, factors=more, vix=yahoo('VIX'))


if __name__ == '__main__':
    d = everything()
    pickle.dump(d, open(HERE / 'daily.pkl', 'wb'))
    date = lambda n: str(np.datetime64(int(n), 'D'))
    for k, s in list(d['markets'].items()) + [('industries', d['industries']), ('factors', d['factors']), ('vix', d['vix'])]:
        gap = np.diff(s.index)
        big = '' if s.ndim > 1 or k == 'vix' else f'moves over 25%: {int((s.abs() > .25).sum())}, days still {float((s == 0).mean()):.1%}'
        print(f'{k:10s} {date(s.index[0])} {date(s.index[-1])} rows {len(s):6d} longest hole {gap.max()} days, holes over 10: {(gap > 10).sum()} {big}')

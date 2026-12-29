"""Research 25, the coins of the alerts: the range break, unchanged, on the coins most traded on Hyperliquid today that no part of the research had seen.
4-hour candles of Binance's perps from its public API. python src/r25_new.py"""
import json, sys
from concurrent.futures import ThreadPoolExecutor
sys.argv = ['x', 'none']
from r25_confirm import *
from r15_fetch import get

NEW = 'HYPE NEAR ONDO UNI STRK ENA WLD TAO AAVE FARTCOIN CRV MORPHO ZRO TRUMP ICP ALGO JUP TRX PUMP VVV'.split()
HOME = OUT / 'new'; HOME.mkdir(exist_ok=True)


def candles(coin):
    f = HOME / f'{coin}.npy'
    if not f.exists():
        rows, at = [], int(pd.Timestamp('2020-08-01').value // 1_000_000)
        while True:
            blob = get(f'https://fapi.binance.com/fapi/v1/klines?symbol={coin}USDT&interval=4h&startTime={at}&limit=1000')
            part = json.loads(blob) if blob else []
            rows += [[float(v) for v in r[:5]] for r in part]
            if len(part) < 1000: break
            at = part[-1][0] + 1
        np.save(f, np.array(rows).reshape(-1, 5))
    x = np.load(f); x = x[x[:, 0] < pd.Timestamp('2026-12-29').value // 1_000_000]
    return pd.DataFrame(x[:, 1:], index=pd.to_datetime(x[:, 0], unit='ms'), columns=list('ohlc'))


if __name__ == '__main__':
    with ThreadPoolExecutor(4) as pool: data = dict(zip(NEW, pool.map(candles, NEW)))
    print({c: (len(d), str(d.index[0].date()) if len(d) else '') for c, d in data.items()})
    x = pd.DataFrame([r for c, d in data.items() if len(d) for r in signals(d, c, 17e-4)], columns=cols)
    tell('new coins', x, ['range break', 'range bounce', 'random'])
    y = x[x.figure == 'range break']; r = (y.gross - y.cost) / (F.STOP * y.atr)
    print(r.groupby(y.coin).agg(['size', 'mean']).round(2).T.to_string())

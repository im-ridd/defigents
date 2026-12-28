"""Research 20: how BTC's last week compares with its last month, known at the close of the day before, for the fade in TypeScript. python src/r20_fast.py"""
import json, sys
sys.argv = ['x']
from r18_bars import *

r = pd.Series(np.log(close)).diff()
FAST = pd.Series((r.rolling(7).std() / r.rolling(30).std()).to_numpy(), index=btc.day + 1)
if __name__ == '__main__': (HERE.parent / 'r20' / 'fast.json').write_text(json.dumps({int(k): float(v) for k, v in FAST.dropna().items()}))

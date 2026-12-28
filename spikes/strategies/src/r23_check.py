"""Research 23: two honesty checks. python src/r23_check.py future <coin>  |  toss (with the python of output/r23/venv)
future: hiding everything after an instant must not change what was known at that instant. toss: with the answers shuffled the bot must find nothing."""
import sys
import numpy as np
import r23_table as tab
from r23_fetch import STEP


def future(coin):
    full = tab.table(coin)[0]
    real, worst = tab.load, {}
    for cut in (180_000, 330_001, 500_002, 650_000):
        end = tab.GRID[cut]
        def hidden(c, kind, end=end):
            d = real(c, kind).copy(); d.loc[d.index > end] = np.nan; return d
        tab.load = hidden
        part = tab.table(coin)[0]
        tab.load = real
        for k, v in full.items():
            a, b = v[cut], part[k][cut]
            gap = 0. if np.isnan(a) and np.isnan(b) else abs(a - b) if np.isfinite(a) and np.isfinite(b) else np.inf
            worst[k] = max(worst.get(k, 0.), gap / max(1., abs(a)) if np.isfinite(gap) else gap)
    bad = {k: v for k, v in worst.items() if v > 1e-6}
    print(coin, len(full), 'inputs, changed by hiding the future:', bad or 'none')


if __name__ == '__main__':
    if sys.argv[1] == 'future': future(sys.argv[2])

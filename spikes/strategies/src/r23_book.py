"""Research 23, check 3: the model with the order book against the same days without it. python src/r23_book.py"""
from r23_stop import *

for kind in ('book', 'since23', 'all'):
    d = np.load(OUT / f'said-1h-{kind}.npz'); hopes_ = {}
    for name, a, z in (('2024', ms('2024-01-01'), ms('2025-01-01')), ('2025-26', ms('2025-01-01'), TO)):
        out = []
        for i, c in enumerate(MAJORS):
            m = d['who'] == i; t = d['t'][m]; h = np.nan_to_num(d['trees'][m] * d['sd'][m] * np.sqrt(12))
            out.append(bot_stop(c, t, np.where((t >= a) & (t < z), h, 0), None, paid(c), MARKET[c] if c in MARKET else 8.5e-4))
        tell(f'{kind} {name}', pd.concat(out, ignore_index=True), 3)

"""Agents 14-1: the candles and the range breaks of research 25, for a14-proof.ts. python src/a14_export.py"""
import json, sys
sys.argv = ['x', 'none']
from r25_new import *

saved = pd.concat([pd.read_pickle(p) for p in [*(OUT / f'4h-{c}.pkl' for c in TEN), *OUT.glob('others-*.pkl')]])
data = [(c, F.bars(c, 4)) for c in TEN] + [(p.stem.split('USDT')[0], four_hours(p)) for p in sorted((R15 / 'study').glob('*USDT-15m.npy')) if p.stem.split('USDT')[0] not in TEN]
news = [(c, candles(c)) for c in NEW]
rows = pd.concat([saved, pd.DataFrame([r for c, d in news for r in signals(d, c, 17e-4)], columns=cols)])
rows = rows[rows.figure == 'range break']
out = {}
for c, d in data + news:
    x = rows[rows.coin == c]
    out[c] = {'cost': float(F.COST.get(c, 17e-4)), 'bars': [[int(t.value // 1_000_000), *map(float, v)] for t, v in zip(d.index, d.to_numpy())],
              'breaks': [[int(t.value // 1_000_000), int(s), float(g), int(h)] for t, s, g, h in zip(x.t, x.side, x.gross, x.held)]}
(OUT / 'a14.json').write_text(json.dumps(out)); print(len(out), 'coins', len(rows), 'breaks')

"""Research 15, part B on the study data. python src/r15_run.py study <first> <last> | group... ; results of every version in output/r15/results/*.pkl"""
import pickle, sys, time
from r15_lib import *
from r15_rules import *

HERE = R15 / 'results'
HERE.mkdir(exist_ok=True)
SMALL = {'5m'}


def wanted(name, kind):
    for idea, i in IDEAS.items():
        on = i['on']
        if on == BOTH or (on == TOP and kind == 'top') or (on == 'majors' and kind == 'majors') or (on == 'SPX' and name == 'SPX'):
            for label, tf, o, main in versions(idea):
                if tf == '5m' and kind == 'top': continue
                yield idea, label, tf, o


def one(name, kind):
    t = time.time()
    m = study(name) if kind == 'trad' else major(name) if kind == 'majors' else traded(name)
    out = {}
    for idea, label, tf, o in wanted(name, kind):
        r = play(m, idea, tf, o)
        # crypto has no figures while its own indicators warm up; coins of the yearly top ten count only in their years
        if m.live is not None:
            ok = np.zeros(len(r.day), bool)
            for a, z in m.live: ok |= (r.day >= a // DAY) & (r.day < z // DAY)
        else: ok = r.day >= r.day[0] + 60
        out[idea, label] = Result(r.day[ok], r.gross[ok], r.cost[ok], r.fin[ok], r.trades, r.hold)
    pickle.dump(out, open(HERE / f'{kind}-{name}.pkl', 'wb'))
    print(f'{kind} {name}: {len(out)} versions, {time.time() - t:.0f} s', flush=True)


if __name__ == '__main__':
    kind, *names = sys.argv[1:]
    if kind == 'top': names = names or sorted({s for v in universe().values() for s in v})
    if kind == 'top' and names[0].isdigit():
        k, of = int(names[0]), int(names[1])
        names = sorted({s for v in universe().values() for s in v})[k::of]
    for n in names: one(n, kind)

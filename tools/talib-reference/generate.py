"""Computes the reference values of the indicator tests (Agents 4-2) with TA-Lib, ONCE.

Reads packages/strategies/fixtures/candles-*.json and writes reference-<series>.json next to them, one case per
indicator and parameter set, with the parameter names of the TypeScript registry. Warm-up values are null.

TA-Lib has no Supertrend and no VWAP: those two are written here from their public definitions (TradingView's
ta.supertrend on TA-Lib's ATR, and the session VWAP on the typical price), a second implementation independent of
the TypeScript one.
"""

import json
import math
import sys
from pathlib import Path

import numpy as np
import talib

DAY_MS = 86_400_000
WEEK_MS = 7 * DAY_MS
MONDAY_OFFSET_MS = 4 * DAY_MS  # 1970-01-01 was a Thursday: the first Monday is four days later.


def source(bars: dict[str, np.ndarray], name: str) -> np.ndarray:
    o, h, l, c, v = bars["o"], bars["h"], bars["l"], bars["c"], bars["v"]
    by_name = {
        "open": o,
        "high": h,
        "low": l,
        "close": c,
        "volume": v,
        "hl2": (h + l) / 2,
        "hlc3": (h + l + c) / 3,
        "ohlc4": (o + h + l + c) / 4,
    }
    return by_name[name]


def supertrend(bars: dict[str, np.ndarray], atr_period: int, multiplier: float) -> dict[str, np.ndarray]:
    """TradingView's ta.supertrend, line by line; direction turned to 1 for up and -1 for down."""
    h, l, c = bars["h"], bars["l"], bars["c"]
    atr = talib.ATR(h, l, c, timeperiod=atr_period)
    n = len(c)
    value = np.full(n, np.nan)
    direction = np.full(n, np.nan)
    prev_upper = prev_lower = prev_st = math.nan
    for i in range(n):
        if math.isnan(atr[i]):
            continue
        hl2 = (h[i] + l[i]) / 2
        upper = hl2 + multiplier * atr[i]
        lower = hl2 - multiplier * atr[i]
        pl = 0.0 if math.isnan(prev_lower) else prev_lower
        pu = 0.0 if math.isnan(prev_upper) else prev_upper
        lower = lower if (lower > pl or c[i - 1] < pl) else pl
        upper = upper if (upper < pu or c[i - 1] > pu) else pu
        if i == 0 or math.isnan(atr[i - 1]):
            tv_dir = 1
        elif prev_st == pu:
            tv_dir = -1 if c[i] > upper else 1
        else:
            tv_dir = 1 if c[i] < lower else -1
        st = lower if tv_dir == -1 else upper
        value[i] = st
        direction[i] = -tv_dir
        prev_upper, prev_lower, prev_st = upper, lower, st
    return {"value": value, "direction": direction}


def vwap(bars: dict[str, np.ndarray], anchor: str) -> dict[str, np.ndarray]:
    t, h, l, c, v = bars["t"], bars["h"], bars["l"], bars["c"], bars["v"]
    out = np.full(len(c), np.nan)
    session = None
    pv = vol = 0.0
    for i in range(len(c)):
        ms = int(t[i])
        start = (ms // DAY_MS) * DAY_MS if anchor == "day" else ((ms - MONDAY_OFFSET_MS) // WEEK_MS) * WEEK_MS + MONDAY_OFFSET_MS
        if start != session:
            session, pv, vol = start, 0.0, 0.0
        typical = (h[i] + l[i] + c[i]) / 3
        pv += typical * v[i]
        vol += v[i]
        if vol > 0:
            out[i] = pv / vol
    return {"value": out}


def compute(bars: dict[str, np.ndarray], kind: str, p: dict) -> dict[str, np.ndarray]:
    src = lambda: source(bars, p.get("source", "close"))  # noqa: E731
    h, l, c = bars["h"], bars["l"], bars["c"]
    if kind == "sma":
        return {"value": talib.SMA(src(), timeperiod=p["period"])}
    if kind == "ema":
        return {"value": talib.EMA(src(), timeperiod=p["period"])}
    if kind == "wma":
        return {"value": talib.WMA(src(), timeperiod=p["period"])}
    if kind == "rsi":
        return {"value": talib.RSI(src(), timeperiod=p["period"])}
    if kind == "macd":
        macd, signal, hist = talib.MACD(src(), fastperiod=p["fast"], slowperiod=p["slow"], signalperiod=p["signal"])
        return {"macd": macd, "signal": signal, "histogram": hist}
    if kind == "bollinger":
        m = p["multiplier"]
        upper, middle, lower = talib.BBANDS(src(), timeperiod=p["period"], nbdevup=m, nbdevdn=m, matype=0)
        return {"upper": upper, "middle": middle, "lower": lower}
    if kind == "atr":
        return {"value": talib.ATR(h, l, c, timeperiod=p["period"])}
    if kind == "donchian":
        upper = talib.MAX(h, timeperiod=p["period"])
        lower = talib.MIN(l, timeperiod=p["period"])
        return {"upper": upper, "middle": (upper + lower) / 2, "lower": lower}
    if kind == "supertrend":
        return supertrend(bars, p["atrPeriod"], p["multiplier"])
    if kind == "vwap":
        return vwap(bars, p["anchor"])
    if kind == "roc":
        return {"value": talib.ROC(src(), timeperiod=p["period"])}
    if kind == "volume-sma":
        return {"value": talib.SMA(bars["v"], timeperiod=p["period"])}
    raise ValueError(kind)


CASES = [
    ("sma", {"period": 20}),
    ("sma", {"period": 50, "source": "hl2"}),
    ("ema", {"period": 9}),
    ("ema", {"period": 21, "source": "hlc3"}),
    ("ema", {"period": 200}),
    ("wma", {"period": 20}),
    ("wma", {"period": 10, "source": "ohlc4"}),
    ("rsi", {"period": 14}),
    ("rsi", {"period": 7, "source": "hl2"}),
    ("macd", {"fast": 12, "slow": 26, "signal": 9}),
    ("macd", {"fast": 5, "slow": 35, "signal": 5}),
    ("bollinger", {"period": 20, "multiplier": 2}),
    ("bollinger", {"period": 10, "multiplier": 2.5}),
    ("atr", {"period": 14}),
    ("atr", {"period": 1}),
    ("donchian", {"period": 20}),
    ("donchian", {"period": 55}),
    ("supertrend", {"atrPeriod": 10, "multiplier": 3}),
    ("supertrend", {"atrPeriod": 7, "multiplier": 2}),
    ("vwap", {"anchor": "day"}),
    ("vwap", {"anchor": "week"}),
    ("roc", {"period": 10}),
    ("volume-sma", {"period": 20}),
]


def as_json(values: np.ndarray) -> list:
    return [None if math.isnan(x) else float(x) for x in values]


def main(fixtures: Path) -> None:
    for path in sorted(fixtures.glob("candles-*.json")):
        raw = json.loads(path.read_text(encoding="utf-8"))
        bars = {k: np.array([b[k] for b in raw["bars"]], dtype=np.float64) for k in ("t", "o", "h", "l", "c", "v")}
        cases = [
            {"type": kind, "params": params, "outputs": {k: as_json(v) for k, v in compute(bars, kind, params).items()}}
            for kind, params in CASES
        ]
        data = {
            "candles": path.name,
            "generatedWith": f"TA-Lib {talib.__ta_version__.decode()} (Python TA-Lib {talib.__version__}, numpy {np.__version__})",
            "cases": cases,
        }
        out = fixtures / path.name.replace("candles-", "reference-")
        out.write_text(json.dumps(data) + "\n", encoding="utf-8", newline="\n")
        print(f"{out.name}: {len(cases)} cases", file=sys.stderr)


if __name__ == "__main__":
    main(Path(sys.argv[1]))

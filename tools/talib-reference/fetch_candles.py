"""Records the candle series the indicator tests run on (Agents 4-2), ONCE, from Hyperliquid's public API.

Closed candles only, ending at a fixed instant, so the series never changes. No key, no personal data.
Writes packages/strategies/fixtures/candles-<coin>-<interval>.json.
"""

import json
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

INFO_URL = "https://api.hyperliquid.xyz/info"
END = datetime(2026, 12, 17, tzinfo=timezone.utc)
BARS = 1000
SERIES = [("BTC", "4h", 4 * 3600_000), ("ETH", "1h", 3600_000)]


def fetch(coin: str, interval: str, start_ms: int, end_ms: int) -> list[dict]:
    body = {"type": "candleSnapshot", "req": {"coin": coin, "interval": interval, "startTime": start_ms, "endTime": end_ms}}
    request = urllib.request.Request(
        INFO_URL, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"}, method="POST"
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def main(out_dir: Path) -> None:
    end_ms = int(END.timestamp() * 1000)
    for coin, interval, width_ms in SERIES:
        start_ms = end_ms - BARS * width_ms
        raw = fetch(coin, interval, start_ms, end_ms - 1)
        # Only candles that closed before END: the last one of the answer may still be open.
        closed = [c for c in raw if c["t"] >= start_ms and c["t"] + width_ms <= end_ms]
        closed.sort(key=lambda c: c["t"])
        bars = [
            {"t": c["t"], "o": float(c["o"]), "h": float(c["h"]), "l": float(c["l"]), "c": float(c["c"]), "v": float(c["v"])}
            for c in closed
        ]
        data = {
            "source": "hyperliquid candleSnapshot",
            "market": f"{coin}-PERP",
            "interval": interval,
            "end": END.isoformat(),
            "bars": bars,
        }
        path = out_dir / f"candles-{coin.lower()}-{interval}.json"
        path.write_text(json.dumps(data) + "\n", encoding="utf-8", newline="\n")
        print(f"{path.name}: {len(bars)} bars", file=sys.stderr)


if __name__ == "__main__":
    main(Path(sys.argv[1]))

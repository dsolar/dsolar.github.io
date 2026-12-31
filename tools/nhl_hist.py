#!/usr/bin/env python3
"""NHL hub history: each day's team ratings and odds, for the team page's trend and the week's movers.

Reads nhl/data/hub.json and writes nhl/data/hist.json:
  { "YYYY-MM-DD": { "CAR": [rating, playoff odds, cup odds, points], ... }, ... }
One entry per day (the day's last build wins). Run after tools/nhl_hub_build.py.

  python3 tools/nhl_hist.py              record today's hub.json
  python3 tools/nhl_hist.py --backfill   rebuild from every commit of nhl/data/hub.json this season
"""
import json, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HUB, OUT = ROOT / "nhl/data/hub.json", ROOT / "nhl/data/hist.json"


def row(hub):
    out = {}
    for t in hub.get("teams") or []:
        o, r = t.get("odds") or {}, t.get("rec") or {}
        if t.get("abbr") and isinstance(t.get("rating"), (int, float)):
            out[t["abbr"]] = [round(t["rating"], 3), round(o.get("po", 0), 4), round(o.get("cup", 0), 4), r.get("points")]
    return out


def day(hub):
    return str(hub.get("asOf") or hub.get("built") or "")[:10]


def load():
    try:
        return json.loads(OUT.read_text())
    except Exception:
        return {}


def save(h):
    OUT.write_text(json.dumps(dict(sorted(h.items())), separators=(",", ":")) + "\n")


def backfill():
    h = load()
    shas = subprocess.run(["git", "log", "--reverse", "--since=2026-09-01", "--format=%H", "--", "nhl/data/hub.json"],
                          cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
    for s in shas:
        try:
            hub = json.loads(subprocess.run(["git", "show", f"{s}:nhl/data/hub.json"], cwd=ROOT, capture_output=True, text=True, check=True).stdout)
        except Exception:
            continue
        d, r = day(hub), row(hub)
        if d and len(r) >= 30:
            h[d] = r
    save(h)
    print(f"{len(h)} days, {min(h) if h else '-'} to {max(h) if h else '-'}")


def main():
    if "--backfill" in sys.argv:
        return backfill()
    hub = json.loads(HUB.read_text())
    d, r = day(hub), row(hub)
    if not d or len(r) < 30:
        print("hub.json has no full set of teams; history left as it was")
        return
    h = load()
    h[d] = r
    save(h)
    print(f"recorded {d}: {len(r)} teams, {len(h)} days")


if __name__ == "__main__":
    main()

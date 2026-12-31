#!/usr/bin/env python3
"""NFL hub history: each day's sim (rating, playoff odds, Super Bowl odds, wins), for the team page's trend and the week's movers.

Reads nfl/data/sim.json and writes nfl/data/hist.json:
  { "YYYY-MM-DD": { "BUF": [rating, playoff odds, Super Bowl odds, wins], ... }, ... }
One entry per day (the day's last sim wins). Run after tools/nfl_sim.js.

  python3 tools/nfl_hist.py              record today's sim.json
  python3 tools/nfl_hist.py --backfill   rebuild from every commit of nfl/data/sim.json this season
"""
import json, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SIM, OUT = ROOT / "nfl/data/sim.json", ROOT / "nfl/data/hist.json"


def row(doc):
    s = doc.get("sim") or {}
    teams, ratings, recs = s.get("teams") or {}, s.get("ratings") or {}, s.get("records") or {}
    out = {}
    for ab, t in teams.items():
        r = ratings.get(ab)
        if isinstance(r, (int, float)):
            out[ab] = [round(r, 2), round(t.get("playoffs", 0), 4), round(t.get("sb", 0), 4), (recs.get(ab) or {}).get("w")]
    return out


def load():
    try:
        return json.loads(OUT.read_text())
    except Exception:
        return {}


def save(h):
    OUT.write_text(json.dumps(dict(sorted(h.items())), separators=(",", ":")) + "\n")


def backfill():
    h = load()
    shas = subprocess.run(["git", "log", "--reverse", "--since=2026-08-01", "--format=%H", "--", "nfl/data/sim.json"],
                          cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
    for s in shas:
        try:
            doc = json.loads(subprocess.run(["git", "show", f"{s}:nfl/data/sim.json"], cwd=ROOT, capture_output=True, text=True, check=True).stdout)
        except Exception:
            continue
        d, r = str(doc.get("updated") or "")[:10], row(doc)
        if d and len(r) == 32:
            h[d] = r
    save(h)
    print(f"{len(h)} days, {min(h) if h else '-'} to {max(h) if h else '-'}")


def main():
    if "--backfill" in sys.argv:
        return backfill()
    doc = json.loads(SIM.read_text())
    d, r = str(doc.get("updated") or "")[:10], row(doc)
    if not d or len(r) != 32:
        print("sim.json has no full set of teams; history left as it was")
        return
    h = load()
    h[d] = r
    save(h)
    print(f"recorded {d}: {len(r)} teams, {len(h)} days")


if __name__ == "__main__":
    main()

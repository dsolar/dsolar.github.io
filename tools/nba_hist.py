#!/usr/bin/env python3
"""NBA hub history: each day's projected wins per team from the hub's season simulations (nba/data/proj.json), for the
team page's trend and the standings' movers.

Writes nba/data/hist.json: { "YYYY-MM-DD": { "BOS": wins, ... }, ... }, one entry per day (the day's last run wins).

  python3 tools/nba_hist.py              record today's proj.json
  python3 tools/nba_hist.py --backfill   rebuild from every commit of nba/data/proj.json this season
"""
import json, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PROJ, OUT = ROOT / "nba/data/proj.json", ROOT / "nba/data/hist.json"


def row(doc):
    return {c: round(t["w"], 1) for c, t in (doc.get("teams") or {}).items() if isinstance(t, dict) and isinstance(t.get("w"), (int, float))}


def load():
    try:
        return json.loads(OUT.read_text())
    except Exception:
        return {}


def save(h):
    OUT.write_text(json.dumps(dict(sorted(h.items())), separators=(",", ":")) + "\n")


def backfill():
    h = load()
    shas = subprocess.run(["git", "log", "--reverse", "--since=2026-10-01", "--format=%H", "--", "nba/data/proj.json"],
                          cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
    for s in shas:
        try:
            doc = json.loads(subprocess.run(["git", "show", f"{s}:nba/data/proj.json"], cwd=ROOT, capture_output=True, text=True, check=True).stdout)
        except Exception:
            continue
        d, r = str(doc.get("asof") or doc.get("updated") or "")[:10], row(doc)
        if d and len(r) == 30:
            h[d] = r
    save(h)
    print(f"{len(h)} days, {min(h) if h else '-'} to {max(h) if h else '-'}")


def main():
    if "--backfill" in sys.argv:
        return backfill()
    doc = json.loads(PROJ.read_text())
    d, r = str(doc.get("asof") or doc.get("updated") or "")[:10], row(doc)
    if not d or len(r) != 30:
        print("proj.json has no full set of teams; history left as it was")
        return
    h = load()
    h[d] = r
    save(h)
    print(f"recorded {d}: {len(h)} days")


if __name__ == "__main__":
    main()

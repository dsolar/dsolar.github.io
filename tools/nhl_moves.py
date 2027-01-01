#!/usr/bin/env python3
"""NHL Hub: players who changed NHL teams this season (trades and waiver claims), for the deadline page.

The hub's daily build (nhl/data/hub.json) carries every NHL roster. This compares it with the last snapshot kept in
nhl/data/moves.json: a player on one NHL team's roster who turns up on another's has moved. A player who drops off every
roster (sent to the AHL, waived, injured out of the feed) keeps his last NHL team in the snapshot, so a call-up with a
new team still reads as a move. Signings from outside the league and call-ups with the same team aren't moves.
Writes {"updated", "since" (the first build it saw), "snap": {id: team}, "moves": [{"id", "n", "from", "to", "date"}]},
moves oldest first.

  python3 tools/nhl_moves.py              record today's hub.json
  python3 tools/nhl_moves.py --backfill   rebuild from every commit of nhl/data/hub.json this season
"""
import json
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HUB, OUT = os.path.join(ROOT, "nhl/data/hub.json"), os.path.join(ROOT, "nhl/data/moves.json")
SINCE = "2026-09-15"


def teams_of(doc):
    return {str(p["id"]): (p.get("team"), p.get("name")) for p in doc.get("players", []) if p.get("team")}


def step(state, doc):
    """Fold one hub build into the state; returns the moves it found."""
    now, day, found = teams_of(doc), doc.get("asOf") or doc.get("built", "")[:10], []
    snap = state["snap"]
    for pid, (team, name) in now.items():
        was = snap.get(pid)
        if was and was != team:
            found.append({"id": int(pid), "n": name, "from": was, "to": team, "date": day})
        snap[pid] = team
    state["moves"].extend(found)
    state["updated"] = day
    return found


def main():
    if "--backfill" in sys.argv:
        shas = subprocess.run(["git", "log", "--reverse", f"--since={SINCE}", "--format=%H", "--", "nhl/data/hub.json"],
                              cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
        state = {"updated": None, "snap": {}, "moves": []}
        for i, s in enumerate(shas):
            try:
                doc = json.loads(subprocess.run(["git", "show", f"{s}:nhl/data/hub.json"], cwd=ROOT, capture_output=True, text=True, check=True).stdout)
            except (subprocess.CalledProcessError, json.JSONDecodeError):
                continue
            if i == 0:
                state["snap"] = {pid: t for pid, (t, _) in teams_of(doc).items()}
                state["updated"] = state["since"] = doc.get("asOf")
                continue
            step(state, doc)
        # and the working copy, if it's newer than the last commit
        step(state, json.load(open(HUB)))
        print(f"backfilled {len(shas)} builds: {len(state['moves'])} moves")
    else:
        try:
            state = json.load(open(OUT))
        except (OSError, json.JSONDecodeError):
            print("no moves.json yet: run with --backfill")
            return 1
        doc = json.load(open(HUB))
        if len(teams_of(doc)) < 600:
            print("hub.json has too few rostered players; moves left as they were")
            return 0
        found = step(state, doc)
        print(f"{len(found)} new moves" + ("".join(f"\n  {m['n']}: {m['from']} to {m['to']}" for m in found)))
    # one entry per player per day (a player can't move twice in a build), oldest first
    seen, moves = set(), []
    for m in state["moves"]:
        k = (m["id"], m["date"])
        if k not in seen:
            seen.add(k)
            moves.append(m)
    state["moves"] = moves
    with open(OUT, "w") as f:
        json.dump(state, f, separators=(",", ":"))
    return 0


if __name__ == "__main__":
    sys.exit(main())

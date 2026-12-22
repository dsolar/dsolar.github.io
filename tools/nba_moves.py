#!/usr/bin/env python3
"""NBA Hub: when each player joined his current team, from the twice-daily roster feed (hardcap/stats.json).

The trade rules need it: a player acquired in a trade can't be combined with other salaries in another trade for two
months, and a team can't trade for a player it traded away within a year. The feed doesn't say how a player arrived,
so this goes by what it sees: a player who goes straight from one team to another between two snapshots (twelve hours
apart) was traded ("kind": "trade"); one who drops off every roster first and turns up later signed as a free agent
("kind": "sign"). Writes nba/data/moves.json: the last roster snapshot ("FA" for a player on no roster) and every
change in the past 400 days.
"""
import json
import os
import urllib.request
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "nba", "data", "moves.json")
# The league's own transaction log (what NBA.com's transactions page reads). Every player in one trade carries the
# same trade number, which the roster feed can't give: on a deadline day it's the only way to tell 18 trades apart
# (tools/nba_deal_groups.mjs). Kept as "log": trade rows of the past 60 days,
# [date, trade number, receiving team, sending team, player slug or "", what a non-player was], teams as NBA.com
# ids less 1610612700. A failed fetch keeps the last log.
LOG_URL = "https://stats.nba.com/js/data/playermovement/NBA_Player_Movement.json"


def trade_log(prev):
    try:
        req = urllib.request.Request(LOG_URL, headers={"User-Agent": "Mozilla/5.0 (davidsolar.dev NBA hub)", "Referer": "https://www.nba.com/", "Accept": "application/json"})
        rows = json.load(urllib.request.urlopen(req, timeout=40))["NBA_Player_Movement"]["rows"]
    except Exception as e:  # noqa: BLE001 - any failure: keep what we had
        print(f"league transaction log: not fetched ({e.__class__.__name__}); keeping the last one")
        return prev
    cut = (datetime.now(timezone.utc) - timedelta(days=60)).strftime("%Y-%m-%d")
    out = []
    for r in rows:
        d = str(r.get("TRANSACTION_DATE") or "")[:10]
        if r.get("Transaction_Type") != "Trade" or d < cut:
            continue
        desc = "" if r.get("PLAYER_ID") else str(r.get("TRANSACTION_DESCRIPTION") or "").split(" received ")[-1].split(" from ")[0]
        out.append([d, str(r.get("GroupSort") or "").replace("Trade ", ""), int(r.get("TEAM_ID") or 0) - 1610612700,
                    int(r.get("Additional_Sort") or 0) - 1610612700 if r.get("Additional_Sort") else 0, r.get("PLAYER_SLUG") or "" if r.get("PLAYER_ID") else "", desc])
    print(f"league transaction log: {len(out)} trade rows in the last 60 days")
    return {"fetched": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"), "rows": out}


def main():
    stats = json.load(open(os.path.join(ROOT, "hardcap", "stats.json")))
    rosters = stats.get("rosters") or {}
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    try:
        doc = json.load(open(OUT))
    except (OSError, ValueError):
        doc = {"snap": {}, "moves": []}
    snap, moves = doc.get("snap") or {}, doc.get("moves") or []
    first = not snap
    seen = set()
    for pid, r in rosters.items():
        team = r[0] if isinstance(r, list) and r else None
        seen.add(pid)
        if not team:
            if snap.get(pid) and snap[pid] != "FA":
                snap[pid] = "FA"                       # waived or unsigned: off every roster
            continue
        old = snap.get(pid)
        if old and old != team and not first:
            moves.append({"id": pid, "from": old, "to": team, "date": today, "kind": "sign" if old == "FA" else "trade"})
        snap[pid] = team
    # a player missing from the feed entirely is off every roster too, unless the feed itself came back short
    if len(rosters) >= 400:
        for pid in list(snap):
            if pid not in seen and snap[pid] != "FA":
                snap[pid] = "FA"
    cut = (datetime.now(timezone.utc) - timedelta(days=400)).strftime("%Y-%m-%d")
    moves = [m for m in moves if m["date"] >= cut]
    log = trade_log(doc.get("log"))
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"updated": today, "snap": snap, "moves": moves, "log": log}, f, separators=(",", ":"))
    print(f"moves.json: {len(snap)} players, {len(moves)} team changes in the last 400 days")


if __name__ == "__main__":
    main()

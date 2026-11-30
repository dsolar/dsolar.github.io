#!/usr/bin/env python3
"""Yahoo's % rostered for every pro sport Draft Lab carries, once a day, kept as a history for the player cards and
the ownership trends.

Writes fantasy-kit/data/own-<sport>.json for mlb, nfl, nba and nhl:
  { updated, source, dates: [last 60 days pulled], players: { Draft Lab id: [% rostered on each date, or null] } }
Yahoo's top players by rank (its current game for that sport), matched to Draft Lab's player pool by name, then club.
A day already pulled is skipped, so this can run as often as the box score job does. One sport failing doesn't stop
the others.

  python3 tools/ownership_pull.py            (every sport)
  python3 tools/ownership_pull.py nba nhl    (just these)
"""
import json
import os
import re
import sys
import time
import unicodedata
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from guillotine_update import Yahoo, access_token, text, num, Failure, NotApproved  # noqa: E402

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
KEEP = 60
SPORTS = ("mlb", "nfl", "nba", "nhl")
# Yahoo's club abbreviations where they differ from the ones in Draft Lab's pools (only used to split two players
# with the same name)
CLUB = {
    "mlb": {"ARI": "AZ", "AZ": "AZ", "CHW": "CWS", "WAS": "WSH", "OAK": "ATH", "SAC": "ATH", "KCR": "KC", "SDP": "SD", "SFG": "SF", "TBR": "TB"},
    "nba": {"GS": "GSW", "NY": "NYK", "SA": "SAS", "NO": "NOP", "PHX": "PHO", "BKN": "BRK", "CHA": "CHO", "UTAH": "UTA", "WSH": "WAS"},
    "nhl": {"LA": "LAK", "NJ": "NJD", "SJ": "SJS", "TB": "TBL", "MON": "MTL", "WAS": "WSH"},
    "nfl": {"JAC": "JAX", "WAS": "WAS", "LA": "LAR"},
}
MIN_GOT = {"mlb": 200, "nfl": 200, "nba": 150, "nhl": 200}


def out_path(sport):
    return os.path.join(ROOT, "fantasy-kit", "data", f"own-{sport}.json")


def fold(s):
    # Yahoo splits a two-way player in two, "Shohei Ohtani (Batter)" and "(Pitcher)": both are the same pool player
    s = re.sub(r"\s*\((batter|pitcher|hitter)\)\s*$", "", s or "", flags=re.I)
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c)).lower().replace(".", "")
    s = re.sub(r"\b(jr|sr|ii|iii|iv)\b", "", s)
    return " ".join(re.sub(r"[^a-z0-9 ]+", " ", s).split())


def pool(sport):
    d = json.load(open(os.path.join(ROOT, "fantasy-kit", "data", f"{sport}.json"), encoding="utf-8"))
    by = {}
    for p in d.get("players") or []:
        if p.get("id") and p.get("n") and (sport != "mlb" or str(p["id"]).isdigit()) and "DEF" not in (p.get("pos") or []):
            by.setdefault(fold(p["n"]), []).append((str(p["id"]), p.get("t"), p.get("pos") or []))
    return by


# Yahoo's positions where they differ from the pool's (hockey's wingers, baseball's outfield and utility)
POS_ALIAS = {"LW": {"LW", "W", "F"}, "RW": {"RW", "W", "F"}, "C": {"C", "F"}, "OF": {"OF", "LF", "CF", "RF"}, "Util": {"UT", "DH"}, "P": {"SP", "RP"}}


def match(by, name, club, sport, pos=""):
    hits = by.get(fold(name)) or []
    if len(hits) == 1:
        return hits[0][0]
    club = (club or "").upper()
    club = CLUB[sport].get(club, club)
    same = [h for h in hits if h[1] == club] or hits
    if len(same) == 1:
        return same[0][0]
    # two players with one name on one club (Vancouver's two Elias Petterssons, a center and a defenseman): by position
    want = set()
    for x in (pos or "").split(","):
        x = x.strip()
        if x:
            want |= POS_ALIAS.get(x, {x})
    fit = [h for h in same if want & set(h[2])]
    return fit[0][0] if len(fit) == 1 else None


def pull(y, sport):
    out = out_path(sport)
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    try:
        old = json.load(open(out, encoding="utf-8"))
    except (OSError, ValueError):
        old = {"dates": [], "players": {}}
    if today in old.get("dates", []):
        print(f"{sport}: already have {today}.")
        return
    by = pool(sport)
    got, misses, seen = {}, 0, set()
    # this season's actual rank first, then Yahoo's overall rank, which keeps the injured and the slow starters
    # (a star out for a month falls far down the actual ranks)
    for sort, upto in (("AR", 1200), ("OR", 600)):
        for start in range(0, upto, 25):
            time.sleep(1.1)
            r = y.get(f"game/{sport}/players;sort={sort};sort_type=season;start={start};count=25/percent_owned", soft=True)
            ps = [] if r is None else r.findall(".//player")
            if not ps:
                break
            for p in ps:
                key = text(p, "player_key")
                if key in seen:
                    continue
                seen.add(key)
                pct = num(p, "percent_owned/value")
                if pct is None:
                    continue
                pid = match(by, text(p, "name/full"), text(p, "editorial_team_abbr"), sport, text(p, "display_position"))
                if pid:
                    got[pid] = max(got.get(pid, 0), round(float(pct)))
                else:
                    misses += 1
    if len(got) < MIN_GOT[sport]:
        print(f"::warning::{sport}: only {len(got)} players came back from Yahoo; keeping the old file.")
        return
    dates = (old.get("dates") or []) + [today]
    players = old.get("players") or {}
    n = len(dates)
    for pid in set(players) | set(got):
        row = (players.get(pid) or []) + [None] * (n - 1 - len(players.get(pid) or []))
        players[pid] = row[: n - 1] + [got.get(pid)]
    if n > KEEP:
        cut = n - KEEP
        dates = dates[cut:]
        players = {k: v[cut:] for k, v in players.items()}
    players = {k: v for k, v in players.items() if any(x is not None for x in v)}
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "source": "Yahoo % rostered", "dates": dates, "players": players}, f, separators=(",", ":"))
    print(f"{sport}: wrote {out}: {len(got)} players for {today} ({misses} not matched), {len(dates)} days kept.")


def main():
    want = [s for s in sys.argv[1:] if s in SPORTS] or list(SPORTS)
    y = Yahoo(token=access_token())
    for sport in want:
        try:
            pull(y, sport)
        except NotApproved:
            raise
        except Failure as e:
            print(f"::warning::{sport}: {e}")
        except Exception as e:      # one sport's trouble (a missing pool file, a bad page) leaves the others alone
            print(f"::warning::{sport}: {type(e).__name__}: {e}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except NotApproved:
        print("::error::Yahoo hasn't approved this app for Fantasy data.")
        sys.exit(1)
    except Failure as e:
        print(f"::warning::{e}")
        sys.exit(0)

#!/usr/bin/env python3
"""The Grand Slam a wins pool drafts from (sport 'tennis', fantasy-kit/wins-core.js): who's in the men's and women's
singles draws and how many matches each has won, from ESPN's free tennis feed. Writes tennis/data/slam.json:

  { updated, slam: { key, name, year, start, end, draw, done },
    players: { "m3623": { n: "Jannik Sinner", s: "Sinner", t: "M", rk: 2, c: "Italy" }, ... },
    records: { "m3623": { w: 3, l: 0 }, ... } }

Player ids are ESPN's athlete ids with m (men's singles) or w (women's) in front, since the two tours' ids can collide.
The Slam is the one being played, or the next one. Before its draw is out, the players are the top 128 of each
ranking (ESPN gives 150), so a pool can practice; once the first round has names in it, the players are the draw.
Only main-draw matches count (qualifying doesn't); a walkover or a retirement counts for the player who goes through.

  python3 tools/tennis_slam.py                 the current or next Slam, to tennis/data/slam.json
  SLAM=uso-2026 OUT=file python3 tools/tennis_slam.py   a given Slam, to a given file (tests use a past one)
"""
import datetime as dt
import json
import os
import sys
import urllib.request

# main-draw dates (the ATP's 2027 calendar; the 2026 US Open is here for the tests' dry run)
SLAMS = [
    {"key": "uso-2026", "name": "US Open", "year": 2026, "start": "2026-08-30", "end": "2026-09-13"},
    {"key": "ao-2027", "name": "Australian Open", "year": 2027, "start": "2027-01-17", "end": "2027-01-31"},
    {"key": "rg-2027", "name": "Roland Garros", "year": 2027, "start": "2027-05-23", "end": "2027-06-06"},
    {"key": "wim-2027", "name": "Wimbledon", "year": 2027, "start": "2027-06-28", "end": "2027-07-11"},
    {"key": "uso-2027", "name": "US Open", "year": 2027, "start": "2027-08-29", "end": "2027-09-12"},
]
B = "https://site.api.espn.com/apis/site/v2/sports/tennis/"
MAIN = ["Round 1", "Round 2", "Round 3", "Round 4", "Quarterfinal", "Semifinal", "Final"]
TOUR = {"mens-singles": "m", "womens-singles": "w"}


def get(u):
    req = urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0 davidsolar.dev"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def pick_slam(today, key=None):
    if key:
        return next(s for s in SLAMS if s["key"] == key)
    # the one on now, or the next: a Slam stays current through the day after its final, so the last results land
    for s in SLAMS:
        if today <= dt.date.fromisoformat(s["end"]) + dt.timedelta(days=1):
            return s
    return SLAMS[-1]


def country(a):
    # a match's athlete has flag { alt: "Italy", href }; the rankings' has flag as a plain link
    f = (a or {}).get("flag")
    return f.get("alt") if isinstance(f, dict) else None


def short(name, a=None):
    # the surname, for chips and the board: ESPN's lastName when it has one (Carreno Busta, not Busta)
    if a and a.get("lastName"):
        return a["lastName"]
    parts = (name or "").split()
    return parts[-1] if parts else name


def rankings():
    out = {}
    for tour, lg in (("m", "atp"), ("w", "wta")):
        try:
            d = get(B + lg + "/rankings")
        except Exception as e:
            print(f"{lg} rankings: {e}", file=sys.stderr)
            continue
        for r in ((d.get("rankings") or [{}])[0].get("ranks") or []):
            a = r.get("athlete") or {}
            if a.get("id"):
                out[tour + str(a["id"])] = {"rk": r.get("current"), "n": a.get("displayName"), "s": short(a.get("displayName"), a), "c": country(a)}
    return out


def slam_event(slam):
    # one day of the main draw brings the whole event: every round of every draw
    day = (dt.date.fromisoformat(slam["start"]) + dt.timedelta(days=1)).strftime("%Y%m%d")
    for lg in ("atp", "wta"):
        try:
            d = get(f"{B}{lg}/scoreboard?dates={day}")
        except Exception as e:
            print(f"{lg} scoreboard: {e}", file=sys.stderr)
            continue
        for e in d.get("events") or []:
            if e.get("major") and slam["name"].lower().split()[0] in (e.get("name") or "").lower():
                return e
    return None


def build(slam, ranks, event):
    players, records = {}, {}
    done = False
    for g in (event or {}).get("groupings") or []:
        tour = TOUR.get((g.get("grouping") or {}).get("slug"))
        if not tour:
            continue
        for c in g.get("competitions") or []:
            rnd = (c.get("round") or {}).get("displayName") if isinstance(c.get("round"), dict) else None
            if rnd not in MAIN:
                continue
            st = ((c.get("status") or {}).get("type") or {})
            who = []
            for x in c.get("competitors") or []:
                # the athlete's id is on the competitor itself (the athlete block has the name and flag)
                a = x.get("athlete") or {}
                aid = a.get("id") or x.get("id")
                if not aid or not a.get("displayName"):
                    continue
                pid = tour + str(aid)
                who.append((pid, x))
                if pid not in players:
                    rk = ranks.get(pid) or {}
                    players[pid] = {"n": a.get("displayName"), "s": short(a.get("displayName"), a), "t": tour.upper(), "rk": rk.get("rk"), "c": country(a) or rk.get("c")}
                    records[pid] = {"w": 0, "l": 0}
            if st.get("completed") and len(who) == 2 and any(x.get("winner") for _, x in who):
                for pid, x in who:
                    records[pid]["w" if x.get("winner") else "l"] += 1
                if rnd == "Final":
                    done = done or tour == "m"
    draw = sum(1 for p in players.values() if p["t"] == "M") >= 64 and sum(1 for p in players.values() if p["t"] == "W") >= 64
    if not draw:
        # before the draw: the top 128 of each ranking, nobody with a result yet
        players, records = {}, {}
        for pid, r in sorted(ranks.items(), key=lambda kv: kv[1].get("rk") or 999):
            if (r.get("rk") or 999) <= 128:
                players[pid] = {"n": r["n"], "s": r.get("s") or short(r["n"]), "t": pid[0].upper(), "rk": r["rk"], "c": r.get("c")}
                records[pid] = {"w": 0, "l": 0}
    else:
        # once the draw is out, the top 128 who aren't in it stay in the file flagged x (out of the draw): a pool that
        # drafted before the draw still shows their names, and nobody can draft them now
        for pid, r in ranks.items():
            if pid not in players and (r.get("rk") or 999) <= 128:
                players[pid] = {"n": r["n"], "s": r.get("s") or short(r["n"]), "t": pid[0].upper(), "rk": r["rk"], "c": r.get("c"), "x": 1}
                records[pid] = {"w": 0, "l": 0}
    return players, records, draw, done


def main():
    today = dt.date.today()
    slam = pick_slam(today, os.environ.get("SLAM"))
    ranks = rankings()
    event = slam_event(slam)
    players, records, draw, done = build(slam, ranks, event)
    if len(players) < 128:
        print(f"only {len(players)} players: leaving the file as it is", file=sys.stderr)
        sys.exit(1)
    out = {"updated": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "source": "ESPN",
           "slam": dict(slam, draw=draw, done=done), "players": players, "records": records}
    here = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tennis", "data")
    # the current Slam, and a copy under its own key that a pool drafted at it keeps reading once the next Slam is current
    paths = [os.environ["OUT"]] if os.environ.get("OUT") else [os.path.join(here, "slam.json"), os.path.join(here, f"slam-{slam['key']}.json")]
    wrote = 0
    for path in paths:
        old = None
        try:
            old = json.load(open(path))
        except Exception:
            pass
        # leave a file as it is when nothing but the time changed, so the repo isn't full of empty updates
        if old and {k: old.get(k) for k in ("slam", "players", "records")} == {k: out[k] for k in ("slam", "players", "records")}:
            continue
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        with open(path, "w") as f:
            json.dump(out, f, separators=(",", ":"), ensure_ascii=False)
        wrote += 1
    if not wrote:
        print("no change")
        return
    m = sum(1 for p in players.values() if p["t"] == "M")
    print(f"{slam['name']} {slam['year']}: {m} men, {len(players) - m} women, draw {'out' if draw else 'not out'}, {sum(r['w'] for r in records.values())} matches won")


if __name__ == "__main__":
    main()

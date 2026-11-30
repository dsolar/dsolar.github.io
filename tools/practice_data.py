#!/usr/bin/env python3
"""Last season's real games for Pools practice mode (fantasy-kit/practice.js), from ESPN, shaped the way the database
holds them, so a practice pool's board is what mm_board would hand over. Each part mirrors the sync that loads the real
thing (tools/fantasykit_pools.sql po_sync and mm_espn, tools/pickem_supabase.sql pk_sync): the same team codes, rounds,
labels and winners. Run once a season to move practice to the season just finished:

  python3 tools/practice_data.py        writes fantasy-kit/data/practice/cfb-2025.json, nfl-2025.json, mm-2026.json

  cfb-2025.json  { season, games: [po_games rows: bowls (round 0) and the College Football Playoff (rounds 1-4)] }
  nfl-2025.json  { season, reg: [pk_games rows, weeks 1-18], post: [po_games rows, rounds 1-4], field: [po_field rows] }
  mm-2026.json   { season, games: [mm_games rows: First Four (round 0) through the title game (6)] }
"""
import datetime as dt
import json
import os
import re
import sys
import urllib.request

CFB, NFL, MM = 2025, 2025, 2026
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "fantasy-kit", "data", "practice")
S = "https://site.api.espn.com/apis/site/v2/sports/"


def get(u):
    req = urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0 davidsolar.dev"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def side(c, ha):
    return next((x for x in c.get("competitors") or [] if x.get("homeAway") == ha), {})


def num(v):
    try:
        return int(v) if v not in (None, "") else None
    except (TypeError, ValueError):
        return None


def done(ev):
    return bool(((ev.get("status") or {}).get("type") or {}).get("completed"))


def po_rows(j, comp, season):
    # po_sync: an away/home row per game; college teams by ESPN id, NFL teams by abbreviation; winner once final
    out = []
    for ev in j.get("events") or []:
        c = (ev.get("competitions") or [{}])[0]
        h, a = side(c, "home"), side(c, "away")
        hl = ((c.get("notes") or [{}])[0] or {}).get("headline") or ""
        if comp == "cfb":
            low = hl.lower()
            rd = 1 if "playoff first round" in low else 2 if "quarterfinal" in low else 3 if "semifinal" in low else 4 if "national championship" in low else 0
            if "celebration bowl" in low:
                continue
        else:
            wk = num((ev.get("week") or {}).get("number"))
            nm = f"{hl} {ev.get('name') or ''} {ev.get('shortName') or ''}".lower()
            ab = ((a.get("team") or {}).get("abbreviation") or "")
            rd = wk if wk in (1, 2, 3) else 4 if wk in (4, 5) and "pro bowl" not in nm and ab not in ("AFC", "NFC") else None
            if rd is None:
                continue
        code = lambda x: (str((x.get("team") or {}).get("id")) if comp == "cfb" else (x.get("team") or {}).get("abbreviation")) if num((x.get("team") or {}).get("id")) and num((x.get("team") or {}).get("id")) > 0 else None
        name = lambda x: (x.get("team") or {}).get("displayName") if num((x.get("team") or {}).get("id")) and num((x.get("team") or {}).get("id")) > 0 else None
        win = None
        if done(ev):
            win = code(h) if h.get("winner") else code(a) if a.get("winner") else None
        ls = lambda x: [num(l.get("value")) or 0 for l in (x.get("linescores") or [])]
        out.append({"id": ev.get("id"), "round": rd, "label": hl or ("Super Bowl" if comp == "nfl" and rd == 4 else ev.get("name")),
                    "conf": (re.match(r"^(AFC|NFC)", hl).group(1) if comp == "nfl" and re.match(r"^(AFC|NFC)", hl) else None),
                    "kickoff": ev.get("date"), "a": code(a), "b": code(h), "an": name(a), "bn": name(h),
                    "ap": num(a.get("score")), "bp": num(h.get("score")), "w": win, "final": done(ev),
                    "status": ((ev.get("status") or {}).get("type") or {}).get("name"),
                    "line": (lambda o: float(o) if o not in (None, "") else None)(((c.get("odds") or [{}])[0] or {}).get("spread")),
                    "lines": {"a": ls(a), "b": ls(h)} if a.get("linescores") else None})
    return out


def cfb():
    j = get(f"{S}football/college-football/scoreboard?seasontype=3&groups=80&limit=300&dates={CFB}")
    games = sorted(po_rows(j, "cfb", CFB), key=lambda g: (g["kickoff"], g["id"]))
    return {"season": CFB, "games": games}


def nfl():
    reg = []
    for wk in range(1, 19):
        j = get(f"{S}football/nfl/scoreboard?seasontype=2&week={wk}&dates={NFL}")
        for ev in j.get("events") or []:
            c = (ev.get("competitions") or [{}])[0]
            h, a = side(c, "home"), side(c, "away")
            sp = ((c.get("odds") or [{}])[0] or {}).get("spread")
            reg.append({"id": ev.get("id"), "week": wk, "kickoff": ev.get("date"), "away": (a.get("team") or {}).get("abbreviation"), "home": (h.get("team") or {}).get("abbreviation"),
                        "ap": num(a.get("score")), "hp": num(h.get("score")), "final": done(ev), "status": ((ev.get("status") or {}).get("type") or {}).get("name"),
                        "line": float(sp) if sp not in (None, "") else None})
    post = []
    for wk in (1, 2, 3, 4, 5):
        post += po_rows(get(f"{S}football/nfl/scoreboard?seasontype=3&week={wk}&dates={NFL}"), "nfl", NFL)
    field = []
    st = get(f"https://site.api.espn.com/apis/v2/sports/football/nfl/standings?season={NFL}")
    for ch in st.get("children") or []:
        for en in ((ch.get("standings") or {}).get("entries") or []):
            stats = {s.get("name"): s.get("value") for s in en.get("stats") or []}
            sd = int(float(stats.get("playoffSeed") or 0))
            if 1 <= sd <= 7:
                pd = stats.get("pointDifferential", stats.get("differential"))
                if pd is None and stats.get("pointsFor") is not None:
                    pd = float(stats["pointsFor"]) - float(stats.get("pointsAgainst") or 0)
                gp = sum(float(stats.get(k) or 0) for k in ("wins", "losses", "ties"))
                field.append({"team": (en.get("team") or {}).get("abbreviation"), "conf": ch.get("abbreviation"), "seed": sd, "name": (en.get("team") or {}).get("displayName"), "pd": pd, "gp": gp})
    field.sort(key=lambda f: (f["conf"], f["seed"]))
    return {"season": NFL, "reg": sorted(reg, key=lambda g: (g["kickoff"], g["id"])), "post": sorted(post, key=lambda g: (g["kickoff"], g["id"])), "field": field}


def mm():
    # mm_espn: the round from the game's note, the region from it too, the seed from the scoreboard; the day in Eastern time
    seen = {}
    d = dt.date(MM, 3, 15)
    while d <= dt.date(MM, 4, 8):
        j = get(f"{S}basketball/mens-college-basketball/scoreboard?dates={d.strftime('%Y%m%d')}&groups=50&limit=400")
        for ev in j.get("events") or []:
            c = (ev.get("competitions") or [{}])[0]
            hl = ((c.get("notes") or [{}])[0] or {}).get("headline") or ""
            if not re.search(r"men's basketball championship", hl, re.I):
                continue
            low = hl.lower()
            rd = 0 if re.search(r"first four|opening round", low) else 1 if re.search(r"1st round|first round", low) else 2 if re.search(r"2nd round|second round", low) else \
                 3 if re.search(r"sweet 16|sweet sixteen", low) else 4 if re.search(r"elite 8|elite eight", low) else 5 if "final four" in low else 6 if "national championship" in low else None
            if rd is None:
                continue
            x, y = (c.get("competitors") or [{}, {}])[0:2]
            seed = lambda z: next((v for v in (num(z.get("seed")), num((z.get("curatedRank") or {}).get("current"))) if v and 1 <= v <= 16), None)
            tip = ev.get("date")
            day = (dt.datetime.fromisoformat(tip.replace("Z", "+00:00")) - dt.timedelta(hours=4 if dt.date(MM, 3, 8) <= d else 5)).date().isoformat()
            rg = re.search(r"- *([A-Za-z]+) Region", hl)
            win = (x.get("team") or {}).get("id") if x.get("winner") else (y.get("team") or {}).get("id") if y.get("winner") else None
            seen[ev.get("id")] = {"id": ev.get("id"), "round": rd, "region": rg.group(1) if rg else None, "day": day, "tip": tip,
                                  "a": (x.get("team") or {}).get("id"), "b": (y.get("team") or {}).get("id"), "as": seed(x), "bs": seed(y),
                                  "ap": num(x.get("score")), "bp": num(y.get("score")), "w": win, "status": ((ev.get("status") or {}).get("type") or {}).get("name"), "final": done(ev)}
        d += dt.timedelta(days=1)
    return {"season": MM, "games": sorted(seen.values(), key=lambda g: (g["tip"], g["id"]))}


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, fn in ((f"cfb-{CFB}", cfb), (f"nfl-{NFL}", nfl), (f"mm-{MM}", mm)):
        data = fn()
        with open(os.path.join(OUT, name + ".json"), "w") as f:
            json.dump(data, f, separators=(",", ":"), ensure_ascii=False)
        print(name, {k: len(v) for k, v in data.items() if isinstance(v, list)})


if __name__ == "__main__":
    main()

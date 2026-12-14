#!/usr/bin/env python3
"""Split the NCAAB Hub's snapshot for the browser: cbb/data/hub-lite.json (everything but the players, about a sixth of
the download) draws the first screen, and cbb/data/players.json (rosters and stats) loads right after it.
cbb/data/hub.json stays whole for the build scripts that read it. players.json is trimmed for phones: stats rounded to
one decimal, and the fields nearly every player shares (the stat sources, the snapshot time, the ESPN headshot and
player page addresses built from his id) written once under "defaults" instead of on every player; cbb/app.js puts them back as it loads. Each team gets "stars": how many top-60 draft
prospects and Naismith Watch players it has, so Today's watchability sort is the same before the players arrive.
Run after everything that writes hub.json or extras.json (the last data step in cbb-hub.yml)."""
import json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D = os.path.join(ROOT, "cbb", "data")


HEAD = "https://a.espncdn.com/i/headshots/mens-college-basketball/players/full/{id}.png"
URL = "https://www.espn.com/mens-college-basketball/player/stats/_/id/{id}/{u}"   # "u": the name part of his ESPN address
URL_RE = re.compile(r"^https://www\.espn\.com/mens-college-basketball/player/stats/_/id/([^/]+)/([a-z0-9-]+)$")
DEFAULTS = {"source": "ESPN team roster statistics", "statsSource": "ESPN season stats", "head": HEAD, "url": URL}


def slim(players, updated):
    """players.json for the browser: the same players and fields, with the shared ones written once (see the top)."""
    out = []
    for p in players:
        q = dict(p)
        if q.get("updated") == updated:
            q.pop("updated")
        for k in ("source", "statsSource"):
            if q.get(k) == DEFAULTS[k]:
                q.pop(k)
            elif not q.get(k):
                q[k] = ""                       # none: an empty value, so the default doesn't fill one in
        if q.get("head") == HEAD.format(id=q.get("id")):
            q.pop("head")
        elif not q.get("head"):
            q["head"] = ""                      # no photo: kept as an empty value so the default doesn't fill one in
        m = URL_RE.match(q.get("url") or "")
        if m and m.group(1) == str(q.get("id")):
            q.pop("url")
            q["u"] = m.group(2)
        if isinstance(q.get("stats"), dict):
            q["stats"] = {k: round(v, 1) if isinstance(v, float) else v for k, v in q["stats"].items()}
        out.append(q)
    return {"updated": updated, "defaults": DEFAULTS, "players": out}


def unslim(body):
    """The other way, for scripts that read players.json: every player with all his fields again."""
    d, up = body.get("defaults") or {}, body.get("updated")
    for p in body.get("players") or []:
        p.setdefault("updated", up)
        for k in ("source", "statsSource"):
            if k in d:
                p.setdefault(k, d[k])
            if p.get(k) == "":
                p.pop(k)
        if "head" in d and "head" not in p:
            p["head"] = d["head"].format(id=p.get("id"))
        if p.get("head") == "":
            p.pop("head")
        if "u" in p:
            p["url"] = (d.get("url") or URL).format(id=p.get("id"), u=p.pop("u"))
    return body


def main():
    hub = json.load(open(os.path.join(D, "hub.json"), encoding="utf-8"))
    try:
        extras = json.load(open(os.path.join(D, "extras.json"), encoding="utf-8"))
    except (OSError, ValueError):
        extras = {}
    players = hub.get("players") or []
    nai = {str(r.get("id")) for r in ((extras.get("naismith") or {}).get("ladder") or [])}
    stars = {}
    for p in players:
        s = stars.setdefault(str(p.get("teamId")), {"pros": 0, "nai": 0})
        dr = p.get("draftRank")
        if isinstance(dr, (int, float)) and dr <= 60:
            s["pros"] += 1
        if str(p.get("id")) in nai:
            s["nai"] += 1
    lite = {k: v for k, v in hub.items() if k != "players"}
    lite["teams"] = [dict(t, stars=stars.get(str(t.get("id")), {"pros": 0, "nai": 0})) for t in hub.get("teams", [])]
    lite["playersFile"] = "players.json"
    put = lambda name, obj: json.dump(obj, open(os.path.join(D, name), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    put("hub-lite.json", lite)
    put("players.json", slim(players, hub.get("updated")))
    print("hub-lite.json %d KB, players.json %d KB (%d players)" % (os.path.getsize(os.path.join(D, "hub-lite.json")) // 1024, os.path.getsize(os.path.join(D, "players.json")) // 1024, len(players)))


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""One-off: what ESPN's free tennis feed gives for a Grand Slam (draw, rounds, results, seeds) and the rankings, for a
Slam draft pool. Writes tools/api_probe_out.json."""
import json
import urllib.request

def get(u):
    req = urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0 davidsolar.dev probe"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())

def comp(c):
    st = (c.get("status") or {}).get("type") or {}
    return {"id": c.get("id"), "date": c.get("date"), "round": (c.get("round") or {}).get("displayName") or c.get("round"),
            "type": (c.get("type") or {}).get("text") or (c.get("type") or {}).get("abbreviation"), "status": st.get("name"), "completed": st.get("completed"),
            "keys": sorted(c.keys())[:30],
            "who": [{"id": (x.get("athlete") or {}).get("id") or x.get("id"), "name": (x.get("athlete") or {}).get("displayName") or (x.get("roster") or {}).get("displayName"),
                     "seed": x.get("seed") or x.get("curatedRank"), "winner": x.get("winner"), "order": x.get("order"),
                     "sets": [l.get("value") for l in (x.get("linescores") or [])], "country": ((x.get("athlete") or {}).get("flag") or {}).get("alt"), "xkeys": sorted(x.keys())[:20]} for x in c.get("competitors") or []]}

def board(u):
    d = get(u)
    out = {"url": u, "top": sorted(d.keys()), "events": []}
    for e in d.get("events", [])[:6]:
        ev = {"id": e.get("id"), "name": e.get("name"), "date": e.get("date"), "endDate": e.get("endDate"), "major": e.get("major"), "keys": sorted(e.keys())}
        gs = e.get("groupings") or []
        ev["groupings"] = []
        for g in gs:
            cs = g.get("competitions") or []
            rounds = {}
            for c in cs:
                r = (c.get("round") or {}).get("displayName") if isinstance(c.get("round"), dict) else str(c.get("round"))
                rounds[r] = rounds.get(r, 0) + 1
            ev["groupings"].append({"name": (g.get("grouping") or {}).get("displayName") or g.get("name"), "slug": (g.get("grouping") or {}).get("slug"),
                                    "count": len(cs), "rounds": rounds, "sample": [comp(c) for c in cs[:2]] + [comp(c) for c in cs[-2:]]})
        cs = e.get("competitions") or []
        if cs: ev["competitions"] = {"count": len(cs), "sample": [comp(c) for c in cs[:2]]}
        out["events"].append(ev)
    return out

out = {}
B = "https://site.api.espn.com/apis/site/v2/sports/tennis/"
for k, u in {
    "atp_now": B + "atp/scoreboard",
    "atp_usopen_final_day": B + "atp/scoreboard?dates=20260913",
    "atp_usopen_day1": B + "atp/scoreboard?dates=20260831",
    "wta_usopen_final_day": B + "wta/scoreboard?dates=20260912",
    "atp_ao26_final": B + "atp/scoreboard?dates=20260201",
}.items():
    try: out[k] = board(u)
    except Exception as e: out[k] = {"error": str(e)[:300]}
for k, u in {
    "atp_rankings": B + "atp/rankings",
    "wta_rankings": B + "wta/rankings",
}.items():
    try:
        d = get(u)
        rk = (d.get("rankings") or [{}])[0]
        out[k] = {"top": sorted(d.keys()), "name": rk.get("name"), "date": rk.get("date"), "count": len(rk.get("ranks") or []),
                  "sample": [{"rank": r.get("current"), "pts": r.get("points"), "id": (r.get("athlete") or {}).get("id"), "name": (r.get("athlete") or {}).get("displayName"), "keys": sorted(r.keys())} for r in (rk.get("ranks") or [])[:3]]}
    except Exception as e: out[k] = {"error": str(e)[:300]}
# the core API's events list for the season (tournaments with dates)
try:
    d = get("https://sports.core.api.espn.com/v2/sports/tennis/leagues/atp/events?dates=2027&limit=60")
    out["core_atp_2027"] = {"count": d.get("count"), "items": [i.get("$ref") for i in (d.get("items") or [])[:5]]}
except Exception as e: out["core_atp_2027"] = {"error": str(e)[:300]}
json.dump(out, open("tools/api_probe_out.json", "w"), indent=1)

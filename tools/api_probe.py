#!/usr/bin/env python3
"""One-off probe from GitHub's runners (api-probe.yml): does ESPN's Slam feed say where each match sits in the bracket?"""
import json, urllib.request
H = {"User-Agent": "Mozilla/5.0 davidsolar.dev"}
def get(u):
    with urllib.request.urlopen(urllib.request.Request(u, headers=H), timeout=60) as r:
        return json.loads(r.read())
out = {}
d = get("https://site.api.espn.com/apis/site/v2/sports/tennis/atp/scoreboard?dates=20260831")
ev = next(e for e in d["events"] if e.get("major"))
out["event_keys"] = list(ev.keys()); out["event_id"] = ev.get("id")
g = next(g for g in ev["groupings"] if g["grouping"]["slug"] == "mens-singles")
cs = g["competitions"]
out["n"] = len(cs)
out["comp_keys"] = sorted({k for c in cs for k in c.keys()})
rows = []
for c in cs:
    r = {k: c.get(k) for k in ("id", "round", "matchNumber", "bracketPosition", "drawPosition", "sequence", "order", "type", "date")}
    r["comp_orders"] = [(x.get("order"), x.get("homeAway"), (x.get("athlete") or {}).get("displayName"), x.get("seed"), x.get("tournamentSeed"), x.get("bracketPosition")) for x in c.get("competitors", [])]
    r["comp_keys"] = sorted({k for x in c.get("competitors", []) for k in x.keys()})
    rows.append(r)
out["sample_r1"] = [r for r in rows if (r["round"] or {}).get("displayName") == "Round 1"][:6]
out["sample_r2"] = [r for r in rows if (r["round"] or {}).get("displayName") == "Round 2"][:6]
out["final"] = [r for r in rows if (r["round"] or {}).get("displayName") in ("Semifinal", "Final")]
# the event summary / bracket endpoints, if any
for k, u in {"summary": f"https://site.api.espn.com/apis/site/v2/sports/tennis/atp/summary?event={ev.get('id')}",
             "core_event": f"https://sports.core.api.espn.com/v2/sports/tennis/leagues/atp/events/{ev.get('id')}",
             "bracket_web": f"https://site.web.api.espn.com/apis/v2/sports/tennis/atp/tournaments/{ev.get('id')}/bracket"}.items():
    try:
        j = get(u); out[k] = {"keys": list(j.keys())[:40], "head": json.dumps(j)[:1500]}
    except Exception as e:
        out[k] = {"error": str(e)[:150]}
json.dump(out, open("tools/api_probe_out.json", "w"), indent=1, default=str)

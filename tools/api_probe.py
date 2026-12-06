#!/usr/bin/env python3
"""One-off probe from GitHub's runners (api-probe.yml): what free tennis data answers, for the Tennis hub's ratings."""
import json, urllib.request
H = {"User-Agent": "Mozilla/5.0 davidsolar.dev"}
def get(u, n=None):
    try:
        with urllib.request.urlopen(urllib.request.Request(u, headers=H), timeout=40) as r:
            b = r.read(); return {"status": r.status, "bytes": len(b), "head": b[:n].decode("utf-8", "replace") if n else None, "_b": b}
    except Exception as e:
        return {"error": str(e)[:200]}
out = {}
R = "https://raw.githubusercontent.com/JeffSackmann/"
for t in ("atp", "wta"):
    for y in (2024, 2025, 2026):
        r = get(f"{R}tennis_{t}/master/{t}_matches_{y}.csv", 300); b = r.pop("_b", b"")
        if b:
            lines = b.decode("utf-8", "replace").splitlines(); r["rows"] = len(lines) - 1; r["last"] = lines[-1][:200]
        out[f"sack_{t}_{y}"] = r
    r = get(f"{R}tennis_{t}/master/{t}_rankings_current.csv", 200); r.pop("_b", None); out[f"sack_{t}_rk"] = r
E = "https://site.api.espn.com/apis/site/v2/sports/tennis/"
for k, u in {"atp_sb_range": E + "atp/scoreboard?dates=20261001-20261130", "atp_sb_day": E + "atp/scoreboard?dates=20261105",
             "wta_sb_range": E + "wta/scoreboard?dates=20261001-20261130"}.items():
    r = get(u); b = r.pop("_b", b"")
    if b:
        try:
            j = json.loads(b); ev = j.get("events", [])
            r["events"] = [{"name": e.get("name"), "date": e.get("date"), "groupings": [{"slug": g.get("grouping", {}).get("slug"), "n": len(g.get("competitions", []))} for g in e.get("groupings", [])][:4]} for e in ev[:12]]
            c = next((g["competitions"][0] for e in ev for g in e.get("groupings", []) if g.get("competitions")), None)
            r["sample_comp"] = json.dumps(c)[:1500] if c else None
        except Exception as e:
            r["parse"] = str(e)
    out[k] = r
json.dump(out, open("tools/api_probe_out.json", "w"), indent=1)

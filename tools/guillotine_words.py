#!/usr/bin/env python3
"""Keeps what the rest of the site calls the guillotine league in step with its season.

While teams are still alive it's "Bastille Day Odds" (who gets cut next); once one is left it's "Bastille Day: 2026
recap" (who won). Read from guillotine/data.json, written into the home page's card, the project list and More menu
(assets/projects.js), Draft Lab's list (fantasy/hub.js) and the guillotine page's title and link preview.
The Guillotine update workflow runs it after every data pull. Running it again changes nothing.

    python3 tools/guillotine_words.py [--root DIR]

The recap's preview picture is assets/og/guillotine-recap-<year>.jpg; a year without one uses the odds picture.
"""
import html
import json
import os
import re
import sys


def winner(data, league):
    """The champion's first name (with the initial if two managers share it), or None while the season's on."""
    teams = data.get("teams") or []
    alive = [t["name"] for t in teams if not t.get("out")]
    hand = (league.get("champions") or {}).get(str(data.get("season")))
    team = alive[0] if len(alive) == 1 and len(teams) > 1 else hand["team"] if hand else None
    if not team:
        return None
    managers = league.get("managers") or {}
    who = managers.get(team)
    if not who:
        return team
    first = re.sub(r"\s+[A-Z]\.?$", "", who)
    others = {re.sub(r"\s+[A-Z]\.?$", "", m) for t, m in managers.items() if m != who}
    return who if first in others else first


def words(data, league, root):
    n, year, who = data.get("total_teams") or len(data.get("teams") or []), data.get("season"), winner(data, league)
    if not who:
        d = "Weekly survival odds for the Bastille Day guillotine fantasy football league, from a Monte Carlo simulation."
        return dict(name="Bastille Day Odds", home="Weekly survival odds for the guillotine league.", line="Who gets cut next in the guillotine",
                    tag="Live on game days", go="See who's next", lab=f"Weekly survival odds for a {n}-team guillotine league, from 20,000 simulated seasons every update.",
                    page=d, cover="guillotine.svg", og="guillotine.jpg")
    rest = "The final, the money and the Fallen wall."
    og = f"guillotine-recap-{year}.jpg"
    return dict(name=f"Bastille Day: {year} recap", home=f"{who} won the guillotine league. {rest}", line=f"{who} won the guillotine league",
                tag="Season over", go="See the recap", lab=f"{who} won the {n}-team guillotine league. {rest}", page=f"{who} won the guillotine league. {rest}",
                cover="guillotine-recap.svg", og=og if os.path.exists(os.path.join(root, "assets/og", og)) else "guillotine.jpg")


def main():
    root = sys.argv[sys.argv.index("--root") + 1] if "--root" in sys.argv else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
    read = lambda p: open(os.path.join(root, p), encoding="utf-8").read()
    w = words(json.loads(read("guillotine/data.json")), json.loads(read("guillotine/league.json")), root)
    js, h = (lambda s: json.dumps(s, ensure_ascii=False)[1:-1]), (lambda s: html.escape(s, quote=True).replace("&#x27;", "'"))
    q = r'(?:[^"\\]|\\.)*'
    jobs = {
        "index.html": [(r'(<a href="guillotine/"><span class="sport-label">Football</span><strong>)[^<]*(</strong><span>)[^<]*(</span>)', [h(w["name"]), h(w["home"])])],
        "assets/projects.js": [
            (rf'(title: "){q}(",\s*line: "){q}(",\s*tag: "){q}(",\s*type: "[^"]*",\s*released: "[^"]*",\s*url: "guillotine/")', [js(w["name"]), js(w["line"]), js(w["tag"])]),
            (r'(cover: \{ image: "assets/covers/)guillotine[\w-]*\.svg(")', [w["cover"]])],
        "fantasy/hub.js": [(rf'(url: "guillotine/", kind: "Football guillotine", name: "){q}(", go: "){q}(",\s*d: "){q}(")', [js(w["name"]), js(w["go"]), js(w["lab"])])],
        "guillotine/index.html": [
            (r'(<title>)[^<|]*( \| David Solar</title>)', [h(w["name"])]),
            (r'(<meta name="description" content=")[^"]*(")', [h(w["page"])]),
            (r'(<meta property="og:title" content=")[^"]*(")', [h(w["name"])]),
            (r'(<meta property="og:description" content=")[^"]*(")', [h(w["page"])]),
            (r'(<meta property="og:image" content="[^"]*/og/)[^"]*(")', [w["og"]]),
            (r'(<meta name="twitter:image" content="[^"]*/og/)[^"]*(")', [w["og"]])],
    }
    # every file's text is worked out before any is written, so a page that has changed shape stops it with nothing half done
    out = {}
    for path, subs in jobs.items():
        s = read(path)
        for pat, vals in subs:
            def put(m, vals=vals):
                g = m.groups()
                return "".join(g[i] + (vals[i] if i < len(vals) else "") for i in range(len(g)))
            s, n = re.subn(pat, put, s)
            if n != 1:
                sys.exit(f"{path}: expected one place for {vals[0]!r}, found {n}")
        out[path] = s
    for path, s in out.items():
        if s != read(path):
            with open(os.path.join(root, path), "w", encoding="utf-8") as f:
                f.write(s)
            print(f"{path}: {w['name']}")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""The Tennis hub's numbers (tennis/): Elo ratings for both tours from two years of ESPN results, and a simulation of
the current or next Grand Slam (the one tools/tennis_slam.py picks) for title odds, each round's odds and expected
match wins, which is how the Slam draft pool scores. Writes tennis/data/hub.json.

Ratings: every completed main-tour singles match (qualifying too) since two years back, Elo the way Jeff Sackmann's
and FiveThirtyEight's tennis ratings work: K = 250 / (matches + 5)^0.4, everyone starts at 1500. One overall rating and
one per surface; a Slam uses the average of overall and its surface. ESPN doesn't say a tournament's surface, so it
comes from the event's name (clay and grass events are listed below, the rest is hard).

Simulation: the field is tennis_slam.py's (the draw once it's out, before that the top 128 of each ranking). Before
the draw, each run makes a draw the Slam's way: 32 seeds by ranking in their standard lines (1 top, 2 bottom, 3-4,
5-8, 9-16 and 17-32 drawn into their sections), the rest at random. Once the draw is out, the real first-round pairs,
in ESPN's order, and real results so far. Men play best of five: a best-of-three chance from Elo turns into a set
chance, then a best-of-five chance.

  python3 tools/tennis_hub.py                       the current or next Slam, to tennis/data/hub.json
  SLAM=uso-2026 OUT=file python3 tools/tennis_hub.py   a given Slam (ratings from before it), to a given file
"""
import datetime as dt
import json
import math
import os
import random
import sys
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tennis_slam as TS  # noqa: E402

B = "https://site.api.espn.com/apis/site/v2/sports/tennis/"
SURF = {"ao": "hard", "rg": "clay", "wim": "grass", "uso": "hard"}
CLAY = ["roland garros", "french open", "madrid", "internazionali", "italian open", "rome", "monte", "barcelona", "hamburg",
        "geneva", "lyon", "estoril", "bmw open", "munich", "bucharest", "tiriac", "marrakech", "hassan", "houston", "clay court",
        "rio open", "argentina open", "buenos aires", "chile open", "santiago", "umag", "croatia open", "gstaad", "swiss open",
        "bastad", "nordea", "kitzb", "charleston", "credit one", "strasbourg", "rabat", "lalla meryem", "palermo", "prague",
        "parma", "bogota", "colsanitas", "iasi", "budapest", "warsaw", "kitzbuhel", "generali open", "cordoba", "mexican open acapulco clay",
        "hamburg european open", "porsche", "oeiras", "istanbul", "portugal open", "morocco"]
GRASS = ["wimbledon", "queen", "cinch", "hsbc championships", "halle", "terra wortmann", "eastbourne", "rothesay", "hertogenbosch",
         "libema", "mallorca", "nottingham", "birmingham", "berlin", "ecotrans", "bad homburg", "newport", "hall of fame", "boss open"]
ROUNDS = ["Round 1", "Round 2", "Round 3", "Round 4", "Quarterfinal", "Semifinal", "Final"]
SIMS = int(os.environ.get("SIMS", "20000"))


def surface(name, month):
    n = (name or "").lower()
    if "stuttgart" in n or "porsche" in n:
        return "clay" if month <= 5 else "grass"     # the WTA's Stuttgart is April clay, the ATP's is June grass
    if any(k in n for k in GRASS):
        return "grass"
    if any(k in n for k in CLAY):
        return "clay"
    return "hard"


def months(start, end):
    d = start.replace(day=1)
    while d <= end:
        nxt = (d.replace(day=28) + dt.timedelta(days=4)).replace(day=1)
        yield d, min(nxt - dt.timedelta(days=1), end)
        d = nxt


def score(w, l):
    # the winner's games first in each set, and a tiebreak's losing points in brackets: 6-2 7-6(3)
    sets = []
    for a, b in zip(w.get("linescores") or [], l.get("linescores") or []):
        x, y = int(a.get("value") or 0), int(b.get("value") or 0)
        tbs = [int(t["tiebreak"]) for t in (a, b) if t.get("tiebreak") is not None]
        sets.append(f"{x}-{y}" + (f"({min(tbs)})" if abs(x - y) == 1 and tbs and min(tbs) < 7 else ""))
    return " ".join(sets)


def history(start, end):
    """Every completed singles match from start to end, oldest first, once each."""
    seen, out, names = set(), [], {}
    for lg in ("atp", "wta"):
        for a, b in months(start, end):
            try:
                d = TS.get(f"{B}{lg}/scoreboard?dates={a:%Y%m%d}-{b:%Y%m%d}")
            except Exception as e:
                print(f"{lg} {a:%Y-%m}: {e}", file=sys.stderr)
                continue
            for ev in d.get("events") or []:
                for g in ev.get("groupings") or []:
                    tour = TS.TOUR.get((g.get("grouping") or {}).get("slug"))
                    if not tour:
                        continue
                    for c in g.get("competitions") or []:
                        if c.get("id") in seen:
                            continue
                        st = (c.get("status") or {}).get("type") or {}
                        cs = c.get("competitors") or []
                        if not st.get("completed") or len(cs) != 2:
                            continue
                        win = [x for x in cs if x.get("winner")]
                        if len(win) != 1 or not (win[0].get("linescores") or []):
                            continue                      # a walkover says nothing about who's better
                        w = win[0]
                        l = cs[0] if cs[1] is w else cs[1]
                        ids = []
                        for x in (w, l):
                            at = x.get("athlete") or {}
                            aid = at.get("id") or x.get("id")
                            if not aid:
                                break
                            pid = tour + str(aid)
                            ids.append(pid)
                            if at.get("displayName"):
                                names[pid] = {"n": " ".join(at["displayName"].split()), "s": TS.short(at.get("displayName"), at), "c": TS.country(at)}
                        if len(ids) != 2:
                            continue
                        seen.add(c.get("id"))
                        when = c.get("date") or ev.get("date") or ""
                        rnd = (c.get("round") or {}).get("displayName") if isinstance(c.get("round"), dict) else None
                        mo = int(when[5:7]) if len(when) >= 7 else 1
                        out.append({"d": when[:10], "w": ids[0], "l": ids[1], "ev": ev.get("name") or "", "sf": surface(ev.get("name"), mo),
                                    "rd": rnd or "", "maj": bool(ev.get("major")), "sc": score(w, l), "id": c.get("id")})
    out.sort(key=lambda m: (m["d"], m["id"]))
    return out, names


def ratings(matches):
    R = {}
    def get(p):
        return R.setdefault(p, {"all": 1500.0, "n": 0, "hard": 1500.0, "nh": 0, "clay": 1500.0, "nc": 0, "grass": 1500.0, "ng": 0})
    NK = {"hard": "nh", "clay": "nc", "grass": "ng"}
    for m in matches:
        w, l = get(m["w"]), get(m["l"])
        for key, nk in (("all", "n"), (m["sf"], NK[m["sf"]])):
            e = 1 / (1 + 10 ** ((l[key] - w[key]) / 400))
            kw, kl = 250 / (w[nk] + 5) ** 0.4, 250 / (l[nk] + 5) ** 0.4
            w[key] += kw * (1 - e)
            l[key] -= kl * (1 - e)
            w[nk] += 1
            l[nk] += 1
    return R


def bo5(p3):
    # the set chance s behind a best-of-three chance p3 = s^2 (3 - 2s), then best of five
    lo, hi = 0.0, 1.0
    for _ in range(40):
        s = (lo + hi) / 2
        if s * s * (3 - 2 * s) < p3:
            lo = s
        else:
            hi = s
    s = (lo + hi) / 2
    return s ** 3 * (10 - 15 * s + 6 * s * s)


def seed_lines(n=128, seeds=32):
    """Each seed tier's lines in an n draw: tiers (1), (2), (3-4), (5-8), (9-16), (17-32), as 0-based line lists."""
    # canonical bracket order of 32 blocks of 4 lines: block i meets block j as seeds i and j would
    order = [1]
    while len(order) < seeds:
        m = len(order) * 2
        order = [x for o in order for x in (o, m + 1 - o)]
    block = n // seeds
    line = {}
    for pos, sd in enumerate(order):
        # a block in the top half has its seed on its first line, the bottom half on its last
        line[sd] = pos * block if pos < seeds // 2 else pos * block + block - 1
    tiers = [(1, 1), (2, 2), (3, 4), (5, 8), (9, 16), (17, 32)]
    return [[line[s] for s in range(a, b + 1)] for a, b in tiers]


def simulate(field, real, best5, rng):
    """field: [(pid, rating, rank)]. real: None before the draw, else real_draw()'s {pairs, links, done}.
    Returns {pid: [reach R2, R3, R4, QF, SF, F, champion]}."""
    n = len(field)
    rate = {p: r for p, r, _ in field}
    reach = {p: [0] * 7 for p, _, _ in field}
    by_rank = sorted(field, key=lambda x: (x[2] or 999, -x[1]))
    seed = {p: i + 1 for i, (p, _, _) in enumerate(by_rank[:32])}
    if real is None:
        seeds = [p for p, _, _ in by_rank[:32]]
        rest = [p for p, _, _ in by_rank[32:]]
        tiers = seed_lines(n, 32)
    memo = {}

    def win(a, b):
        k = (a, b)
        if k not in memo:
            p = 1 / (1 + 10 ** ((rate.get(b, 1400) - rate.get(a, 1400)) / 400))
            memo[k] = bo5(p) if best5 else p
        return memo[k]

    for _ in range(SIMS):
        if real is None:
            lines = [None] * n
            i = 0
            for t in tiers:
                grp = seeds[i:i + len(t)]
                i += len(t)
                spots = t[:]
                rng.shuffle(spots)
                for p, s in zip(grp, spots):
                    lines[s] = p
            pool = rest[:]
            rng.shuffle(pool)
            it = iter(pool)
            lines = [x if x is not None else next(it) for x in lines]
        else:
            lines = bracket(real, seed, rng)
        alive = lines
        for r in range(7):
            nxt = []
            for j in range(0, len(alive), 2):
                a, b = alive[j], alive[j + 1]
                if a is None or b is None:
                    w = a or b
                elif real is not None and (r, a, b) in real["done"]:
                    w = real["done"][(r, a, b)]
                else:
                    w = a if rng.random() < win(a, b) else b
                if w is not None:
                    reach.setdefault(w, [0] * 7)[r] += 1
                nxt.append(w)
            alive = nxt
    return {p: [c / SIMS for c in v] for p, v in reach.items()}


def bracket(real, seed, rng):
    """One possible bracket for a real draw: ESPN lists the first-round matches but not where they sit, so the blocks
    are joined level by level. Joins the results already show (a round-two match between two first-round winners,
    and so on up) are kept; the rest follow the seeding rules: at each level the blocks holding the better seeds meet
    the ones holding the worse, drawn at random within that (seeds against unseeded in round two, 1-16 against
    17-32 in round three, 1-8 against 9-16, 1-4 against 5-8, 1-2 against 3-4)."""
    blocks = [[a, b] for a, b in real["pairs"]]
    for lvl in range(1, 7):
        where = {p: i for i, bl in enumerate(blocks) for p in bl if p}
        used, nxt = set(), []
        for a, b in real["links"].get(lvl, []):
            i, j = where.get(a), where.get(b)
            if i is None or j is None or i == j or i in used or j in used:
                continue
            used |= {i, j}
            nxt.append(blocks[i] + blocks[j])
        rest = [i for i in range(len(blocks)) if i not in used]
        top = lambda i: min([seed[p] for p in blocks[i] if p in seed] or [99])
        rng.shuffle(rest)
        rest.sort(key=top)
        half = len(rest) // 2
        hi, lo = rest[:half], rest[half:]
        rng.shuffle(lo)
        for i, j in zip(hi, lo):
            nxt.append(blocks[i] + blocks[j])
        rng.shuffle(nxt)
        blocks = nxt
    return blocks[0]


def real_draw(event, tour, cutoff=None):
    """The draw from ESPN's event once it's out: the first-round pairs, which blocks later rounds have already joined,
    and every finished match. cutoff (an ISO time) replays the Slam as it stood then, for testing."""
    slug = {"m": "mens-singles", "w": "womens-singles"}[tour]
    by_round = {r: [] for r in range(7)}
    for g in (event or {}).get("groupings") or []:
        if (g.get("grouping") or {}).get("slug") != slug:
            continue
        for c in g.get("competitions") or []:
            rnd = (c.get("round") or {}).get("displayName") if isinstance(c.get("round"), dict) else None
            if rnd not in ROUNDS:
                continue
            r = ROUNDS.index(rnd)
            when = c.get("date") or ""
            ids, winner = [], None
            for x in c.get("competitors") or []:
                at = x.get("athlete") or {}
                aid = at.get("id") or x.get("id")
                pid = tour + str(aid) if aid and at.get("displayName") else None
                ids.append(pid)
                if pid and x.get("winner"):
                    winner = pid
            st = (c.get("status") or {}).get("type") or {}
            if cutoff and r > 0 and when > cutoff:
                # set after the cutoff: as of then, this match's players weren't known unless the previous round was done
                continue
            played = st.get("completed") and not (cutoff and when > cutoff)
            by_round[r].append({"id": c.get("id"), "ids": (ids + [None, None])[:2], "w": winner if played else None, "d": when})
    r1 = sorted(by_round[0], key=lambda c: (c["d"], int(c["id"]) if str(c["id"]).isdigit() else 0))
    if len(r1) < 64:
        return None
    pairs = [tuple(c["ids"]) for c in r1[:64]]
    links = {r: [tuple(c["ids"]) for c in by_round[r] if all(c["ids"])] for r in range(1, 7)}
    done = {}
    for r, cs in by_round.items():
        for c in cs:
            a, b = c["ids"]
            if c["w"] and a and b:
                done[(r, a, b)] = c["w"]
                done[(r, b, a)] = c["w"]
    return {"pairs": pairs, "links": links, "done": done, "r1": r1}


def main():
    today = dt.date.today()
    slam = TS.pick_slam(today, os.environ.get("SLAM"))
    start = dt.date.fromisoformat(slam["start"])
    # ratings from results up to now, or for a past Slam up to the day before it starts
    end = min(today, start - dt.timedelta(days=1)) if os.environ.get("SLAM") else today
    matches, names = history(end - dt.timedelta(days=730), end)
    if len(matches) < 5000:
        print(f"only {len(matches)} matches: leaving the file as it is", file=sys.stderr)
        sys.exit(1)
    R = ratings(matches)
    sf = SURF[slam["key"].split("-")[0]]
    ranks = TS.rankings()
    event = TS.slam_event(slam)
    players, records, draw, done = TS.build(slam, ranks, event)
    rng = random.Random(int(start.strftime("%Y%m%d")))
    tours = {}
    last52 = (end - dt.timedelta(days=364)).isoformat()
    form = {}
    for m in matches:
        if m["d"] >= last52:
            for p, res in ((m["w"], "W"), (m["l"], "L")):
                f = form.setdefault(p, {"w": 0, "l": 0, "t": 0, "list": []})
                f["w" if res == "W" else "l"] += 1
                if res == "W" and m["rd"] == "Final":
                    f["t"] += 1
                f["list"].append(m)
    for tour in ("m", "w"):
        T = tour.upper()
        fld = [(p, v) for p, v in players.items() if v["t"] == T]
        def blend(p):
            r = R.get(p)
            return (r["all"] + r[sf]) / 2 if r else 1400.0
        field = [(p, blend(p), v.get("rk")) for p, v in fld]
        real = real_draw(event, tour, os.environ.get("CUTOFF")) if draw else None
        if draw and real is None:
            print(f"{tour}: draw is out but not usable; simulating random draws of the real field", file=sys.stderr)
        if real:
            # the field is the draw itself (lucky losers, qualifiers): anyone ESPN lists, with a rating when we have one
            ids = {p for pr in real["pairs"] for p in pr if p}
            field = [(p, blend(p), (players.get(p) or {}).get("rk")) for p in ids]
        if len(field) < 128 and not real:
            field = sorted(field, key=lambda x: x[2] or 999)[:len(field) - len(field) % 2]
        reach = simulate(field, real, tour == "m", rng) if len(field) >= 64 else {}
        seeds = {p: i + 1 for i, (p, _, _) in enumerate(sorted(field, key=lambda x: (x[2] or 999, -x[1]))[:32])}
        # each player's wins and losses so far, from the draw's own finished matches (each is keyed both ways round)
        wl = {}
        for (r_, a_, b_), w_ in (real["done"].items() if real else []):
            if a_ < b_:
                wl.setdefault(w_, [0, 0])[0] += 1
                wl.setdefault(b_ if w_ == a_ else a_, [0, 0])[1] += 1
        rows = []
        for p, rating, rk in field:
            v = players.get(p) or names.get(p) or {"n": p, "s": p}
            r = R.get(p) or {}
            rc = reach.get(p, [0] * 7)
            # matches already won count as won rounds in the simulation, so expected wins is the sum of every round's chance
            won, lost = wl.get(p, [0, 0])
            xw = sum(rc)
            out = bool(lost)
            rows.append({"id": p, "n": v.get("n"), "s": v.get("s"), "c": v.get("c") or (names.get(p) or {}).get("c"), "rk": rk,
                         "seed": seeds.get(p) if not real else (seeds.get(p) if rk else None), "elo": round(rating), "w": won,
                         "out": out, "r": [round(x, 4) for x in rc], "xw": round(xw, 3)})
        rows.sort(key=lambda x: (-x["r"][6], -x["xw"]))
        # the draw as the page shows it: first-round pairs in order, with results
        dr = None
        if real:
            dr = []
            for c in real["r1"][:64]:
                dr.append({"a": c["ids"][0] if c["ids"] else None, "b": c["ids"][1] if len(c["ids"]) > 1 else None, "w": c["w"]})
        # ratings board: everyone with 15+ matches in two years, by overall Elo
        board = []
        for p, r in R.items():
            if p[0] != tour or r["n"] < 15:
                continue
            f = form.get(p) or {"w": 0, "l": 0, "t": 0, "list": []}
            if f["w"] + f["l"] < 5:
                continue
            nm = names.get(p) or {}
            board.append({"id": p, "n": nm.get("n"), "s": nm.get("s"), "c": nm.get("c"), "rk": (ranks.get(p) or {}).get("rk"),
                          "all": round(r["all"]), "hard": round(r["hard"]), "clay": round(r["clay"]), "grass": round(r["grass"]),
                          "n2": r["n"], "yw": f["w"], "yl": f["l"], "ti": f["t"]})
        board.sort(key=lambda x: -x["all"])
        board = board[:150]
        tours[T] = {"field": rows, "draw": dr, "board": board}
    # each board player's last 15 matches, for the player card
    keep = {b["id"] for t in tours.values() for b in t["board"]} | {r["id"] for t in tours.values() for r in t["field"][:64]}
    recent = {}
    for p in keep:
        f = (form.get(p) or {}).get("list") or []
        recent[p] = [{"d": m["d"], "ev": m["ev"], "rd": m["rd"], "sf": m["sf"], "res": "W" if m["w"] == p else "L",
                      "op": m["l"] if m["w"] == p else m["w"], "sc": m["sc"]} for m in f[-15:][::-1]]
    opp = {m["op"] for v in recent.values() for m in v}
    out = {"updated": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "source": "ESPN",
           "slam": dict(slam, surface=sf, draw=draw, done=done), "sims": SIMS, "matches": len(matches),
           "since": (end - dt.timedelta(days=730)).isoformat(), "tours": tours}
    # the player cards' recent matches in a file of their own, loaded when a card opens, so the page itself stays light
    side = {"recent": recent, "names": {p: (names.get(p) or {}).get("n") for p in opp if names.get(p)}}
    path = os.environ.get("OUT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tennis", "data", "hub.json")
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    for pth, obj in ((path, out), (path.replace(".json", "-recent.json") if path.endswith(".json") else path + "-recent", side)):
        with open(pth, "w") as f:
            json.dump(obj, f, separators=(",", ":"), ensure_ascii=False)
    top = {T: [(r["s"], round(r["r"][6] * 100, 1)) for r in t["field"][:3]] for T, t in tours.items()}
    print(f"{slam['name']} {slam['year']} ({sf}): {len(matches)} matches rated, draw {'out' if draw else 'not out'}, favorites {top}")


if __name__ == "__main__":
    main()

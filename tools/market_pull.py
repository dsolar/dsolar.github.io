#!/usr/bin/env python3
"""Daily pull of what the market says, for Draft Lab's tables and draft room.

Writes fantasy-kit/data/market-nfl.json, market-nba.json and market-mlb.json:
  {"sport", "updated", "source", "players": {kit id: {"r": {rank type: rank}, "a": {rank type: auction value},
                                                     "adp": ESPN average draft position, "aav": ESPN average auction price,
                                                     "own": percent rostered on ESPN, "add": Sleeper adds in the last day}}}

ESPN's public fantasy API (lm-api-reads.fantasy.espn.com, no key): its draft ranks and auction values by rank type
(STANDARD, PPR, SUPERFLEX for football; STANDARD and ROTO for basketball and baseball), and from real ESPN leagues
the average draft position, average auction price and how many leagues roster each player. Sleeper's trending adds
(football) ride along. Football matches by id (DynastyProcess' table maps ESPN ids to Sleeper ids, the kit's), the
other sports by name and position. A source that fails keeps the last good file.

Run after tools/fantasykit_data.py (the Fantasy Kit data workflow does), or by hand:
  python3 tools/market_pull.py
"""
import csv
import io
import json
import os
import re
import unicodedata
import urllib.request
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "fantasy-kit", "data")
UA = "Mozilla/5.0 (compatible; davidsolar-draftlab/1.0; +https://davidsolar.dev/fantasy-kit/)"
NOW = datetime.now(timezone.utc).isoformat(timespec="seconds")
ESPN = "https://lm-api-reads.fantasy.espn.com/apis/v3/games/{game}/seasons/{season}/segments/0/leaguedefaults/3?view=kona_player_info"
# each sport's ESPN game, the seasons to try (the newest first), and the rank type to sort by
GAMES = {"nfl": ("ffl", (2026,), "PPR"), "nba": ("fba", (2027,), "STANDARD"), "mlb": ("flb", (2027,), "STANDARD"), "nhl": ("fhl", (2027,), "STANDARD")}   # last season's ranks go stale once it ends
DP_IDS = "https://raw.githubusercontent.com/dynastyprocess/data/master/files/db_playerids.csv"
SLEEPER_TRENDING = "https://api.sleeper.app/v1/players/nfl/trending/add?lookback_hours=24&limit=100"
# FantasyPros expert consensus: rest of season while a sport is playing, the draft rankings otherwise. Each page's
# data rides along as `ecrData`. Football has one per scoring.
FP = "https://www.fantasypros.com/"
FP_PAGES = {"nfl": {"STANDARD": "nfl/rankings/ros-overall.php", "HALF": "nfl/rankings/ros-half-point-ppr-overall.php", "PPR": "nfl/rankings/ros-ppr-overall.php"},
            "nba": {"ALL": "nba/rankings/ros-overall.php"}, "mlb": {"ALL": "mlb/rankings/overall.php"}}
FP_KIND = {"nfl": "rest of season", "nba": "rest of season", "mlb": "draft"}
# FantasyCalc's redraft values: what players go for in real trades this season, by points per catch and QB count
FC = "https://api.fantasycalc.com/values/current?isDynasty=false&numQbs={qbs}&numTeams=12&ppr={ppr}"
DP_FP = "fantasypros_id"
# ESPN's default position ids
POS = {"nfl": {1: "QB", 2: "RB", 3: "WR", 4: "TE", 5: "K", 16: "DEF"},
       "nba": {1: "PG", 2: "SG", 3: "SF", 4: "PF", 5: "C"},
       "mlb": {1: "SP", 2: "C", 3: "1B", 4: "2B", 5: "3B", 6: "SS", 7: "OF", 8: "OF", 9: "OF", 10: "UT", 11: "RP"},
       "nhl": {1: "C", 2: "LW", 3: "RW", 4: "D", 5: "G"}}


def fetch(url, headers=None, accept="application/json"):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept, **(headers or {})})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8", "replace")


def norm(n):
    n = unicodedata.normalize("NFKD", str(n)).encode("ascii", "ignore").decode().lower()
    n = re.sub(r"[.'`]", "", n)
    n = re.sub(r"\b(jr|sr|ii|iii|iv|v)\b", "", n)
    return re.sub(r"[^a-z]+", " ", n).strip()


def load(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def espn(sport):
    game, seasons, sort = GAMES[sport]
    flt = json.dumps({"players": {"limit": 1500, "sortDraftRanks": {"sortPriority": 100, "sortAsc": True, "value": sort}}})
    for season in seasons:
        try:
            ps = json.loads(fetch(ESPN.format(game=game, season=season), {"X-Fantasy-Filter": flt})).get("players", [])
        except Exception as e:
            print(f"  ESPN {game} {season}: {type(e).__name__}: {e}")
            continue
        ranked = [p for p in ps if ((p.get("player") or {}).get("draftRanksByRankType") or {}).get(sort, {}).get("rank")]
        if len(ranked) >= 100:
            print(f"  ESPN {game} {season}: {len(ps)} players, {len(ranked)} ranked")
            return ps, season
        print(f"  ESPN {game} {season}: only {len(ranked)} ranked, skipped")
    return [], None


def to_sleeper(col):
    """{another site's id: Sleeper id} from DynastyProcess' id table, for one of its columns (espn_id, fantasypros_id)."""
    try:
        rows = csv.DictReader(io.StringIO(fetch(DP_IDS, accept="text/csv")))
        return {r[col]: r["sleeper_id"] for r in rows if r.get(col) not in (None, "", "NA") and r.get("sleeper_id") not in (None, "", "NA")}
    except Exception as e:
        print(f"  DynastyProcess ids: {type(e).__name__}: {e}")
        return {}


def espn_to_sleeper():
    return to_sleeper("espn_id")


def fantasypros(sport, find):
    """{kit id: {rank type: consensus rank}} from FantasyPros, and how many experts' pages loaded."""
    xw = to_sleeper(DP_FP) if sport == "nfl" else {}
    out, n = {}, 0
    for kind, page in FP_PAGES.get(sport, {}).items():
        try:
            m = re.search(r"ecrData\s*=\s*(\{.*?\});", fetch(FP + page), re.S)
            rows = json.loads(m.group(1)).get("players", []) if m else []
        except Exception as e:
            print(f"  FantasyPros {page}: {type(e).__name__}: {e}")
            continue
        if len(rows) < 50:
            print(f"  FantasyPros {page}: only {len(rows)} players, skipped")
            continue
        n += 1
        hit = 0
        for r in rows:
            pos = re.sub(r"\d+$", "", str(r.get("player_position_id") or r.get("primary_position") or "")).upper()
            pid = find(r.get("player_name"), pos, xw.get(str(r.get("player_id"))))
            if pid and r.get("rank_ecr"):
                out.setdefault(pid, {})[kind] = int(r["rank_ecr"]); hit += 1
        print(f"  FantasyPros {page}: {len(rows)} players, {hit} matched")
    return out, n


def fantasycalc_redraft(ids):
    out = {}
    for qbs in (1, 2):
        for ppr in (0, 0.5, 1):
            try:
                rows = json.loads(fetch(FC.format(qbs=qbs, ppr=ppr)))
            except Exception as e:
                print(f"  FantasyCalc redraft ({qbs} QB, {ppr} PPR): {type(e).__name__}: {e}")
                continue
            rows = [r for r in rows if str((r.get("player") or {}).get("position", "")).upper() not in ("PICK", "K", "DST", "DEF")]
            rows.sort(key=lambda r: -(r.get("value") or 0))
            for i, r in enumerate(rows):
                sid = str((r.get("player") or {}).get("sleeperId") or "")
                if sid in ids:
                    out.setdefault(sid, {})[f"{ppr}|{qbs}"] = i + 1
    print(f"  FantasyCalc redraft: {len(out)} players")
    return out


# ---------- ESPN's projections, a second system for football and basketball ----------
# Each player's projected stats ride along in kona_player_info: statSourceId 1 (projected), statSplitTypeId 0 (the
# season; for football in season, the rest of it). They're laid into the pool's own projection line, next to the
# default (Sleeper's), in fantasy-kit/data/projections-<sport>.json, the same shape baseball's FanGraphs file has:
#   { season, kind, default, map: { kind: pool line }, systems: [{ k, name, n }], <kind>: { system: { id: line } } }
# Basketball: the pool's per-game projection (ppg, NBA_COLS); football: the rest-of-season points (proj: standard,
# half PPR, PPR), worked out from ESPN's yards, touchdowns, catches and turnovers. Kickers and defenses keep Sleeper's.
ESPN_PROJ = {"nba": ["ppg"], "nfl": ["proj", "ptot"]}   # football: its points and its projected stat line (ptot)
# ESPN stat ids: basketball totals; football season totals
NBA_ESPN = {"min": 40, "fgm": 13, "fga": 14, "ftm": 15, "fta": 16, "tpm": 17, "pts": 0, "reb": 6, "ast": 3, "stl": 2, "blk": 1, "tov": 11, "tpa": 18}
NFL_ESPN = {"pass_att": 0, "pass_cmp": 1, "rush_att": 23, "rec_tgt": 58, "pass_yd": 3, "pass_td": 4, "pass_int": 20, "rush_yd": 24, "rush_td": 25, "rec": 53, "rec_yd": 42, "rec_td": 43, "fum_lost": 72, "two": (19, 26, 44)}


def espn_proj_line(sport, pl, season):
    st = next((x.get("stats") or {} for x in pl.get("stats") or [] if x.get("statSourceId") == 1 and x.get("statSplitTypeId") == 0 and str(x.get("seasonId")) == str(season)), None)
    if not st:
        return None
    v = lambda i: float(st.get(str(i)) or 0)
    if sport == "nba":
        gp = v(42)
        if gp < 1:
            return None
        pg = {k: round(v(i) / gp, 2) for k, i in NBA_ESPN.items()}
        pg["dreb"] = pg["reb"]           # as the pool's Sleeper line does: no split of offensive and defensive boards
        return pg
    if POS["nfl"].get(pl.get("defaultPositionId")) in ("K", "DEF") or v(210) < 1:
        return None
    base = 0.04 * v(3) + 4 * v(4) - 2 * v(20) + 0.1 * v(24) + 6 * v(25) + 0.1 * v(42) + 6 * v(43) - 2 * v(72) + 2 * sum(v(i) for i in NFL_ESPN["two"])
    out = {"pts_std": round(base, 1), "pts_half_ppr": round(base + 0.5 * v(53), 1), "pts_ppr": round(base + v(53), 1), "g": round(v(210), 1)}
    # the stat line itself, for the projected stat line (ptot)
    out.update({k: round(v(i), 1) for k, i in NFL_ESPN.items() if k != "two"})
    return out


def write_projections(sport, pool, proj, season):
    kit = load(os.path.join(OUT, f"{sport}.json")) or {}
    data = {"season": str(kit.get("season") or season), "updated": NOW, "kind": "rest of season" if sport == "nfl" else "season", "default": "sleeper",
            "source": "Sleeper and ESPN fantasy projections", "map": {}, "systems": []}
    n_base = n_espn = 0
    for key in ESPN_PROJ[sport]:
        li = (kit.get("lines") or {}).get(key)
        if not li:
            print(f"  ESPN projections: the pool has no {key} line")
            continue
        cols = li["cols"]
        base = {p["id"]: (p.get("l") or {}).get(key) for p in pool if (p.get("l") or {}).get(key)}
        espn_lines = {}
        for pid, vals in proj.items():
            if pid not in base:
                continue
            line = list(base[pid])          # columns ESPN doesn't project (fouls, double-doubles, kicking) keep the default's
            for c, x in vals.items():
                if c in cols:
                    line[cols.index(c)] = x
            espn_lines[pid] = line
        if len(espn_lines) < 100:
            print(f"  ESPN projections: only {len(espn_lines)} players matched on {key}; left out")
            continue
        data["map"][key] = key
        data[key] = {"sleeper": base, "espn": espn_lines}
        n_base, n_espn = max(n_base, len(base)), max(n_espn, len(espn_lines))
    if not data["map"]:
        print("  ESPN projections: nothing matched; no file this run")
        return
    data["systems"] = [{"k": "sleeper", "name": "Sleeper", "n": n_base}, {"k": "espn", "name": "ESPN", "n": n_espn}]
    with open(os.path.join(OUT, f"projections-{sport}.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"  ESPN projections: {n_espn} players into projections-{sport}.json ({', '.join(data['map'])})")


def build(sport):
    print(sport.upper())
    pool = (load(os.path.join(OUT, f"{sport}.json")) or {}).get("players", [])
    if not pool:
        print("  no player pool, skipped")
        return
    rows, season = espn(sport)
    if not rows:
        print("  no current ESPN season; FantasyPros only")
    ids = {p["id"] for p in pool}
    by_name = {}
    for p in pool:
        by_name.setdefault(norm(p["n"]), []).append(p)
    xwalk = espn_to_sleeper() if sport == "nfl" else {}

    def find(name, pos, sid=None):
        if sid and sid in ids:
            return sid
        cands = by_name.get(norm(name or ""), [])
        if len(cands) > 1 and pos:
            cands = [c for c in cands if pos in c["pos"] or (pos in ("SP", "RP", "P") and set(c["pos"]) & {"SP", "RP"})] or cands
        return cands[0]["id"] if cands else None
    out, proj = {}, {}
    for r in rows:
        pl = r.get("player") or {}
        pos = POS[sport].get(pl.get("defaultPositionId"))
        pid = xwalk.get(str(pl.get("id"))) if sport == "nfl" else None
        if not (pid and pid in ids):
            cands = by_name.get(norm(pl.get("fullName", "")), [])
            if len(cands) > 1 and pos:
                cands = [c for c in cands if pos in c["pos"] or (pos in ("SP", "RP") and set(c["pos"]) & {"SP", "RP"})] or cands
            pid = cands[0]["id"] if cands else None
        if not pid or pid in out:
            continue
        ranks = pl.get("draftRanksByRankType") or {}
        own = pl.get("ownership") or {}
        row = {"r": {k: v["rank"] for k, v in ranks.items() if v.get("rank")}, "a": {k: v["auctionValue"] for k, v in ranks.items() if v.get("auctionValue")}}
        if own.get("averageDraftPosition") and own["averageDraftPosition"] < 250:
            row["adp"] = round(own["averageDraftPosition"], 1)
        if own.get("auctionValueAverage") and own["auctionValueAverage"] >= 1:
            row["aav"] = round(own["auctionValueAverage"], 1)
        if own.get("percentOwned") is not None:
            row["own"] = round(own["percentOwned"], 1)
        if row["r"] or row.get("adp") or row.get("own"):
            out[pid] = row
        if sport in ESPN_PROJ and pid not in proj:
            line = espn_proj_line(sport, pl, season)
            if line:
                proj[pid] = line
    if sport == "nfl":
        try:
            for t in json.loads(fetch(SLEEPER_TRENDING)):
                pid = str(t.get("player_id"))
                if pid in ids:
                    out.setdefault(pid, {"r": {}, "a": {}})["add"] = t.get("count")
        except Exception as e:
            print(f"  Sleeper trending: {type(e).__name__}: {e}")
    # the experts' consensus, and for football the trade market
    fp, pages = fantasypros(sport, find)
    for pid, ranks in fp.items():
        out.setdefault(pid, {"r": {}, "a": {}})["fp"] = ranks
    tr = fantasycalc_redraft(ids) if sport == "nfl" else {}
    for pid, ranks in tr.items():
        out.setdefault(pid, {"r": {}, "a": {}})["tr"] = ranks
    # a source that failed today keeps yesterday's numbers (each source on its own), and says when they're from
    old = load(os.path.join(OUT, f"market-{sport}.json")) or {}
    status = dict(old.get("status") or {})
    fields = {"espn": ("r", "a", "adp", "aav", "own"), "fp": ("fp",), "tr": ("tr",)}
    ok = {"espn": bool(rows), "fp": bool(pages) if sport in FP_PAGES else None, "tr": bool(tr) if sport == "nfl" else None}
    for src, good in ok.items():
        if good is None:
            continue
        if good:
            status[src] = {"ok": True, "at": NOW}
            continue
        prev = status.get(src) or {}
        status[src] = {"ok": False, "at": prev.get("at"), "failed": NOW}
        n = 0
        for pid, row in (old.get("players") or {}).items():
            vals = {k: row[k] for k in fields[src] if row.get(k)}
            if vals and pid in ids:
                out.setdefault(pid, {"r": {}, "a": {}}).update(vals); n += 1
        if n:
            print(f"  {src}: failed today, kept the last numbers for {n} players")
    if sport in ESPN_PROJ:
        try:
            write_projections(sport, pool, proj, season)
        except Exception as e:
            print(f"  ESPN projections: {type(e).__name__}: {e}")
    fp_kind = FP_KIND.get(sport) if pages else old.get("fp")
    print(f"  matched {len(out)} of the kit's {len(pool)} players")
    with open(os.path.join(OUT, f"market-{sport}.json"), "w", encoding="utf-8") as f:
        json.dump({"sport": sport, "updated": NOW, "source": ", ".join(x for x in [f"ESPN fantasy ({season})" if season else "", "FantasyPros consensus" if fp_kind else "", "FantasyCalc trades" if sport == "nfl" else "", "Sleeper trending adds" if sport == "nfl" else ""] if x),
                   "fp": fp_kind, "status": status, "players": out},
                  f, ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    for s in ("nfl", "nba", "mlb", "nhl"):
        try:
            build(s)
        except Exception as e:
            print(f"{s}: {type(e).__name__}: {e}")

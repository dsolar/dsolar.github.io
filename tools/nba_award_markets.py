#!/usr/bin/env python3
"""Kalshi's NBA award markets (MVP, Rookie of the Year, Defensive Player, Sixth Man, Most Improved) for the NBA Hub's
award races, beside the hub's own odds (tools/nba_awards.mjs reads this file).

Reads Kalshi's public market data (no account or key needed): every Sports series whose title names an NBA award, the
open event for this season, and each player's price (the midpoint of the bid and ask, in cents = percent chance; the
last trade when there's no ask) and contracts traded. Writes nba/data/award_markets.json. Safe to fail: the award
races build without it, and a failed pull keeps the last file.
"""
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

BASE = "https://api.elections.kalshi.com/trade-api/v2"
UA = "Mozilla/5.0 (compatible; davidsolar-nbahub/1.0; +https://davidsolar.dev/nba/)"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "nba", "data", "award_markets.json")
# the regular-season award markets (tried first), then any other series whose title names the award
KNOWN = {"mvp": "KXNBAMVP", "roy": "KXNBAROY", "dpoy": "KXNBADPOY", "smoy": "KXNBASMOY", "mip": "KXNBAMIMP"}
SKIP = r"final|conference|all-star|all star|clutch|cup|summer|coach|week|month|draft|series"
AWARDS = [("mvp", r"most valuable|\bmvp\b"), ("roy", r"rookie of the year"), ("dpoy", r"defensive player"),
          ("smoy", r"sixth man|6th man"), ("mip", r"most improved")]


def get(path, **params):
    url = BASE + path + ("?" + urllib.parse.urlencode(params) if params else "")
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=40) as r:
        return json.loads(r.read().decode("utf-8"))


def cents(m, name):
    """A price in cents from whichever field the API uses (old: integer cents; new: '0.4600' dollar strings)."""
    v = m.get(name + "_dollars")
    if v not in (None, ""):
        try:
            return round(float(v) * 100, 1)
        except ValueError:
            pass
    v = m.get(name)
    try:
        return float(v) if v not in (None, "") else None
    except (TypeError, ValueError):
        return None


def season_end():
    t = time.gmtime()
    return t.tm_year + 1 if t.tm_mon >= 8 else t.tm_year


def main():
    end = season_end()
    label = f"{end - 1}-{str(end)[2:]}"
    series = {}
    cursor = None
    for _ in range(40):
        params = {"category": "Sports"}
        if cursor:
            params["cursor"] = cursor
        d = get("/series", **params)
        for s in d.get("series") or []:
            title, tk = s.get("title") or "", s.get("ticker") or ""
            if re.search(r"wnba|college|ncaa", title, re.I) or "WNBA" in tk:
                continue
            if not (re.search(r"\bnba\b|pro basketball", title, re.I) or tk.startswith("KXNBA")):
                continue
            if re.search(SKIP, title, re.I):
                continue
            for k, pat in AWARDS:
                if re.search(pat, title, re.I):
                    series.setdefault(k, []).append(tk)
        cursor = d.get("cursor")
        if not cursor:
            break
        time.sleep(0.2)
    out = {}
    for k, _ in AWARDS:
        e = tk = None
        for tk in [KNOWN[k]] + [t for t in series.get(k, []) if t != KNOWN[k]]:
            try:
                d = get("/events", series_ticker=tk, status="open", with_nested_markets="true", limit=50)
            except Exception as err:
                print(f"{tk}: {err}", file=sys.stderr)
                continue
            evs = [x for x in d.get("events") or [] if not re.search(SKIP, x.get("title") or "", re.I) and (label in (x.get("sub_title") or "") + (x.get("title") or "") or (x.get("event_ticker") or "").endswith("-" + str(end)[2:]))]
            if evs:
                e = evs[0]
                break
            time.sleep(0.2)
        if not e:
            continue
        outs = []
        for m in e.get("markets") or []:
            name = (m.get("yes_sub_title") or m.get("subtitle") or "").strip()
            if not name or m.get("status") not in (None, "active", "open", "initialized"):
                continue
            bid, ask, last = cents(m, "yes_bid"), cents(m, "yes_ask"), cents(m, "last_price")
            price = round((bid + ask) / 2, 1) if bid is not None and ask else last
            vol = next((m.get(f) for f in ("volume_fp", "volume", "volume_24h") if m.get(f) not in (None, "")), 0)
            try:
                vol = int(float(vol))
            except (TypeError, ValueError):
                vol = 0
            if price is not None:
                outs.append({"n": name, "p": price, "v": vol})
        outs.sort(key=lambda o: -o["p"])
        if outs:
            out[k] = {"series": tk, "event": e.get("event_ticker"), "title": e.get("title"), "url": f"https://kalshi.com/markets/{tk.lower()}", "outcomes": outs}
        time.sleep(0.3)
    if not out:
        sys.exit("No NBA award markets found on Kalshi; keeping the last file")
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"source": "Kalshi", "updated": time.strftime("%Y-%m-%dT%H:%MZ", time.gmtime()), "season": label, "awards": out}, f, separators=(",", ":"), ensure_ascii=False)
    print("award_markets.json: " + ", ".join(f"{k} {len(v['outcomes'])} ({v['outcomes'][0]['n']} {v['outcomes'][0]['p']}¢)" for k, v in out.items()))


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""What to Watch (watch/): the weekly catalog pull.

Writes
  watch/data/catalog.json  (+ catalog-text.json, each title's overview and backdrop; see load/save) every movie and show streaming on our services (plus Paramount+, the maybe), with what the
                           page needs to score it: genres, keywords, directors/creators, cast, TMDB's "recommended"
                           links, rating, and when each title first showed up on each service
  watch/data/live.json     the next 7 nights of US broadcast and cable TV (what YouTube TV carries), from TVMaze
  watch/data/seen.json     first-seen dates per title and service, so "New this week" survives between runs

Sources (both free): TMDB (needs the TMDB_API_KEY secret: a v3 API key or a v4 read access token, from
themoviedb.org > Settings > API) for the catalog, whose streaming data comes from JustWatch; TVMaze (no key) for live TV.
Without the key the catalog is skipped and only live.json is refreshed.

Scoring happens on the page, in the browser, from David's and Natalie's ratings (tools/watch_supabase.sql), so nothing
here needs to know who likes what.
"""
import concurrent.futures as cf
import gzip
import datetime as dt
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "watch", "data")
TODAY = dt.date.today()

# Our services, matched by TMDB's US provider names. "own": we pay for it; Paramount+ is the maybe.
SERVICES = [
    ("netflix", "Netflix", True, r"^netflix"),
    ("max", "Max", True, r"^(hbo )?max$|^hbo max"),
    ("disney", "Disney+", True, r"^disney ?(\+|plus)"),
    ("hulu", "Hulu", True, r"^hulu"),
    ("prime", "Prime Video", True, r"^amazon prime video"),
    ("peacock", "Peacock", True, r"^peacock"),
    ("apple", "Apple TV+", True, r"^apple tv ?(\+|plus)$|^apple tv$"),
    ("paramount", "Paramount+", False, r"^paramount ?(\+|plus)"),
]
# add-on channels sold through another store aren't the service itself
NOT_BASE = re.compile(r"amazon channel|apple tv channel|roku premium channel|on (amazon|apple|roku)", re.I)

TV_GENRE_SPLIT = {"Action & Adventure": ["Action", "Adventure"], "Sci-Fi & Fantasy": ["Science Fiction", "Fantasy"],
                  "War & Politics": ["War", "Politics"], "Kids": ["Family", "Kids"]}

# The starter list: well-known titles that split tastes in useful ways. Rated once, on the page, by each of you.
SEEDS = [
    ("movie", "The Godfather", 1972), ("movie", "Pulp Fiction", 1994), ("movie", "The Shawshank Redemption", 1994),
    ("movie", "Pride & Prejudice", 2005), ("movie", "The Notebook", 2004), ("movie", "Mamma Mia!", 2008),
    ("movie", "Bridesmaids", 2011), ("movie", "Superbad", 2007), ("movie", "Step Brothers", 2008),
    ("movie", "The Dark Knight", 2008), ("movie", "Inception", 2010), ("movie", "Top Gun: Maverick", 2022),
    ("movie", "Oppenheimer", 2023), ("movie", "Barbie", 2023), ("movie", "La La Land", 2016),
    ("movie", "Knives Out", 2019), ("movie", "Get Out", 2017), ("movie", "Parasite", 2019),
    ("movie", "Moneyball", 2011), ("movie", "The Social Network", 2010), ("movie", "Little Women", 2019),
    ("movie", "Everything Everywhere All at Once", 2022), ("movie", "The Departed", 2006),
    ("movie", "Good Will Hunting", 1997), ("movie", "Crazy Rich Asians", 2018), ("movie", "Dune", 2021),
    ("movie", "Mean Girls", 2004), ("movie", "When Harry Met Sally...", 1989), ("movie", "Anchorman: The Legend of Ron Burgundy", 2004),
    ("movie", "Past Lives", 2023), ("movie", "Jurassic Park", 1993), ("movie", "The Devil Wears Prada", 2006),
    ("tv", "The Sopranos", 1999), ("tv", "Breaking Bad", 2008), ("tv", "The Office", 2005),
    ("tv", "Parks and Recreation", 2009), ("tv", "Succession", 2018), ("tv", "Ted Lasso", 2020),
    ("tv", "The Bear", 2022), ("tv", "The White Lotus", 2021), ("tv", "Friday Night Lights", 2006),
    ("tv", "Game of Thrones", 2011), ("tv", "Severance", 2022), ("tv", "Schitt's Creek", 2015),
    ("tv", "Grey's Anatomy", 2005), ("tv", "This Is Us", 2016), ("tv", "Bridgerton", 2020),
    ("tv", "The Crown", 2016), ("tv", "Yellowstone", 2018), ("tv", "Only Murders in the Building", 2021),
    ("tv", "Abbott Elementary", 2021), ("tv", "Love Is Blind", 2020), ("tv", "The Rehearsal", 2022),
    ("tv", "Fleabag", 2016), ("tv", "Mad Men", 2007), ("tv", "Veep", 2012), ("tv", "Shrinking", 2023),
    ("tv", "The Great British Bake Off", 2010), ("tv", "Hacks", 2021), ("tv", "Girls", 2012), ("tv", "Sex and the City", 1998),
    ("movie", "Lost in Translation", 2003), ("movie", "The Virgin Suicides", 1999), ("movie", "Zodiac", 2007),
    ("movie", "Gone Girl", 2014), ("movie", "Inglourious Basterds", 2009), ("movie", "Once Upon a Time... in Hollywood", 2019),
    ("movie", "The Grand Budapest Hotel", 2014), ("movie", "Moonlight", 2016), ("movie", "Lady Bird", 2017),
    ("movie", "Phantom Thread", 2017), ("movie", "The Banshees of Inisherin", 2022), ("movie", "Anatomy of a Fall", 2023),
    ("movie", "Uncut Gems", 2019), ("movie", "TÁR", 2022), ("movie", "Licorice Pizza", 2021), ("movie", "Poor Things", 2023),
    ("movie", "Booksmart", 2019), ("movie", "The 40 Year Old Virgin", 2005),
]

KEY = os.environ.get("TMDB_API_KEY", "").strip()
OMDB = os.environ.get("OMDB_API_KEY", "").strip()


def get(url, headers=None, tries=5):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=dict({"User-Agent": "davidsolar.dev what-to-watch", "Accept": "application/json"}, **(headers or {})))
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code in (429, 500, 502, 503, 504) and i < tries - 1:
                time.sleep(1.5 * (i + 1))
                continue
            raise
        except Exception:
            if i < tries - 1:
                time.sleep(1.5 * (i + 1))
                continue
            raise


def tmdb(path, **params):
    headers = {}
    if len(KEY) > 40:                      # a v4 read access token
        headers["Authorization"] = "Bearer " + KEY
    else:
        params["api_key"] = KEY
    return get("https://api.themoviedb.org/3" + path + "?" + urllib.parse.urlencode(params), headers)


# The catalog is two files, so the page's first download is about a third smaller: catalog.json has what the picks and
# their scores need, and catalog-text.json ({ key: [overview, backdrop] }) the words and the wide art, which the page
# fetches after its first draw (featured cards and a title's sheet show them). load() and save() join and split them,
# so everything here works on whole items.
TEXT = ("o", "bd")
DROP = ("imdb",)   # kept on no title: the page never reads it


def load(name, default):
    try:
        with open(os.path.join(OUT, name), encoding="utf-8") as f:
            data = json.load(f)
    except Exception:
        return default
    if name == "catalog.json" and isinstance(data, dict):
        text = load("catalog-text.json", {}) or {}
        for it in data.get("items", []):
            o, bd = (text.get(it.get("k")) or ["", ""])[:2]
            if o and not it.get("o"):
                it["o"] = o
            if bd and not it.get("bd"):
                it["bd"] = bd
    return data


def _write(name, data):
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, name)
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(path + ".tmp", path)


def save(name, data):
    if name == "catalog.json" and isinstance(data, dict):
        items = data.get("items", [])
        _write("catalog-text.json", {it["k"]: [it.get("o") or "", it.get("bd") or ""] for it in items if it.get("o") or it.get("bd")})
        data = dict(data, items=[{k: v for k, v in it.items() if k not in TEXT and k not in DROP} for it in items])
    _write(name, data)


# ---------------------------------------------------------------- catalog (TMDB)

def provider_map():
    """{tmdb provider id: our code}, from TMDB's US provider lists."""
    ids = {}
    for kind in ("movie", "tv"):
        for p in (tmdb(f"/watch/providers/{kind}", watch_region="US") or {}).get("results", []):
            name = (p.get("provider_name") or "").strip()
            if NOT_BASE.search(name):
                continue
            for code, _label, _own, pat in SERVICES:
                if re.search(pat, name, re.I):
                    ids[p["provider_id"]] = code
                    pri = p.get("display_priority", 999)
                    if p.get("logo_path") and (code not in LOGOS or pri < LOGOS[code][0]):
                        LOGOS[code] = (pri, p["logo_path"])     # the service's own logo, from TMDB
    return ids


LOGOS = {}


def genres(kind, d):
    out = []
    for g in d.get("genres") or []:
        out += TV_GENRE_SPLIT.get(g["name"], [g["name"]])
    return list(dict.fromkeys(out))


def compact(kind, d, pmap):
    k = ("m" if kind == "movie" else "t") + str(d["id"])
    credits = d.get("credits") or {}
    if kind == "movie":
        title, date = d.get("title"), d.get("release_date") or ""
        makers = [c["name"] for c in credits.get("crew", []) if c.get("job") == "Director"][:3]
        length = f"{d['runtime']} min" if d.get("runtime") else ""
        mins = d.get("runtime") or 0
        kws = (d.get("keywords") or {}).get("keywords", [])
    else:
        title, date = d.get("name"), d.get("first_air_date") or ""
        makers = [c["name"] for c in d.get("created_by") or []][:3]
        n = d.get("number_of_seasons") or 0
        length = f"{n} season{'s' if n != 1 else ''}" if n else ""
        mins = (d.get("episode_run_time") or [0])[0] if d.get("episode_run_time") else 0
        kws = (d.get("keywords") or {}).get("results", [])
    writers = [c["name"] for c in credits.get("crew", []) if c.get("job") in ("Novel", "Author", "Book", "Screenplay", "Writer", "Story", "Characters")]
    writers = list(dict.fromkeys(writers))[:3]
    cert, digital = "", ""
    if kind == "movie":
        for r in (d.get("release_dates") or {}).get("results", []):
            if r.get("iso_3166_1") == "US":
                certs = [x.get("certification") for x in r.get("release_dates", []) if x.get("certification")]
                cert = certs[0] if certs else ""
                digi = sorted((x.get("release_date") or "")[:10] for x in r.get("release_dates", []) if x.get("type") == 4)
                digital = digi[0] if digi else ""
    else:
        for r in (d.get("content_ratings") or {}).get("results", []):
            if r.get("iso_3166_1") == "US":
                cert = r.get("rating") or ""
    us = ((d.get("watch/providers") or {}).get("results") or {}).get("US") or {}
    svc = sorted({pmap[p["provider_id"]] for p in us.get("flatrate", []) if p["provider_id"] in pmap})
    stores = []
    for p in (us.get("rent") or []) + (us.get("buy") or []):
        n = re.sub(r"\s*(Store|Video|Movies & TV)$", "", (p.get("provider_name") or "").strip())
        if n and n not in stores and not NOT_BASE.search(n) and not n.startswith("JustWatch"):
            stores.append(n)
    recs = [("m" if (r.get("media_type") or kind) == "movie" else "t") + str(r["id"]) for r in (d.get("recommendations") or {}).get("results", [])[:12]]
    item = {
        "k": k, "t": title, "y": date[:4], "rd": date, "p": d.get("poster_path") or "", "bd": d.get("backdrop_path") or "",
        "o": (d.get("overview") or "")[:220], "g": genres(kind, d), "kw": [x["name"] for x in kws[:12]],
        "cr": makers, "wr": writers, "cert": cert, "ca": [c["name"] for c in credits.get("cast", [])[:6]], "len": length, "min": mins,
        "va": round(d.get("vote_average") or 0, 1), "vc": d.get("vote_count") or 0, "s": svc, "r": recs,
        "lang": d.get("original_language") or "",
        "col": ((d.get("belongs_to_collection") or {}).get("id")) or 0,
        "imdb": d.get("imdb_id") or (d.get("external_ids") or {}).get("imdb_id") or "",
    }
    cast = credits.get("cast", [])
    if cast and cast[0].get("gender") == 1 or sum(1 for c in cast[:3] if c.get("gender") == 1) >= 2:
        item["fl"] = 1                       # a woman leads it
    dirs = [c for c in credits.get("crew", []) if c.get("job") == "Director"] if kind == "movie" else (d.get("created_by") or [])
    if any(c.get("gender") == 1 for c in dirs):
        item["fd"] = 1                       # directed or created by a woman
    if kind == "movie" and stores:
        item["rent"] = stores[:5]
        if digital:
            item["dig"] = digital
    if kind == "tv":
        nets = [n.get("name") for n in d.get("networks") or [] if n.get("name")]
        if nets:
            item["net"] = nets[0]
        item["st"] = d.get("status") or ""          # Returning Series, Ended, ...
        seasons = [x for x in d.get("seasons") or [] if x.get("season_number") and x.get("air_date")]
        if seasons:
            item["sa"] = max(x["air_date"] for x in seasons)   # when the latest season started
        nxt = d.get("next_episode_to_air") or {}
        if nxt.get("air_date"):
            item["next"] = nxt["air_date"]
    return item


def detail(kind, tid, pmap):
    d = tmdb(f"/{kind}/{tid}", append_to_response="credits,keywords,watch/providers,recommendations,external_ids," + ("release_dates" if kind == "movie" else "content_ratings"), language="en-US")
    return compact(kind, d, pmap) if d else None


def discover(kind, provider_ids):
    """Candidate ids for one service: popular, acclaimed, and new."""
    ids = set()
    base = {"watch_region": "US", "with_watch_providers": "|".join(map(str, provider_ids)),
            "with_watch_monetization_types": "flatrate", "language": "en-US", "include_adult": "false"}
    date_key = "primary_release_date" if kind == "movie" else "first_air_date"
    queries = [
        (dict(base, sort_by="popularity.desc", **{"vote_count.gte": 40 if kind == "movie" else 25}), 16 if kind == "movie" else 12),
        (dict(base, sort_by="vote_average.desc", **{"vote_count.gte": 300 if kind == "movie" else 100}), 10 if kind == "movie" else 8),
        (dict(base, sort_by="popularity.desc", **{f"{date_key}.gte": str(TODAY - dt.timedelta(days=150))}), 4),
    ]
    # family night: the most popular family titles on each service (the twins are 8)
    queries.append((dict(base, sort_by="popularity.desc", with_genres="10751", **{"vote_count.gte": 30 if kind == "movie" else 15}), 4))
    if kind == "tv":   # shows with a new season out lately
        queries.append((dict(base, sort_by="popularity.desc", **{"air_date.gte": str(TODAY - dt.timedelta(days=45)), "vote_count.gte": 15}), 4))
    for params, pages in queries:
        for page in range(1, pages + 1):
            j = tmdb(f"/discover/{kind}", page=page, **params) or {}
            ids.update(r["id"] for r in j.get("results", []))
            if page >= (j.get("total_pages") or 0):
                break
    return ids


_found = {}


def resolve(kind, title, year):
    """(kind, tmdb id) for a title, or None."""
    if (kind, title, year) in _found:
        return _found[(kind, title, year)]
    params = {"query": title, "language": "en-US"}
    if year:
        params["year" if kind == "movie" else "first_air_date_year"] = year
    res = (tmdb(f"/search/{kind}", **params) or {}).get("results", [])
    if not res:
        res = (tmdb(f"/search/{kind}", query=title, language="en-US") or {}).get("results", [])
    got = (kind, res[0]["id"]) if res else None
    if not got:
        print("  title not found on TMDB:", kind, title, year, file=sys.stderr)
    _found[(kind, title, year)] = got
    return got


def seed_ids():
    return [x for x in (resolve(*t) for t in SEEDS) if x]


def taste():
    """watch/taste.json -> watch/data/taste.json: titles turned into rating keys, the rest passed through."""
    try:
        with open(os.path.join(ROOT, "watch", "taste.json"), encoding="utf-8") as f:
            src = json.load(f)
    except Exception as e:
        print("  no taste file:", e, file=sys.stderr)
        return [], None
    out, wanted = {}, []
    for person in ("david", "natalie", "kids"):
        mine, both = src.get(person) or {}, (src.get("both") or {}) if person != "kids" else {}
        p = {"ratings": {}, "creators": {}, "keywords": {}, "genres": {}, "cast": {}, "writers": {}, "quality": mine.get("quality", both.get("quality", 1)),
             "blockbuster": mine.get("blockbuster", both.get("blockbuster", 0)),
             "femaleLead": mine.get("femaleLead", 0), "femaleDirector": mine.get("femaleDirector", 0), "lift": mine.get("lift", 0),
             "procedural": mine.get("procedural", both.get("procedural", 0)),
             "networkComedy": mine.get("networkComedy", both.get("networkComedy", 0)),
             "britishComedy": mine.get("britishComedy", both.get("britishComedy", 0)),
             "adultAnimation": mine.get("adultAnimation", both.get("adultAnimation", 0)),
             "longRunner": mine.get("longRunner", both.get("longRunner", 0))}
        for block in (both, mine):                       # the person's own lines win over "both"
            for r in ("love", "like", "meh", "no", "hate", "seen"):
                for t in block.get(r) or []:
                    got = resolve(*t)
                    if got:
                        wanted.append(got)
                        p["ratings"][("m" if got[0] == "movie" else "t") + str(got[1])] = r
            p["creators"].update(block.get("creators") or {})
            p["keywords"].update(block.get("keywords") or {})
            p["genres"].update(block.get("genres") or {})
            p["cast"].update(block.get("cast") or {})
            p["writers"].update(block.get("writers") or {})
        out[person] = p
    return wanted, out


def pull_catalog():
    pmap = provider_map()
    found = {code for code in pmap.values()}
    print("providers matched:", {c: [i for i, x in pmap.items() if x == c] for c in sorted(found)})
    missing = [label for code, label, _o, _p in SERVICES if code not in found]
    if missing:
        print("  WARNING: no TMDB provider matched for", missing, file=sys.stderr)

    wanted = set()
    for code, label, _own, _pat in SERVICES:
        pids = [i for i, c in pmap.items() if c == code]
        if not pids:
            continue
        for kind in ("movie", "tv"):
            got = discover(kind, pids)
            print(f"  {label} {kind}: {len(got)}")
            wanted.update((kind, i) for i in got)
    # new on demand: recent movies you can rent or buy (premium VOD and digital releases)
    rent_q = {"watch_region": "US", "with_watch_monetization_types": "rent|buy", "language": "en-US", "include_adult": "false",
              "sort_by": "popularity.desc", "primary_release_date.gte": str(TODAY - dt.timedelta(days=200)), "vote_count.gte": 15}
    for page in range(1, 7):
        j = tmdb("/discover/movie", page=page, **rent_q) or {}
        wanted.update(("movie", r["id"]) for r in j.get("results", []))
        if page >= (j.get("total_pages") or 0):
            break
    # in theaters now: big recent releases not on demand yet, watched daily until they can be rented
    th_q = {"region": "US", "with_release_type": "2|3", "language": "en-US", "include_adult": "false", "sort_by": "popularity.desc",
            "release_date.gte": str(TODAY - dt.timedelta(days=110)), "release_date.lte": str(TODAY), "vote_count.gte": 40}
    theaters = set()
    for page in range(1, 4):
        j = tmdb("/discover/movie", page=page, **th_q) or {}
        theaters.update(r["id"] for r in j.get("results", []))
        if page >= (j.get("total_pages") or 0):
            break
    wanted.update(("movie", i) for i in theaters)
    seeds = seed_ids()
    fav, tastes = taste()
    wanted.update(fav)
    favkeys = {("m" if k == "movie" else "t") + str(i) for k, i in fav}
    seedkeys = {("m" if k == "movie" else "t") + str(i) for k, i in seeds}
    wanted.update(seeds)
    print("details to fetch:", len(wanted))

    items, fails = [], 0
    with cf.ThreadPoolExecutor(max_workers=8) as ex:
        futs = {ex.submit(detail, kind, tid, pmap): (kind, tid) for kind, tid in wanted}
        for f in cf.as_completed(futs):
            try:
                it = f.result()
            except Exception as e:
                fails += 1
                continue
            if not it:
                continue
            if it["k"] in seedkeys:
                it["seed"] = 1
            if it["k"] in favkeys:
                it["fav"] = 1
            recent_rent = it.get("rent") and (it.get("rd") or "") >= str(TODAY - dt.timedelta(days=240))
            if not it["s"] and not it.get("rent") and it["k"][0] == "m" and int(it["k"][1:]) in theaters:
                it["th"] = 1                     # in theaters, not on demand yet
            if it["s"] or it.get("seed") or it.get("fav") or recent_rent or it.get("th"):
                items.append(it)
    if fails > len(wanted) * 0.2:
        raise SystemExit(f"Too many TMDB failures ({fails} of {len(wanted)}); keeping last week's catalog.")

    add_scores(items)

    # first-seen dates per title and service; the first run is the baseline (nothing counts as new that day)
    seen = load("seen.json", {})
    baseline = seen.get("_baseline") or str(TODAY)
    seen["_baseline"] = baseline
    for it in items:
        rec = seen.setdefault(it["k"], {})
        for s in it["s"]:
            rec.setdefault(s, str(TODAY))
        it["fs"] = {s: rec[s] for s in it["s"]}
    live_keys = {it["k"] for it in items}
    seen = {k: v for k, v in seen.items() if k == "_baseline" or k in live_keys}   # gone titles start fresh if they return
    save("seen.json", seen)

    items.sort(key=lambda x: -(x["vc"] or 0))
    if tastes:
        save("taste.json", tastes)
    save("catalog.json", {
        "updated": str(TODAY), "baseline": baseline,
        "services": [dict({"code": c, "name": n, "own": o}, **({"logo": LOGOS[c][1]} if c in LOGOS else {})) for c, n, o, _p in SERVICES],
        "items": items,
    })
    print(f"catalog: {len(items)} titles")


# ---------------------------------------------------------------- IMDb and Rotten Tomatoes

def add_scores(items):
    """IMDb rating and votes for every title (IMDb's free daily ratings file), and, when the OMDB_API_KEY secret is
    set, Rotten Tomatoes and Metacritic from OMDb (free key: 1,000 lookups a day, so they fill in over a few runs and
    are cached in watch/data/omdb.json)."""
    ids = {it["imdb"] for it in items if it.get("imdb")}
    got = {}
    try:
        req = urllib.request.Request("https://datasets.imdbws.com/title.ratings.tsv.gz", headers={"User-Agent": "davidsolar.dev what-to-watch"})
        with urllib.request.urlopen(req, timeout=120) as r, gzip.GzipFile(fileobj=r) as g:
            for raw in g:
                line = raw.decode("utf-8", "replace").rstrip("\n").split("\t")
                if len(line) == 3 and line[0] in ids:
                    try:
                        got[line[0]] = (float(line[1]), int(line[2]))
                    except ValueError:
                        pass
    except Exception as e:
        print("  IMDb ratings file failed:", e, file=sys.stderr)
    for it in items:
        if it.get("imdb") in got:
            it["im"], it["iv"] = got[it["imdb"]]
    print(f"IMDb ratings: {sum(1 for it in items if it.get('im'))} of {len(items)}")

    # Rotten Tomatoes from Wikidata (free, no key): the Tomatometer is a "review score" (P444) given by Rotten Tomatoes
    # (P447 = Q105584), looked up by IMDb ID (P345)
    rt = {}
    imdb_ids = sorted(ids)
    for i in range(0, len(imdb_ids), 250):
        chunk = imdb_ids[i:i + 250]
        q = ("SELECT ?imdb ?score ?method WHERE { VALUES ?imdb { " + " ".join('"%s"' % x for x in chunk) + " } "
             "?f wdt:P345 ?imdb . ?f p:P444 ?st . ?st ps:P444 ?score ; pq:P447 wd:Q105584 . OPTIONAL { ?st pq:P459 ?method } }")
        try:
            req = urllib.request.Request("https://query.wikidata.org/sparql", data=urllib.parse.urlencode({"query": q, "format": "json"}).encode(),
                                         headers={"User-Agent": "davidsolar.dev what-to-watch (personal, non-commercial)", "Accept": "application/sparql-results+json"})
            with urllib.request.urlopen(req, timeout=60) as r:
                rows = json.loads(r.read().decode("utf-8"))["results"]["bindings"]
        except Exception as e:
            print("  Wikidata batch failed:", str(e)[:100], file=sys.stderr)
            time.sleep(3)
            continue
        for b in rows:
            m = re.match(r"\s*(\d{1,3})\s*%", b["score"]["value"])
            if not m:
                continue
            method = b.get("method", {}).get("value", "")
            if "Q108403540" in method:          # audience score: skip, we want the critics' Tomatometer
                continue
            iid = b["imdb"]["value"]
            rt.setdefault(iid, []).append(int(m.group(1)))
        time.sleep(1)
    for it in items:
        if it.get("imdb") in rt:
            it["rt"] = rt[it["imdb"]][-1]
    print(f"Rotten Tomatoes (Wikidata): {sum(1 for it in items if it.get('rt') is not None)} of {len(items)}")

    cache = load("omdb.json", {})
    if OMDB:
        today = str(TODAY)
        stale = str(TODAY - dt.timedelta(days=45))
        recent = str(TODAY - dt.timedelta(days=365))
        def need(it):
            c = cache.get(it.get("imdb"))
            return not c or (c.get("at", "") < stale and (it.get("rd") or "") >= recent)
        todo = sorted([it for it in items if it.get("imdb") and need(it)], key=lambda x: -(x.get("vc") or 0))[:950]
        done = 0
        for it in todo:
            try:
                j = get("https://www.omdbapi.com/?" + urllib.parse.urlencode({"i": it["imdb"], "apikey": OMDB}))
            except Exception as e:
                print("  OMDb stopped:", e, file=sys.stderr)
                break
            if not j:
                continue
            if j.get("Response") == "False":
                if "limit" in (j.get("Error") or "").lower():
                    print("  OMDb daily limit reached", file=sys.stderr)
                    break
                cache[it["imdb"]] = {"at": today}
                continue
            rec = {"at": today}
            for r in j.get("Ratings") or []:
                if r.get("Source") == "Rotten Tomatoes" and r.get("Value", "").endswith("%"):
                    rec["rt"] = int(r["Value"][:-1])
            if (j.get("Metascore") or "").isdigit():
                rec["mc"] = int(j["Metascore"])
            cache[it["imdb"]] = rec
            done += 1
        print(f"OMDb: looked up {done}; {len(cache)} cached")
        save("omdb.json", cache)
    for it in items:
        c = cache.get(it.get("imdb")) or {}
        if "rt" in c:
            it["rt"] = c["rt"]
        if "mc" in c:
            it["mc"] = c["mc"]


# ---------------------------------------------------------------- live TV (TVMaze)

KEEP_TYPES = {"Scripted", "Reality", "Documentary", "Animation", "Variety", "Talk Show", "Award Show", "Game Show"}
# the big nights you watch live, whatever the show type
EVENTS = re.compile(r"\b(oscars?|academy awards|golden globes?|emmys?|emmy awards|grammys?|grammy awards|tony awards|state of the union(?! with)|"
                    r"presidential debate|vice presidential debate|election night|inauguration|super bowl|kennedy center honors|"
                    r"macy'?s thanksgiving day parade|new year'?s rockin|olympics? opening ceremony)\b", re.I)


# David's sports: Boston teams, BC and Penn State, Thursday Night Football, prime-time NFL, and any playoff game
SPORTS = [("NFL", "football/nfl", ""), ("NBA", "basketball/nba", ""), ("NHL", "hockey/nhl", ""), ("MLB", "baseball/mlb", ""),
          ("College football", "football/college-football", "&groups=80"), ("College hoops", "basketball/mens-college-basketball", "&groups=50")]
BOSTON = ("New England Patriots", "Boston Celtics", "Boston Bruins", "Boston Red Sox")
COLLEGE = ("Boston College", "Penn State")


def pull_sports():
    by_day = {}
    try:
        sys.path.insert(0, os.path.join(ROOT, "tools"))
        from cbb_build import decode_body
    except Exception:
        decode_body = None
    for label, path, extra in SPORTS:
        for i in range(7):
            day = TODAY + dt.timedelta(days=i)
            url = f"https://site.web.api.espn.com/apis/site/v2/sports/{path}/scoreboard?region=us&lang=en&dates={day:%Y%m%d}&limit=200{extra}"
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; davidsolar.dev)", "Accept": "application/json", "Accept-Encoding": "identity"})
                with urllib.request.urlopen(req, timeout=25) as r:
                    raw = r.read()
                    body = decode_body(raw, r.headers.get("Content-Encoding", ""), r.headers.get_content_charset()) if decode_body else raw.decode("utf-8")
                j = json.loads(body)
            except Exception as e:
                print("  ESPN", label, day, "failed:", str(e)[:80], file=sys.stderr)
                continue
            for e in j.get("events") or []:
                c = (e.get("competitions") or [{}])[0]
                teams = [x.get("team", {}).get("displayName", "") for x in c.get("competitors") or []]
                places = [x.get("team", {}).get("location", "") for x in c.get("competitors") or []]
                side = {x.get("homeAway"): x.get("team", {}).get("shortDisplayName") or x.get("team", {}).get("displayName") for x in c.get("competitors") or []}
                at = dt.datetime.fromisoformat(e["date"].replace("Z", "+00:00"))
                et = at - dt.timedelta(hours=5)
                post = ((e.get("season") or {}).get("type") == 3)
                boston = any(t in BOSTON for t in teams)
                college = any(p in COLLEGE for p in places)   # the main campuses only, not "Penn State York"
                tnf = label == "NFL" and et.weekday() == 3
                prime = label == "NFL" and et.hour >= 19 and et.weekday() in (0, 6)
                if boston:
                    d, why = 96, "Boston"
                elif college:
                    d, why = 88, "BC" if "Boston College" in places else "Penn State"
                elif post and label in ("NFL", "NBA", "NHL", "MLB"):
                    d, why = 86, "playoffs"
                elif post and label == "College football":
                    d, why = 78, "bowl / playoff"
                elif tnf:
                    d, why = 82, "Thursday Night Football"
                elif prime:
                    d, why = 74, "prime-time NFL"
                else:
                    continue
                tv = [n for b in c.get("broadcasts") or [] for n in b.get("names") or []]
                name = (e.get("name") or f"{side.get('away')} at {side.get('home')}")
                key = str(et.date())
                by_day.setdefault(key, []).append({
                    "k": "s" + str(e.get("id")), "show": f"{side.get('away')} at {side.get('home')}" if side.get("away") else name,
                    "ep": label + (" playoffs" if post else ""), "se": "", "at": e["date"], "net": ", ".join(tv[:2]),
                    "g": ["Sports"], "type": "Sports", "premiere": "", "special": False, "va": 0, "img": "", "o": "", "len": 180,
                    "sport": True, "fixed": {"d": d, "n": 25 if why != "Boston" else 35}, "why": why,
                })
            time.sleep(0.2)
    print("sports:", sum(len(v) for v in by_day.values()), "games for David over 7 days")
    return by_day


def pull_live():
    try:
        sports = pull_sports()
    except Exception as e:
        print("sports pull failed:", e, file=sys.stderr)
        sports = {}
    nights = []
    for i in range(7):
        day = TODAY + dt.timedelta(days=i)
        rows = get(f"https://api.tvmaze.com/schedule?country=US&date={day}") or []
        out, seen = [], set()
        for ep in rows:
            show = ep.get("show") or {}
            event = bool(EVENTS.search(show.get("name") or "") or EVENTS.search(ep.get("name") or ""))
            if not event and (show.get("type") not in KEEP_TYPES or (show.get("language") or "English") != "English"):
                continue
            stamp = ep.get("airstamp") or ""
            try:
                at = dt.datetime.fromisoformat(stamp.replace("Z", "+00:00"))
            except ValueError:
                continue
            et_hour = (at - dt.timedelta(hours=5)).hour      # Eastern (close enough for picking prime time)
            num, season = ep.get("number"), ep.get("season")
            premiere = num == 1
            special = ep.get("type") == "significant_special"
            if not event and not (premiere or special or 19 <= et_hour <= 23):
                continue
            if not event and show.get("type") == "Talk Show" and not (premiere or special):
                continue
            key = (show.get("id"), num, season)
            if key in seen:
                continue
            seen.add(key)
            net = (show.get("network") or {}).get("name") or ""
            out.append({
                "k": "v" + str(show.get("id")), "show": show.get("name"), "ep": ep.get("name") or "",
                "se": f"S{season} E{num}" if season and num else ("Special" if special else ""),
                "at": stamp, "net": net, "g": show.get("genres") or [], "type": show.get("type"),
                "premiere": "series" if premiere and season == 1 else ("season" if premiere else ""),
                "special": special, "va": ((show.get("rating") or {}).get("average")) or 0,
                "img": ((show.get("image") or {}).get("medium")) or "",
                "o": re.sub(r"<[^>]+>", "", show.get("summary") or "")[:220],
                "len": ep.get("runtime") or show.get("runtime") or 0,
            })
            if event:
                out[-1].update({"event": True, "fixed": {"d": 90, "n": 90}, "why": "a big night to watch live"})
        out += sports.get(str(day), [])
        out.sort(key=lambda x: x["at"])
        nights.append({"date": str(day), "shows": out})
    save("live.json", {"updated": dt.datetime.utcnow().strftime("%Y-%m-%dT%H:%MZ"), "nights": nights})
    print("live:", sum(len(n["shows"]) for n in nights), "airings over 7 nights")


def pull_rentwatch():
    """Daily: re-check the in-theaters movies, so one that just went on demand shows up that morning."""
    cat = load("catalog.json", None)
    if not cat:
        return
    pmap, n = provider_map(), 0
    keep = ("im", "iv", "rt", "mc", "fs", "seed", "fav")
    for i, it in enumerate(cat["items"]):
        if not it.get("th"):
            continue
        fresh = detail("movie", int(it["k"][1:]), pmap)
        if not fresh:
            continue
        for f in keep:
            if f in it:
                fresh[f] = it[f]
        if not fresh["s"] and not fresh.get("rent"):
            fresh["th"] = 1
        else:
            n += 1
            print("  now on demand:", fresh["t"], fresh.get("rent") or fresh["s"])
        cat["items"][i] = fresh
    save("catalog.json", cat)
    print("rent watch:", sum(1 for it in cat["items"] if it.get("th")), "in theaters,", n, "newly on demand")


if __name__ == "__main__":
    what = sys.argv[1] if len(sys.argv) > 1 else "all"
    ok = True
    if what in ("all", "live"):
        try:
            pull_live()
        except Exception as e:
            print("live TV pull failed:", e, file=sys.stderr)
            ok = False
    if what in ("all", "catalog"):
        if not KEY:
            print("No TMDB_API_KEY secret yet: skipping the streaming catalog.", file=sys.stderr)
        else:
            pull_catalog()
    if what == "live" and KEY:
        try:
            pull_rentwatch()
        except Exception as e:
            print("rent watch failed:", e, file=sys.stderr)
    sys.exit(0 if ok else 1)

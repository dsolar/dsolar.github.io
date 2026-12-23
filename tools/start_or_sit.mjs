// Start or Sit (davidsolar.dev/fantasy/start-or-sit/): each day's five NBA calls, picked once in the morning and
// kept for the day, so every device gets the same five even as injuries and averages change during the day.
// Writes fantasy-kit/data/sos-nba.json: { days: { "YYYY-MM-DD": { made, games: [{id, at, away, home}], pairs: [{a, b, lock}] } } },
// the last ten days (the page settles a day from its games' box scores, fk-live ?sport=nba&games=).
//
// A pair is two players whose DraftKings points a game are within about 6% of each other, on different teams, one pair
// from each tier from the stars down, so each call is close. Players listed Out or with fewer than 10 games are left out.
// Run by the Fantasy Kit data job (.github/workflows/fantasykit-data.yml) after it rebuilds fantasy-kit/data/nba.json;
// a day already written is left alone. node tools/start_or_sit.mjs [--day YYYY-MM-DD] [--force]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "fantasy-kit/data/sos-nba.json");
const POOL = path.join(ROOT, "fantasy-kit/data/nba.json");
const DK = { pts: 1, tpm: 0.5, reb: 1.25, ast: 1.5, stl: 2, blk: 2, tov: -0.5, dd: 1.5, td: 3 };
const COLS = ["gp", "eg", "min", "fgm", "fga", "ftm", "fta", "tpm", "pts", "reb", "ast", "stl", "blk", "tov", "oreb", "dreb", "pf", "tpa", "pm", "dd", "td"];
// ESPN's abbreviations to the pool's (the same map as supabase/functions/fk-live's NBA_TEAM)
const TEAM = { GS: "GSW", NY: "NYK", SA: "SAS", NO: "NOP", UTAH: "UTA", WSH: "WAS", BKN: "BRK", CHA: "CHO", PHX: "PHO" };
const TIERS = [[44, 99], [36, 44], [30, 36], [24, 30], [18, 24]];
const OUT_TAGS = /^(out|o|suspension|suspended)$/i;

const nyDay = (t = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

export function dkPerGame(pg) {
  if (!pg) return 0;
  let t = 0; for (const [k, w] of Object.entries(DK)) t += w * (+pg[COLS.indexOf(k)] || 0); return t;
}

// the day's pairs from the pool and that day's games
export function pairs(pool, games, day) {
  const at = {}; for (const g of games) { at[g.away] = g; at[g.home] = g; }
  const cand = (pool.players || []).filter((p) => at[p.t] && !OUT_TAGS.test(String(p.inj || "").trim()) && (p.l?.pg?.[0] || 0) >= 10)
    .map((p) => ({ id: p.id, n: p.n, t: p.t, pos: p.pos || [], espn: p.espn || null, avg: Math.round(dkPerGame(p.l.pg) * 10) / 10, game: at[p.t].id }))
    .sort((a, b) => b.avg - a.avg);
  const r = rng(hash("sos-" + day)), used = new Set(), out = [];
  for (const [lo, hi] of TIERS) {
    const tier = cand.filter((p) => p.avg >= lo && p.avg < hi && !used.has(p.id));
    const options = [];
    for (let i = 0; i < tier.length; i++) for (let j = i + 1; j < tier.length && j <= i + 4; j++) {
      const a = tier[i], b = tier[j];
      if (a.t === b.t || Math.abs(a.avg - b.avg) / a.avg > 0.06) continue;
      options.push([a, b]);
    }
    if (!options.length) continue;
    // prefer two different games, so the calls don't all ride on one
    const spread = options.filter(([a, b]) => a.game !== b.game), pick = (spread.length ? spread : options)[Math.floor(r() * (spread.length || options.length))];
    let [a, b] = pick; if (r() < 0.5) [a, b] = [b, a];
    used.add(a.id); used.add(b.id);
    const lock = Math.min(Date.parse(games.find((g) => g.id === a.game).at), Date.parse(games.find((g) => g.id === b.game).at));
    out.push({ a, b, lock: new Date(lock).toISOString() });
  }
  return out;
}

async function scoreboard(day) {
  const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${day.replace(/-/g, "")}`, { headers: { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36" } });
  if (!r.ok) throw new Error(`ESPN scoreboard ${r.status}`);
  const j = await r.json();
  return (j.events || []).map((e) => {
    const cs = e.competitions?.[0]?.competitors || [], side = (h) => cs.find((c) => c.homeAway === h)?.team?.abbreviation;
    const ab = (x) => TEAM[x] || x, off = /postpon|cancel/i.test(e.status?.type?.description || "");
    return { id: String(e.id), at: e.date, away: ab(side("away")), home: ab(side("home")), off };
  }).filter((g) => g.away && g.home && !g.off).map(({ off, ...g }) => g).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

async function main(argv) {
  const ix = argv.indexOf("--day"), day = ix >= 0 ? argv[ix + 1] : nyDay(), force = argv.includes("--force");
  const file = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { days: {} };
  if (file.days[day] && !force) { console.log(`Start or Sit: ${day} already picked (${file.days[day].pairs.length} pairs)`); return; }
  const games = await scoreboard(day);
  const pool = JSON.parse(readFileSync(POOL, "utf8"));
  const ps = games.length ? pairs(pool, games, day) : [];
  file.days[day] = { made: new Date().toISOString(), games, pairs: ps };
  const keep = Object.keys(file.days).sort().slice(-10);
  file.days = Object.fromEntries(keep.map((d) => [d, file.days[d]]));
  file.updated = new Date().toISOString(); file.source = "fantasy-kit/data/nba.json and ESPN's scoreboard";
  writeFileSync(OUT, JSON.stringify(file));
  console.log(`Start or Sit: ${day}, ${games.length} games, ${ps.length} pairs: ` + ps.map((p) => `${p.a.n} (${p.a.avg}) v ${p.b.n} (${p.b.avg})`).join("; "));
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main(process.argv.slice(2)).catch((e) => { console.error("Start or Sit:", e.message); process.exit(1); });

// Start or Sit (davidsolar.dev/fantasy/start-or-sit/): each day's five calls for the NBA, the NHL and men's college
// basketball, picked once in the morning and kept for the day, so every device gets the same five even as injuries
// and averages change during the day. Writes fantasy-kit/data/sos-<sport>.json:
//   { days: { "YYYY-MM-DD": { made, games: [{id, at, away, home}], pairs: [{a, b, lock}], duel: [players] } } }, the last
//   ten days (duel: the night's top 40 for fantasy/duel/, duelPool below)
// (the page settles a day from its games' box scores, fk-live ?sport=<sport>&games=, so game ids are the ones fk-live
// reads: ESPN's for basketball, the NHL's own for hockey).
//
// A pair is two players whose DraftKings points a game are within about 6% of each other, on different teams, one pair
// from each tier from the stars down, so each call is close. Players listed Out or with fewer than 10 games are left
// out; hockey is skaters only (a goalie's start isn't known in the morning); college prefers the big conferences.
// Run by the Fantasy Kit data job (.github/workflows/fantasykit-data.yml) after it rebuilds the pools; a day already
// written is left alone. node tools/start_or_sit.mjs [--sport nba|nhl|cbb] [--day YYYY-MM-DD] [--force]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const BB = ["gp", "eg", "min", "fgm", "fga", "ftm", "fta", "tpm", "pts", "reb", "ast", "stl", "blk", "tov", "oreb", "dreb", "pf", "tpa", "pm", "dd", "td"];
const BB_DK = { pts: 1, tpm: 0.5, reb: 1.25, ast: 1.5, stl: 2, blk: 2, tov: -0.5, dd: 1.5, td: 3 };
const SK = ["gp", "g", "a", "pts", "pm", "pim", "ppp", "ppg", "shp", "sog", "hits", "blk", "min", "tka", "gva", "fow", "fol", "sat"];
// DraftKings hockey, skaters: goals, assists, shots, blocks, shorthanded points (the per-game bonuses can't come from averages)
const SK_DK = { g: 8.5, a: 5, sog: 1.5, blk: 1.3, shp: 2 };
// the NBA's ESPN abbreviations to the pool's (the same map as supabase/functions/fk-live's NBA_TEAM)
const NBA_TEAM = { GS: "GSW", NY: "NYK", SA: "SAS", NO: "NOP", UTAH: "UTA", WSH: "WAS", BKN: "BRK", CHA: "CHO", PHX: "PHO" };
const UA = { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36" };
const BIG = new Set(["ACC", "Big 12", "Big East", "Big Ten", "SEC"]);

// each sport: its pool, its tiers of DraftKings points a game, a player's average and games, and its schedule
export const SPORTS = {
  nba: { pool: "nba.json", tiers: [[44, 99], [36, 44], [30, 36], [24, 30], [18, 24]],
    avg: (p) => dkOf(p.l?.pg, BB, BB_DK), gp: (p) => p.l?.pg?.[0] || 0, sched: espnBoard("basketball/nba", (x) => NBA_TEAM[x] || x) },
  cbb: { pool: "cbb.json", tiers: [[34, 99], [28, 34], [24, 28], [20, 24], [16, 20]],
    avg: (p) => dkOf(p.l?.pg, BB, BB_DK), gp: (p) => p.l?.pg?.[0] || 0, sched: espnBoard("basketball/mens-college-basketball", (x) => x, "&groups=50&limit=400"),
    prefer: (p, pool) => BIG.has(pool.teams?.[p.t]?.conf) },
  nhl: { pool: "nhl.json", tiers: [[14, 99], [11.5, 14], [9.5, 11.5], [8, 9.5], [6.5, 8]],
    avg: (p) => { const r = p.l?.sk; return r && r[0] ? dkOf(r.map((v, i) => (i === 0 ? 1 : v / r[0])), SK, SK_DK) : 0; }, gp: (p) => p.l?.sk?.[0] || 0,
    skip: (p) => (p.pos || []).includes("G"), sched: nhlBoard },
};
const OUT_TAGS = /^(out|o|suspension|suspended|ir|ltir)$/i;

const nyDay = (t = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

function dkOf(row, cols, w) {
  if (!row) return 0;
  let t = 0; for (const [k, x] of Object.entries(w)) t += x * (+row[cols.indexOf(k)] || 0); return t;
}
export function dkPerGame(pg) { return dkOf(pg, BB, BB_DK); }

// the day's pairs from the pool and that day's games (sport: a key of SPORTS, NBA when left out)
export function pairs(pool, games, day, sport = "nba") {
  const S = SPORTS[sport], at = {};
  for (const g of games) { at[g.away] = g; at[g.home] = g; }
  const all = (pool.players || []).filter((p) => at[p.t] && !(S.skip && S.skip(p)) && !OUT_TAGS.test(String(p.inj || "").trim()) && S.gp(p) >= 10)
    .map((p) => ({ id: p.id, n: p.n, t: p.t, pos: p.pos || [], espn: p.espn || null, head: p.head || null, avg: Math.round(S.avg(p) * 10) / 10, game: at[p.t].id, big: S.prefer ? S.prefer(p, pool) : true }))
    .sort((a, b) => b.avg - a.avg);
  const pick = (cand) => {
    const r = rng(hash("sos-" + (sport === "nba" ? "" : sport + "-") + day)), used = new Set(), out = [];
    for (const [lo, hi] of S.tiers) {
      const tier = cand.filter((p) => p.avg >= lo && p.avg < hi && !used.has(p.id));
      const options = [];
      for (let i = 0; i < tier.length; i++) for (let j = i + 1; j < tier.length && j <= i + 4; j++) {
        const a = tier[i], b = tier[j];
        if (a.t === b.t || Math.abs(a.avg - b.avg) / a.avg > 0.06) continue;
        options.push([a, b]);
      }
      if (!options.length) continue;
      // prefer two different games, so the calls don't all ride on one
      const spread = options.filter(([a, b]) => a.game !== b.game), choice = (spread.length ? spread : options)[Math.floor(r() * (spread.length || options.length))];
      let [a, b] = choice; if (r() < 0.5) [a, b] = [b, a];
      used.add(a.id); used.add(b.id);
      const lock = Math.min(Date.parse(games.find((g) => g.id === a.game).at), Date.parse(games.find((g) => g.id === b.game).at));
      out.push({ a: strip(a), b: strip(b), lock: new Date(lock).toISOString() });
    }
    return out;
  };
  const strip = ({ big, head, espn, ...p }) => Object.assign(p, espn ? { espn } : {}, head ? { head } : {});
  // college: the big conferences' players first, everyone when they don't make five pairs
  const first = pick(all.filter((p) => p.big));
  return first.length >= 5 || !S.prefer ? first : pick(all);
}

// Duel (fantasy/duel/): the night's top 40 players to draft from, best first, each with his game's start (the draft
// can't take a player once his game has started). College keeps to the big conferences when they have 40.
export function duelPool(pool, games, sport = "nba") {
  const S = SPORTS[sport], at = {};
  for (const g of games) { at[g.away] = g; at[g.home] = g; }
  let all = (pool.players || []).filter((p) => at[p.t] && !(S.skip && S.skip(p)) && !OUT_TAGS.test(String(p.inj || "").trim()) && S.gp(p) >= 10)
    .map((p) => ({ id: p.id, n: p.n, t: p.t, pos: (p.pos || []).slice(0, 2), avg: Math.round(S.avg(p) * 10) / 10, game: at[p.t].id, lock: new Date(Date.parse(at[p.t].at)).toISOString(),
      ...(p.espn ? { espn: p.espn } : {}), ...(p.head ? { head: p.head } : {}), big: S.prefer ? S.prefer(p, pool) : true }))
    .sort((a, b) => b.avg - a.avg);
  if (S.prefer && all.filter((p) => p.big).length >= 40) all = all.filter((p) => p.big);
  return all.slice(0, 40).map(({ big, ...p }) => p);
}

function espnBoard(path_, team, extra = "") {
  return async (day) => {
    const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${path_}/scoreboard?dates=${day.replace(/-/g, "")}${extra}`, { headers: UA });
    if (!r.ok) throw new Error(`ESPN scoreboard ${r.status}`);
    const j = await r.json();
    return (j.events || []).map((e) => {
      const cs = e.competitions?.[0]?.competitors || [], side = (h) => cs.find((c) => c.homeAway === h)?.team?.abbreviation;
      const off = /postpon|cancel/i.test(e.status?.type?.description || "");
      return { id: String(e.id), at: e.date, away: team(side("away")), home: team(side("home")), off };
    }).filter((g) => g.away && g.home && !g.off).map(({ off, ...g }) => g).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  };
}
// the NHL's own schedule, so the game ids are the ones fk-live's hockey box scores use
async function nhlBoard(day) {
  const r = await fetch(`https://api-web.nhle.com/v1/schedule/${day}`, { headers: UA });
  if (!r.ok) throw new Error(`NHL schedule ${r.status}`);
  const j = await r.json(), wk = (j.gameWeek || []).find((w) => w.date === day);
  return ((wk && wk.games) || []).filter((g) => !["PPD", "CNCL"].includes(g.gameState) && g.gameScheduleState !== "PPD")
    .map((g) => ({ id: String(g.id), at: g.startTimeUTC, away: g.awayTeam?.abbrev, home: g.homeTeam?.abbrev }))
    .filter((g) => g.away && g.home).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

async function make(sport, day, force) {
  const S = SPORTS[sport], OUT = path.join(ROOT, `fantasy-kit/data/sos-${sport}.json`);
  const file = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { days: {} };
  // a day already picked keeps its five; one from before Duel gets its duel list added
  if (file.days[day] && !force && file.days[day].duel) { console.log(`Start or Sit ${sport}: ${day} already picked (${file.days[day].pairs.length} pairs)`); return; }
  const games = await S.sched(day);
  const pool = JSON.parse(readFileSync(path.join(ROOT, "fantasy-kit/data", S.pool), "utf8"));
  const duel = games.length ? duelPool(pool, games, sport) : [];
  if (file.days[day] && !force) file.days[day].duel = duel;
  else {
    const ps = games.length ? pairs(pool, games, day, sport) : [];
    file.days[day] = { made: new Date().toISOString(), games: games.filter((g) => ps.some((p) => p.a.game === g.id || p.b.game === g.id) || sport !== "cbb"), pairs: ps, duel };
  }
  const ps = file.days[day].pairs;
  const keep = Object.keys(file.days).sort().slice(-10);
  file.days = Object.fromEntries(keep.map((d) => [d, file.days[d]]));
  file.updated = new Date().toISOString(); file.source = `fantasy-kit/data/${S.pool} and the ${sport === "nhl" ? "NHL's" : "ESPN"} schedule`;
  writeFileSync(OUT, JSON.stringify(file));
  console.log(`Start or Sit ${sport}: ${day}, ${games.length} games, ${ps.length} pairs: ` + ps.map((p) => `${p.a.n} (${p.a.avg}) v ${p.b.n} (${p.b.avg})`).join("; "));
}
async function main(argv) {
  const arg = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const day = arg("--day") || nyDay(), force = argv.includes("--force"), only = arg("--sport");
  let failed = 0;
  // one sport's schedule failing doesn't stop the others
  // an off day (Christmas Eve, the All-Star break): tomorrow's five come out today, so the page has something to play
  const next = new Date(Date.parse(day + "T12:00:00Z") + 864e5).toISOString().slice(0, 10);
  const empty = (sport) => { try { const f = JSON.parse(readFileSync(path.join(ROOT, `fantasy-kit/data/sos-${sport}.json`), "utf8")); return !!(f.days[day] && !f.days[day].pairs.length); } catch (e) { return false; } };
  for (const sport of only ? [only] : Object.keys(SPORTS)) {
    await make(sport, day, force).catch((e) => { failed++; console.error(`Start or Sit ${sport}:`, e.message); });
    if (empty(sport)) await make(sport, next, false).catch((e) => { failed++; console.error(`Start or Sit ${sport} ${next}:`, e.message); });
  }
  if (failed) process.exit(1);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main(process.argv.slice(2));

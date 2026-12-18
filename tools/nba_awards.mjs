// Award odds for the NBA Hub (nba/data/awards.json), from the same model Dynasty Mode votes with (nba/lib/awards.js).
// Inputs, all already in the repo: this season's and last season's per-game lines, games started and injuries from the
// Hard Cap feed (ESPN box scores, hardcap/stats.json); each player's offensive and defensive impact from the hub's
// ratings (nba/data/ratings.json); rookies from Draft Lab's NBA pool (fantasy-kit/data/nba.json); and each team's
// projected record from the hub's season simulations (nba/data/proj.json).
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const Awards = require("../nba/lib/awards.js");
const root = new URL("..", import.meta.url).pathname;
const read = f => JSON.parse(fs.readFileSync(root + f, "utf8"));

const stats = read("hardcap/stats.json"), ratings = read("nba/data/ratings.json"), proj = read("nba/data/proj.json");
let mk = null; try { mk = read("nba/data/award_markets.json"); } catch (e) { console.error("no award markets:", e.message); }
let pool = { players: [] }; try { pool = read("fantasy-kit/data/nba.json"); } catch (e) { console.error("fantasy-kit/data/nba.json:", e.message); }
const key = n => String(n || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, "").replace(/[^a-z]/g, "");
const PROJ_CODE = { BRK: "BKN", CHO: "CHA", PHO: "PHX" };
const cols = stats.cols, ix = c => cols.indexOf(c);
const seasons = Object.keys(stats.avg).sort(), cur = stats.avg[seasons.at(-1)], prev = stats.avg[seasons.at(-2)] || {};
const rate = {}; for (const p of ratings.players) rate[key(p.n)] = p;
const rookies = new Set(pool.players.filter(p => p.rk).map(p => key(p.n)));
const line = r => r && { gp: r[ix("gp")], mpg: r[ix("min")], ppg: r[ix("pts")], rpg: r[ix("reb")], apg: r[ix("ast")], spg: r[ix("stl")], bpg: r[ix("blk")] };

// team games so far: the most any of its players has played
const tg = {};
for (const [slug, r] of Object.entries(cur)) { const t = (stats.names[slug] || [])[1]; if (t) tg[t] = Math.max(tg[t] || 0, r[ix("gp")]); }
const win = t => { const x = proj.teams[PROJ_CODE[t] || t]; return x ? x.w / (x.w + x.l) : .5; };

const players = [];
for (const [slug, r] of Object.entries(cur)) {
  const [name, team] = stats.names[slug] || [];
  if (!name || !team || !tg[team]) continue;
  const L = line(r), rt = rate[key(name)], k = key(name);
  if (L.gp < 3 || L.mpg < 8) continue;
  const inj = (stats.inj || {})[slug], st = (stats.starts || {})[slug], pr = line(prev[slug]);
  const pPlay0 = Math.min(.98, Math.max(.25, L.gp / tg[team]));
  players.push({ id: slug, n: name, t: team, age: rt ? rt.age : null, ...L, tg: tg[team], o: rt ? rt.s.o : -1.5, d: rt ? rt.s.d : -.5, win: win(team),
    rookie: rookies.has(k) || (!prev[slug] && rt && rt.mp === 0 && (rt.age || 30) <= 23), gs: st ? st[0] : null,
    prev: pr && rt ? { ...pr, o: rt.s.o, d: rt.s.d } : pr, inj: inj ? inj[0] : null,
    pPlay: inj && /^out/i.test(inj[0]) ? pPlay0 * .85 : pPlay0 });
}
// last season's impact isn't stored apart from this season's, so the improvement in value is mostly minutes; the box
// score carries most of the Most Improved race

let seed = 20261218; const rng = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const odds = Awards.odds(players, { sims: 3000, rng });
const by = new Map(odds.map(o => [o.id, o]));
const r1 = x => Math.round(x * 10) / 10, pc = x => Math.round(x * 1000) / 1000;
const row = (p, extra) => ({ n: p.n, t: p.t, age: p.age, gp: p.gp, tg: p.tg, mpg: r1(p.mpg), ppg: r1(p.ppg), rpg: r1(p.rpg), apg: r1(p.apg), spg: r1(p.spg), bpg: r1(p.bpg), canMiss: by.get(p.id).canMiss, inj: p.inj, ...extra });
// Kalshi's price for each player in an award race (percent chance), when the market has him
const market = k => { const m = mk && mk.awards && mk.awards[k]; if (!m) return null; const x = new Map(); for (const o of m.outcomes) x.set(key(o.n), o.p / 100); return x; };
// the model's top n, plus anyone the market gives 3% or better
const board = (k, n, f) => {
  const M = market(k), all = players.map(p => [p, by.get(p.id)]), top = all.filter(([, o]) => o[k] > 0.0005).sort((a, b) => b[1][k] - a[1][k]).slice(0, n);
  if (M) for (const r of all) if (!top.includes(r) && (M.get(key(r[0].n)) || 0) >= .03) top.push(r);
  return top.map(([p, o]) => { const x = row(p, f(p, o)); if (M) x.mk = M.has(key(p.n)) ? M.get(key(p.n)) : null; return x; });
};
const games = Math.round(Object.values(tg).reduce((a, b) => a + b, 0) / Object.keys(tg).length);
const out = {
  updated: new Date().toISOString().slice(0, 16) + "Z", season: ratings.season, games, sims: 3000,
  market: mk && mk.awards ? { source: mk.source, updated: mk.updated, urls: Object.fromEntries(Object.entries(mk.awards).map(([k, v]) => [k, v.url])) } : null,
  mvp: board("mvp", 12, (p, o) => ({ p: pc(o.mvp), nba1: pc(o.nba1), win: Math.round(p.win * 82) })),
  roy: board("roy", 10, (p, o) => ({ p: pc(o.roy), team: pc(o.allrookie) })),
  dpoy: board("dpoy", 10, (p, o) => ({ p: pc(o.dpoy), team: pc(o.alldef) })),
  smoy: board("smoy", 8, (p, o) => ({ p: pc(o.smoy), gs: p.gs })),
  mip: board("mip", 8, (p, o) => ({ p: pc(o.mip), was: p.prev ? r1(p.prev.ppg) : null })),
  allnba: board("allnba", 24, (p, o) => ({ p: pc(o.allnba), first: pc(o.nba1) })),
  alldef: board("alldef", 16, (p, o) => ({ p: pc(o.alldef) })),
  allrookie: board("allrookie", 14, (p, o) => ({ p: pc(o.allrookie) }))
};
fs.writeFileSync(root + "nba/data/awards.json", JSON.stringify(out));
console.log(`awards.json: ${players.length} players, ${games} games in; MVP ${out.mvp.slice(0, 3).map(x => `${x.n} ${(x.p * 100).toFixed(0)}%`).join(", ")}; ROY ${out.roy.slice(0, 2).map(x => `${x.n} ${(x.p * 100).toFixed(0)}%`).join(", ")}`);

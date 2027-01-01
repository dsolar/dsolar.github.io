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

// ---------- fit the weights to the market ----------
// Where Kalshi has a race with real money on it, find the weights (and how spread out the field is) that best match its
// prices: each candidate's chance is a softmax of his score, and the weights are searched in steps of .05 for the lowest
// cross-entropy against the market. The fit counts for 70%, the default weights for 30%, so one quiet market can't swing
// the model. The weights go to nba/data/award_weights.json, which the hub and Dynasty Mode both read.
const DEF = JSON.parse(JSON.stringify(Awards.W)), fits = {};
const simplex = (n, step) => { const out = []; const go = (pre, left, k) => { if (k === 1) { out.push(pre.concat([Math.round(left * 100) / 100])); return; } for (let x = 0; x <= left + 1e-9; x += step) go(pre.concat([Math.round(x * 100) / 100]), left - x, k - 1); }; go([], 1, n); return out; };
const candNow = (k, p) => k === "roy" ? p.rookie : k === "smoy" ? p.gs != null && p.gs * 2 < p.gp && p.mpg >= 15 : (p.tg - p.gp) <= 82 - Awards.NEED && p.mpg >= 20 && (k !== "mip" || Awards.eligible(p, "mip", 82));
if (mk && mk.awards) {
  const Z = Awards.zparts(players);
  for (const k of ["mvp", "roy", "dpoy", "smoy", "mip"]) {
    const m = mk.awards[k]; if (!m) continue;
    const price = new Map(m.outcomes.map(o => [key(o.n), o.p])), vol = m.outcomes.reduce((a, o) => a + (o.v || 0), 0);
    const c = Z.filter(r => candNow(k, r.p) && Object.keys(DEF[k]).every(f => r.z[f] != null));
    const listed = c.filter(r => (price.get(key(r.p.n)) || 0) >= 1);
    if (listed.length < 4 || vol < 5000) { fits[k] = { skipped: listed.length < 4 ? "too few priced players" : "too little volume", n: listed.length, vol }; continue; }
    const tot = listed.reduce((a, r) => a + price.get(key(r.p.n)), 0), P = new Map(listed.map(r => [r, price.get(key(r.p.n)) / tot]));
    const parts = Object.keys(DEF[k]);
    const loss = (w, tau) => { const sc = c.map(r => parts.reduce((a, f, i) => a + w[i] * r.z[f], 0) / tau), mx = Math.max(...sc), den = sc.reduce((a, x) => a + Math.exp(x - mx), 0); let L = 0; c.forEach((r, i) => { const p = P.get(r); if (p) L -= p * (sc[i] - mx - Math.log(den)); }); return L; };
    let best = null;
    for (const w of simplex(parts.length, .05)) for (const tau of [.1, .15, .2, .3, .4, .55, .75, 1]) { const L = loss(w, tau); if (!best || L < best.L) best = { w, tau, L }; }
    const before = Math.min(...[.1, .15, .2, .3, .4, .55, .75, 1].map(t => loss(parts.map(f => DEF[k][f]), t)));
    const w = Object.fromEntries(parts.map((f, i) => [f, Math.round((.7 * best.w[i] + .3 * DEF[k][f]) * 1000) / 1000]));
    const t = Object.values(w).reduce((a, b) => a + b, 0); for (const f of parts) w[f] = Math.round(w[f] / t * 1000) / 1000;
    fits[k] = { weights: w, market: best.w, n: listed.length, vol, fitBefore: Math.round(before * 1000) / 1000, fitAfter: Math.round(best.L * 1000) / 1000 };
  }
  const W = Object.fromEntries(Object.entries(fits).filter(([, f]) => f.weights).map(([k, f]) => [k, f.weights]));
  Awards.setWeights(W);
  fs.writeFileSync(root + "nba/data/award_weights.json", JSON.stringify({ updated: new Date().toISOString().slice(0, 16) + "Z", source: "Kalshi " + (mk.updated || ""), defaults: DEF, weights: W, fits }));
  console.log("fitted:", JSON.stringify(fits));
}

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

// ---------- All-Star (nba/data/allstar.json: the fan returns, the dates, and the real picks once they're named) ----------
// Five starters a conference: each player is ranked within the fan vote (50%), the players' vote (25%) and the media's
// (25%), and the lowest average rank starts (the fan rank breaks ties). Fans: the latest returns, each total moved by
// 10% either way a sim, players off the list ranked after it by the model. Players and media: the All-NBA score (the
// value, stat line and winning that picks All-NBA), plus noise, the media's a little tighter than the players'. Seven
// reserves a conference from the coaches: the best All-NBA scores left, with noise. Scores also drift for the games
// left before the picks. The hub's own twelve: the top All-NBA scores in each conference, no fans, no noise.
let AS = null; try { AS = read("nba/data/allstar.json"); } catch (e) { console.error("no allstar.json:", e.message); }
const EAST = new Set(["ATL", "BOS", "BRK", "CHI", "CHO", "CLE", "DET", "IND", "MIA", "MIL", "NYK", "ORL", "PHI", "TOR", "WAS"]);
const allstar = (() => {
  if (!AS) return null;
  const sc = Awards.score(players), idx = new Map(players.map((p, i) => [p.id, i]));
  const merit = sc.map(r => r.s.allnba);
  const ret = (AS.returns || []).at(-1) || null;
  const left = Math.max(0, (Date.parse((AS.dates || {}).reserves || "2027-01-31") - Date.now()) / 864e5) / 170;   // share of the season left before the picks
  const drift = .6 * Math.sqrt(left);
  const out = {};
  for (const conf of ["east", "west"]) {
    const pool = players.map((p, i) => i).filter(i => merit[i] != null && (EAST.has(players[i].t) === (conf === "east")) && players[i].mpg >= 20 && players[i].gp >= 8);
    const fan = new Map(); (ret ? ret[conf] : []).forEach(([n, , v], r) => { const k = key(n); const i = players.findIndex(p => key(p.n) === k); if (i >= 0) fan.set(i, { v, r: r + 1 }); });
    for (const i of fan.keys()) if (!pool.includes(i)) pool.push(i);
    const hub = pool.slice().sort((a, b) => merit[b] - merit[a]);
    const hubRank = new Map(hub.map((i, r) => [i, r + 1]));
    const cnt = new Map(pool.map(i => [i, { s: 0, a: 0 }]));
    const N = 3000, g = () => { let u = 0, v = 0; while (!u) u = rng(); while (!v) v = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    const out1 = players[0] && (p => !!(p.inj && /season/i.test(p.inj)));
    for (let k = 0; k < N; k++) {
      const m = new Map(pool.map(i => [i, (merit[i] || -9) + drift * g()]));
      const fanVal = new Map(pool.map(i => [i, fan.has(i) ? fan.get(i).v * Math.exp(.1 * g()) : -1e9 + m.get(i)]));
      const rank = f => { const o = pool.slice().sort((a, b) => f(b) - f(a)); return new Map(o.map((i, r) => [i, r + 1])); };
      const rf = rank(i => fanVal.get(i)), rp = rank(i => m.get(i) + .25 * g()), rm = rank(i => m.get(i) + .15 * g());
      const starters = pool.slice().sort((a, b) => ((2 * rf.get(a) + rp.get(a) + rm.get(a)) - (2 * rf.get(b) + rp.get(b) + rm.get(b))) || rf.get(a) - rf.get(b)).slice(0, 5);
      const st = new Set(starters);
      const reserves = pool.filter(i => !st.has(i) && !out1(players[i])).sort((a, b) => (m.get(b) + .15 * g()) - (m.get(a) + .15 * g())).slice(0, 7);
      for (const i of starters) { cnt.get(i).s++; cnt.get(i).a++; }
      for (const i of reserves) cnt.get(i).a++;
    }
    out[conf] = pool.map(i => { const p = players[i], c = cnt.get(i), f = fan.get(i);
      return { n: p.n, t: p.t, gp: p.gp, tg: p.tg, ppg: r1(p.ppg), rpg: r1(p.rpg), apg: r1(p.apg), inj: p.inj, start: pc(c.s / N), as: pc(c.a / N), hub: hubRank.get(i) <= 12 ? hubRank.get(i) : null, fan: f ? [f.r, f.v] : null }; })
      .filter(x => x.as >= .02 || x.hub || (x.fan && x.fan[0] <= 10)).sort((a, b) => b.as - a.as || b.start - a.start);
  }
  return { game: AS.game, city: AS.city, dates: AS.dates, returns: ret ? ret.date : null, selected: AS.selected || null, east: out.east, west: out.west };
})();
const out = {
  updated: new Date().toISOString().slice(0, 16) + "Z", season: ratings.season, games, sims: 3000,
  weights: Awards.W, fits,
  market: mk && mk.awards ? { source: mk.source, updated: mk.updated, urls: Object.fromEntries(Object.entries(mk.awards).map(([k, v]) => [k, v.url])) } : null,
  mvp: board("mvp", 12, (p, o) => ({ p: pc(o.mvp), nba1: pc(o.nba1), win: Math.round(p.win * 82) })),
  roy: board("roy", 10, (p, o) => ({ p: pc(o.roy), team: pc(o.allrookie) })),
  dpoy: board("dpoy", 10, (p, o) => ({ p: pc(o.dpoy), team: pc(o.alldef) })),
  smoy: board("smoy", 8, (p, o) => ({ p: pc(o.smoy), gs: p.gs })),
  mip: board("mip", 8, (p, o) => ({ p: pc(o.mip), was: p.prev ? r1(p.prev.ppg) : null })),
  allnba: board("allnba", 24, (p, o) => ({ p: pc(o.allnba), first: pc(o.nba1) })),
  alldef: board("alldef", 16, (p, o) => ({ p: pc(o.alldef) })),
  allrookie: board("allrookie", 14, (p, o) => ({ p: pc(o.allrookie) })),
  allstar
};
fs.writeFileSync(root + "nba/data/awards.json", JSON.stringify(out));
console.log(`awards.json: ${players.length} players, ${games} games in; MVP ${out.mvp.slice(0, 3).map(x => `${x.n} ${(x.p * 100).toFixed(0)}%`).join(", ")}; ROY ${out.roy.slice(0, 2).map(x => `${x.n} ${(x.p * 100).toFixed(0)}%`).join(", ")}`);

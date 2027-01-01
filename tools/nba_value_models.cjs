// NBA hub value models (Dec 31, 2026): five models of what each player's contract is worth in a trade, and their middle
// value, which the hub uses as his trade value (what the trade machine, the grades, the finder and the Players page
// read). No one model gets every player right, and the median keeps one that's far off on a player from moving him;
// the hub shows the models side by side and says when one would make a different call.
//   now       the hub's own trade value: this season's rating (DARKO nudged toward LEBRON and box plus-minus), his
//             production at its worth in wins, salary in full, plus his Bird rights for a typical partner
//   track     the same, with the rating pulled toward last season's (June DARKO) by minutes: 800 this season count as
//             much as last season's, so a 25-game breakout or slump counts for about half
//   marginal  the same on The Marginal Player's ratings (Marginal Plus-Minus, its preseason projection blended with this
//             season), stretched onto the hub's scale
//   market    his production priced at what teams pay for it (the hub's market view), not its worth in wins
//   noh       Stephen Noh's salary model (github.com/StephenNoh/nbasalarymodel): a season is worth games x minutes / 1475
//             x (DARKO + 3) x $4.32M in 2025-26 dollars, +/-10% at the extremes, grown with the cap, aged on his curve;
//             today's DARKO (nba/data/darko.json); plus the same Bird rights
// The first four reuse the hub's model with one input changed, the way Protected List (tools/protect_build.cjs) does.
//   node tools/nba_value_models.cjs   ->  nba/data/value_models.json  { asof, models, p: { id: [now, track, marginal, market, noh, median] } }  ($M)
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const R = p => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
const O = p => { try { return R(p); } catch { return null; } };
const Hub = require(path.join(ROOT, "nba/hub.js"));

const inputs = { data: R("celtics/data.json"), stats: O("hardcap/stats.json") || {}, fixes: O("hardcap/contracts.json"), live: O("celtics/live.json"),
  board: O("draft/nba.json") || {}, picks: R("nba/data/picks.json"), teams: O("tools/draft_teams.json"),
  tpes: R("nba/data/tpes.json"), exceptions: R("nba/data/exceptions.json"), dead: R("nba/data/dead.json"), darko: O("nba/data/darko.json"),
  taxhist: O("nba/data/taxhist.json"), ratings: O("nba/data/ratings.json"), lineups: O("nba/data/lineups.json"), frozen: O("nba/data/frozen.json"),
  moves: O("nba/data/moves.json"), trades: O("nba/data/trades.json"), board2028: O("draft/nba2028.json"), ringer: O("nba/data/ringer100.json"),
  valueModel: O("nba/data/value_model.json"), deals: O("nba/data/deals.json") };
// the same settings the hub's page starts with (nba/app.js), so "now" is the value a visitor sees today
const OPTS = { value: "war", starPrem: 0.1, mode: "prod", disc: 0.07, fill: true, convex: 1.5, growth: 0.5, salW: 1, tradeSalW: 1, vblend: "bal" };
const H = Hub.build(inputs, Object.assign({ sims: 600, futureSims: 150 }, OPTS));
const M = v => Math.round(v / 1e5) / 10;   // dollars -> $M, one decimal
const NORM = s => s.normalize("NFD").toLowerCase().replace(/[^a-z]/g, "");
const PL = H.players();

// ---------- the rating lenses (see tools/protect_build.cjs for the reasoning behind each) ----------
const BASE_ADJ = Object.assign({}, H.adj);
const DK = inputs.darko || {};
const JUNE = {}; for (const [k, v] of Object.entries(DK.june || {})) JUNE[NORM(k)] = v[0] + v[1];
const MPM = {}; const mpmFile = O("src/31st-franchise/marginal_mpm.json");
for (const [k, v] of Object.entries((mpmFile && mpmFile.players) || {})) MPM[NORM(k)] = v;
const mpmXs = Object.values(MPM).filter(x => x.proj != null && x.min >= 400);
const MPM_NOW = (() => {
  if (!mpmXs.length) return v => v;
  const mean = f => mpmXs.reduce((a, x) => a + f(x), 0) / mpmXs.length, mn = mean(x => x.now), mp = mean(x => x.proj);
  const sd = (f, mu) => Math.sqrt(mean(x => (f(x) - mu) ** 2));
  return v => mp + (v - mn) * sd(x => x.proj, mp) / sd(x => x.now, mn);
})();
const mpmBlend = x => { if (x.proj == null) return MPM_NOW(x.now); const w = x.min / (x.min + 2500); return w * MPM_NOW(x.now) + (1 - w) * x.proj; };
const MPM_FIT = (() => {
  const xs = [];
  for (const p of Object.values(H.W.P)) {
    const x = MPM[NORM(p.n)];
    if ((p.yos ?? 0) < 1 || !H.vmIn(p) || !x) continue;
    xs.push([mpmBlend(x), H.vmIn(p).r[0] + (H.adj[p.id] || 0), x.min]);
  }
  if (!xs.length) return null;
  const W = xs.reduce((a, q) => a + q[2], 0), m = i => xs.reduce((a, q) => a + q[i] * q[2], 0) / W, mx = m(0), my = m(1);
  const sd = (i, mu) => Math.sqrt(xs.reduce((a, q) => a + q[2] * (q[i] - mu) ** 2, 0) / W);
  return { mx, my, k: sd(1, my) / sd(0, mx) };
})();
function setLens(name) {
  for (const k of Object.keys(H.adj)) delete H.adj[k];
  Object.assign(H.adj, BASE_ADJ);
  if (name === "track" || name === "marginal") {
    H.setAdj("__", 0); delete H.adj.__;
    const add = [];
    for (const p of Object.values(H.W.P)) {
      if ((p.yos ?? 0) < 1 || !H.vmIn(p)) continue;
      const v = H.vmIn(p), r0 = v.r[0] + (H.adj[p.id] || 0);
      let target = null;
      if (name === "track" && JUNE[NORM(p.n)] != null) {
        const mins = p.line && p.line.gp ? p.line.gp * p.line.min : 0, w = mins / (mins + 800);
        target = w * r0 + (1 - w) * JUNE[NORM(p.n)];
      }
      if (name === "marginal" && MPM_FIT && MPM[NORM(p.n)]) target = MPM_FIT.my + MPM_FIT.k * (mpmBlend(MPM[NORM(p.n)]) - MPM_FIT.mx);
      if (target != null && Math.abs(target - r0) >= 0.05) add.push([p.id, (H.adj[p.id] || 0) + target - r0]);
    }
    add.forEach(([id, a]) => { H.adj[id] = a; });
  }
  H.setAdj("__", 0); delete H.adj.__;   // (clears the hub's caches)
}
// a lens only speaks for players it has an opinion on: track needs a June DARKO, marginal an mPM rating
const has = { now: () => true, track: p => (p.yos ?? 0) >= 1 && JUNE[NORM(p.n)] != null, marginal: p => (p.yos ?? 0) >= 1 && !!MPM[NORM(p.n)], market: () => true };

const OUT = {};
PL.forEach(p => { OUT[p.id] = [null, null, null, null, null, null]; });
["now", "track", "marginal"].forEach((L, i) => {
  setLens(L);
  for (const p of PL) if (has[L](p)) OUT[p.id][i] = H.tradeParts(p).total;
});
setLens("now");
const mix0 = H.cfg.tradeMix;
H.set("tradeMix", "market");
for (const p of PL) OUT[p.id][3] = H.tradeParts(p).total;
H.set("tradeMix", mix0);

// ---------- Noh's model, on today's DARKO ----------
const DPM = {}; for (const r of DK.p || []) DPM[NORM(r[0])] = [r[2] + r[3], r[4]];   // [DPM, DARKO's projected minutes]
const INFL = [1.073, 1.127, 1.184, 1.240, 1.305, 1.37, 1.44];   // his cap-inflation factors from 2025-26 dollars, 2026-27 on
const nohAge = a => a < 21 ? 0.65 : ({ 21: 0.5, 22: 0.45, 23: 0.40, 24: 0.10, 25: 0.10, 26: 0.10, 27: 0, 28: 0, 29: -0.05, 30: -0.1, 31: -0.2, 32: -0.3, 33: -0.45, 34: -0.65, 35: -0.9 })[a] ?? -1.2;
const nohRole = d => d >= 4 ? 34 : d >= 2 ? 32 : d >= 1 ? 30 : d >= -0.9 ? 25 : d >= -2 ? 17 : 10;
function nohSeason(d, games, mpgNow, j) {
  const mpg = mpgNow != null ? 0.5 * Math.min(mpgNow, 34) + 0.5 * nohRole(d) : nohRole(d);
  let v = games * mpg / 1475 * (d + 3) * 4.32;
  const boost = Math.min(0.10, Math.pow(Math.abs(d) / 4, 1.2) * 0.10);
  v *= d > 0 ? 1 + boost : d < 0 ? 1 - boost : 1;
  v *= INFL[Math.min(j, INFL.length - 1)];
  return Math.max(v, 2.6) * 1e6;   // his floor: about a minimum salary
}
for (const p of PL) {
  const dk = DPM[NORM(p.n)]; if (!dk) continue;
  const sp = H.surplus(p, "tprod"), parts = H.tradeParts(p);
  if (!sp.rows.length) continue;
  const line = p.line && p.line.gp ? p.line : null;
  const avail = H.warAt ? (H.warAt(p, 0).av || 0.88) : 0.88, games = Math.min(76, 82 * avail);
  let d = dk[0], pv = 0;
  for (const r of sp.rows) {
    if (r.j > 0) d += nohAge((p.age || 27) + r.j - 1);
    const part = r.j === 0 ? r.sal / Math.max(1, H.salary(p, 0)) : 1;
    pv += (nohSeason(d, games, line ? line.min : dk[1], r.j) * part - r.sal) * Math.pow(1 + OPTS.disc, -r.j);
  }
  // a rookie deal still leans on the draft slot, as the hub's does; and the same Bird rights as the other models
  if (sp.prior) pv = sp.prior.w * pv + (1 - sp.prior.w) * sp.prior.value;
  OUT[p.id][4] = pv + (parts.bird || 0);
}

// the median of the models that have a view
const out = {};
for (const p of PL) {
  const v = OUT[p.id], xs = v.slice(0, 5).filter(x => x != null).sort((a, b) => a - b);
  if (!xs.length) continue;
  const h = xs.length >> 1, med = xs.length % 2 ? xs[h] : (xs[h - 1] + xs[h]) / 2;
  out[p.id] = v.slice(0, 5).map(x => x == null ? null : M(x)).concat([M(med)]);
}
const doc = { asof: new Date().toISOString().slice(0, 10), models: ["now", "track", "marginal", "market", "noh"],
  sources: { track: "June DARKO (darko.app)", marginal: mpmFile ? "The Marginal Player, pulled " + (mpmFile.about.match(/Pulled ([^.]+)/) || [, "Dec 2026"])[1] : null, noh: "Stephen Noh's model on DARKO through " + (DK.through || DK.pulled) },
  p: out };
fs.writeFileSync(path.join(ROOT, "nba/data/value_models.json"), JSON.stringify(doc));
console.log("value models:", Object.keys(out).length, "players");

// Protected List (31st-franchise/protect/): the other side of the expansion draft. For each of the 30 NBA teams,
// every player it could expose in the June 2027 expansion draft, each one's value to his own team from 2027-28 on
// (contract surplus from the NBA hub's model plus replacement cost, read as a contender, a team in the middle and a rebuilding team), and what
// the shield costs the team: its three best qualifying seconds, valued by the same hub.
// It also writes what the expansion teams want: each player's worth to a new team (w), and the bar a team's best
// exposed player has to clear to be worth one of the expansion team's 14 picks (bar), so the game can play the
// expansion GM's odds instead of assuming it always takes your best player.
//   node tools/protect_build.cjs   ->  31st-franchise/protect/data.json
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..");
const R = p => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
const O = p => { try { return R(p); } catch { return null; } };
const Hub = require(path.join(ROOT, "nba/hub.js"));
const Mo = require(path.join(ROOT, "nba/lib/model.js"));

const inputs = { data: R("celtics/data.json"), stats: O("hardcap/stats.json") || {}, fixes: O("hardcap/contracts.json"), live: O("celtics/live.json"),
  board: O("draft/nba.json") || {}, picks: R("nba/data/picks.json"), teams: O("tools/draft_teams.json"),
  tpes: R("nba/data/tpes.json"), exceptions: R("nba/data/exceptions.json"), dead: R("nba/data/dead.json"), darko: O("nba/data/darko.json"),
  taxhist: O("nba/data/taxhist.json"), ratings: O("nba/data/ratings.json"), lineups: O("nba/data/lineups.json"), frozen: O("nba/data/frozen.json"),
  moves: O("nba/data/moves.json"), trades: O("nba/data/trades.json"), board2028: O("draft/nba2028.json"), ringer: O("nba/data/ringer100.json"),
  valueModel: O("nba/data/value_model.json"), deals: O("nba/data/deals.json") };
const H = Hub.build(inputs, { sims: 600, futureSims: 150 });
// Time: a dollar of value years out is worth less than one now, so a 2028 second beats the same slot in 2033. The hub
// reads in real dollars by default (no discount, and the production view grows with the cap), which priced far-off
// seconds at or above near ones. Here every future dollar, a player's later seasons and every pick, is discounted 10% a
// year (about the cap's 7% growth plus the wait), then stated in 2027-28 dollars.
const DISC = 0.10;
H.set("disc", DISC);
const AT27 = 1 + DISC;
const CBA = H.CBA;

// The seconds that qualify for the shield (unconditional, or the better side of a swap), as The 31st Franchise
// lists them (RealGM, Dec. 17, 2026)
const eng = fs.readFileSync(path.join(ROOT, "src/31st-franchise/engine.js"), "utf8");
const SHIELD_SECONDS = vm.runInNewContext("(" + eng.match(/const SHIELD_SECONDS=(\{[\s\S]*?\n\});/)[1] + ")");

const FROM = 1;                                   // 2027-28: the season the expansion teams start
const TIERS = ["contend", "middle", "rebuild"];
const YOUTH = { contend: 0.95, middle: 1.1, rebuild: 1.3 };   // what picks are worth to each kind of team (the hub's deal finder)
const M = v => Math.round(v / 1e5) / 10;          // dollars -> $M, one decimal

// Eligible: anyone with a contract for 2027-28 as written, options and non-guaranteed seasons included (those calls come
// after the expansion draft, so the hub's projection of them doesn't decide who's in), plus restricted free agents.
// Pending unrestricted free agents and two-way players are out.
const raw = (p, j) => (p.c && p.c.sal && p.c.sal[j]) || 0;
const OPT = (p, j) => (p.c && p.c.opt && p.c.opt[j]) || null;
function eligible(p) {
  if (p.two) return false;
  if (raw(p, FROM) > 0 || H.salary(p, FROM) > 0) return true;
  return H.lastYear(p) === FROM - 1 && H.faKind(p) === "RFA";     // his rights (a qualifying offer) can be taken
}

// A second's worth to a team in a tier: production and market views averaged, leaned by the team's appetite for picks
const allSeconds = H.W.picks.filter(pk => pk.r === 2);
function secondValue(team, y, orig, fav) {
  const from = fav ? fav.split("/") : [orig];
  let c = allSeconds.filter(pk => pk.y === y && from.includes(pk.from) && pk.owner === team);
  if (!c.length) c = allSeconds.filter(pk => pk.y === y && from.includes(pk.from));
  const val = pk => AT27 * (H.pickValue(pk, "prod") + H.pickValue(pk, "market")) / 2;
  if (c.length) return Math.max(...c.map(val));
  const yr = allSeconds.filter(pk => pk.y === y).map(val).sort((a, b) => a - b);
  return yr.length ? yr[yr.length >> 1] : 1.5e6;
}
const nick = c => (H.teams[c] ? H.teams[c].short : c);
function pickLabel(y, orig, fav) {
  return fav ? `${y} 2nd, better of ${fav.split("/").map(nick).join("/")}` : `${y} 2nd (${nick(orig)})`;
}

// ---------- A player's value to his own team (Dec. 18, 2026 rebuild) ----------
// Not the hub's trade view (which counts salary at 65%, marks role players down and adds a star premium: right for what
// a player trades for, wrong for what losing one costs). Three parts:
//   1. Contract surplus, the hub card's way: each season's production value minus his salary in full above the minimum.
//   2. Team context: the lane's age lean and fit, a contender counting the playoffs for more, a rebuilding team counting
//      the coming season at 40%, Bird rights after the deal (or a first-year player's draft slot), every season after
//      2027-28 discounted 10% a year.
//   3. Replacement: what it takes to buy his 2027-28 production back. His market price, against what the team could
//      actually offer once he's gone and his salary is off the books: cap room, the non-taxpayer mid-level under the
//      first apron, the taxpayer mid-level under the second, or a minimum deal over it. The part it can't afford is lost
//      production surplus doesn't count (a win-now team feels all of it, a team in the middle 60%, a rebuilder 25%).
const TIER_PO = { contend: 0.85, middle: 0.5, rebuild: 0.1 }, GAP_W = { contend: 1, middle: 0.6, rebuild: 0.25 };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
// Cap room only buys so much: a star rarely changes teams in free agency, so the most a team can count on adding in one
// summer is a good starter, about 20% of the cap (~$35M in 2027-28). Losing Giannis frees $63M and leaves Miami $110M
// under the cap, but no free agent class sells $63M of Giannis.
const FA_BUY = () => 0.2 * CBA.cap(FROM);
function spendable(c, freed) {
  const pay = H.capOutlook(FROM).find(x => x.code === c).committed - freed;
  if (pay < CBA.cap(FROM)) return Math.min(FA_BUY(), Math.max(CBA.cap(FROM) - pay, CBA.line("rmle", FROM)));
  if (pay < CBA.a1(FROM)) return CBA.line("ntmle", FROM);
  if (pay < CBA.a2(FROM)) return CBA.line("tmle", FROM);
  return CBA.minSal(5, FROM);
}
// Injured stars and the playoffs. Games a player misses in the regular season aren't the odds he misses the playoffs:
// a team nurses a star back for April, and a healthy one is what a contender is paying for. So his playoff availability
// gets back part of the way to a healthy player's (92%): none of it for a +1 player or worse, rising to half the gap at
// +4 and up. A role player's missed games still count in full. (On top of the hub's planned rest for players over 30.)
const HEALTHY = 0.92;
// Playoff minutes. Rotations shrink in the playoffs and the best players play more, but only the ones already carrying
// a starter's load: a reserve with a great per-minute number got it in a reserve's role, against reserves, and a
// coach doesn't hand him 32 minutes in May. The hub's rise toward 37 minutes for a +3 player is scaled by role: none
// for a 20-minute player, all of it from 32 minutes up. A star (+4 and up) gets all of it whatever his minutes now,
// since his are usually down for an injury or a ramp-up. (A below-average player's minutes still shrink a little.)
function playoffMpg(m, r) {
  if (!(m > 0)) return 0;
  if (r < 0) return m * (1 - 0.15 * clamp(-r / 2, 0, 1));
  return m + clamp(r / 3, 0, 1) * Math.max(clamp((m - 20) / 12, 0, 1), clamp((r - 2) / 2, 0, 1)) * Math.max(0, 37 - m);
}
function playoffK(p, j, w, phi) {
  if (!(w.av > 0)) return 1;
  const m = H.mpgAt(p, j), pm = m > 0 ? playoffMpg(m, w.r) / m : 1;
  const back = 0.5 * clamp((w.r - 1) / 3, 0, 1), pav = Math.max(H.playoffAvail(p, j, w.av), w.av + back * Math.max(0, HEALTHY - w.av));
  return ((1 - phi) * w.av + phi * pav * pm) / w.av;
}
// trade: what another team would pay in a trade, not what he's worth to it on the court. Trades price production
// the way the shield's picks do, halfway between what it's worth on the court and what the market pays for it, and
// don't count the right to re-sign him (a team trading for a one-year deal can't count on keeping him)
// Five models of what a player is worth; the value is the middle one, the median (no one model gets every player right,
// and one far off, as Marginal on Cam Spencer or Noh on a supermax star, doesn't move it; Dec. 2026):
//   now      this season's rating (the hub's: DARKO nudged toward LEBRON and box plus-minus), production at its value in wins
//   track    the same, with the rating blended toward last season's (June DARKO) by minutes: 800 this season count as much
//            as last season's, so a 25-game breakout or slump counts for about half
//   marginal The Marginal Player's rating (Marginal Plus-Minus: its preseason projection blended with this season),
//            stretched onto the hub's scale
//   market   production priced at what teams pay for it (the hub's market view), not its value in wins
//   noh      Stephen Noh's salary model (his live tool's DARKO, his minutes formula, $4.32M a win above -3, his aging
//            curve), its contract surplus; no re-signing rights
// Each carries the same replacement cost, trade floor and continuity bonus; the value is their median, and each is kept
// so the game can say when one model would have made a different call.
let LENS = "now";
function ownValue(p, c, tier, trade) {
  const base = H.teamCtx(c), po = tier === base.tier ? base.po : TIER_PO[tier];
  const sp = H.surplus(p, "prod"), sm = H.surplus(p, "market");
  let mul = H.ageMul(p, c, tier) * (0.95 + 0.3 * H.fit(p, c).score);
  if (tier === "rebuild" && H.lastYear(p) <= FROM && H.faKind(p) !== "RFA") mul = Math.min(mul, 0.5);
  let pv = 0, first = null;
  for (const r of sp.rows) {
    if (r.j < FROM) continue;
    const mr = trade ? sm.rows.find(x => x.j === r.j) : null;
    let val = mr ? (r.value + mr.value) / 2 : r.value;
    // the market model: his production at what teams pay for it, not at what it's worth in wins
    if (!trade && LENS === "market") { const mk = sm.rows.find(x => x.j === r.j); if (mk) val = mk.value; }
    const w = H.warAt(p, r.j);
    if (w.av > 0) {
      const phi = 0.3 + (clamp(0.3 * po / 0.65, 0, 0.45) - 0.3) * Math.pow(0.5, r.j - FROM);
      val *= playoffK(p, r.j, w, phi) / H.playoffK(p, r.j, w, 0.3);
    }
    const sw = r.j === FROM && tier === "rebuild" ? 0.4 : 1, disc = Math.pow(1 + DISC, -(r.j - FROM));
    // salary in full, whether or not he plays (r.over scales it by the odds he's still playing, which let an injured
    // player on a big option read cheap); his health shows up in his production
    // a role player's surplus at the hub's discount (H.roleG: 40% for a role player, full for what exceptions can't buy):
    // a team that loses him can sign that kind of production with an exception (Dec. 2026: without it, Oso Ighodaro at
    // $2.5M read as $57M here against $25M on the hub's Contracts page). A bad contract still costs in full.
    const net = sw * mul * val - r.sal;
    pv += (net > 0 ? net * H.roleG(p) : net) * disc;
    if (r.j === FROM) first = { val: sw * mul * val, sal: r.sal };
  }
  if (sp.prior && (p.yos ?? 0) <= 1) {
    const w = sp.prior.w, slotV = (sp.prior.value + (sm.prior ? sm.prior.value : sp.prior.value)) / 2;
    pv = w * pv + (1 - w) * slotV * mul;
  } else if (!trade) pv += H.birdValue(p, c) * mul * (1 + DISC);
  // a player the hub expects to opt out and re-sign (Giannis, Jokic) has no 2027-28 row, but his team still has him
  // that season, on the option or a new deal: his production is still what they'd lose
  if (!first && raw(p, FROM) > 0) { const st = H.valueSteps(p, FROM); if (st) first = { val: st.total * mul, sal: raw(p, FROM) }; }
  // replacement: his 2027-28 production at market price, against what the team could offer for it
  let gap = 0;
  if (first && first.val > 0) {
    const price = Math.min(first.val, Math.max(0, H.Mo.market(p, FROM, H.W) || 0));
    gap = Math.max(0, price - spendable(c, first.sal)) * GAP_W[tier];
  }
  return { v: M(pv + gap), gap: M(gap) };
}

// Rookies with little NBA evidence. A first-round pick's value already leans on his draft slot through his first season;
// a second-rounder or undrafted rookie has nothing behind his rating but this season's minutes, and a +0.5 over 170 of
// them isn't a +0.5 player. His rating is pulled toward what a rookie on his salary usually is (the same draft-slot line
// The 31st Franchise uses, -0.8 for a top pick's salary down to -2.7 at the minimum), by how much he's played: 500
// minutes count about as much as the prior.
const ROOKIE_K = 500, rookPrior = s => s >= 12 ? -0.8 : s >= 8 ? -1.4 : s >= 5 ? -1.9 : s >= 3 ? -2.3 : -2.7;
{
  const adj = [];
  for (const p of Object.values(H.W.P)) {
    if ((p.yos ?? 9) !== 0 || !H.vmIn(p) || H.surplus(p, "prod").prior) continue;
    const mins = p.line && p.line.gp ? p.line.gp * p.line.min : 0, r = H.warAt(p, 1).r;
    const prior = rookPrior(M(raw(p, 1) || H.salary(p, 1) || 0)), a = (1 - mins / (mins + ROOKIE_K)) * (prior - r);
    if (Math.abs(a) >= 0.05) adj.push([p.id, Math.round(a * 100) / 100]);
  }
  adj.forEach(([id, a]) => { H.adj[id] = a; });
  if (adj.length) H.setAdj(adj[0][0], adj[0][1]);   // (clears the hub's caches once)
}

// the rating models: shifts on top of the rookie pull above (H.adj), one model at a time
const BASE_ADJ = Object.assign({}, H.adj), NORM = s => s.normalize("NFD").toLowerCase().replace(/[^a-z]/g, "");
const JUNE = {}; for (const [k, v] of Object.entries((R("nba/data/darko.json").june) || {})) JUNE[NORM(k)] = v[0] + v[1];
// The Marginal Player's ratings (themarginalplayer.com, Marginal Plus-Minus per 100; src/31st-franchise/marginal_mpm.json):
// its preseason projection blended with this season's by minutes, 1,200 this season counting as much as the projection
const MPM = {}; for (const [k, v] of Object.entries(R("src/31st-franchise/marginal_mpm.json").players)) MPM[NORM(k)] = v;
// Its season-so-far numbers run on a squashed scale next to its projections (SGA +1.9 so far, +5.9 projected) and only
// loosely track them (r = 0.69 for 400+ minutes): each is put on the projection's scale and counts like the part-season
// it is (2,500 minutes as much as the projection, so a 30-game run is about a quarter of the blend).
const MPM_NOW = (() => {
  const xs = Object.values(MPM).filter(x => x.proj != null && x.min >= 400), mean = f => xs.reduce((a, x) => a + f(x), 0) / xs.length;
  const mn = mean(x => x.now), mp = mean(x => x.proj), sd = (f, mu) => Math.sqrt(mean(x => (f(x) - mu) ** 2));
  return v => mp + (v - mn) * sd(x => x.proj, mp) / sd(x => x.now, mn);
})();
const mpmBlend = x => { if (x.proj == null) return MPM_NOW(x.now); const w = x.min / (x.min + 2500); return w * MPM_NOW(x.now) + (1 - w) * x.proj; };
// mPM runs on a narrower scale than the hub's rating (Jokic +5, not +7; replacement -1.8, not -2): it ranks players
// much the same (r = 0.91) but plugged in raw it marks every star down. So it's stretched onto the hub's scale:
// same minutes-weighted mean and spread as the hub's ratings for the same players, so it moves players by its order.
const MPM_FIT = (() => {
  const xs = [];
  for (const p of Object.values(H.W.P)) {
    const x = MPM[NORM(p.n)];
    if ((p.yos ?? 0) < 1 || !H.vmIn(p) || !x) continue;
    xs.push([mpmBlend(x), H.vmIn(p).r[0] + (H.adj[p.id] || 0), x.min]);
  }
  const W = xs.reduce((a, q) => a + q[2], 0), m = i => xs.reduce((a, q) => a + q[i] * q[2], 0) / W, mx = m(0), my = m(1);
  const sd = (i, mu) => Math.sqrt(xs.reduce((a, q) => a + q[2] * (q[i] - mu) ** 2, 0) / W);
  return { mx, my, k: sd(1, my) / sd(0, mx) };
})();
function setLens(name) {
  for (const k of Object.keys(H.adj)) delete H.adj[k];
  Object.assign(H.adj, BASE_ADJ); LENS = name;
  const ids = Object.keys(H.adj);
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
      if (name === "marginal" && MPM[NORM(p.n)]) {
        target = MPM_FIT.my + MPM_FIT.k * (mpmBlend(MPM[NORM(p.n)]) - MPM_FIT.mx);
      }
      if (target != null && Math.abs(target - r0) >= 0.05) add.push([p.id, (H.adj[p.id] || 0) + target - r0]);
    }
    add.forEach(([id, a]) => { H.adj[id] = a; });
  }
  H.setAdj("__", 0); delete H.adj.__;   // (clears the hub's caches)
}
const CONT = { contend: 1, middle: 0.75, rebuild: 0.5 };
function lensVals(p, c) {
  const sal0 = raw(p, FROM) || H.salary(p, FROM), rfa = !(sal0 > 0) && H.lastYear(p) === FROM - 1;
  const flip = rfa ? -99 : 0.8 * Math.max(...H.codes.filter(x => x !== c).map(x => { const o = ownValue(p, x, H.teamCtx(x).tier, true); return o.v - o.gap; }));
  const v = {}, gap = {};
  TIERS.forEach(k => { const o = ownValue(p, c, k); gap[k] = o.gap; v[k] = o.v; });
  return { v, gap, flip };
}
// Noh's model (github.com/StephenNoh/nbasalarymodel; numbers from his live tool, nbasalarymodel.xyz, DARKO as of
// Dec. 7, 2026, in src/31st-franchise/noh_darko.json): a season is worth games x minutes / 1475 x (DARKO + 3) x $4.32M
// (2025-26 dollars), +/-10% at the extremes, times his cap-inflation factors, aged on his curve. Minutes: half this
// season's, half the role his rating earns; games: 82 x his availability, at most 76. Players his tool doesn't carry
// fall back to The 31st Franchise's June numbers. His contract surplus, discounted like the rest; no re-signing rights.
const NOH_D = {}; for (const [k, v] of Object.entries(R("src/31st-franchise/noh_darko.json").darko)) NOH_D[NORM(k)] = v;
const NOH = {}; for (const q of R("src/31st-franchise/players.json")) NOH[NORM(q.n)] = q;
const NOH_INFL = [1.127, 1.184, 1.240, 1.305, 1.37, 1.44];   // 2027-28 on (his table, 2031-32 on extended at ~5%)
const nohAge = a => a < 21 ? 0.65 : ({ 21: 0.5, 22: 0.45, 23: 0.40, 24: 0.10, 25: 0.10, 26: 0.10, 27: 0, 28: 0, 29: -0.05, 30: -0.1, 31: -0.2, 32: -0.3, 33: -0.45, 34: -0.65, 35: -0.9 })[a] ?? -1.2;
const nohRole = d => d >= 4 ? 34 : d >= 2 ? 32 : d >= 1 ? 30 : d >= -0.9 ? 25 : d >= -2 ? 17 : 10;
function nohSeason(d, games, mpgNow, k) {
  const mpg = mpgNow != null ? 0.5 * Math.min(mpgNow, 34) + 0.5 * nohRole(d) : nohRole(d);
  let v = games * mpg / 1475 * (d + 3) * 4.32;
  const boost = Math.min(0.10, Math.pow(Math.abs(d) / 4, 1.2) * 0.10);
  v *= d > 0 ? 1 + boost : d < 0 ? 1 - boost : 1;
  v *= NOH_INFL[k];
  return v >= 3 * NOH_INFL[k] ? v : 2.6;
}
function nohSurplus(p) {
  const d0 = NOH_D[NORM(p.n)], q = NOH[NORM(p.n)];
  if (d0 == null) {
    if (!q || q.mv == null) return null;
    const mv = [q.mv, q.mv28 ?? q.mv, q.mv29 ?? q.mv28 ?? q.mv];
    let pv = 0;
    for (let j = FROM; j <= 6; j++) { const sal = raw(p, j); if (!(sal > 0)) break; const k = j - FROM; pv += ((k < 3 ? mv[k] : mv[2] * Math.pow(0.9, k - 2)) - M(sal)) * Math.pow(1 + DISC, -k); }
    return pv;
  }
  const line = p.line && p.line.gp ? p.line : null, h = q && q.h != null ? q.h : 0.88;
  const games = Math.min(76, 82 * h);
  // the same pull for a second-round or undrafted rookie with few minutes as the other models get (see ROOKIE_K)
  let dr = d0;
  if ((p.yos ?? 9) === 0 && !H.surplus(p, "prod").prior) { const mins = line ? line.gp * line.min : 0; dr = d0 + (1 - mins / (mins + ROOKIE_K)) * (rookPrior(M(raw(p, 1) || H.salary(p, 1) || 0)) - d0); }
  let d = dr + nohAge(p.age), pv = 0;   // his tool's rating is this season's; one year of aging to 2027-28
  for (let j = FROM; j <= 6; j++) {
    const sal = raw(p, j); if (!(sal > 0)) break;
    const k = j - FROM;
    if (k > 0) d += nohAge(p.age + k);
    pv += (nohSeason(d, games, line ? line.min : null, k) - M(sal)) * Math.pow(1 + DISC, -k);
  }
  return pv;
}
const LENSES = ["now", "track", "marginal", "market"], RES = {};
const ELIG = Object.values(H.W.P).filter(p => eligible(p));
for (const L of LENSES) { setLens(L); RES[L] = {}; for (const p of ELIG) RES[L][p.id] = lensVals(p, p.t); }
setLens("now");

const teams = H.codes.slice().sort((a, b) => H.teams[a].name.localeCompare(H.teams[b].name)).map(c => {
  const t = H.teams[c], ctx = H.teamCtx(c), pay = H.payroll(c, FROM);
  const roster = Object.values(H.W.P).filter(p => p.t === c && eligible(p));
  const players = roster.map(p => {
    // salaries as the contract is written (an option counts until it's turned down); value from the hub's projection
    const sal = [1, 2, 3, 4].map(j => raw(p, j) || H.salary(p, j)), opt = [1, 2, 3, 4].map(j => OPT(p, j));
    const ly = Math.max(H.lastYear(p), ...[1, 2, 3, 4].filter(j => sal[j - 1] > 0)), rfa = !(sal[0] > 0) && H.lastYear(p) === FROM - 1;
    const line0 = p.line && p.line.gp ? p.line : null;
    // Continuity: a regular in this season's rotation (20+ minutes over 10+ games) is worth a little more to his own
    // team than his surplus says: he knows the system and the guys next to him. Small on purpose, to tip close calls:
    // $1M to a contender, $0.75M in the middle, $0.5M to a rebuilding team.
    const rot = line0 && line0.gp >= 10 && line0.min >= 20;
    // Each model's value (see LENS above): what losing him costs his team, read through its lane, with its trade floor
    // (80% of what the team that values him most would give, since a move costs something and isn't sure: a team that
    // doesn't need him trades him instead of counting him at a loss) and the continuity bonus. The value is their median.
    const now = RES.now[p.id], gapOf = now.gap, flip = now.flip, noh = nohSurplus(p);
    const L = {};
    for (const name of LENSES) { const x = RES[name][p.id]; L[name] = TIERS.map(k => Math.round((Math.max(x.v[k], x.flip) + (rot ? CONT[k] : 0)) * 10) / 10); }
    if (noh != null) L.noh = TIERS.map(k => Math.round((Math.max(noh + gapOf[k], flip) + (rot ? CONT[k] : 0)) * 10) / 10);
    const v = {}; TIERS.forEach((k, i) => { const xs = Object.values(L).map(a => a[i]).sort((a, b) => a - b), h = xs.length >> 1; v[k] = Math.round((xs.length % 2 ? xs[h] : (xs[h - 1] + xs[h]) / 2) * 10) / 10; });
    // What an expansion team would give for him: the better of keeping him (it builds like a rebuilding team) and
    // flipping him, less a little for room under its hard cap of about $117M for 14 players past about $10M a season
    // A restricted free agent it takes becomes unrestricted and can't go back to his old team (the 2004 rules): his old
    // team loses his rights, but the expansion team only gets a shot at signing him at market price, so it rarely bothers
    let w = Math.round((Math.max(v.rebuild - (gapOf.rebuild || 0), flip) - 0.15 * Math.max(0, M(sal[0]) - 10) * Math.min(3, sal.filter(x => x > 0).length || 1)) * 10) / 10;
    if (rfa) w = Math.round(Math.min(w, 0.1 * w) * 10) / 10;
    const line = p.line && p.line.gp ? p.line : null;
    return {
      id: p.id, n: p.n, espn: p.espn || null, age: p.age + FROM, pos: (p.ps && p.ps.length ? p.ps : [p.pos]).join("/"),
      // what he'll be when the written deal ends: a restricted free agent (rookie scale, four years or fewer in) or not
      end: (() => { const c0 = p.c || {}, rk = (c0.rk && c0.rk[1] > 0 && c0.rk[1] <= 30) || c0.rfa, n = ly + 1; return rk && (p.yos || 0) + n - 1 <= 4 ? "RFA" : "FA"; })(),
      s: M(sal[0]), sals: sal.map(M), opt: opt.some(Boolean) ? opt : undefined, owed: M(sal.reduce((a, x) => a + x, 0)), thru: rfa ? null : CBA.seasonName(ly), rfa: rfa || undefined,
      rook: (p.c && p.c.rk && (p.yos ?? 9) <= 3) ? 1 : undefined,
      ppg: line ? +line.pts.toFixed(1) : p.ppg ?? null, rpg: line ? +line.reb.toFixed(1) : p.rpg ?? null, apg: line ? +line.ast.toFixed(1) : p.apg ?? null,
      mpg: line ? +line.min.toFixed(1) : p.mpg ?? null, gp: line ? line.gp : p.gp ?? null, rot: rot ? 1 : undefined, v, w,
      gap: Object.values(gapOf).some(x => x > 0.05) ? gapOf : undefined, L,
      // a 2027-28 season of his production in dollars (the Now model's, at a win's price), next to what he's paid
      oc: (() => { const r = H.surplus(p, "prod").rows.find(x => x.j === FROM); const st = r ? null : H.valueSteps(p, FROM); return r ? M(r.value) : st ? M(st.total) : null; })(),
    };
  });
  players.sort((a, b) => b.v[ctx.tier] - a.v[ctx.tier]);   // (the protection pass below reads this order)
  const qual = SHIELD_SECONDS[c] || [];
  let shield = null;
  if (qual.length >= 3) {
    const picks = qual.map(([y, o, fav]) => ({ y, label: pickLabel(y, o, fav), base: secondValue(c, y, o, fav) })).sort((a, b) => b.base - a.base).slice(0, 3);   // priced as the three best it could send
    const cost = {}; TIERS.forEach(k => { cost[k] = M(picks.reduce((s, x) => s + x.base * YOUTH[k], 0)); });
    shield = { picks: picks.map(x => ({ label: x.label, v: M(x.base) })), cost };
  }
  // The books, 2027-28 through 2030-31: salary already committed (contracts, rookie deals, dead money) against the cap,
  // the tax and both aprons, and whether a tax bill that season would come at repeater rates
  const clock = H.repeaterClock(c);
  const seasons = [1, 2, 3, 4].map(j => {
    const o = H.capOutlook(j).find(x => x.code === c), rc = clock.rows.find(r => r.j === j);
    return { y: CBA.seasonName(j), pay: M(o.committed), dead: M(H.dead(c, j)), holds: j === FROM ? M(o.holds) : undefined, n: o.n, cap: M(CBA.cap(j)), tax: M(CBA.tax(j)), a1: M(CBA.a1(j)), a2: M(CBA.a2(j)),
      rep: !!(rc && rc.rep), taxIn4: rc ? rc.n : null };
  });
  const histTax = clock.rows.filter(r => r.j >= -4 && r.j <= 0 && r.paid).length;
  // Draft picks 2027-2033: each season's own first and second (kept, or owed and to whom) and the ones it holds from others
  const pk = (x) => ({ y: x.y, r: x.r, from: x.from, prot: x.prot ? 1 : undefined, label: H.pickName(x) });
  const yrs = [2027, 2028, 2029, 2030, 2031, 2032, 2033];
  const own = yrs.map(y => [1, 2].map(r => {
    const x = H.W.picks.find(q => q.from === c && q.y === y && q.r === r);
    if (!x) return { y, r, st: "none" };
    if (x.owner === c) return { y, r, st: x.prot ? "prot" : "own", label: H.pickName(x) };
    return { y, r, st: "owed", to: x.owner === "OUT" ? null : x.owner, label: H.pickName(x) };
  }));
  const swaps = (H.W.swaps || []).filter(x => x.holder === c && x.y >= 2027 && x.y <= 2033).map(x => ({ y: x.y, r: x.r, with: x.from }));
  const extra = H.W.picks.filter(q => q.owner === c && q.from !== c && q.y >= 2027 && q.y <= 2033).sort((a, b) => a.y - b.y || a.r - b.r).map(pk);
  // Players on the team who aren't in the expansion draft: pending unrestricted free agents (with the cap hold their
  // Bird rights carry into the summer) and two-way players
  const holdList = H.capOutlook(FROM).find(x => x.code === c).holdList;
  const off = Object.values(H.W.P).filter(p => p.t === c && !eligible(p)).map(p => {
    const h = holdList.find(x => x.id === p.id), line = p.line && p.line.gp ? p.line : null;
    return { n: p.n, pos: (p.ps && p.ps.length ? p.ps : [p.pos]).join("/"), age: p.age + FROM, why: p.two ? "Two-way" : "Unrestricted FA",
      s0: M(H.salary(p, 0) || raw(p, 0)), hold: h ? M(h.amt) : null, rights: h ? h.kind : null,
      ppg: line ? +line.pts.toFixed(1) : null, mpg: line ? +line.min.toFixed(1) : null, gp: line ? line.gp : null };
  }).sort((a, b) => (b.ppg || 0) - (a.ppg || 0));
  return {
    code: c, name: t.name, short: t.short, off, espn: t.espn, color: t.color, color2: t.color2, w: t.w, l: t.l,
    tier: ctx.tier, po: Math.round(ctx.po * 100), pay: seasons[0].pay, tax: seasons[0].tax, a1: seasons[0].a1, a2: seasons[0].a2, cap: seasons[0].cap,
    seasons, histTax, picks: { own, extra, swaps }, shield, players,
  };
});

// The bar: with every team protecting its best eight by its own read, the best exposed player each team offers,
// league-wide. One expansion team makes 14 picks, so it takes from about the 14 teams with the most to offer; two make
// 28, still one player at most from any team, so the bar is the 28th-best team's offer.
const offers = teams.map(t => {
  const k = Math.max(0, Math.min(8, t.players.length - 1)), prot = new Set(t.players.slice(0, k).map(p => p.id));
  return t.players.filter(p => !prot.has(p.id)).map(p => p.w).sort((a, b) => b - a);
});
const nth = (a, n) => a.sort((x, y) => y - x)[Math.min(a.length - 1, n - 1)];
const bar = { 1: nth(offers.map(o => o[0] ?? -99), 14), 2: nth(offers.map(o => o[0] ?? -99), 28) };

const out = { updated: new Date().toISOString().slice(0, 10), season: "2027-28", protect: 8, bar, spread: 3, temp: 3, teams };
fs.writeFileSync(path.join(ROOT, "31st-franchise/protect/data.json"), JSON.stringify(out));
console.log("bar", bar, "teams", teams.length, "players", teams.reduce((s, t) => s + t.players.length, 0));

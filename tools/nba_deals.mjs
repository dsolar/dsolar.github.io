// Real NBA trades, graded. Reads nba/data/deals.json, grades every deal that has no grade yet (or every deal, with
// --all) with the hub's own trade engine (nba/hub.js: checkTrade, tradeSummary, tradeGrade, gradeLetter), and writes
// each team's letter, the pieces behind it, and a plain-English read of what the team gets out of the deal and what
// it costs. A grade is frozen when it's made: the hub's rosters move once the trade goes through, so grading the same
// deal a week later would be grading a different league.
//
// A deal already in the hub's data (the players have moved, the picks have new owners) is rewound first: each player
// goes back to the team that sent him and each pick to the team that traded it, so the grade reads the league as it
// stood the day of the trade.
//
//   node tools/nba_deals.mjs            grade the new deals
//   node tools/nba_deals.mjs --all      grade them all again
//   node tools/nba_deals.mjs --id den-lac-2026-12-16
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(ROOT, "tools", "x.mjs"));
const read = (p) => JSON.parse(readFileSync(path.join(ROOT, p), "utf8"));
const opt = (p) => { try { return read(p); } catch { return null; } };
const FILE = "nba/data/deals.json";

const Hub = require("../nba/hub.js");
const CBA = require("../nba/lib/cba.js");
for (const f of ["contracts", "league", "season", "offseason", "model"]) require(`../nba/lib/${f}.js`);

const MAIN = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const args = MAIN ? process.argv.slice(2) : [], all = args.includes("--all"), only = args.includes("--id") ? args[args.indexOf("--id") + 1] : null;
// deals from an earlier season (asof set) are graded against that season's league by tools/nba_asof.mjs
const book = MAIN ? read(FILE) : { deals: [] };
const todo = book.deals.filter((d) => !d.asof && (only ? d.id === only : all || !d.graded));
if (MAIN && !todo.length) { console.log("nothing to grade"); process.exit(0); }

const inputsFor = (deal) => {
  const inputs = { data: read("celtics/data.json"), stats: opt("hardcap/stats.json") || {}, fixes: opt("hardcap/contracts.json"), live: opt("celtics/live.json"),
    board: opt("draft/nba.json") || {}, picks: read("nba/data/picks.json"), teams: opt("tools/draft_teams.json"), tpes: read("nba/data/tpes.json"),
    exceptions: read("nba/data/exceptions.json"), dead: read("nba/data/dead.json"), darko: opt("nba/data/darko.json"), taxhist: opt("nba/data/taxhist.json"),
    ratings: opt("nba/data/ratings.json"), lineups: opt("nba/data/lineups.json"), frozen: opt("nba/data/frozen.json"), moves: opt("nba/data/moves.json"),
    trades: opt("nba/data/trades.json"), board2028: opt("draft/nba2028.json"), ringer: opt("nba/data/ringer100.json"), valueModel: opt("nba/data/value_model.json"), valueModels: opt("nba/data/value_models.json") };
  // salary the hub's feeds don't carry (bonuses that count toward the aprons, say), set per deal to match the reported
  // cap sheet: a row of this season's dead money, so payroll, tax and the cap lines all see it
  for (const [c, amt] of Object.entries(deal.payAdj || {})) { inputs.dead.teams[c] = (inputs.dead.teams[c] || []).concat([{ n: "Not in the hub's feeds", sal: [amt] }]); }
  // rewind the players: back on the team that sent them, and no roster move from the trade day on
  const ids = new Set(deal.moves.filter((m) => m.kind === "p").map((m) => m.id));
  for (const p of inputs.data.players) { const m = deal.moves.find((x) => x.kind === "p" && x.id === p.id); if (m) p.t = m.from; }
  // the daily roster pull (hardcap/stats.json) is what puts a player on a team: rewind it too
  const R = inputs.stats && inputs.stats.rosters;
  // and the contract feed (hardcap/stats.json contracts: [team, ...] rows) names the team paying him
  const C = inputs.stats && inputs.stats.contracts;
  if (C) for (const m of deal.moves) if (m.kind === "p" && C[m.id]) { const row = C[m.id]; if (row[0] === m.to) row[0] = m.from; for (let i = 3; i < row.length; i++) if (Array.isArray(row[i]) && row[i][0] === m.to) row[i][0] = m.from; }
  if (R) for (const m of deal.moves) if (m.kind === "p") { const k = Object.keys(R).find((x) => x === m.id) || Object.keys(R).find((x) => x.replace(/-(jr|sr|ii|iii|iv)$/, "") === m.id.replace(/-(jr|sr|ii|iii|iv)$/, "")); if (k) R[k] = [m.from].concat(R[k].slice(1)); }
  if (inputs.moves && inputs.moves.moves) inputs.moves.moves = inputs.moves.moves.filter((m) => !(ids.has(m.id) && m.date >= deal.date));
  if (inputs.moves && inputs.moves.snap) for (const id of ids) { const m = deal.moves.find((x) => x.kind === "p" && x.id === id); if (inputs.moves.snap[id]) inputs.moves.snap[id] = m.from; }
  return inputs;
};

const M = (x) => Math.round(x / 1e5) / 10;                       // dollars to $M, one decimal
const money = (x) => `$${Math.abs(x) >= 1e6 ? (Math.round(Math.abs(x) / 1e5) / 10).toFixed(1).replace(/\.0$/, "") + "M" : Math.round(Math.abs(x) / 1e3) + "K"}`;
const ord = (r) => (r === 1 ? "first" : "second");

// One deal graded in a built hub. opts.base: the calendar year season index 0 starts in (2026 for 2026-27);
// opts.rotation false leaves the before/after rotation out.
export function gradeDeal(H, deal, opts = {}) {
  const base = opts.base ?? 2026;
  // rewind the picks: owned by the team that traded them
  for (const m of deal.moves) if (m.kind === "k") { const pk = H.pickById(m.id); if (!pk) throw new Error(`${deal.id}: no pick ${m.id}`); pk.owner = m.from; }
  for (const m of deal.moves) if (m.kind === "p" && !H.W.P[m.id]) throw new Error(`${deal.id}: no player ${m.id}`);
  if (process.env.DEBUG) console.log(deal.id, deal.moves.filter((m) => m.kind === "p").map((m) => `${m.id}:${H.W.P[m.id].t}`).join(" "));
  const tr = { teams: deal.teams, moves: deal.moves.map(({ kind, id, from, to, amt, label }) => ({ kind, id, from, to, amt: amt || 0, ...(label ? { label } : {}) })) };
  const chk = H.checkTrade(tr), sum = H.tradeSummary(tr);
  if (process.env.DEBUG > 1) { console.log(JSON.stringify(Object.fromEntries(Object.entries(chk.teams).map(([k, v]) => [k, v.msgs])))); for (const c of deal.teams) console.log(c, JSON.stringify({ wb: sum[c].winsBefore, wa: sum[c].winsAfter, salIn: sum[c].salIn, salOut: sum[c].salOut, pay: H.payroll(c, 0) })); for (const m of deal.moves) if (m.kind === "p") console.log(m.id, H.salary(H.W.P[m.id], 0), H.W.P[m.id].two, H.W.P[m.id].t); }
  const nick = (c) => ((H.W.T[c] && H.W.T[c].name) || c).split(" ").pop();
  // a pick by whose it was: the pick's own name says so only when the team holding it isn't the original owner
  const name = (m) => { if (m.kind === "p") return H.W.P[m.id].n; if (m.kind === "c") return m.amt ? `${money(m.amt)} cash` : "Cash considerations"; if (m.kind !== "k") return m.label || m.id;
    const pk = H.pickById(m.id), nm = H.pickName(pk); return /\(/.test(nm) ? nm : nm.replace(/^(\d{4} \w+)/, `$1 (${nick(pk.from)})`); };
  // how long a contract runs: its last season, and an option on that season if there is one
  const thruOf = (p) => {
    const sal = p.c.sal || [], n = sal.findIndex((x) => !(x > 0)), last = (n < 0 ? sal.length : n) - 1, o = (p.c.opt || {})[String(last)];
    const lbl = (j) => `${base + j}-${String((base + 1 + j) % 100).padStart(2, "0")}`;
    return last <= 0 ? "expiring" : `through ${lbl(last)}${o === "TO" ? " (team option)" : o === "PO" ? " (player option)" : ""}`;
  };
  const teams = {};
  for (const c of deal.teams) {
    const g = H.tradeGrade(c, tr, sum), s = sum[c], ctx = H.teamCtx(c), tn = "the " + ((H.W.T[c] && H.W.T[c].name) || c).split(" ").pop();
    const val = (m) => (m.to === c ? 1 : -1) * H.dealValue(c, m);
    const rep = H.tools(c, 0).rep, adj = (deal.payAdj && deal.payAdj[c]) || 0;
    const pay0 = H.payroll(c, 0), pay1 = pay0 + (s.dPay ? s.dPay[0] : 0);
    const status = (p) => p > CBA.a2(0) ? "over the second apron" : p > CBA.a1(0) ? "over the first apron" : p > CBA.tax(0) ? "over the tax" : "under the tax";
    // every piece, both ways: salary this season and surplus (what it's worth to this team over what it costs)
    const pieces = tr.moves.filter((m) => m.to === c || m.from === c).map((m) => {
      const p = m.kind === "p" ? H.W.P[m.id] : null, yrs = p ? (p.c.sal || []).findIndex((x) => !(x > 0)) : 0;
      return { dir: m.to === c ? "in" : "out", kind: m.kind, id: m.kind === "p" ? m.id : undefined, name: name(m), sal: p ? Math.round(H.salary(p, 0)) : m.kind === "c" ? m.amt : null,
        thru: p ? thruOf(p) : null,
        // this season (the rest of it, from the trade date): what he adds on the court and what he's paid for it
        ...(p ? (({ value, sal }) => ({ court0: Math.round(value), sal0: Math.round(sal) }))(H.surplus(p, "prod").rows.find((r) => r.j === 0) || { value: 0, sal: 0 }) : {}),
        surplus: m.kind === "c" ? M(m.amt) : M(H.dealValue(c, m)),
        // a pick: where it projected that day (kept, since the page can't ask for a pick that's been made since)
        ...(m.kind === "k" && H.pickRange ? (({ mid, lo, hi, conveys }) => mid ? { proj: { mid, lo, hi, conveys: conveys == null ? 1 : +conveys.toFixed(3) } } : {})(H.pickRange(H.pickById(m.id)) || {}) : {}) };
    });
    // season by season: the salary the deal clears (positive) or adds, and the tax bill before and after
    const years = [];
    for (let j = 0; j < 5; j++) {
      const d = s.dPay ? s.dPay[j] || 0 : 0, pb = H.payroll(c, j);
      if (!d && j > 0) continue;
      // the line each payroll sits at that season, and that season's lines, so the page can say how far over or under
      const lineAt = (p) => p > CBA.a2(j) ? "a2" : p > CBA.a1(j) ? "a1" : p > CBA.tax(j) ? "tax" : p > CBA.cap(j) ? "cap" : "room";
      years.push({ season: `${base + j}-${String((base + 1 + j) % 100).padStart(2, "0")}`, clears: Math.round(-d), payBefore: Math.round(pb), payAfter: Math.round(pb + d), ...(j >= 2 ? { signedAfter: Math.round(H.taxBase(c, j) + d) } : {}),
        taxBefore: Math.round(CBA.taxBill(H.taxBase(c, j), j, rep)), taxAfter: Math.round(CBA.taxBill(H.taxBase(c, j) + d, j, rep)), lineBefore: lineAt(pb), lineAfter: lineAt(pb + d),
        lines: { cap: Math.round(CBA.cap(j)), tax: Math.round(CBA.tax(j)), a1: Math.round(CBA.a1(j)), a2: Math.round(CBA.a2(j)) } });
    }
    // a few short points: the cap lines, this season's tax, wins, picks out
    const keys = [];
    const LBL = { undertax: "Under the tax", intotax: "Into the tax", undera1: "Under the 1st apron", overa1: "Over the 1st apron", undera2: "Under the 2nd apron", overa2: "Over the 2nd apron" };
    for (const l of g.lines) if (LBL[l.k]) keys.push(LBL[l.k]);
    const t0 = years[0] ? years[0].taxBefore - years[0].taxAfter : 0;
    if (Math.abs(t0) >= 5e5) keys.push(`${t0 > 0 ? "Saves" : "Adds"} ${money(Math.abs(t0))} tax this season`);
    const firstsOut = tr.moves.filter((m) => m.kind === "k" && m.from === c && H.pickById(m.id).r === 1).length, firstsIn = tr.moves.filter((m) => m.kind === "k" && m.to === c && H.pickById(m.id).r === 1).length;
    if (firstsIn) keys.push(`Gets ${firstsIn === 1 ? "a first" : firstsIn + " firsts"}`);
    if (firstsOut) keys.push(`Gives up ${firstsOut === 1 ? "a first" : firstsOut + " firsts"}`);
    teams[c] = { letter: H.gradeLetter(g.total, g.gross), total: M(g.total), gross: M(g.gross), value: M(g.value), wins: M(g.wins), dw: +g.dw.toFixed(1), odds: { title: [+(g.titleBefore || 0).toFixed(3), +(g.titleAfter || 0).toFixed(3)], po: [+(g.poBefore || 0).toFixed(3), +(g.poAfter || 0).toFixed(3)] }, tax: M(g.tax), line: M(g.line),
      tier: ctx.tier, before: status(pay0), after: status(pay1), adj, pieces, years, keys, legal: chk.teams[c] ? chk.teams[c].ok : true };
    if (opts.rotation !== false) teams[c].rotation = (({ before, after }) => ({ before, after: after.slice(0, 9) }))(H.tradeRotation(tr, c));
  }
  return { at: new Date().toISOString().slice(0, 10), legal: chk.ok, teams };
}

// ---------- model splits: the same deal under the Protected List's five models ----------
// The grade is the Now model. The others change one thing and regrade: Track record (the rating blended toward last
// June's DARKO by minutes), Marginal (The Marginal Player's Marginal Plus-Minus, stretched onto the hub's scale),
// Noh (Stephen Noh's DARKO from nbasalarymodel.xyz), Market (players priced at what teams pay, not the wins they add).
// A deal graded as of its date gets only the models that existed then: the deadline's, Market; the summer's (rated on
// June DARKO already), Market and Marginal's preseason projection. Each model's total moves the grade's by the
// difference it makes (stored as that difference), so adjustments made after grading (a sign-and-trade's savings, a
// run of salary dumps sharing a line) carry through.
const NORM = (s) => s.normalize("NFD").toLowerCase().replace(/[^a-z]/g, "");
const byName = (o) => { const m = {}; for (const [k, v] of Object.entries(o || {})) m[NORM(k)] = v; return m; };
let SRC = null;
const sources = () => SRC || (SRC = { june: byName((opt("nba/data/darko.json") || {}).june), mpm: byName((opt("src/31st-franchise/marginal_mpm.json") || {}).players), noh: byName((opt("src/31st-franchise/noh_darko.json") || {}).darko) });
const rated = (H) => Object.values(H.W.P).filter((p) => (p.yos ?? 0) >= 1 && H.vmIn(p));
const r0 = (H, p) => H.vmIn(p).r[0] + (H.adj[p.id] || 0);
function targets(H, name, kind) {
  const S = sources(), t = {};
  if (name === "track") for (const p of rated(H)) {
    const j = S.june[NORM(p.n)]; if (j == null) continue;
    const mins = p.line && p.line.gp ? p.line.gp * p.line.min : 0, w = mins / (mins + 800);
    t[p.id] = w * r0(H, p) + (1 - w) * (j[0] + j[1]);
  }
  if (name === "marginal") {
    // (season-so-far mPM put on the projection's scale and counted like the part-season it is: see tools/protect_build.cjs)
    const all = Object.values(S.mpm).filter((x) => x.proj != null && x.min >= 400), avg = (f) => all.reduce((a, x) => a + f(x), 0) / all.length;
    const mn = avg((x) => x.now), mp = avg((x) => x.proj), sn = Math.sqrt(avg((x) => (x.now - mn) ** 2)), sp = Math.sqrt(avg((x) => (x.proj - mp) ** 2));
    const onP = (v) => mp + (v - mn) * sp / sn, w = (x) => x.min / (x.min + 2500);
    const val = (x) => kind === "summer" ? x.proj : x.proj != null ? w(x) * onP(x.now) + (1 - w(x)) * x.proj : onP(x.now);
    const xs = rated(H).map((p) => [p, S.mpm[NORM(p.n)]]).filter(([, x]) => x && val(x) != null).map(([p, x]) => [p, val(x), r0(H, p), Math.max(100, x.min)]);
    const W = xs.reduce((a, q) => a + q[3], 0), mean = (i) => xs.reduce((a, q) => a + q[i] * q[3], 0) / W, mx = mean(1), my = mean(2);
    const sd = (i, mu) => Math.sqrt(xs.reduce((a, q) => a + q[3] * (q[i] - mu) ** 2, 0) / W), k = sd(2, my) / sd(1, mx);
    for (const [p, v] of xs) t[p.id] = my + k * (v - mx);
  }
  if (name === "noh") for (const p of rated(H)) { const d = S.noh[NORM(p.n)]; if (d != null) t[p.id] = d; }
  return t;
}
export const MODEL_LIST = { season: ["track", "marginal", "market", "noh"], summer: ["marginal", "market"], deadline: ["market"] };
export function addModels(H, deal, g, kind) {
  const tr = { teams: deal.teams, moves: deal.moves.map(({ kind, id, from, to, amt, label }) => ({ kind, id, from, to, amt: amt || 0, ...(label ? { label } : {}) })) };
  const run = () => { const sum = H.tradeSummary(tr); return Object.fromEntries(deal.teams.map((c) => { const x = H.tradeGrade(c, tr, sum); return [c, [x.total, x.gross]]; })); };
  const base = run(), adj0 = Object.assign({}, H.adj), mix0 = H.cfg.tradeMix;
  const clear = () => { H.setAdj("__", 1); H.setAdj("__", 0); };
  for (const c of deal.teams) g.teams[c].models = {};
  for (const name of MODEL_LIST[kind]) {
    if (name === "market") H.set("tradeMix", "market");
    else { const t = targets(H, name, kind); for (const [id, v] of Object.entries(t)) { const d = v - r0(H, H.W.P[id]); if (Math.abs(d) >= 0.05) H.adj[id] = (adj0[id] || 0) + d; } }
    clear();
    const x = run();
    for (const c of deal.teams) {
      // the change from the grade, in $M (the page adds it to the grade's total and gross for the model's letter)
      g.teams[c].models[name] = { d: M(x[c][0] - base[c][0]), dg: M(x[c][1] - base[c][1]) };
    }
    for (const k of Object.keys(H.adj)) delete H.adj[k]; Object.assign(H.adj, adj0); H.set("tradeMix", mix0); clear();
  }
  return g;
}

for (const deal of todo) {
  const H = Hub.build(inputsFor(deal), { sims: 300, futureSims: 100, ...(process.env.TAXAPP === "0" ? { taxAppetite: false } : {}) });
  deal.graded = addModels(H, deal, gradeDeal(H, deal), "season");
  console.log(deal.id, Object.entries(deal.graded.teams).map(([c, t]) => `${c} ${t.letter} (${t.total})`).join(", "));
}
if (MAIN) writeFileSync(path.join(ROOT, FILE), JSON.stringify(book, null, 1) + "\n");

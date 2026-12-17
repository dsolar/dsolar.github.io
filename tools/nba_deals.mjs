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

const args = process.argv.slice(2), all = args.includes("--all"), only = args.includes("--id") ? args[args.indexOf("--id") + 1] : null;
const book = read(FILE);
const todo = book.deals.filter((d) => (only ? d.id === only : all || !d.graded));
if (!todo.length) { console.log("nothing to grade"); process.exit(0); }

const inputsFor = (deal) => {
  const inputs = { data: read("celtics/data.json"), stats: opt("hardcap/stats.json") || {}, fixes: opt("hardcap/contracts.json"), live: opt("celtics/live.json"),
    board: opt("draft/nba.json") || {}, picks: read("nba/data/picks.json"), teams: opt("tools/draft_teams.json"), tpes: read("nba/data/tpes.json"),
    exceptions: read("nba/data/exceptions.json"), dead: read("nba/data/dead.json"), darko: opt("nba/data/darko.json"), taxhist: opt("nba/data/taxhist.json"),
    ratings: opt("nba/data/ratings.json"), lineups: opt("nba/data/lineups.json"), frozen: opt("nba/data/frozen.json"), moves: opt("nba/data/moves.json"),
    trades: opt("nba/data/trades.json"), board2028: opt("draft/nba2028.json"), ringer: opt("nba/data/ringer100.json"), valueModel: opt("nba/data/value_model.json") };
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

for (const deal of todo) {
  const H = Hub.build(inputsFor(deal), { sims: 300, futureSims: 100 });
  // rewind the picks: owned by the team that traded them
  for (const m of deal.moves) if (m.kind === "k") { const pk = H.pickById(m.id); if (!pk) throw new Error(`${deal.id}: no pick ${m.id}`); pk.owner = m.from; }
  for (const m of deal.moves) if (m.kind === "p" && !H.W.P[m.id]) throw new Error(`${deal.id}: no player ${m.id}`);
  if (process.env.DEBUG) console.log(deal.id, deal.moves.filter((m) => m.kind === "p").map((m) => `${m.id}:${H.W.P[m.id].t}`).join(" "));
  const tr = { teams: deal.teams, moves: deal.moves.map(({ kind, id, from, to, amt }) => ({ kind, id, from, to, amt: amt || 0 })) };
  const chk = H.checkTrade(tr), sum = H.tradeSummary(tr);
  if (process.env.DEBUG > 1) { console.log(JSON.stringify(Object.fromEntries(Object.entries(chk.teams).map(([k, v]) => [k, v.msgs])))); for (const c of deal.teams) console.log(c, JSON.stringify({ wb: sum[c].winsBefore, wa: sum[c].winsAfter, salIn: sum[c].salIn, salOut: sum[c].salOut, pay: H.payroll(c, 0) })); for (const m of deal.moves) if (m.kind === "p") console.log(m.id, H.salary(H.W.P[m.id], 0), H.W.P[m.id].two, H.W.P[m.id].t); }
  const nick = (c) => ((H.W.T[c] && H.W.T[c].name) || c).split(" ").pop();
  // a pick by whose it was: the pick's own name says so only when the team holding it isn't the original owner
  const name = (m) => { if (m.kind === "p") return H.W.P[m.id].n; if (m.kind === "c") return `${money(m.amt)} cash`; if (m.kind !== "k") return m.label || m.id;
    const pk = H.pickById(m.id), nm = H.pickName(pk); return /\(/.test(nm) ? nm : nm.replace(/^(\d{4} \w+)/, `$1 (${nick(pk.from)})`); };
  const teams = {};
  for (const c of deal.teams) {
    const g = H.tradeGrade(c, tr, sum), s = sum[c], ctx = H.teamCtx(c), tn = "the " + ((H.W.T[c] && H.W.T[c].name) || c).split(" ").pop();
    const inn = tr.moves.filter((m) => m.to === c), out = tr.moves.filter((m) => m.from === c);
    const val = (m) => (m.to === c ? 1 : -1) * H.dealValue(c, m);
    const pay0 = H.payroll(c, 0), pay1 = pay0 + (s.dPay ? s.dPay[0] : 0);
    const status = (p) => p > CBA.a2(0) ? "over the second apron" : p > CBA.a1(0) ? "over the first apron" : p > CBA.tax(0) ? "over the tax" : "under the tax";
    const gets = [], costs = [];
    // the cap lines first: they're usually why a deal like this happens
    for (const l of g.lines) {
      if (l.k === "undertax") gets.push(`Gets under the luxury tax, so it collects a share of the tax payout (about ${money(l.share)}) instead of paying in.`);
      if (l.k === "intotax") costs.push(`Goes into the luxury tax and gives up its share of the tax payout (about ${money(l.share)}).`);
      if (l.k === "undera1") gets.push("Gets under the first apron, which brings back tools the apron takes away: taking back more salary than it sends in trades, and the full mid-level.");
      if (l.k === "undera2") gets.push("Gets under the second apron, so it can combine salaries in trades again and its future first isn't frozen.");
      if (l.k === "overa1") costs.push("Goes over the first apron, which limits how much salary it can take back in trades for the rest of the season.");
      if (l.k === "overa2") costs.push("Goes over the second apron: no more combining salaries in trades, and a future first can be frozen.");
    }
    const dTax0 = (s.taxBefore || 0) - (s.taxAfter || 0);
    if (dTax0 > 5e5) gets.push(`Cuts this season's tax bill by about ${money(dTax0)}${s.taxAfter > 0 ? ` (to ${money(s.taxAfter)})` : ""}.`);
    else if (dTax0 < -5e5) costs.push(`Adds about ${money(-dTax0)} to this season's tax bill.`);
    if (g.dw >= 0.3) gets.push(`Adds about ${g.dw.toFixed(1)} wins this season${ctx.tier === "contend" ? ", which matters for a team playing for a title" : ""}.`);
    else if (g.dw <= -0.3) costs.push(`Costs about ${(-g.dw).toFixed(1)} wins this season${ctx.tier === "rebuild" ? ", which matters less for a team that isn't in the race" : ""}.`);
    // the pieces themselves, biggest first
    const pieces = tr.moves.filter((m) => m.to === c || m.from === c).map((m) => ({ m, v: val(m) })).filter((x) => Math.abs(x.v) >= 1.5e6).sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
    for (const m of tr.moves) if (m.kind === "c" && (m.to === c || m.from === c)) (m.to === c ? gets : costs).push(m.to === c ? `Gets ${money(m.amt)} in cash.` : `Sends ${money(m.amt)} in cash.`);
    for (const { m, v } of pieces.filter((x) => x.m.kind !== "c").slice(0, 4)) {
      const nm = name(m), pk = m.kind === "k" ? H.pickById(m.id) : null, p = m.kind === "p" ? H.W.P[m.id] : null;
      const yrs = p ? (p.c.sal || []).findIndex((x) => !(x > 0)) : 0;
      const thru = (j) => `${2026 + j}-${String(27 + j).padStart(2, "0")}`;
      const what = p ? `${nm} (${money(H.salary(p, 0))} this season, ${yrs !== 1 ? `signed through ${thru((yrs < 0 ? 5 : yrs) - 1)}` : "expiring"})` : nm;
      if (m.to === c && v > 0) gets.push(pk ? `${what}: a ${ord(pk.r)}-round pick worth about ${money(v)} to ${tn}.` : `${what}: about ${money(v)} more on-court value than his salary, for ${tn}.`);
      if (m.to === c && v < 0) costs.push(`Takes on ${what}: about ${money(-v)} more salary than his play is worth to ${tn}.`);
      if (m.from === c && v < 0) costs.push(pk ? `Gives up ${what}, worth about ${money(-v)} to ${tn}.` : `Gives up ${what}, about ${money(-v)} more on-court value than his salary.`);
      if (m.from === c && v > 0) gets.push(`Moves ${what}, about ${money(v)} more salary than his play is worth to ${tn}.`);
    }
    teams[c] = { letter: H.gradeLetter(g.total, g.gross), total: M(g.total), value: M(g.value), wins: M(g.wins), dw: +g.dw.toFixed(2), tax: M(g.tax), line: M(g.line),
      tier: ctx.tier, payBefore: Math.round(pay0), payAfter: Math.round(pay1), before: status(pay0), after: status(pay1),
      gets: inn.map(name), sends: out.map(name), why: gets, cost: costs, legal: chk.teams[c] ? chk.teams[c].ok : true };
  }
  deal.graded = { at: new Date().toISOString().slice(0, 10), legal: chk.ok, teams };
  console.log(deal.id, Object.entries(teams).map(([c, t]) => `${c} ${t.letter} (${t.total})`).join(", "));
}
writeFileSync(path.join(ROOT, FILE), JSON.stringify(book, null, 1) + "\n");

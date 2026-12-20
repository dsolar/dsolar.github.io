// Grades the 2026 draft-night and offseason trades against the league as it stood the day of each one.
//
// Summer 2026 is already the hub's season 0 (2026-27), so unlike tools/nba_asof.mjs nothing is shifted: today's
// league is rewound to the trade date.
//   - Rosters: every trade made since (later summer trades, this season's graded deals, the daily roster log) is undone,
//     and players who signed after the date are off their teams (free agents then), except in a sign-and-trade of
//     their own. Players drafted in June stand for the picks they were taken with, at their slot's value (no games yet).
//   - Picks: every pick moved since goes back to the team that had it.
//   - Ratings: DARKO as of June 3, 2026 (nba/data/darko.json "june"), and none of this season's games: no standings,
//     no minutes, no box scores, no injuries.
// Pick terms come from today's ledger, which has them all. Seconds a report doesn't name ("two future seconds") are the
// ones the receiving team holds today from the sending team, else the sending team's own, earliest first.
//
//   node tools/nba_summer.mjs           grade them and write them into nba/data/deals.json
//   node tools/nba_summer.mjs --dry     print the grades only
//   node tools/nba_summer.mjs --id mia-mil-2026-07-06
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gradeDeal, addModels } from "./nba_deals.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(ROOT, "tools", "x.mjs"));
const read = (p) => JSON.parse(readFileSync(path.join(ROOT, p), "utf8"));
const opt = (p) => { try { return read(p); } catch { return null; } };
const Hub = require("../nba/hub.js");
for (const f of ["contracts", "league", "season", "offseason", "model"]) require(`../nba/lib/${f}.js`);

const DIR = "tools/asof/2026-summer";
const args = process.argv.slice(2), DRY = args.includes("--dry"), ONLY = args.includes("--id") ? args[args.indexOf("--id") + 1] : null;
const DL = read(`${DIR}/deals.json`), deals = DL.deals, SLOTS = DL.slots || {};
const MON = { Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11" };
const signed = {}, sntTo = {};   // player -> date he signed his 2026 free-agent deal (and from and to whom)
for (const tok of readFileSync(path.join(ROOT, DIR, "fa2026_signed.txt"), "utf8").trim().split(/\s+/)) {
  const [id, ft, d] = tok.split(":"), [m, day] = d.split("_"), k = id.replace(/-(jr|sr|ii|iii|iv)$/, "");
  signed[k] = `2026-${MON[m]}-${day.padStart(2, "0")}`;
  const fix = (c) => ({ PHX: "PHO", BKN: "BRK", CHA: "CHO" }[c] || c);
  sntTo[k] = { from: fix(ft.slice(0, 3)), to: fix(ft.slice(3, 6)), date: signed[k] };
}
// a sign-and-trade: he signed within two days before the deal with the team he's sent to, from the team sending him
const snt0 = (id, from, date) => { const e = sntTo[base(id)]; return !!e && e.from === from && e.date <= date && e.date >= addDays(date, -2); };
const addDays = (d, n) => { const t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const base = (id) => id.replace(/-(jr|sr|ii|iii|iv)$/, "");
const isPick = (s) => /^\d{4}-[12]-[A-Z]{3}$/.test(s);
const NOW = { data: read("celtics/data.json"), stats: opt("hardcap/stats.json") || {}, board: opt("draft/nba.json") || {}, live: opt("celtics/live.json") };
const season = read("nba/data/deals.json").deals.filter((d) => !d.asof && !d.window);   // this season's deals, all after the summer
const logMoves = ((opt("nba/data/moves.json") || {}).moves || []);

// The current league once, to resolve unnamed seconds and check who's in it
const H0 = Hub.build(inputsAt("2026-12-31", -1), { sims: 60, futureSims: 20 });
const used = new Set();
const resolve = (tok, from, to) => {
  if (tok === "cash") return [{ kind: "c", id: "cash", amt: 0, from, to }];
  if (tok.startsWith("cash:")) { const amt = +tok.slice(5); return [{ kind: "c", id: String(amt), amt, from, to }]; }
  if (tok.startsWith("swap:")) { const [y, r, c] = tok.slice(5).split("-"), nk = (H0.W.T[c] && H0.W.T[c].name || c).split(" ").pop(); return [{ kind: "s", id: tok.slice(5), from, to, label: `${y} ${r === "1" ? "1st" : "2nd"}-round swap (${nk})` }]; }
  if (isPick(tok)) return [{ kind: "k", id: tok, from, to }];
  if (tok.startsWith("2nd:")) {
    const parts = tok.split(":");
    let year = null, origins, n = 1;
    if (/^\d{4}$/.test(parts[1])) { year = +parts[1]; origins = parts[2].split("|"); } else { origins = [parts[1]]; n = +parts[2] || 1; }
    const pool = H0.W.picks.filter((p) => p.r === 2 && (!year || p.y === year) && origins.includes(p.from) && !used.has(p.id));
    const held = pool.filter((p) => p.owner === to).sort((a, b) => a.y - b.y), own = pool.filter((p) => p.from === from && p.owner !== to).sort((a, b) => a.y - b.y);
    const out = held.concat(own).slice(0, n); out.forEach((p) => used.add(p.id));
    return out.map((p) => ({ kind: "k", id: p.id, from, to }));
  }
  return [{ kind: "p", id: tok, from, to }];
};
for (const d of deals) {
  d.mv = d.moves.flatMap(([t, f, to]) => resolve(t, f, to));
  // Draft rights to a pick who never signed (or is on a two-way now) still changed hands: d.rights names them, and he's
  // put back on the board the day of the deal as a rookie from his slot (see inputsAt)
  const R = Object.assign({}, d.rights || {}, d.restore || {});
  // On draft night a team trades a pick, not a player: a 2026 draftee traded in the draft window is graded as his slot,
  // valued like any pick there (what that slot's players turn into, halfway to what teams pay for it), not as the
  // rookie he became. (DL.slots: where each was taken.)
  if (d.window === "2026 draft") d.mv = d.mv.map((m) => m.kind === "p" && SLOTS[m.id] ? { kind: "k", id: "draft2026-" + SLOTS[m.id], from: m.from, to: m.to, draft: SLOTS[m.id], pid: m.id } : m);
  const gone = d.mv.filter((m) => m.kind === "p" && !R[m.id] && (!H0.W.P[m.id] || H0.W.P[m.id].two));
  if (gone.length) { d.note = [d.note, gone.map((m) => (H0.W.P[m.id] ? H0.W.P[m.id].n : m.id.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" "))).join(", ") + (gone.length > 1 ? " are" : " is") + " on a two-way deal or not in the league now, so left out of the grade."].filter(Boolean).join(" "); }
  d.mv = d.mv.filter((m) => !(m.kind === "p" && !R[m.id] && (!H0.W.P[m.id] || H0.W.P[m.id].two)));
}

// Draft-night picks in a deal: each a pick that lands at its slot for certain, valued the way the hub values any pick
// (no class adjustment or discount: it's being made tonight), named for the player taken there
function draftNight(H, d) {
  const dn = d.mv.filter((m) => m.draft);
  if (!dn.length) return;
  const sd0 = H.slotDist, pn0 = H.pickName, pr0 = H.pickRange, name = (id) => (H.W.P[id] && H.W.P[id].n) || id.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
  for (const m of dn) if (!H.W.picks.some((p) => p.id === m.id))
    H.W.picks.push({ id: m.id, y: 2027 + 1e-9, r: m.draft <= 30 ? 1 : 2, from: "D" + m.draft, owner: m.from, draftNight: true, n: name(m.pid) });
  H.slotDist = (from, y, r) => (/^D\d+$/.test(from) ? [[+from.slice(1) - (r === 2 ? 30 : 0), 1]] : sd0(from, y, r));
  H.pickName = (pk) => (pk && pk.draftNight ? `No. ${pk.from.slice(1)} (${pk.n})` : pn0(pk));
  H.pickRange = (pk) => (pk && pk.draftNight ? null : pr0(pk));
}

// Every move after deal i (later summer deals, this season's deals and roster log), in order
function laterMoves(i) {
  const out = [];
  for (let k = i; k < deals.length; k++) for (const m of deals[k].mv) out.push(m);
  for (const d of season.slice().sort((a, b) => (a.date < b.date ? -1 : 1))) for (const m of d.moves) out.push(m);
  for (const m of logMoves) if (m.kind === "trade") out.push({ kind: "p", id: m.id, from: m.from, to: m.to });
  return out;
}

function inputsAt(date, i) {
  const data = JSON.parse(JSON.stringify(NOW.data)), stats = JSON.parse(JSON.stringify(NOW.stats));
  const keep = new Set(i >= 0 ? deals[i].mv.filter((m) => m.kind === "p").map((m) => m.id) : []);
  // players who signed later were free agents: off the rosters (a sign-and-trade in this deal stays)
  const off = new Set(Object.keys(signed).filter((k) => signed[k] > date));
  for (const m of logMoves) if (m.kind === "sign" && m.date > date) off.add(base(m.id));
  const isOff = (id) => off.has(base(id)) && !keep.has(id);
  data.players = data.players.filter((p) => !isOff(p.id));
  // draft rights in this deal for a player who isn't in the league now: on the board as a rookie from his slot, like
  // every other 2026 second-rounder (a first-rounder would need his slot's rookie scale; none so far)
  if (i >= 0) for (const [id, r] of Object.entries(deals[i].rights || {})) {
    const mv = deals[i].mv.find((m) => m.kind === "p" && m.id === id); if (!mv) continue;   // (a draft-night pick: graded as the pick)
    const from = mv.from;
    const tmpl = data.players.find((p) => /^2026 draft, about No\. 45/.test(p.note || ""));
    data.players = data.players.filter((p) => p.id !== id);
    data.players.push(Object.assign(JSON.parse(JSON.stringify(tmpl)), { id, n: r.n, t: from, pos: r.pos || tmpl.pos, ps: undefined, note: `2026 draft, No. ${r.slot}. Draft rights.` }));
    // and on the cap sheet and roster feed, with the same second-round deal
    const tc = stats.contracts && stats.contracts[tmpl.id], tr = stats.rosters && stats.rosters[tmpl.id];
    if (tc) stats.contracts[id] = [from, tc[1].slice(), Object.assign({}, tc[2] || {})];
    if (tr) stats.rosters[id] = [from, r.n].concat(tr.slice(2, 3), [null], tr.slice(4));
  }
  // players traded on a standard contract who've since been waived or moved to a two-way: back on the board the day of
  // the deal with the contract they had then (d.restore), rated by June's DARKO like everyone else that summer
  if (i >= 0) for (const [id, r] of Object.entries(deals[i].restore || {})) {
    const mv = deals[i].mv.find((m) => m.kind === "p" && m.id === id); if (!mv) continue;
    const from = mv.from, jn = (opt("nba/data/darko.json") || {}).june || {};
    const key = Object.keys(jn).find((k) => k.toLowerCase().replace(/[^a-z]/g, "") === r.n.toLowerCase().replace(/[^a-z]/g, ""));
    const o = key ? jn[key][0] : -1.6, dd = key ? jn[key][1] : -0.4;
    const sal = r.sal.concat([0, 0, 0, 0, 0]).slice(0, 5), opt0 = r.opt || {};
    data.players = data.players.filter((p) => p.id !== id);
    data.players.push({ id, n: r.n, t: from, age: r.age, yos: r.yos ?? 4, c: { sal, opt: opt0, signed: -1 }, o, d: dd, pot: o + dd, h: 0.9, pos: r.pos, gp: 0, note: "Restored for the grade: " + (r.why || "since waived") });
    stats.contracts = stats.contracts || {}; stats.rosters = stats.rosters || {};
    stats.contracts[id] = [from, sal.concat([0]), opt0];
    stats.rosters[id] = [from, r.n, r.pos, null, 0, 0];
    if (stats.inj) delete stats.inj[id];
  }
  for (const id of Object.keys(stats.rosters || {})) if (isOff(id)) delete stats.rosters[id];
  for (const id of Object.keys(stats.contracts || {})) if (isOff(id)) delete stats.contracts[id];
  // undo every later trade: each player back on the team that sent him (the earliest 'from' after this point)
  if (i >= 0) {
    const team = {};
    for (const m of laterMoves(i)) if (m.kind === "p" && !(m.id in team)) team[m.id] = m.from;
    for (const [id, t] of Object.entries(team)) {
      const p = data.players.find((x) => x.id === id); if (p) p.t = t;
      const R = stats.rosters && (stats.rosters[id] || stats.rosters[base(id)]); if (R) R[0] = t;
      const C = stats.contracts && stats.contracts[id]; if (C) C[0] = t;
    }
  }
  // none of this season's games
  delete stats.vorp; delete stats.inj; delete stats.wk; delete stats.lineups;
  if (stats.avg) delete stats.avg["2027"];
  stats.updated = date;
  const live = { updated: date + "T12:00:00Z", season: "2026-27", standings: {}, players: {} };
  // DARKO as of June 3 (the season's end), both as today's and as June's, so nothing moves
  const dk = opt("nba/data/darko.json") || {};
  const june = Object.entries(dk.june || {}).map(([n, v]) => [n, null, v[0], v[1]]);
  const darko = { p: june, june: dk.june || {}, through: "2026-06-03" };
  return { data, stats, fixes: opt("hardcap/contracts.json"), live, board: NOW.board, picks: read("nba/data/picks.json"), teams: opt("tools/draft_teams.json"),
    tpes: { teams: {} }, exceptions: { teams: {} }, dead: read("nba/data/dead.json"), darko, taxhist: opt("nba/data/taxhist.json"), ratings: opt("nba/data/ratings.json"),
    lineups: null, frozen: opt("nba/data/frozen.json"), moves: null, trades: null, board2028: opt("draft/nba2028.json"), ringer: null, valueModel: opt("nba/data/value_model.json"), deals: null };
}

// --cal: each team's net trade value at the trade salary weights given, blend vs on-court-only trade values (MIX)
if (args.includes("--cal")) {
  const grid = (args[args.indexOf("--cal") + 1] || "0.65").split(",").map(Number), sums = {};
  for (let i = 0; i < deals.length; i++) {
    const d = deals[i]; if (!d.mv.some((m) => m.kind === "p" || m.kind === "k")) continue;
    const H = Hub.build(inputsAt(d.date, i), { sims: 120, futureSims: 40 });
    const owner = {}; for (const m of laterMoves(i)) if (m.kind === "k" && !(m.id in owner)) owner[m.id] = m.from;
    for (const [id, o] of Object.entries(owner)) { const pk = H.pickById(id); if (pk) pk.owner = o; }
    const row = [];
   
    for (const mix of ["blend", "court"]) for (const w of grid) {
      H.set("tradeMix", mix); H.set("tradeSalW", w);
      const net = {}; for (const m of d.mv) { if (m.kind === "c") continue; const v = m.kind === "p" ? H.tradeValue(H.W.P[m.id]) : m.kind === "s" ? H.swapValue(H.swapOf(m)) : H.pickValue(H.pickById(m.id)); net[m.to] = (net[m.to] || 0) + v; net[m.from] = (net[m.from] || 0) - v; }
      (sums[mix + w] = sums[mix + w] || []).push(...Object.values(net));
      row.push(mix[0] + w + " " + Object.entries(net).map(([c, v]) => c + " " + (v / 1e6).toFixed(1)).join(" "));
    }
    console.log(d.id.padEnd(28), row.join("  |  "));
  }
  for (const [k, a] of Object.entries(sums)) { const rms = Math.sqrt(a.reduce((x, y) => x + y * y, 0) / a.length); console.log(`${k}: RMS imbalance $${(rms / 1e6).toFixed(1)}M over ${a.length} team sides`); }
  process.exit(0);
}
const out = [];
for (let i = 0; i < deals.length; i++) {
  const d = deals[i];
  if (ONLY && d.id !== ONLY) continue;
  if (!d.mv.some((m) => m.kind !== "c")) { console.log(d.id, "nothing left to grade"); continue; }
  const H = Hub.build(inputsAt(d.date, i), { sims: 300, futureSims: 100 });
  // picks back with the team that had them then
  const owner = {}; for (const m of laterMoves(i)) if (m.kind === "k" && !(m.id in owner)) owner[m.id] = m.from;
  for (const [id, o] of Object.entries(owner)) { const pk = H.pickById(id); if (pk) pk.owner = o; }
  draftNight(H, d);
  const deal = { id: d.id, teams: [...new Set(d.mv.flatMap((m) => [m.from, m.to]))], moves: d.mv.map(({ kind, id, from, to, amt, label }) => ({ kind, id, from, to, ...(kind === "c" ? { amt } : {}), ...(label ? { label } : {}) })) };
  if (process.env.PAY) for (const c of deal.teams) console.log("   pay", c, (H.payroll(c, 0) / 1e6).toFixed(1), (H.payroll(c, 1) / 1e6).toFixed(1), H.tools(c, 0).rep ? "repeater" : "");
  const g = gradeDeal(H, deal, { base: 2026, rotation: false });
  // A sign-and-trade: the team sending the player never carried his new salary (it could only let him walk), so the
  // tax and cap lines it "clears" with him aren't savings. Where such players are most of what a team sends, its tax
  // and line effects are left out (Denver, Peyton Watson to Cleveland, Aug. 2026).
  for (const c of deal.teams) {
    const t = g.teams[c], outs = t.pieces.filter((x) => x.dir === "out" && x.sal), snt = outs.filter((x) => x.id && snt0(x.id, c, d.date));
    const tot = outs.reduce((a, x) => a + x.sal, 0), st = snt.reduce((a, x) => a + x.sal, 0);
    if (tot && st >= 0.5 * tot && (t.tax || t.line)) {
      t.gross = +(t.gross - Math.abs(t.tax) - Math.abs(t.line)).toFixed(1); t.total = +(t.total - t.tax - t.line).toFixed(1); t.tax = 0; t.line = 0;
      t.letter = H.gradeLetter(t.total * 1e6, t.gross * 1e6); t.keys = t.keys.filter((k) => !/tax|apron/i.test(k)).concat(["Sign-and-trade: no savings counted"]);
    }
  }
  addModels(H, deal, g, "summer");
  delete g.legal; for (const t of Object.values(g.teams)) delete t.legal;   // (no trade exceptions in this league: legality can't be read)
  out.push({ id: d.id, date: d.date, title: d.title, src: d.src, asof: d.date, window: d.window, teams: deal.teams, moves: deal.moves, ...(d.note ? { note: d.note } : {}), graded: g });
  console.log(d.id, Object.entries(g.teams).map(([c, t]) => `${c} ${t.letter} (${t.total})`).join(", "));
  if (process.env.SHOW) for (const [c, t] of Object.entries(g.teams)) console.log("   ", c, t.tier, "value", t.value, "wins", t.wins, "tax", t.tax, "line", t.line, "|", t.pieces.map((p) => `${p.dir === "in" ? "+" : "-"}${p.name} [${p.surplus}]`).join("; "));
}
if (!DRY && !ONLY) {
  const book = read("nba/data/deals.json");
  const ids = new Set(out.map((x) => x.id));
  book.deals = book.deals.filter((x) => !ids.has(x.id) && !(x.window === "2026 offseason" || x.window === "2026 draft")).concat(out);
  writeFileSync(path.join(ROOT, "nba/data/deals.json"), JSON.stringify(book, null, 1) + "\n");
}

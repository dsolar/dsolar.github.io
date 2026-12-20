// Grades trades from an earlier season against the league as it stood then (Dec. 2026: the 2026 trade deadline).
//
// The hub's engine (nba/hub.js) runs one season at a time, season 0 being the current one. To grade a February 2026
// deal it gets a February 2026 league in its usual inputs, shifted a year: its season 0 (which it calls 2026-27)
// stands for 2025-26, its 2027 draft for the 2026 draft, and so on. The grader (tools/nba_deals.mjs, gradeDeal) labels
// seasons from the real base year, and the pick names are relabeled here, so nothing on the page reads a year off.
//
// What the February league is built from (tools/asof/<date>/, pulled in a browser and saved there):
//   darko_<date>.json      every player's DARKO offense and defense, team and games through that date, from DARKO's
//                          game-by-game player histories (darko.app); last season's games and minutes beside it
//   spotrac_cap_2025-26.txt  each team's 2025-26 cap sheet (Spotrac): cap hits, dead money, and the trade exceptions
//                          that name the players traded away (their salary)
//   standings_<date>.json  wins and losses through that date, from Basketball-Reference's game results
//   fa2026.txt             players who signed new contracts in 2026 free agency: their later years weren't known then
//   deals.json             the deals, players by name, picks by real year
// What it borrows from today's files: each player's later contract years (unless he signed anew in 2026), position,
// health history and archetype (celtics/data.json), the value model's fit and player inputs (a season back), the tax
// history (a season back), the draft-slot curve, and team front-office traits.
//
// Each deal is graded with every deadline deal before it applied and every one after it undone, so the rosters, the
// payrolls and the picks are what they were the moment it was made.
//
//   node tools/nba_asof.mjs              grade them and write them into nba/data/deals.json (window "2026 deadline")
//   node tools/nba_asof.mjs --dry        print the grades only
//   node tools/nba_asof.mjs --check      print the February league's payrolls and a few players
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gradeDeal, addModels } from "./nba_deals.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(ROOT, "tools", "x.mjs"));
const read = (p) => JSON.parse(readFileSync(path.join(ROOT, p), "utf8"));
const Hub = require("../nba/hub.js");
const CBA = require("../nba/lib/cba.js");
for (const f of ["contracts", "league", "season", "offseason", "model"]) require(`../nba/lib/${f}.js`);

// How the draft classes looked then (in the hub's shifted years): 2026's was seen as loaded at the top (Dybantsa,
// Peterson, Boozer) and deep into the lottery; 2027's read then as it does now, thin at the top.
const CLASSES = { 2027: { n: 3, top: 1.15, lot: 1.05, rest: 1 }, 2028: { n: 1, top: 0.8, lot: 0.85, rest: 0.9 } };
const AS_OF = "2026-02-04", DIR = `tools/asof/${AS_OF}`, BASE = 2025, SHIFT = 1, WINDOW = "2026 deadline";
const args = process.argv.slice(2), DRY = args.includes("--dry"), CHECK = args.includes("--check"), ONLY = args.includes("--id") ? args[args.indexOf("--id") + 1] : null;

const isPick = (s) => /^\d{4}-[12]-[A-Z]{3}$/.test(s);
// ---------- names ----------
const slug = (n) => n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['’.]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const key = (n) => slug(n).replace(/-(jr|sr|ii|iii|iv)$/, "").replace(/-/g, "");
const ALIAS = { herbertjones: "herbjones", alexandresarr: "alexsarr", carltoncarrington: "bubcarrington", ronaldholland: "ronholland", camthomas: "cameronthomas",
  camchristie: "cameronchristie", svimykhailiuk: "sviatoslavmykhailiuk", vincewilliams: "vincentwilliams", nigelhayesdavis: "nigelhayes", dennisschroder: "dennisschroder", nicolasclaxton: "nicclaxton" };
const akey = (n) => ALIAS[key(n)] || key(n);

// ---------- 2025-26 cap lines and scale (the league's 2025-26 memo) ----------
const CBA2526 = { season0: "2025-26", growth: 1.0667, cap: 154647000, tax: 187895000, a1: 195945000, a2: 207824000, min_team: 139182000,
  ntmle: 14104000, tmle: 5685000, rmle: 8781000, bae: 5134000, avg: 13550000, ext_base: 14215000, tax_step: 5685000,
  min_scale: [1272870, 2048494, 2296274, 2378870, 2461463, 2667947, 2874436, 3080921, 3287409, 3303771, 3634153] };

// ---------- the pulls ----------
const D = read(`${DIR}/darko_${AS_OF}.json`);
const ST = read(`${DIR}/standings_${AS_OF}.json`);
const FA26 = new Set(readFileSync(path.join(ROOT, DIR, "fa2026.txt"), "utf8").trim().split(/\s+/).map((s) => s.replace(/-(jr|sr|ii|iii|iv)$/, "").replace(/-/g, "")));
const SPOT = { "atlanta-hawks": "ATL", "boston-celtics": "BOS", "brooklyn-nets": "BRK", "charlotte-hornets": "CHO", "chicago-bulls": "CHI", "cleveland-cavaliers": "CLE",
  "dallas-mavericks": "DAL", "denver-nuggets": "DEN", "detroit-pistons": "DET", "golden-state-warriors": "GSW", "houston-rockets": "HOU", "indiana-pacers": "IND",
  "la-clippers": "LAC", "los-angeles-lakers": "LAL", "memphis-grizzlies": "MEM", "miami-heat": "MIA", "milwaukee-bucks": "MIL", "minnesota-timberwolves": "MIN",
  "new-orleans-pelicans": "NOP", "new-york-knicks": "NYK", "oklahoma-city-thunder": "OKC", "orlando-magic": "ORL", "philadelphia-76ers": "PHI", "phoenix-suns": "PHO",
  "portland-trail-blazers": "POR", "sacramento-kings": "SAC", "san-antonio-spurs": "SAS", "toronto-raptors": "TOR", "utah-jazz": "UTA", "washington-wizards": "WAS" };
// cap rows: active roster (name text, type, cap hit), dead money, and trade exceptions ("X trade with Y": X's salary)
const capRows = [];
for (const line of readFileSync(path.join(ROOT, DIR, "spotrac_cap_2025-26.txt"), "utf8").split("\n")) {
  const [sl, kind, rest] = line.split("#"); if (!rest) continue;
  const c = rest.split("|"), amt = c[c.length - 1];
  if (!/^\$[\d,]+$/.test(amt)) continue;
  const a = +amt.replace(/[$,]/g, ""), t = SPOT[sl];
  if (kind === "Exce") { const m = c[0] === "Trade" && /^(.+?) trade with/.exec(c[1] || ""); if (m) capRows.push({ kind: "tpe", t, k: akey(m[1]), amt: a }); continue; }
  // "Queta Neemias Queta C · 26": the last name, the full name, position and age; match on the full name
  const txt = c[0].replace(/\s+[A-Z]{1,2}( · \d+)?( WAIVED)*$/, "").trim();
  capRows.push({ kind: kind === "Acti" ? "act" : "dead", t, txt: key(txt), type: kind === "Acti" ? c[3] : "", amt: a, pos: c[1] });
}
const capFor = (name, team) => {
  const k = akey(name);
  const hits = capRows.filter((r) => (r.kind === "tpe" ? r.k === k : r.txt.endsWith(k)));
  // his cap hit: the cap sheet he finished the season on (the full season's figure wherever he was traded), then dead
  // money (waived later), then a trade exception (net of what came back when salaries were combined, so last)
  // (a rest-of-season or two-way deal signed later is a different contract: his February one, if waived since, is the
  // dead money or the trade exception, so those come first; Kyle Anderson, waived by Memphis, signed with Minnesota)
  const pickOf = (rs) => rs.find((r) => r.t === team) || rs[0];
  const late = (r) => r.type === "ROS" || r.type === "2W";
  return pickOf(hits.filter((r) => r.kind === "act" && !late(r))) || pickOf(hits.filter((r) => r.kind === "dead")) || pickOf(hits.filter((r) => r.kind === "tpe")) || pickOf(hits.filter((r) => r.kind === "act")) || null;
};

// ---------- the deals, in order ----------
const DL = read(`${DIR}/deals.json`);
const deals = DL.deals.slice();
for (const d of DL.deals) if (d.before) { const i = deals.indexOf(d), j = deals.findIndex((x) => x.id === d.before); if (j >= 0 && j < i) { deals.splice(i, 1); deals.splice(j, 0, d); } }
const shiftPick = (id) => id.replace(/^(\d{4})/, (y) => String(+y + SHIFT));

// ---------- the February league ----------
const cur = read("celtics/data.json");
const curBy = {}; for (const p of cur.players) curBy[key(p.n)] = p;
const OVR = {   // contracts as they stood in February where today's file has moved on (a later deal, an option since declined)
  "trae-young": { sal: [46033342, 49000000], opt: { 1: "PO" } },
  "jonathan-kuminga": { sal: [22500000, 24300000], opt: { 1: "TO" } },
  "lonzo-ball": { sal: [10000000, 10000000], opt: { 1: "TO" } },
  "james-harden": { sal: [39182693, 42317307], opt: { 1: "PO" } },
  "kristaps-porzingis": { sal: [30731707] },
  "cj-mccollum": { sal: [30666666] },
};
const players = [], seen = new Set(), skipped = [];
for (const r of D) {
  if (!r.t) continue;
  const cap = capFor(r.n, r.t);
  if (!cap || cap.type === "2W" || (cap.type === "ROS" && cap.amt < 1.5e6)) { skipped.push(r.n); continue; }
  const base = curBy[key(r.n)] || curBy[akey(r.n)] || null;
  const id = base ? base.id : slug(r.n);
  if (seen.has(id)) continue; seen.add(id);
  const p = base ? JSON.parse(JSON.stringify(base)) : { id, n: r.n, pos: /C/.test(cap.pos || "") ? "B" : /G/.test(cap.pos || "") ? "G" : "W", ps: [cap.pos || "SF"], h: 0.85, yos: Math.max(0, Math.round(r.age - 21)) };
  p.t = r.t; p.age = Math.floor(r.age); p.o = r.o / 100; p.d = r.d / 100; p.nba = +r.id;
  if (base) p.yos = Math.max(0, (base.yos ?? 1) - 1);
  delete p.note; delete p.two;
  const c0 = (base && base.c) || { sal: [], opt: {} };
  // (an extension signed since, like Pritchard's in October 2026, comes off: the note says the season it starts)
  let later = FA26.has(key(r.n)) ? [] : (c0.sal || []).filter((x) => x > 0);
  const ext = base && base.c && base.c.ext && /from (20\d\d)-\d\d/.exec(base.note || "");
  if (ext) later = later.slice(0, +ext[1] - 2026);
  const opt = {}; if (!FA26.has(key(r.n))) for (const [k, v] of Object.entries(c0.opt || {})) opt[+k + 1] = v;
  p.c = { sal: [cap.amt, ...later].slice(0, 5), opt, signed: -1 };
  if (c0.kick) p.c.kick = c0.kick;
  if (c0.rk) p.c.rk = [c0.rk[0] + SHIFT, c0.rk[1]];
  if (OVR[id]) { p.c.sal = OVR[id].sal.slice(); p.c.opt = Object.assign({}, OVR[id].opt || {}); }
  while (p.c.sal.length < 5) p.c.sal.push(0);
  p.gpL = r.gpL; p.minL = r.minL; p.gp0 = r.gp; p.min0 = r.min; p.avail0 = r.avail;
  players.push(p);
}
const byName = {}; for (const p of players) { byName[key(p.n)] = p; byName[akey(p.n)] = p; }
const pidOf = (n) => { const p = byName[key(n)] || byName[akey(n)]; if (p) return p.id; if (skipped.includes(n) || skipped.some((x) => akey(x) === akey(n))) return null; missing.add(n); return null; };
const missing = new Set();

// dead money then: Spotrac's 2025-26 dead rows for players not on that team's roster on the snapshot date
// (and not a player the team got at the deadline and waived after: he was salary on the books, not dead money, then)
const onRoster = new Set(players.map((p) => akey(p.n) + "|" + p.t));
for (const d of DL.deals) for (const [what, from, to] of d.moves) if (!isPick(what)) { onRoster.add(akey(what) + "|" + from); onRoster.add(akey(what) + "|" + to); }
const deadTeams = {};
for (const r of capRows) if (r.kind === "dead" && r.amt >= 2e5 && ![...onRoster].some((x) => x.endsWith("|" + r.t) && r.txt.endsWith(x.split("|")[0]))) (deadTeams[r.t] = deadTeams[r.t] || []).push({ n: r.txt, sal: [r.amt] });

// every deal's moves with ids; the team each player and pick sits on just before deal i
// a player on a two-way deal carries no cap hit and isn't in the cap-sheet league: he's named in the deal's note
const movesOf = (d) => d.moves.map(([what, from, to]) => what === "cash" ? { kind: "c", id: "cash", amt: 0, from, to } : isPick(what) ? { kind: "k", id: shiftPick(what), real: what, from, to } : { kind: "p", id: pidOf(what), name: what, from, to });
for (const d of deals) d.mv0 = movesOf(d);
if (missing.size) throw new Error("not in the February league: " + [...missing].join(", "));
for (const d of deals) { d.mv = d.mv0; const two = d.mv.filter((m) => m.kind === "p" && !m.id); if (two.length) { d.note = [d.note, two.map((m) => m.name).join(" and ") + (two.length > 1 ? " were" : " was") + " on a two-way deal, left out of the grade."].filter(Boolean).join(" "); d.mv = d.mv.filter((m) => !(m.kind === "p" && !m.id)); } }
const placeBefore = (i) => {
  const team = {}, owner = {};
  // first, everyone and every pick where his first deadline deal found him; then each deal before i applied in order
  for (let k = deals.length - 1; k >= 0; k--) for (const m of deals[k].mv) if (m.kind !== "c") (m.kind === "p" ? team : owner)[m.id] = m.from;
  for (let k = 0; k < i; k++) for (const m of deals[k].mv) if (m.kind !== "c") (m.kind === "p" ? team : owner)[m.id] = m.to;
  return { team, owner };
};

// ---------- inputs ----------
const cur2 = (p) => p;
const taxhist0 = read("nba/data/taxhist.json");
const vm0 = read("nba/data/value_model.json");
const inputsAt = (i) => {
  const { team } = placeBefore(i);
  const ps = players.map((p) => Object.assign(JSON.parse(JSON.stringify(p)), team[p.id] ? { t: team[p.id] } : {}));
  const data = Object.assign({}, cur, { cba: Object.assign({}, cur.cba, CBA2526), players: ps, migrate: {}, celtics: Object.assign({}, cur.celtics, { tpe: [], holds: [] }) });
  const avg = { [String(2026)]: {}, [String(2027)]: {} };
  for (const p of ps) {
    if (p.gpL) avg["2026"][p.id] = [p.gpL, +(p.minL / p.gpL).toFixed(2), 0, 0, 0, 0, 0, 0, 0, 0, 0];
    if (p.gp0) avg["2027"][p.id] = [p.gp0, +(p.min0 / p.gp0).toFixed(2), 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  const shiftDate = (s) => String(+s.slice(0, 4) + SHIFT) + s.slice(4);
  // Who was out then. DARKO marks each player available or not as of the date; a player who hadn't played all season
  // and still wasn't available was out for it (Haliburton, Lillard, VanVleet, Irving), except where reports had him back
  // that season (Tatum, about six weeks out). Anyone else unavailable that day: the usual short absence.
  const BACK = { "jayson-tatum": "Expected back in about six weeks" };
  const inj = {};
  for (const p of ps) if (p.avail0 === 0) inj[p.id] = BACK[p.id] ? ["Out", BACK[p.id], shiftDate(AS_OF)] : !p.gp0 ? ["Out", "Out for the season", shiftDate(AS_OF)] : ["Out", "", shiftDate(AS_OF)];
  const stats = { season: "2026-27", opener: shiftDate("2025-10-21"), avg, inj, updated: shiftDate(AS_OF) };
  const live = { updated: shiftDate(AS_OF) + "T20:00:00Z", season: "2026-27", standings: Object.fromEntries(Object.entries(ST.wl).map(([c, [w, l]]) => [c, { w, l }])), players: {} };
  const darko = { p: ps.map((p) => [p.n, p.nba, p.o, p.d]), june: {}, through: AS_OF };
  const vm = Object.assign({}, vm0, { players: Object.fromEntries(Object.entries(vm0.players).map(([k, v]) => [k, [v[1], v[2], v[2], ...v.slice(3)]])) });
  const th = { paid: { "-1": taxhist0.paid["-2"], "-2": taxhist0.paid["-3"], "-3": taxhist0.paid["-4"], "-4": taxhist0.paid["-5"], "-5": [] } };
  // the pick ledger: everyone's own picks, with the few terms these deals turn on (2026 firsts go in the draft-year rules)
  const first = [], owed = [];
  for (const [real, t] of Object.entries(DL.picks)) {
    const id = shiftPick(real), [y, r, from] = id.split("-"); if (+r !== 1) continue;
    const fb = t.fb && t.fb.kind === "roll" ? { kind: "roll", years: t.fb.years.map((x) => Object.assign({}, x, { y: x.y + SHIFT })) } : t.fb;
    if (+y === 2027) { if (t.keep) first.push({ type: "to", orig: from, to: from, keep: t.keep, fb, note: t.note }); }
    else if (t.keep) owed.push([from, +y, 1, from, `${t.keep[0]}-${t.keep[1]}`, t.note, from, fb]);
  }
  const board = { year: 2027, order: { picks: [] }, rules: { year: 2027, first }, future: { owed } };
  return { data, stats, live, board, picks: read("nba/data/picks.json"), darko, taxhist: th, valueModel: vm, dead: { teams: deadTeams },
    tpes: { teams: {} }, exceptions: { teams: {} }, frozen: null, moves: null, trades: null, deals: null, ratings: null, lineups: null, ringer: null, fixes: null, teams: read("tools/draft_teams.json") };
};

// relabel what the hub names in its own (shifted) years: "2027 1st" is the 2026 first
// (seasons the grader labels itself from the real base year; only pick names come out of the hub in its own years)
const relabel = (s) => typeof s !== "string" ? s : s.replace(/\b(20[2-4]\d) (1st|2nd)/g, (m, y, r) => `${+y - SHIFT} ${r}`);
const deep = (x) => Array.isArray(x) ? x.map(deep) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, deep(v)])) : relabel(x);

// --cal: how far from even each deal looks at a few trade salary weights (each team's net trade value, the way
// /home/claude/work/cal/cal.mjs measures this season's), to check the 65% weight against these deals
if (args.includes("--cal")) {
  const grid = (args[args.indexOf("--cal") + 1] || "0.55,0.65,0.75").split(",").map(Number), sums = Object.fromEntries(grid.map((w) => [w, []]));
  for (let i = 0; i < deals.length; i++) {
    const d = deals[i], H = Hub.build(inputsAt(i), { sims: 150, futureSims: 50, classes: CLASSES, lottery: "2019", asof: true, ...(process.env.TAXAPP === "0" ? { taxAppetite: false } : {}) });
    const { owner } = placeBefore(i); for (const [id, o] of Object.entries(owner)) { const pk = H.pickById(id); if (pk) pk.owner = o; }
    const row = [];
    if (process.env.MIX) H.set("tradeMix", process.env.MIX);
    for (const w of grid) {
      H.set("tradeSalW", w);
      const net = {}; for (const m of d.mv) { if (m.kind === "c") continue; const v = m.kind === "p" ? H.tradeValue(H.W.P[m.id]) : H.pickValue(H.pickById(m.id)); net[m.to] = (net[m.to] || 0) + v; net[m.from] = (net[m.from] || 0) - v; }
      for (const v of Object.values(net)) sums[w].push(v);
      row.push(Object.entries(net).map(([c, v]) => c + " " + (v / 1e6).toFixed(1)).join(" "));
    }
    console.log(d.id.padEnd(26), row.join("  |  "));
  }
  for (const w of grid) { const a = sums[w], rms = Math.sqrt(a.reduce((x, y) => x + y * y, 0) / a.length), mad = a.reduce((x, y) => x + Math.abs(y), 0) / a.length; console.log(`w${w}: RMS imbalance $${(rms / 1e6).toFixed(1)}M, mean |net| $${(mad / 1e6).toFixed(1)}M over ${a.length} team sides`); }
  process.exit(0);
}
if (process.env.STAND) {
  const i = deals.findIndex((d) => d.id === process.env.STAND);
  const H = Hub.build(inputsAt(i), { sims: 300, futureSims: 60, classes: CLASSES, lottery: "2019", asof: true, ...(process.env.TAXAPP === "0" ? { taxAppetite: false } : {}) });
  for (const t of H.standings(0)) console.log(t.code, t.w, t.l, "proj", t.projW.toFixed(1), "net", (H.seasonProj(0).nets[t.code] || 0).toFixed(2));
  const pk = H.pickById("2027-1-IND"); console.log("IND pick", JSON.stringify(pk), JSON.stringify(H.pickRange(pk)));
  process.exit(0);
}
if (process.env.ROSTER) {
  const [c, at] = process.env.ROSTER.split(":"); const i = deals.findIndex((d) => d.id === at);
  const H = Hub.build(inputsAt(i), { sims: 50, futureSims: 20, classes: CLASSES, lottery: "2019", asof: true, ...(process.env.TAXAPP === "0" ? { taxAppetite: false } : {}) });
  const ps = Object.values(H.W.P).filter((p) => p.t === c).sort((a, b) => H.salary(b, 0) - H.salary(a, 0));
  for (const p of ps) console.log(p.n.padEnd(26), (H.salary(p, 0) / 1e6).toFixed(2), p.two ? "two" : "", JSON.stringify(p.c.sal.map((x) => +(x / 1e6).toFixed(1))));
  console.log("dead", JSON.stringify((H.W.T[c].dead || []).map((d) => [d.n, d.sal[0]])), "payroll", (H.payroll(c, 0) / 1e6).toFixed(1));
  process.exit(0);
}
if (CHECK) {
  const H = Hub.build(inputsAt(deals.length), { sims: 200, futureSims: 60, classes: CLASSES, lottery: "2019", asof: true, ...(process.env.TAXAPP === "0" ? { taxAppetite: false } : {}) });
  const lines = { tax: CBA.tax(0), a1: CBA.a1(0), a2: CBA.a2(0) };
  console.log("lines", lines, "skipped (two-way, 10-day or no cap row):", skipped.length);
  for (const c of H.codes.slice().sort()) console.log(c, (H.payroll(c, 0) / 1e6).toFixed(1), (H.payroll(c, 1) / 1e6).toFixed(1), H.teamCtx(c).tier, H.tools(c, 0).rep ? "repeater" : "");
  process.exit(0);
}

const out = [];
for (let i = 0; i < deals.length; i++) {
  const d = deals[i];
  if (ONLY && d.id !== ONLY) continue;
  const H = Hub.build(inputsAt(i), { sims: 300, futureSims: 100, classes: CLASSES, lottery: "2019", asof: true, ...(process.env.TAXAPP === "0" ? { taxAppetite: false } : {}) });
  const { owner } = placeBefore(i);
  for (const [id, o] of Object.entries(owner)) { const pk = H.pickById(id); if (pk) pk.owner = o; }
  // (Indiana's 2026 first was also kept at 10-30. The ledger holds one protected range, and at 13-38 Indiana had about
  // no chance of finishing there, so the 1-4 range carries it.)
  const deal = { id: d.id, teams: [...new Set(d.mv.flatMap((m) => [m.from, m.to]))], moves: d.mv.map(({ kind, id, from, to, amt }) => ({ kind, id, from, to, ...(kind === "c" ? { amt } : {}) })) };
  // (the cap-rule check can't be trusted here: this league has none of that season's trade exceptions or cash, which
  // these deals leaned on, so a real deal can read as illegal; legality is dropped from the result)
  const g = deep(addModels(H, deal, gradeDeal(H, deal, { base: BASE, rotation: false }), "deadline"));
  delete g.legal; for (const t of Object.values(g.teams)) delete t.legal;
  if (process.env.ODDS) { const tr = { teams: deal.teams, moves: deal.moves.map((m) => Object.assign({ amt: 0 }, m)) }; const sm = H.tradeSummary(tr); for (const c of deal.teams) { const x = sm[c]; console.log("   odds", c, "dw", (x.winsAfter - x.winsBefore).toFixed(2), "title", x.titleBefore, "->", x.titleAfter, "po", x.poBefore, "->", x.poAfter, "quick", JSON.stringify(H.oddsShift(c, x.winsAfter - x.winsBefore))); } }
  if (process.env.WHY) { const chk = H.checkTrade({ teams: deal.teams, moves: deal.moves.map((m) => Object.assign({ amt: 0 }, m)) }); for (const [c, t] of Object.entries(chk.teams)) if (!t.ok) console.log("   illegal?", c, JSON.stringify(t.msgs).slice(0, 300)); }
  // a pick whose terms the ledger can't spell (Indiana's: two protected ranges) takes its name from the deals file
  for (const t of Object.values(g.teams)) for (const x of t.pieces) { const m = d.mv.find((q) => q.kind === "k" && relabel(H.pickName(H.pickById(q.id))) && x.kind === "k" && x.name.startsWith(q.real.slice(0, 4))); const lab = m && DL.picks[m.real] && DL.picks[m.real].label; if (lab && x.name.includes(lab.match(/\(([^)]+)\)/)[1])) x.name = lab; }
  out.push({ id: d.id, date: d.date, title: d.title, src: d.src, asof: AS_OF, window: WINDOW, teams: deal.teams,
    moves: d.mv.map(({ kind, id, real, from, to, amt }) => ({ kind, id: real || id, from, to, ...(kind === "c" ? { amt } : {}) })), ...(d.note ? { note: d.note } : {}),
    ...(d.since ? { since: d.since } : {}), ...(d.landed ? { landed: d.landed } : {}), graded: g });
  console.log(d.id, Object.entries(g.teams).map(([c, t]) => `${c} ${t.letter} (${t.total})`).join(", "));
  if (process.env.SHOW) for (const [c, t] of Object.entries(g.teams)) console.log("   ", c, t.tier, "value", t.value, "wins", t.wins, "dw", t.dw, "tax", t.tax, "line", t.line, t.before, "->", t.after, "|",
    t.pieces.map((p) => `${p.dir === "in" ? "+" : "-"}${p.name} ${p.sal ? (p.sal / 1e6).toFixed(1) + "M " : ""}${p.thru || ""} [${p.surplus}]`).join("; "));
}
// A run of salary dumps that gets a team under a line together (Boston at the 2026 deadline: Simons for Vucevic, then
// Boucher, Tillman and Minott, from over the first apron to under the tax) earns the line between them. Graded one at a
// time, only the last deal crossed the tax line and took all of the credit, and the ones before it read as giving
// players away. Each dump gets the line value of the whole run in proportion to the salary it cleared.
if (!ONLY) {
  for (const c of new Set(out.flatMap((x) => x.teams))) {
    const runs = out.filter((x) => x.graded.teams[c] && x.graded.teams[c].years[0] && x.graded.teams[c].years[0].clears > 0);
    if (runs.length < 2) continue;
    const first = runs[0].graded.teams[c].years[0], last = runs[runs.length - 1].graded.teams[c].years[0];
    const i0 = deals.findIndex((d) => d.id === runs[0].id), H0 = Hub.build(inputsAt(i0), { sims: 150, futureSims: 50, classes: CLASSES, lottery: "2019", asof: true });
    const le = H0.lineEffect(c, [last.payAfter - first.payBefore, 0]);
    if (!le.notes.length) continue;
    const shed = runs.reduce((a, x) => a + x.graded.teams[c].years[0].clears, 0);
    const nick = (H0.W.T[c].name || c).split(" ").pop();
    for (const x of runs) {
      const t = x.graded.teams[c], v = Math.round(le.v * t.years[0].clears / shed / 1e5) / 10;
      t.gross = Math.round((t.gross - Math.abs(t.line) + Math.abs(v)) * 10) / 10; t.total = Math.round((t.total - t.line + v) * 10) / 10; t.line = v;
      t.letter = H0.gradeLetter(t.total * 1e6, t.gross * 1e6);
      const LBL = { undertax: "under the tax", undera1: "under the 1st apron", undera2: "under the 2nd apron" };
      const got = le.notes.map((n) => LBL[n.k]).filter(Boolean);
      if (got.length) t.keys = t.keys.filter((k) => !/^Under the/.test(k)).concat([`With its other dumps: ${got.join(", ")}`]);
      t.shared = { deals: runs.map((r) => r.id), line: Math.round(le.v / 1e5) / 10 };
    }
    console.log(`${c}: ${runs.length} deals clearing salary share ${(le.v / 1e6).toFixed(1)} in line value (${le.notes.map((n) => n.k).join(", ")})`);
    for (const x of runs) console.log("   ", x.id, x.graded.teams[c].letter, x.graded.teams[c].total);
  }
}
if (!DRY && !ONLY) {
  const book = read("nba/data/deals.json");
  book.deals = book.deals.filter((x) => x.asof !== AS_OF).concat(out);
  writeFileSync(path.join(ROOT, "nba/data/deals.json"), JSON.stringify(book, null, 1) + "\n");
}

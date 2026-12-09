// Rental season fuzzer: many full bot seasons (auction and snake, every preset and setting), checking the books
// after every week.   node tools/fuzz_rental.mjs [seeds]
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const S = require("../fantasy-kit/sports.js"), V = require("../fantasy-kit/value.js"), F = require("../fantasy-kit/draft.js"), G = require("../fantasy-kit/league.js"), Z = require("../fantasy-kit/season.js");
const data = JSON.parse(readFileSync(new URL("../fantasy-kit/data/nfl.json", import.meta.url), "utf8"));
const SEEDS = +(process.argv[2] || 6);
const bad = [];
const fail = (tag, msg) => { bad.push(`${tag}: ${msg}`); };

function world(n, budget) {
  const sport = S.attach(Object.assign({}, S.nfl), data);
  const have = new Set(data.players.flatMap((p) => p.pos));
  const lineup = sport.lineup.filter((s) => sport.slots[s] === "*" || sport.slots[s].some((x) => have.has(x)));
  const players = data.players.map((p) => ({ ...p }));
  V.evaluate(sport, players, { teams: n, lineup, scoring: "half", budget });
  return { sport, lineup, players };
}

function check(tag, L, ctx, w) {
  const seen = new Map();
  L.rosters.forEach((r, t) => {
    for (const id of r) {
      if (seen.has(id)) fail(tag, `wk${w} ${id} on teams ${seen.get(id)} and ${t}`);
      seen.set(id, t);
      if (!ctx.byId[id]) fail(tag, `wk${w} unknown player ${id} on team ${t}`);
    }
    if (r.length - G.held(L, t).length > G.maxRoster(L)) fail(tag, `wk${w} team ${t} roster ${r.length} over max ${G.maxRoster(L)}`);
    if (new Set(r).size !== r.length) fail(tag, `wk${w} team ${t} duplicate ids`);
  });
  for (const t of L.teams) if (t.faab < 0 || !Number.isFinite(t.faab)) fail(tag, `wk${w} team ${t.id} faab ${t.faab}`);
  for (const [pid, ls] of Object.entries(L.leases || {})) {
    if (ls.used > ls.starts) fail(tag, `wk${w} ${pid} used ${ls.used} of ${ls.starts}`);
    if (!seen.has(pid)) fail(tag, `wk${w} open deal for ${pid} not on any roster`);
  }
  const lu = (L.lineups || {})[w] || {};
  for (const [t, ids] of Object.entries(lu)) for (const id of ids || []) if (id && seen.get(id) !== +t && !(L.tx || []).some((x) => (x.drops || []).includes(id) || (x.adds || []).includes(id))) fail(tag, `wk${w} team ${t} starts ${id} it never had`);
}

const configs = [];
for (const type of ["auction", "snake"]) for (const preset of ["softer", "standard", "steep"]) for (const opts of [{}, { shrink: false }, { playoffs: "stop" }, { rebid: true }]) configs.push({ type, preset, opts });

let seasons = 0;
for (const cfg of configs) for (let seed = 1; seed <= SEEDS; seed++) {
  const tag = `${cfg.type}/${cfg.preset}/${JSON.stringify(cfg.opts)}/s${seed}`;
  try {
    const n = 8 + (seed % 5), budget = cfg.type === "auction" ? [200, 1000][seed % 2] : 200, weeks = 10 + (seed % 5), po = [2, 4, 6][seed % 3];
    const W = world(n, budget);
    const T0 = Date.UTC(2026, 8, 1);
    const D = F.create({ sport: W.sport, type: cfg.type, teams: n, seed, now: T0, lineup: W.lineup, scoring: "half", botDelay: 0, budget, bidClock: 5, nomClock: 5 });
    const rental = Object.assign(F.rentalPreset(cfg.preset, budget), cfg.opts);
    D.season = { format: "h2h", weeks, playoffTeams: po, faab: 100, rental, waivers: "faab" };
    F.start(D, T0);
    const dctx = F.context(D, W.players, W.sport);
    let t = T0;
    for (let i = 0; i < 100000 && D.phase === "live"; i++) { t += 3000; F.tick(D, dctx, t); }
    if (D.phase !== "done") { fail(tag, `draft stuck in ${D.phase}`); continue; }
    const L = Z.begin(D, W.sport, { now: t });
    const ctx = G.context(L, W.players, W.sport);
    const total = G.totalWeeks(L);
    for (let w = 1; w <= total + 1; w++) {
      Z.catchUp(L, ctx, G.weekStart(L, w + 1) + 1);
      check(tag, L, ctx, w);
    }
    Z.catchUp(L, ctx, G.weekStart(L, total + 3));
    if (!(L.week > total)) fail(tag, `season did not finish (week ${L.week} of ${total})`);
    const fin = G.finish(L);
    const st = G.standings(L, ctx);
    const wins = st.reduce((s, r) => s + (r.w || 0), 0), losses = st.reduce((s, r) => s + (r.l || 0), 0);
    if (wins !== losses) fail(tag, `standings W ${wins} != L ${losses}`);
    if (!fin || fin.champion == null) fail(tag, `no champion (finish ${JSON.stringify(fin)})`);
    seasons++;
  } catch (e) { fail(tag, `threw ${e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : e}`); }
}
console.log(`${seasons} seasons, ${bad.length} problems`);
const by = {};
for (const b of bad) { const k = b.slice(b.indexOf("}/s") + 3).replace(/^\d+: /, "").replace(/[\w-]+ on teams \d+ and \d+/, "X on two teams").replace(/\d+/g, "#"); (by[k] = by[k] || []).push(b); }
for (const [k, v] of Object.entries(by)) console.log(`${v.length}x ${k}\n   e.g. ${v[0]}`);

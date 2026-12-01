// Rental league season simulations: which draft plan wins under each tier table?
//   node tools/rental_sim.mjs [seasons per table] [table ...]
// Ten-team NFL auction leagues on one season budget ($200: whatever the draft doesn't spend is the FAAB), 14 weeks
// and a four-team playoff, drafted and played out by bots. Each league has two bots of each plan (draft.js styleTaste,
// styleCap): studs (stars plus $1 players), cheap (everyone under the lowest line, so all season), faab (half the
// budget kept for the waiver wire) and balanced (no style, four of them). The plans rotate through the draft seats
// season by season, so nobody keeps the same nominating spot. For each table it prints, by plan: regular-season wins,
// points for, playoff and title rates, what the draft cost and how many top-line deals it bought.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const S = require("../fantasy-kit/sports.js"), V = require("../fantasy-kit/value.js"), F = require("../fantasy-kit/draft.js"), G = require("../fantasy-kit/league.js"), Z = require("../fantasy-kit/season.js");
const data = JSON.parse(readFileSync(new URL("../fantasy-kit/data/nfl.json", import.meta.url), "utf8"));
const WEEK = 7 * 864e5, N = 10, BUDGET = 200, WEEKS = 14;
const PLANS = ["studs", "studs", "cheap", "cheap", "faab", "faab", "balanced", "balanced", "balanced", "balanced"];

// tables: the presets, plus any custom ones as [share of budget, starts, weeks, round]
const CUSTOM = {
  // candidates for the retune
  gentle: [[0.15, 7, 9, 2], [0.08, 9, 11, 5], [0.03, 11, 13, 9]],
  bridge: [[0.13, 5, 7, 2], [0.07, 8, 10, 5], [0.025, 10, 12, 9]],
  climb: [[0.18, 5, 7, 2], [0.1, 7, 9, 4], [0.05, 9, 11, 7], [0.02, 11, 13, 10]],
  wide: [[0.12, 6, 8, 2], [0.06, 9, 11, 5], [0.03, 11, 13, 9]],
  // the Softer starts with clocks long enough to reach the playoffs (a 14-week season and two playoff weeks)
  long: [[0.12, 6, 12, 2], [0.07, 8, 14, 5], [0.025, 10, 16, 9]],
  noclock: [[0.12, 6, 0, 2], [0.07, 8, 0, 5], [0.025, 10, 0, 9]],
  // only $1 players all season, and the cheap tier lasts to the playoffs
  lowall: [[0.12, 6, 8, 2], [0.07, 8, 10, 5], [0.03, 10, 12, 9], [0.01, 12, 15, 12]],
  midlong: [[0.12, 7, 10, 2], [0.07, 10, 13, 5], [0.025, 12, 15, 9]],
  lowlong: [[0.12, 7, 10, 2], [0.06, 10, 13, 5], [0.01, 12, 15, 10]],
  lowlong2: [[0.15, 6, 9, 2], [0.07, 10, 13, 5], [0.01, 13, 16, 10]],
  std2: [[0.15, 5, 8, 2], [0.08, 8, 11, 5], [0.01, 12, 15, 10]],
  steep2: [[0.2, 4, 6, 1], [0.11, 6, 9, 3], [0.05, 9, 12, 6], [0.01, 12, 15, 10]],
  steep3: [[0.18, 4, 7, 1], [0.1, 7, 10, 3], [0.04, 10, 13, 6], [0.01, 12, 15, 10]],
  lowall2: [[0.12, 6, 8, 2], [0.07, 9, 11, 5], [0.03, 11, 13, 9], [0.01, 12, 15, 12]],
};
// a table key can carry settings after a colon: softer:shrink (deals get shorter), softer:flat (prices don't fall),
// softer:stop (playoff clocks stop), any mix, e.g. softer:shrink:stop
const tableFor = (spec) => {
  const [key, ...opts] = spec.split(":");
  const base = F.RENTAL_PRESETS[key] ? F.rentalPreset(key, BUDGET) : { tiers: CUSTOM[key].map(([f, starts, weeks, round]) => ({ at: Math.max(2, Math.round(f * BUDGET)), starts, weeks, round })), scale: true, playoffs: "run" };
  return F.rentalRules(Object.assign({}, base, { shrink: opts.includes("shrink"), scale: !opts.includes("flat"), playoffs: opts.includes("stop") ? "stop" : "run" }));
};

function world() {
  const sport = S.attach(Object.assign({}, S.nfl), data);
  const have = new Set(data.players.flatMap((p) => p.pos));
  const lineup = sport.lineup.filter((s) => sport.slots[s] === "*" || sport.slots[s].some((x) => have.has(x)));
  const players = data.players.map((p) => ({ ...p }));
  V.evaluate(sport, players, { teams: N, lineup, scoring: "half", budget: BUDGET });
  return { sport, lineup, players };
}
const W0 = world();

function season(key, seed) {
  const W = { sport: W0.sport, lineup: W0.lineup, players: W0.players.map((p) => ({ ...p })) };
  const T0 = Date.UTC(2026, 8, 1);
  const D = F.create({ sport: W.sport, type: "auction", teams: N, seed, now: T0, lineup: W.lineup, scoring: "half", botDelay: 0, budget: BUDGET, bidClock: 5, nomClock: 5 });
  const plan = D.teams.map((t, i) => PLANS[(i + seed) % N]);
  D.teams.forEach((t, i) => { if (plan[i] !== "balanced") t.style = plan[i]; });
  D.season = { format: "h2h", weeks: WEEKS, playoffTeams: 4, faab: 100, rental: tableFor(key) };
  F.start(D, T0);
  const ctx = F.context(D, W.players, W.sport);
  let t = T0;
  for (let i = 0; i < 80000 && D.phase === "live"; i++) { t += 3000; F.tick(D, ctx, t); }
  if (D.phase !== "done") throw new Error("draft didn't finish");
  const R = F.rentalRules(D.season.rental), top = R.tiers[0].at;
  const spent = D.teams.map((tm) => BUDGET - tm.budget);
  const tops = D.teams.map((tm) => D.sales.filter((x) => x.team === tm.id && x.price >= top).length);
  const L = Z.begin(D, W.sport, { now: t });
  const lctx = G.context(L, W.players, W.sport);
  Z.catchUp(L, lctx, L.start + (WEEKS + 4) * WEEK);
  const st = G.standings(L), fin = G.finish(L);
  const lv = (i, ws) => ws.reduce((a, w) => a + ((L.lineups[w] || {})[i] || []).reduce((x, id) => x + ((id && lctx.byId[id] && lctx.byId[id].v) || 0), 0), 0) / ws.length;
  const faab = D.teams.map((tm, i) => L.tx.filter((x) => x.type === "waiver" && x.team === i).reduce((a, x) => a + (x.faab || 0), 0));
  const seeds = st.slice(0, 4).map((r) => r.team);
  return D.teams.map((tm, i) => {
    const r = st.find((x) => x.team === i) || {};
    return { plan: plan[i], w: r.w || 0, pf: r.pf || 0, rank: st.findIndex((x) => x.team === i) + 1, po: seeds.includes(i), title: fin.champion === i, spent: spent[i], tops: tops[i], faab: faab[i], early: lv(i, [1, 2, 3]), late: lv(i, [WEEKS - 2, WEEKS - 1, WEEKS]) };
  });
}

const n = +process.argv[2] || 40;
const keys = process.argv.slice(3).length ? process.argv.slice(3) : ["softer", "standard", "steep"];
const f1 = (x) => x.toFixed(1), pct = (x) => `${Math.round(x * 100)}%`;
for (const key of keys) {
  const rows = [];
  const t0 = Date.now();
  for (let s = 1; s <= n; s++) rows.push(...season(key, 1000 + s));
  const by = {};
  for (const r of rows) (by[r.plan] = by[r.plan] || []).push(r);
  const avg = (a, k) => a.reduce((x, r) => x + (typeof r[k] === "boolean" ? +r[k] : r[k]), 0) / a.length;
  const tbl = tableFor(key).tiers.map((x) => `$${x.at}+: ${x.starts} starts in ${x.weeks} wks`).join(" | ");
  console.log(`\n${key} (${n} seasons, ${((Date.now() - t0) / 1000).toFixed(0)}s)  ${tbl}`);
  console.log("plan      wins   pts/wk  rank  playoffs  titles  win% in po  draft $  top deals  waiver $  late/early");
  for (const p of ["studs", "balanced", "cheap", "faab"]) {
    const a = by[p];
    console.log(`${p.padEnd(9)} ${f1(avg(a, "w")).padStart(4)}  ${f1(avg(a, "pf") / WEEKS).padStart(6)}  ${f1(avg(a, "rank")).padStart(4)}  ${pct(avg(a, "po")).padStart(8)}  ${pct(avg(a, "title")).padStart(6)}  ${pct(avg(a, "title") / Math.max(0.01, avg(a, "po"))).padStart(10)}  ${("$" + Math.round(avg(a, "spent"))).padStart(7)}  ${f1(avg(a, "tops")).padStart(9)}  ${("$" + Math.round(avg(a, "faab"))).padStart(8)}  ${pct(avg(a, "late") / Math.max(1, avg(a, "early"))).padStart(10)}`);
  }
}

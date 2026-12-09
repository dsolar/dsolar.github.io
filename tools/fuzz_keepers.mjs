// Keeper mode fuzzer: several seasons in a row of snake climbing rules, auction raises and year limits, and
// contracts, checking each new draft's books.   node tools/fuzz_keepers.mjs [seeds] [seasons]
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const S = require("../fantasy-kit/sports.js"), V = require("../fantasy-kit/value.js"), F = require("../fantasy-kit/draft.js"), G = require("../fantasy-kit/league.js"), Z = require("../fantasy-kit/season.js");
const SEEDS = +(process.argv[2] || 3), SEASONS = +(process.argv[3] || 4), WEEK = 7 * 864e5;
const bad = [];
const W = {};
function world(key) {
  if (W[key]) return W[key];
  const data = JSON.parse(readFileSync(new URL(`../fantasy-kit/data/${key}.json`, import.meta.url), "utf8"));
  const sport = S.attach(Object.assign({}, S[key]), data);
  const have = new Set(data.players.flatMap((p) => p.pos));
  const lineup = sport.lineup.filter((s) => sport.slots[s] === "*" || sport.slots[s].some((x) => have.has(x)));
  const players = data.players.map((p) => ({ ...p }));
  const scoring = Object.keys(sport.scorings)[0];
  V.evaluate(sport, players, { teams: 10, lineup, scoring, budget: 200 });
  return (W[key] = { sport, players, lineup, scoring });
}
function drive(D, ctx, t) {
  F.start(D, t);
  for (let i = 0; i < 60000 && D.phase === "live"; i++) { t += 3000; F.tick(D, ctx, t); }
  return t;
}
const configs = [
  ["nfl", "snake", { keepers: 3, keeperRule: { steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] } }],
  ["nfl", "snake", { keepers: 2, keeperRule: { steps: [1, 3, 5] } }],
  ["nfl", "snake", { keepers: 4, keeperRule: { steps: [0, 2, 4, 6], base: "free" } }],
  ["nba", "snake", { keepers: 3, keeperRule: { steps: [0, 0], cutoff: "01-01" } }],
  ["nfl", "auction", { keepers: 4, keepAuction: { raise: 5 } }],
  ["nba", "auction", { keepers: 3, keepAuction: { pct: 20, years: 2 } }],
  ["nfl", "auction", { contracts: { max: 3 } }],
  ["nfl", "auction", { contracts: { max: 5 }, keepAuction: { raise: 3, pct: 10 } }],
  ["nba", "auction", { contracts: { max: 4 }, keepAuction: { raise: 2 } }],
];
let runs = 0;
for (const [key, type, rules] of configs) for (let seed = 1; seed <= SEEDS; seed++) {
  const tag = `${key}/${type}/${JSON.stringify(rules)}/s${seed}`;
  try {
    const w = world(key), n = 8 + (seed % 3) * 2;
    let t = Date.UTC(2026, 8, 1);
    let D = F.create({ sport: w.sport, type, teams: n, seed, now: t, lineup: w.lineup, scoring: w.scoring, botDelay: 0, budget: 200, contracts: rules.contracts, bidClock: 5, nomClock: 5 });
    D.season = Object.assign({ format: "h2h", weeks: 3, playoffTeams: 2 }, rules);
    if (rules.keeperRule) { D.keeperRule = rules.keeperRule; D.keepersN = rules.keepers; }
    let prev = null;
    for (let yr = 1; yr <= SEASONS; yr++) {
      const ctx = F.context(D, w.players, w.sport);
      // the new draft's keepers, before it runs
      const kept = type === "auction" ? D.sales.filter((x) => x.keeper) : D.board.filter((x) => x && x.keeper);
      if (prev) (globalThis.KEPT = globalThis.KEPT || {})[tag] = ((globalThis.KEPT || {})[tag] || 0) + kept.length;
      const per = {};
      for (const k of kept) per[k.team] = (per[k.team] || 0) + 1;
      if (prev) {
        const lim = prev.L.settings.keepers;
        for (const [tm, c] of Object.entries(per)) if (c > lim) bad.push(`${tag} y${yr}: team ${tm} kept ${c}, limit ${lim}`);
        if (new Set(kept.map((k) => k.pid)).size !== kept.length) bad.push(`${tag} y${yr}: a player kept twice`);
        for (const k of kept) if (!prev.L.rosters[k.team].includes(k.pid)) bad.push(`${tag} y${yr}: ${k.pid} kept by team ${k.team} that didn't have him`);
        if (type === "auction") {
          D.teams.forEach((tm, i) => { if (tm.budget < 0) bad.push(`${tag} y${yr}: team ${i} starts the auction at $${tm.budget}`); });
          D.teams.forEach((tm, i) => { const spots = D.lineup.length + D.bench - (per[i] || 0); if (spots > 0 && tm.budget < spots * D.auction.minBid) bad.push(`${tag} y${yr}: team ${i} has $${tm.budget} for ${spots} open spots`); });
          for (const k of kept) {
            const was = prev.L.draft.sales.find((x) => x.pid === k.pid && x.team === k.team) || prev.L.draft.sales.find((x) => x.pid === k.pid);
            if (rules.contracts) {
              if (!was || !(was.years > 1)) bad.push(`${tag} y${yr}: ${k.pid} carried without years left (${was && was.years})`);
              else if (k.years !== was.years - 1) bad.push(`${tag} y${yr}: ${k.pid} years ${k.years}, was ${was.years}`);
            }
            if (rules.keepAuction && rules.keepAuction.years && k.kept > rules.keepAuction.years) bad.push(`${tag} y${yr}: ${k.pid} kept ${k.kept} years, limit ${rules.keepAuction.years}`);
            if (was && k.price < was.price) bad.push(`${tag} y${yr}: ${k.pid} kept cheaper ($${k.price}) than last year ($${was.price})`);
          }
        } else if (rules.keeperRule) {
          const cap = rules.keeperRule.steps.length;
          for (const [pid, ki] of Object.entries(D.keepInfo || {})) if (ki.years > cap) bad.push(`${tag} y${yr}: ${pid} kept ${ki.years} years, cap ${cap}`);
        }
      }
      t = drive(D, ctx, t);
      if (D.phase !== "done") { bad.push(`${tag} y${yr}: draft stuck (${D.phase})`); break; }
      if (type === "auction") {
        if (rules.contracts && D.sales.some((x) => !(x.years >= 1 && x.years <= rules.contracts.max))) bad.push(`${tag} y${yr}: a sale outside 1-${rules.contracts.max} years`);
        if (!rules.contracts && D.sales.some((x) => x.years != null)) bad.push(`${tag} y${yr}: contract years without contracts`);
      }
      const L = Z.begin(D, w.sport, { now: t });
      const lctx = G.context(L, w.players, w.sport);
      Z.catchUp(L, lctx, L.start + (G.totalWeeks(L) + 1) * WEEK + 1);
      if (!(L.week > G.totalWeeks(L))) { bad.push(`${tag} y${yr}: season unfinished`); break; }
      t = L.start + (G.totalWeeks(L) + 2) * WEEK;
      prev = { L, ctx: lctx };
      if (yr < SEASONS) D = Z.nextDraft(L, lctx, w.sport, null, { now: t, seed: (seed * 7 + yr) / 100 });
    }
    runs++;
  } catch (e) { bad.push(`${tag}: threw ${e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : e}`); }
}
for (const [k, v] of Object.entries(globalThis.KEPT || {})) if (process.env.SHOW) console.log(v, k);
console.log(`kept across later seasons: ${Object.values(globalThis.KEPT || {}).reduce((a, b) => a + b, 0)}`);
console.log(`${runs} leagues x ${SEASONS} seasons, ${bad.length} problems`);
const by = {};
for (const b of bad) { const k = b.replace(/^.*?(y\d+)?: /, "").replace(/\d+/g, "#"); (by[k] = by[k] || []).push(b); }
for (const [k, v] of Object.entries(by)) console.log(`${v.length}x ${k}\n   e.g. ${v[0]}`);

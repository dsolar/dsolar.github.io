// All-sport combined draft fuzzer: many sport mixes, league sizes and seeds; every team must fill each sport's roster
// exactly, no player twice, and split() must hand each sport exactly its own picks.   node tools/fuzz_multi.mjs [seeds]
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const S = require("../fantasy-kit/sports.js"), V = require("../fantasy-kit/value.js"), F = require("../fantasy-kit/draft.js"), M = require("../fantasy-kit/multi.js");
const SEEDS = +(process.argv[2] || 4);
const keys = ["nba", "nfl", "mlb", "nhl", "cbb", "cfb"].filter((k) => S[k] && existsSync(new URL(`../fantasy-kit/data/${k}.json`, import.meta.url)));
const DATA = Object.fromEntries(keys.map((k) => [k, JSON.parse(readFileSync(new URL(`../fantasy-kit/data/${k}.json`, import.meta.url), "utf8"))]));
const bad = [];
let runs = 0;
function part(key, n) {
  const data = DATA[key], sport = S.attach(Object.assign({}, S[key]), data), players = data.players.map((p) => ({ ...p }));
  const have = new Set(players.flatMap((p) => p.pos));
  const lineup = sport.lineup.filter((s) => sport.slots[s] === "*" || sport.slots[s].some((x) => have.has(x)));
  const bench = sport.bench != null ? sport.bench : 5;
  V.evaluate(sport, players, { teams: n, lineup, bench });
  return { key, sport, players, lineup, bench };
}
const mixes = [["nba", "nfl", "mlb"], ["nba", "nhl"], ["nfl", "cfb"], ["nba", "cbb"], keys.slice(), ["mlb", "nhl", "nfl"]].map((m) => m.filter((k) => keys.includes(k))).filter((m) => m.length >= 2);
for (const mix of mixes) for (const n of [4, 8, 10, 12, 14]) for (let seed = 1; seed <= SEEDS; seed++) {
  const tag = `${mix.join("+")}/${n}/s${seed}`;
  try {
    const parts = mix.map((k) => part(k, n));
    const { sport, players } = M.combine(parts);
    const T0 = Date.UTC(2026, 11, 1, 1, 0);
    const D = M.create(parts, { teams: n, seed, now: T0, botDelay: 0 });
    const ctx = F.context(D, players, sport);
    F.start(D, T0);
    let t = T0;
    for (let i = 0; i < 20000 && D.phase !== "done"; i++) { t += 1000; F.tick(D, ctx, t, 2000); }
    if (D.phase !== "done") { bad.push(`${tag}: draft stuck (${D.phase}, pick ${D.picks ? D.picks.length : "?"})`); continue; }
    const want = Object.fromEntries(parts.map((p) => [p.key, p.lineup.length + p.bench]));
    const all = new Set();
    F.rosters(D).forEach((ids, ti) => {
      const c = {};
      for (const id of ids) { if (all.has(id)) bad.push(`${tag}: ${id} drafted twice`); all.add(id); c[M.sportOf(id)] = (c[M.sportOf(id)] || 0) + 1; }
      for (const k of Object.keys(want)) if ((c[k] || 0) !== want[k]) bad.push(`${tag}: team ${ti} has ${c[k] || 0} ${k}, wants ${want[k]}`);
    });
    const sp = M.split(D);
    for (const k of Object.keys(want)) {
      const s = sp[k];
      if (!s) { bad.push(`${tag}: split missing ${k}`); continue; }
      const ids = (s.board || []).map((x) => (x && (x.id || x.pid || x)) || x);
      const flat = JSON.stringify(s);
      if (/"(nba|nfl|mlb|nhl|cbb|cfb):/.test(flat)) bad.push(`${tag}: split ${k} still carries sport prefixes`);
      const count = Array.isArray(s.board) ? s.board.length : Object.keys(s.board || {}).length;
      if (count !== want[k] * n) bad.push(`${tag}: split ${k} has ${count} picks, wants ${want[k] * n}`);
      void ids;
    }
    runs++;
  } catch (e) { bad.push(`${tag}: threw ${e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : e}`); }
}
console.log(`${runs} drafts (${keys.join(", ")}), ${bad.length} problems`);
const by = {};
for (const b of bad) { const k = b.slice(b.indexOf(": ") + 2).replace(/\d+/g, "#"); (by[k] = by[k] || []).push(b); }
for (const [k, v] of Object.entries(by)) console.log(`${v.length}x ${k}\n   e.g. ${v[0]}`);

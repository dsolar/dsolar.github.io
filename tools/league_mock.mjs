// Mock your league (fantasy/league-mock/): Don't Forget to Wipe Yoenis's 2027 draft, with each bot drafting like the
// manager whose team it is. Writes fantasy-kit/data/mock-yoenis.json:
//   teams  the 16 teams in the 2026 order, each with its manager
//   keep   each team's 2027 keeper options, matched to Draft Lab's MLB pool: { pid, n, round, year } (round is what
//          keeping him costs under the league's climbing rule, year which year kept it would be)
//   tend   each manager's draft habits from every Yoenis draft he made, 2013 on (keepers left out: only real picks)
//   lg     the same numbers for the whole league, to compare against
// Sources: yoenis/data.json (managers, every draft pick with keepers flagged, 2027 keeper costs) and
// tools/yahoo_yoenis/drafts/*.json (each pick's position and MLB team). Run: node tools/league_mock.mjs
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const root = new URL("../", import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, root), "utf8"));
const data = read("yoenis/data.json");
const pool = read("fantasy-kit/data/mlb.json");

const norm = (s) => String(s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\(.*?\)/g, "").replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, "").replace(/[^a-z]/g, "");
const byName = new Map();
for (const p of pool.players) { const k = norm(p.n); if (!byName.has(k)) byName.set(k, []); byName.get(k).push(p); }
// Yahoo keeps Ohtani as two players; the mock page splits the feed's one into these two ids
const SPLIT = { "Shohei Ohtani (Batter)": "yx-ohtani-b", "Shohei Ohtani (Pitcher)": "yx-ohtani-p" };
function pidOf(name) {
  if (SPLIT[name]) return SPLIT[name];
  const c = byName.get(norm(name)) || [];
  if (c.length <= 1) return c[0] ? c[0].id : null;
  const fold = (s) => String(s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return (c.find((p) => fold(p.n) === fold(name)) || c[0]).id;
}

// each pick's position and MLB team, from Yahoo's draft files
const PIT = new Set(["SP", "RP", "P"]);
const kind = (pos) => { const ps = String(pos || "").split(",").map((x) => x.trim()); return ps.includes("RP") && !ps.includes("SP") ? "RP" : ps.some((x) => PIT.has(x)) ? "SP" : ps.includes("C") ? "C" : "H"; };
const EARLY = 10;   // "early": a team's first ten rounds

const per = {}, lg = { drafts: 0, early: 0, earlyPit: 0, rp: [], c: [], team: {}, picks: 0 };
for (const s of data.seasons) {
  const file = new URL(`tools/yahoo_yoenis/drafts/${s.year}.json`, root);
  if (!existsSync(file) || !s.draft) continue;
  const info = new Map(read(`tools/yahoo_yoenis/drafts/${s.year}.json`).picks.map((p) => [p[3], { pos: p[4], mlb: p[5] === "AZ" ? "ARI" : p[5] }]));
  const by = {};
  for (const [round, ti, name, kept] of s.draft) {
    if (kept) continue;
    const x = info.get(name); if (!x) continue;
    (by[ti] = by[ti] || []).push({ round, k: kind(x.pos), mlb: x.mlb });
  }
  for (const [ti, picks] of Object.entries(by)) {
    const who = s.o[ti]; if (!who) continue;
    const m = (per[who] = per[who] || { drafts: 0, years: [], early: 0, earlyPit: 0, rp: [], c: [], team: {}, picks: 0 });
    m.drafts++; m.years.push(s.year); lg.drafts++;
    picks.sort((a, b) => a.round - b.round);
    for (const p of picks) {
      m.picks++; lg.picks++;
      m.team[p.mlb] = (m.team[p.mlb] || 0) + 1; lg.team[p.mlb] = (lg.team[p.mlb] || 0) + 1;
      if (p.round <= EARLY) { m.early++; lg.early++; if (p.k === "SP" || p.k === "RP") { m.earlyPit++; lg.earlyPit++; } }
    }
    // the round of a team's first closer (reliever) and first catcher; a draft without one counts as the last round
    const first = (k) => (picks.find((p) => p.k === k) || { round: 25 }).round;
    m.rp.push(first("RP")); lg.rp.push(first("RP"));
    m.c.push(first("C")); lg.c.push(first("C"));
  }
}
const mean = (a) => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
const r1 = (x) => Math.round(x * 10) / 10, r3 = (x) => Math.round(x * 1000) / 1000;
const L = { drafts: lg.drafts, pitEarly: r3(lg.earlyPit / lg.early), rp: r1(mean(lg.rp)), c: r1(mean(lg.c)) };

// the 2027 teams: 2026's, with their managers
const s26 = data.seasons.find((x) => +x.year === 2026);
const abbr = (name) => { const w = name.replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter(Boolean); return (w.length > 1 ? w.slice(0, 3).map((x) => x[0]).join("") : w[0].slice(0, 3)).toUpperCase(); };
const teams = s26.teams.map((name, i) => ({ name, abbr: abbr(name), owner: (data.owners[s26.o[i]] || {}).n || data.managers[name] || name, key: s26.o[i] }));

const tend = {};
for (const t of teams) {
  const m = per[t.key];
  if (!m) continue;
  // a favorite MLB team: the one he drafts most against how often the league drafts it, given enough picks to mean it
  let fav = null;
  for (const [mlb, n] of Object.entries(m.team)) {
    const lift = (n / m.picks) / (lg.team[mlb] / lg.picks);
    if (n >= 8 && lift >= 1.6 && (!fav || lift > fav.lift)) fav = { t: mlb, n, lift: r1(lift) };
  }
  tend[t.key] = { drafts: m.drafts, since: Math.min(...m.years), pitEarly: r3(m.earlyPit / Math.max(1, m.early)), rp: r1(mean(m.rp)), c: r1(mean(m.c)), fav };
}

// 2027 keeper options, priced by the league's rule (data.keepers2027[team][i].next = [round, year kept])
const keep = {}, miss = [];
teams.forEach((t, i) => {
  keep[i] = (data.keepers2027[t.name] || []).filter((e) => e.next).map((e) => {
    const pid = pidOf(e.p);
    if (!pid) miss.push(`${t.name}: ${e.p}`);
    return { pid, n: e.p, round: e.next[0], year: e.next[1] };
  }).filter((e) => e.pid);
});

const out = { league: data.league, made: new Date().toISOString().slice(0, 10), source: "yoenis/data.json (2013-2026 drafts, 2027 keeper costs) and Yahoo's draft files", early: EARLY,
  rules: { teams: 16, lineup: ["C", "1B", "2B", "3B", "SS", "OF", "OF", "OF", "UTIL", "UTIL", "SP", "SP", "SP", "RP", "RP", "RP", "P", "P", "P", "P"], bench: 5, rounds: 25, posMax: { C: 3, SP: 9, RP: 7 }, scoring: "yoenis", keepers: 5 },
  teams: teams.map(({ name, abbr, owner, key }) => ({ name, abbr, owner, key })), lg: L, tend, keep };
writeFileSync(new URL("fantasy-kit/data/mock-yoenis.json", root), JSON.stringify(out));
console.log(`mock-yoenis: ${teams.length} teams, ${Object.values(keep).flat().length} keeper options${miss.length ? `, not in the pool: ${miss.join("; ")}` : ""}`);
console.log("league", L);
for (const t of teams) console.log(t.owner.padEnd(10), JSON.stringify(tend[t.key]));

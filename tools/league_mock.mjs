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

/* ---------- Lige de Rohan: the 2027 auction, fantasy-kit/data/mock-rohan.json ----------
   teams  the 10 teams as the 2026 season ended, with their managers
   keep   each team's 2027 keeper options from its end-of-season roster: { pid, n, prev, kept, how } where prev is his
          2026 price (his draft price, or for a pickup the FAAB bid, at least $1; a traded player keeps his), kept says
          he was kept in 2026 too, so 2027 is a second straight keeper year and the One-Third Compromise applies (the
          page estimates ESPN's 2027 value with Draft Lab's), and late pickups (after the Nov 11 deadline) are left out
   tend   each manager's 2025 and 2026 auctions, keepers left out: share of his dollars by position and on his two
          biggest buys; lg the league's
   Sources: rohan/archive.json (ESPN auction recaps, keepers included), rohan/keepers.json (who kept whom each year),
   rohan/season.json (final 2026 rosters), rohan/moves.json (pickups with bids, trades). */
{
  const nfl = read("fantasy-kit/data/nfl.json"), season = read("rohan/season.json"), archive = read("rohan/archive.json"), keepers = read("rohan/keepers.json"), moves = read("rohan/moves.json");
  const fold = (s) => String(s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[’‘]/g, "'").toLowerCase();
  const byN = new Map(nfl.players.map((p) => [norm(p.n), p]));
  // ESPN's defenses are "Eagles D/ST"; the pool's are the full team name
  const dst = (name) => { const m = /^(.*) D\/ST$/.exec(name); if (!m) return null; const nick = fold(m[1]); return nfl.players.find((p) => p.pos[0] === "DEF" && fold(p.n).endsWith(" " + nick)) || null; };
  const find = (name) => dst(name) || byN.get(norm(name)) || null;
  // positions for the auctions' players the pool has dropped since, from ESPN's rosters
  const posOf = new Map();
  for (const t of season.teams) for (const p of t.roster) posOf.set(norm(p.name), p.pos === "D/ST" ? "DEF" : p.pos);
  const pos = (name) => { const p = find(name); return p ? p.pos[0] : posOf.get(norm(name)) || null; };
  const ownerKey = (owners) => owners.slice().sort().join(" & ");
  const keptIn = (year) => { const y = keepers.years.find((x) => x.year === year); const out = new Map(); for (const t of (y ? y.teams : [])) for (const k of t.keepers) out.set(`${fold(t.team)}|${norm(k.name)}`, k.price); return { y, out }; };

  // habits: the 2025 and 2026 auctions
  const POS = ["QB", "RB", "WR", "TE"];
  const per = {}, lg = { spend: {}, total: 0, top2: 0, n: 0 };
  for (const year of [2025, 2026]) {
    const { y, out } = keptIn(year);
    for (const t of archive.drafts[String(year)]) {
      const row = y && y.teams.find((x) => fold(x.team) === fold(t.team));
      if (!row) continue;
      const who = ownerKey(row.owners);
      const buys = t.players.filter((p) => !out.has(`${fold(t.team)}|${norm(p.name)}`)).map((p) => ({ price: p.price, pos: pos(p.name) })).filter((p) => POS.includes(p.pos));
      const total = buys.reduce((s, p) => s + p.price, 0), top2 = buys.map((p) => p.price).sort((a, b) => b - a).slice(0, 2).reduce((s, x) => s + x, 0);
      const m = (per[who] = per[who] || { spend: {}, total: 0, top2: 0, n: 0 });
      for (const b of buys) { m.spend[b.pos] = (m.spend[b.pos] || 0) + b.price; lg.spend[b.pos] = (lg.spend[b.pos] || 0) + b.price; }
      m.total += total; m.top2 += top2; m.n++; lg.total += total; lg.top2 += top2; lg.n++;
    }
  }
  const shares = (x) => Object.fromEntries(POS.map((k) => [k, r3((x.spend[k] || 0) / Math.max(1, x.total))]));
  const LG = { auctions: lg.n, share: shares(lg), top2: r3(lg.top2 / lg.total) };

  // 2027 keeper options from the final rosters
  const { out: kept26 } = keptIn(2026);
  const price26 = new Map();
  for (const t of archive.drafts["2026"]) for (const p of t.players) price26.set(norm(p.name), p.price);
  const idTeam = new Map(season.teams.map((t) => [t.id, t]));
  const lastAdd = new Map();
  for (const mv of moves.moves) if (mv.add) lastAdd.set(`${mv.team}|${norm(mv.add)}`, mv);
  const traded = new Set(moves.trades.flatMap((x) => x.sides.flatMap(([, names]) => names.map(norm))));
  const DEADLINE = "2026-11-11";
  const teamsR = season.teams.map((t) => ({ id: t.id, name: t.name.replace(/[’]/g, "'"), abbr: t.abbrev, owner: t.owner }));
  const keepR = {}, missR = [];
  season.teams.forEach((t, i) => {
    keepR[i] = [];
    for (const r of t.roster) {
      const p = find(r.name);
      if (!p) { missR.push(r.name); continue; }
      if (p.pos[0] === "K" || p.pos[0] === "DEF") continue;
      const k = norm(r.name), add = lastAdd.get(`${t.id}|${k}`);
      let prev, how;
      // his own pickup after the draft, unless he came by trade (a traded player keeps his price): the bid, at least $1
      if (add && !traded.has(k)) { if (add.date > DEADLINE) continue; prev = Math.max(1, add.bid || 0); how = "pickup"; }
      else if (price26.has(k)) { prev = price26.get(k); how = "draft"; }
      else continue;
      const wasKept = [...kept26.keys()].some((x) => x.endsWith("|" + k));
      keepR[i].push({ pid: p.id, n: p.n, prev, kept: wasKept, how });
    }
  });
  const tendR = {};
  for (const t of teamsR) {
    const key = t.owner.split(/\s*&\s*/).sort().join(" & "), m = per[key];
    t.key = key;
    if (m) tendR[key] = { auctions: m.n, share: shares(m), top2: r3(m.top2 / m.total) };
  }
  // what bots spend by position with no habits at all, on Draft Lab's values under Rohan scoring: each manager's lean
  // starts from this, so the gap between Draft Lab's values and this league's market (it pays far less for
  // quarterbacks and tight ends) doesn't land on the managers. Eight seeded auctions in Draft Lab's own engine.
  const { createRequire } = await import("node:module");
  const req = createRequire(import.meta.url);
  const S = req("../fantasy-kit/sports.js"), V = req("../fantasy-kit/value.js"), F = req("../fantasy-kit/draft.js");
  const scoringR = { type: "points", weights: { pass_yd: 0.04, pass_cmp: 1.7, pass_att: -1, pass_td: 4, pass_int: -2, rush_yd: 0.13, rec_yd: 0.13, rec: 0.5, rush_td: 6, rec_td: 6, fum_lost: -2, pass_2pt: 2, rush_2pt: 2, rec_2pt: 2,
    fgm: 3.5, xpm: 1, xpmiss: -1, def_td: 6, def_sack: 1, def_int: 2, fum_rec: 1, ff: 2, safe: 3 } };
  const sportR = S.withScoring(S.attach(Object.assign({}, S.nfl), nfl), scoringR);
  const poolR = nfl.players.map((p) => Object.assign({}, p));
  let marketR = null; try { marketR = read("fantasy-kit/data/market-nfl.json"); } catch (e) { /* none */ }
  V.evaluate(sportR, poolR, { teams: 10, lineup: sportR.lineup, bench: 6, scoring: "custom", budget: 205, market: marketR });
  const posR = new Map(poolR.map((p) => [p.id, p.pos[0]])), botSpend = {};
  let botTotal = 0;
  for (let run = 0; run < 8; run++) {
    const D = F.create({ sport: sportR, type: "auction", teams: teamsR.map((t) => ({ name: t.name, auto: true })), seed: 9000 + run, now: 0, lineup: sportR.lineup, bench: 6, scoring: "custom", budget: 205, minBid: 1, clock: 0, botDelay: 0, bidClock: 15, nomClock: 30 });
    F.start(D, 0, F.context(D, poolR, sportR));
    for (let now = 0, g = 0; D.phase !== "done" && g < 20000; g++) F.tick(D, F.context(D, poolR, sportR), (now += 5000), 5000);
    for (const sale of D.sales) { const k = posR.get(sale.pid); if (POS.includes(k)) { botSpend[k] = (botSpend[k] || 0) + sale.price; botTotal += sale.price; } }
  }
  LG.bot = Object.fromEntries(POS.map((k) => [k, r3((botSpend[k] || 0) / botTotal)]));

  const outR = { league: "Lige de Rohan", made: new Date().toISOString().slice(0, 10), source: "rohan/archive.json, keepers.json, season.json and moves.json (ESPN)",
    rules: { teams: 10, budget: 205, keepers: 3, minBid: 1, deadline: DEADLINE, scoring: scoringR },
    teams: teamsR, lg: LG, tend: tendR, keep: keepR };
  writeFileSync(new URL("fantasy-kit/data/mock-rohan.json", root), JSON.stringify(outR));
  console.log(`mock-rohan: ${teamsR.length} teams, ${Object.values(keepR).flat().length} keeper options${missR.length ? `, ${missR.length} roster names not in the pool` : ""}`);
  console.log("league", JSON.stringify(LG));
  for (const t of teamsR) console.log(t.owner.padEnd(16), JSON.stringify(tendR[t.key]), keepR[teamsR.indexOf(t)].filter((k) => k.kept).map((k) => k.n).join(", "));
}

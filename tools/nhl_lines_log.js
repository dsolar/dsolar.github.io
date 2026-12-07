#!/usr/bin/env node
/* The NHL Line maker's track record: before each game, the hub's own line as the page sets it (team rating, the
   default goalie, key skaters on the injury report, home ice and back-to-backs), saved to nhl/data/lines_log.json
   with the home team's win chance; after it, the final score. The page grades these against the closing moneyline
   (nhl/data/betting.json while it lasts) and the result. Runs after tools/tonight_pull.py. Usage: node tools/nhl_lines_log.js */
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const L = require(path.join(ROOT, "nhl/lines.js"));
const read = p => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
const opt = p => { try { return read(p); } catch (e) { return null; } };
const H = read("nhl/data/hub.json"), T = opt("nhl/data/tonight.json") || { games: [] }, B = opt("nhl/data/betting.json") || { games: {} };
const LOG = path.join(ROOT, "nhl/data/lines_log.json"), log = opt("nhl/data/lines_log.json") || {};
const byAbbr = {}; H.teams.forEach(t => { byAbbr[t.abbr] = t; });
const byName = {}; H.teams.forEach(t => { byName[t.name.toLowerCase()] = t; });
const teamOf = s => byAbbr[s.ab] || byName[String(s.n || "").toLowerCase()];
const before = d => { const t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); };
const played = (c, d) => T.games.some(g => g.day === d && [teamOf(g.a), teamOf(g.h)].some(t => t && t.abbr === c)) || (H.schedule || []).some(x => x[0] === d && (x[1] === c || x[2] === c));
const r3 = x => Math.round(x * 1000) / 1000;
let pre = 0, done = 0;
for (const g of T.games) {
  const a = teamOf(g.a), h = teamOf(g.h); if (!a || !h) continue;
  if (g.st === "pre") {
    let m = L.team(H, h, L.injOut(T, h.name)) - L.team(H, a, L.injOut(T, a.name)) + (g.neutral ? 0 : H.params.homeEdge);
    if (played(h.abbr, before(g.day))) m -= L.B2B;
    if (played(a.abbr, before(g.day))) m += L.B2B;
    const b = B.games && B.games[g.id], ml = b && b.an && b.an.ml;
    log[g.id] = Object.assign(log[g.id] || {}, { d: g.day, a: a.abbr, h: h.abbr, m: r3(m), ph: r3(L.homeWin(H.params, m)), at: T.updated || new Date().toISOString() });
    if (ml && ml[0] != null && ml[1] != null) log[g.id].ml = [ml[0], ml[1]];   // the latest market moneyline before puck drop
    pre++;
  } else if (g.st === "post" && log[g.id] && log[g.id].hs == null && g.h.s != null && g.a.s != null) {
    log[g.id].hs = g.h.s; log[g.id].as = g.a.s; done++;
  }
}
fs.writeFileSync(LOG, JSON.stringify(log));
console.log("nhl lines log:", pre, "lines set,", done, "finals added,", Object.keys(log).length, "games logged");

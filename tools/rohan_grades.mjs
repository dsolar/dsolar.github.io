// Rohan draft report card: every buy in the 2025 and 2026 auctions against what that price usually buys, in Rohan's
// own scoring, so each manager gets a grade, a best buy and a worst one. Writes rohan/grades.json; the Draft tab of
// rohan/index.html shows it (rohan/app.js). Run: node tools/rohan_grades.mjs (daily in fantasykit-data.yml, after the
// pools, so the current season's points keep up).
//
//   years[y].teams  { team, owner, spent, pts, exp, plus, grade, best, worst, buys: [{ n, pos, price, pts, exp, plus, keeper }] }
//                   pts what the buys scored that season (whoever had them after), over the points over a replacement
//                   starter at the position, exp the "over" that price usually buys, plus = over - exp; keepers count
//                   at their keeper price, marked; unscored buys with no season line in the pool (left out)
//   years[y].steals / busts  the league's five biggest pluses and minuses
//   years[y].fit    { a, b } exp = a + b * price, a straight line through the season's buys (at least 0); repl
//                   the replacement starter's points by position
//   years[y].through  the NFL week the points run through
// Sources: rohan/archive.json (ESPN auction recaps, keepers included), rohan/keepers.json (who kept whom),
// fantasy-kit/data/nfl.json (each player's season stat lines: l this season, l0 last).
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const root = new URL("../", import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, root), "utf8"));
const req = createRequire(import.meta.url);
const S = req("../fantasy-kit/sports.js"), V = req("../fantasy-kit/value.js");

const norm = (s) => String(s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\(.*?\)/g, "").replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, "").replace(/[^a-z]/g, "");
const fold = (s) => String(s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[’‘]/g, "'").toLowerCase();
const r1 = (x) => Math.round(x * 10) / 10;

const nfl = read("fantasy-kit/data/nfl.json"), archive = read("rohan/archive.json"), keepers = read("rohan/keepers.json");
// Rohan's scoring (tools/league_mock.mjs has the same weights)
const scoringR = { type: "points", weights: { pass_yd: 0.04, pass_cmp: 1.7, pass_att: -1, pass_td: 4, pass_int: -2, rush_yd: 0.13, rec_yd: 0.13, rec: 0.5, rush_td: 6, rec_td: 6, fum_lost: -2, pass_2pt: 2, rush_2pt: 2, rec_2pt: 2,
  fgm: 3.5, xpm: 1, xpmiss: -1, def_td: 6, def_sack: 1, def_int: 2, fum_rec: 1, ff: 2, safe: 3 } };
const sport = S.withScoring(S.attach(Object.assign({}, S.nfl), nfl), scoringR);
const pool = nfl.players.map((p) => Object.assign({}, p));
V.evaluate(sport, pool, { teams: 10, lineup: sport.lineup, bench: 6, scoring: "custom", budget: 205 });
// fpts this season, fpts0 last season (value.js fills both from l and l0)
const byN = new Map(pool.map((p) => [norm(p.n), p]));
const dst = (name) => { const m = /^(.*) D\/ST$/.exec(name); if (!m) return null; const nick = fold(m[1]); return pool.find((p) => p.pos[0] === "DEF" && fold(p.n).endsWith(" " + nick)) || null; };
const find = (name) => dst(name) || byN.get(norm(name)) || null;

const GRADES = [[1.5, "A+"], [1, "A"], [0.6, "A-"], [0.3, "B+"], [0, "B"], [-0.3, "B-"], [-0.6, "C+"], [-1, "C"], [-1.5, "C-"], [-Infinity, "D"]];
const gradeOf = (z) => GRADES.find(([at]) => z >= at)[1];

const out = { league: "Lige de Rohan", made: new Date().toISOString().slice(0, 10), source: "rohan/archive.json and keepers.json (ESPN), fantasy-kit/data/nfl.json (season stats in Rohan's scoring)", years: {} };
const missing = [];
for (const year of Object.keys(archive.drafts).sort()) {
  const cur = +year === +nfl.season, prev = +year === +nfl.prev;
  if (!cur && !prev) continue;
  const ky = keepers.years.find((x) => x.year === +year);
  const kept = new Set();
  for (const t of (ky ? ky.teams : [])) for (const k of t.keepers) kept.add(`${fold(t.team)}|${norm(k.name)}`);
  const owner = (team) => { const t = ky && ky.teams.find((x) => fold(x.team) === fold(team)); return t ? t.owners.join(" & ") : ""; };
  // points over a replacement starter at the position that season (the 12th quarterback, 30th back, 36th receiver,
  // 12th tight end, 10th kicker and defense): a cheap backup quarterback's 300 points don't win a week from the bench
  const season = (p) => Math.max(0, (cur ? p.fpts : p.fpts0) || 0);
  const REPL = { QB: 12, RB: 30, WR: 36, TE: 12, K: 10, DEF: 10 }, repl = {};
  for (const [k, at] of Object.entries(REPL)) { const xs = pool.filter((p) => p.pos[0] === k).map(season).sort((x, z) => z - x); repl[k] = xs[at - 1] || 0; }
  const buys = [], unscored = [];
  for (const t of archive.drafts[year]) for (const b of t.players) {
    const p = find(b.name);
    if (!p) { missing.push(`${year} ${b.name}`); unscored.push({ team: t.team, n: b.name, price: b.price }); continue; }
    const pts = season(p);
    buys.push({ team: t.team, n: p.n, pos: p.pos[0], price: b.price, pts: r1(pts), over: r1(Math.max(0, pts - (repl[p.pos[0]] || 0))), keeper: kept.has(`${fold(t.team)}|${norm(b.name)}`) });
  }
  // what a price usually buys: least squares on the season's buys
  const n = buys.length, mx = buys.reduce((s, b) => s + b.price, 0) / n, my = buys.reduce((s, b) => s + b.over, 0) / n;
  const b1 = buys.reduce((s, b) => s + (b.price - mx) * (b.over - my), 0) / buys.reduce((s, b) => s + (b.price - mx) ** 2, 0);
  const a = my - b1 * mx;
  for (const b of buys) { b.exp = r1(Math.max(0, a + b1 * b.price)); b.plus = r1(b.over - b.exp); }
  const teams = archive.drafts[year].map((t) => {
    const mine = buys.filter((b) => b.team === t.team).sort((x, z) => z.price - x.price || z.pts - x.pts);
    const sum = (k) => r1(mine.reduce((s, b) => s + b[k], 0));
    const byPlus = mine.slice().sort((x, z) => z.plus - x.plus);
    return { team: t.team, owner: owner(t.team), spent: mine.reduce((s, b) => s + b.price, 0), pts: sum("pts"), over: sum("over"), exp: sum("exp"), plus: sum("plus"),
      best: byPlus[0] ? byPlus[0].n : "", worst: byPlus.length ? byPlus[byPlus.length - 1].n : "", buys: mine.map(({ team, ...b }) => b),
      unscored: unscored.filter((u) => u.team === t.team).map((u) => `${u.n} ($${u.price})`) };
  });
  const avg = teams.reduce((s, t) => s + t.plus, 0) / teams.length, sd = Math.sqrt(teams.reduce((s, t) => s + (t.plus - avg) ** 2, 0) / teams.length) || 1;
  for (const t of teams) t.grade = gradeOf((t.plus - avg) / sd);
  teams.sort((x, z) => z.plus - x.plus);
  const ranked = buys.slice().sort((x, z) => z.plus - x.plus);
  const pick = (b) => ({ team: b.team, n: b.n, pos: b.pos, price: b.price, pts: b.pts, over: b.over, exp: b.exp, plus: b.plus, keeper: b.keeper });
  out.years[year] = { repl: Object.fromEntries(Object.entries(repl).map(([k, v]) => [k, r1(v)])), through: cur ? nfl.week : 18, final: !cur, fit: { a: r1(a), b: Math.round(b1 * 100) / 100 }, teams, steals: ranked.slice(0, 5).map(pick), busts: ranked.slice(-5).reverse().map(pick) };
}
writeFileSync(new URL("rohan/grades.json", root), JSON.stringify(out) + "\n");
console.log(`Rohan grades: ${Object.keys(out.years).join(", ")}; ${missing.length} buys not in the pool${missing.length ? ": " + missing.slice(0, 8).join(", ") : ""}`);

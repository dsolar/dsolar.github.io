// Protected List (31st-franchise/protect/): the other side of the expansion draft. For each of the 30 NBA teams,
// every player it could expose in the June 2027 expansion draft, each one's value to his own team from 2027-28 on
// (the NBA hub's surplus model, H.teamPV, read as a contender, a team in the middle and a rebuilding team), and what
// the shield costs the team: the three qualifying seconds it values least, valued by the same hub.
//   node tools/protect_build.cjs   ->  31st-franchise/protect/data.json
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..");
const R = p => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
const O = p => { try { return R(p); } catch { return null; } };
const Hub = require(path.join(ROOT, "nba/hub.js"));
const Mo = require(path.join(ROOT, "nba/lib/model.js"));

const inputs = { data: R("celtics/data.json"), stats: O("hardcap/stats.json") || {}, fixes: O("hardcap/contracts.json"), live: O("celtics/live.json"),
  board: O("draft/nba.json") || {}, picks: R("nba/data/picks.json"), teams: O("tools/draft_teams.json"),
  tpes: R("nba/data/tpes.json"), exceptions: R("nba/data/exceptions.json"), dead: R("nba/data/dead.json"), darko: O("nba/data/darko.json"),
  taxhist: O("nba/data/taxhist.json"), ratings: O("nba/data/ratings.json"), lineups: O("nba/data/lineups.json"), frozen: O("nba/data/frozen.json"),
  moves: O("nba/data/moves.json"), trades: O("nba/data/trades.json"), board2028: O("draft/nba2028.json"), ringer: O("nba/data/ringer100.json"),
  valueModel: O("nba/data/value_model.json"), deals: O("nba/data/deals.json") };
const H = Hub.build(inputs, { sims: 600, futureSims: 150 });
const CBA = H.CBA;

// The seconds that qualify for the shield (unconditional, or the better side of a swap), as The 31st Franchise
// lists them (RealGM, Dec. 17, 2026)
const eng = fs.readFileSync(path.join(ROOT, "src/31st-franchise/engine.js"), "utf8");
const SHIELD_SECONDS = vm.runInNewContext("(" + eng.match(/const SHIELD_SECONDS=(\{[\s\S]*?\n\});/)[1] + ")");

const FROM = 1;                                   // 2027-28: the season the expansion teams start
const TIERS = ["contend", "middle", "rebuild"];
const YOUTH = { contend: 0.95, middle: 1.1, rebuild: 1.3 };   // what picks are worth to each kind of team (the hub's deal finder)
const M = v => Math.round(v / 1e5) / 10;          // dollars -> $M, one decimal

function eligible(p) {
  if (p.two) return false;
  if (H.salary(p, FROM) > 0) return true;
  return H.lastYear(p) === FROM - 1 && H.faKind(p) === "RFA";     // his rights (a qualifying offer) can be taken
}

// A second's worth to a team in a tier: production and market views averaged, leaned by the team's appetite for picks
const allSeconds = H.W.picks.filter(pk => pk.r === 2);
function secondValue(team, y, orig, fav) {
  const from = fav ? fav.split("/") : [orig];
  let c = allSeconds.filter(pk => pk.y === y && from.includes(pk.from) && pk.owner === team);
  if (!c.length) c = allSeconds.filter(pk => pk.y === y && from.includes(pk.from));
  const val = pk => (H.pickValue(pk, "prod") + H.pickValue(pk, "market")) / 2;
  if (c.length) return Math.max(...c.map(val));
  const yr = allSeconds.filter(pk => pk.y === y).map(val).sort((a, b) => a - b);
  return yr.length ? yr[yr.length >> 1] : 1.5e6;
}
const nick = c => (H.teams[c] ? H.teams[c].short : c);
function pickLabel(y, orig, fav) {
  return fav ? `${y} 2nd, better of ${fav.split("/").map(nick).join("/")}` : `${y} 2nd (${nick(orig)})`;
}

const teams = H.codes.slice().sort((a, b) => H.teams[a].name.localeCompare(H.teams[b].name)).map(c => {
  const t = H.teams[c], ctx = H.teamCtx(c), pay = H.payroll(c, FROM);
  const roster = Object.values(H.W.P).filter(p => p.t === c && eligible(p));
  const players = roster.map(p => {
    const sal = [1, 2, 3, 4].map(j => H.salary(p, j)), ly = H.lastYear(p), rfa = ly === FROM - 1;
    const v = {}; TIERS.forEach(k => { v[k] = M(H.teamPV(p, c, { from: FROM, tier: k })); });
    const r = H.rating(p, FROM), line = p.line && p.line.gp ? p.line : null;
    return {
      id: p.id, n: p.n, espn: p.espn || null, age: p.age + FROM, pos: (p.ps && p.ps.length ? p.ps : [p.pos]).join("/"),
      s: M(sal[0]), owed: M(sal.reduce((a, x) => a + x, 0)), thru: rfa ? null : CBA.seasonName(ly), rfa: rfa || undefined,
      rook: (p.c && p.c.rk && (p.yos ?? 9) <= 3) ? 1 : undefined, ovr: Math.max(35, Math.min(99, Math.round(70 + 3.6 * r))),
      ppg: line ? +line.pts.toFixed(1) : p.ppg ?? null, rpg: line ? +line.reb.toFixed(1) : p.rpg ?? null, apg: line ? +line.ast.toFixed(1) : p.apg ?? null,
      mpg: line ? +line.min.toFixed(1) : p.mpg ?? null, gp: line ? line.gp : p.gp ?? null, v,
    };
  }).sort((a, b) => b.v[ctx.tier] - a.v[ctx.tier]);
  const qual = SHIELD_SECONDS[c] || [];
  let shield = null;
  if (qual.length >= 3) {
    const picks = qual.map(([y, o, fav]) => ({ y, label: pickLabel(y, o, fav), base: secondValue(c, y, o, fav) })).sort((a, b) => a.base - b.base).slice(0, 3);
    const cost = {}; TIERS.forEach(k => { cost[k] = M(picks.reduce((s, x) => s + x.base * YOUTH[k], 0)); });
    shield = { picks: picks.map(x => ({ label: x.label, v: M(x.base) })), cost };
  }
  return {
    code: c, name: t.name, short: t.short, espn: t.espn, color: t.color, color2: t.color2, w: t.w, l: t.l,
    tier: ctx.tier, po: Math.round(ctx.po * 100), pay: M(pay), tax: M(CBA.tax(FROM)), a1: M(CBA.a1(FROM)), a2: M(CBA.a2(FROM)),
    shield, players,
  };
});

const out = { updated: new Date().toISOString().slice(0, 10), season: "2027-28", protect: 8, teams };
fs.writeFileSync(path.join(ROOT, "31st-franchise/protect/data.json"), JSON.stringify(out));
console.log("teams", teams.length, "players", teams.reduce((s, t) => s + t.players.length, 0));

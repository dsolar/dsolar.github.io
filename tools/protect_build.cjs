// Protected List (31st-franchise/protect/): the other side of the expansion draft. For each of the 30 NBA teams,
// every player it could expose in the June 2027 expansion draft, each one's value to his own team from 2027-28 on
// (the NBA hub's surplus model, H.teamPV, read as a contender, a team in the middle and a rebuilding team), and what
// the shield costs the team: its three best qualifying seconds, valued by the same hub.
// It also writes what the expansion teams want: each player's worth to a new team (w), and the bar a team's best
// exposed player has to clear to be worth one of the expansion team's 14 picks (bar), so the game can play the
// expansion GM's odds instead of assuming it always takes your best player.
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
// Time: a dollar of value years out is worth less than one now, so a 2028 second beats the same slot in 2033. The hub
// reads in real dollars by default (no discount, and the production view grows with the cap), which priced far-off
// seconds at or above near ones. Here every future dollar, a player's later seasons and every pick, is discounted 10% a
// year (about the cap's 7% growth plus the wait), then stated in 2027-28 dollars.
const DISC = 0.10;
H.set("disc", DISC);
const AT27 = 1 + DISC;
const CBA = H.CBA;

// The seconds that qualify for the shield (unconditional, or the better side of a swap), as The 31st Franchise
// lists them (RealGM, Dec. 17, 2026)
const eng = fs.readFileSync(path.join(ROOT, "src/31st-franchise/engine.js"), "utf8");
const SHIELD_SECONDS = vm.runInNewContext("(" + eng.match(/const SHIELD_SECONDS=(\{[\s\S]*?\n\});/)[1] + ")");

const FROM = 1;                                   // 2027-28: the season the expansion teams start
const TIERS = ["contend", "middle", "rebuild"];
const YOUTH = { contend: 0.95, middle: 1.1, rebuild: 1.3 };   // what picks are worth to each kind of team (the hub's deal finder)
const M = v => Math.round(v / 1e5) / 10;          // dollars -> $M, one decimal

// Eligible: anyone with a contract for 2027-28 as written, options and non-guaranteed seasons included (those calls come
// after the expansion draft, so the hub's projection of them doesn't decide who's in), plus restricted free agents.
// Pending unrestricted free agents and two-way players are out.
const raw = (p, j) => (p.c && p.c.sal && p.c.sal[j]) || 0;
const OPT = (p, j) => (p.c && p.c.opt && p.c.opt[j]) || null;
function eligible(p) {
  if (p.two) return false;
  if (raw(p, FROM) > 0 || H.salary(p, FROM) > 0) return true;
  return H.lastYear(p) === FROM - 1 && H.faKind(p) === "RFA";     // his rights (a qualifying offer) can be taken
}

// A second's worth to a team in a tier: production and market views averaged, leaned by the team's appetite for picks
const allSeconds = H.W.picks.filter(pk => pk.r === 2);
function secondValue(team, y, orig, fav) {
  const from = fav ? fav.split("/") : [orig];
  let c = allSeconds.filter(pk => pk.y === y && from.includes(pk.from) && pk.owner === team);
  if (!c.length) c = allSeconds.filter(pk => pk.y === y && from.includes(pk.from));
  const val = pk => AT27 * (H.pickValue(pk, "prod") + H.pickValue(pk, "market")) / 2;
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
    // salaries as the contract is written (an option counts until it's turned down); value from the hub's projection
    const sal = [1, 2, 3, 4].map(j => raw(p, j) || H.salary(p, j)), opt = [1, 2, 3, 4].map(j => OPT(p, j));
    const ly = Math.max(H.lastYear(p), ...[1, 2, 3, 4].filter(j => sal[j - 1] > 0)), rfa = !(sal[0] > 0) && H.lastYear(p) === FROM - 1;
    const line0 = p.line && p.line.gp ? p.line : null;
    // Continuity: a regular in this season's rotation (20+ minutes over 10+ games) is worth a little more to his own
    // team than his surplus says: he knows the system and the guys next to him. Small on purpose, to tip close calls:
    // $1M to a contender, $0.75M in the middle, $0.5M to a rebuilding team.
    const rot = line0 && line0.gp >= 10 && line0.min >= 20, CONT = { contend: 1, middle: 0.75, rebuild: 0.5 };
    // A rookie-scale player's value leans on his draft slot only while there's little NBA evidence: through his first
    // season. After that his play decides (a #1 pick two years in isn't still worth a #1 pick)
    const PV = (team, o) => H.teamPV(p, team, Object.assign({ from: FROM, priorYos: 1 }, o));
    const v = {}; TIERS.forEach(k => { v[k] = M(AT27 * PV(c, { tier: k })) + (rot ? CONT[k] : 0); v[k] = Math.round(v[k] * 10) / 10; });
    // What an expansion team would give for him: the better of keeping him (it builds like a rebuilding team) and
    // flipping him (80% of what the team that values him most would pay, since a flip costs something and isn't sure),
    // less a little for room under its hard cap of about $117M for 14 players past about $10M a season
    // A restricted free agent it takes becomes unrestricted and can't go back to his old team (the 2004 rules): his old
    // team loses his rights, but the expansion team only gets a shot at signing him at market price, so it rarely bothers
    const flip = rfa ? -99 : 0.8 * Math.max(...H.codes.filter(x => x !== c).map(x => M(AT27 * PV(x, {}))));
    let w = Math.round((Math.max(v.rebuild, flip) - 0.15 * Math.max(0, M(sal[0]) - 10) * Math.min(3, sal.filter(x => x > 0).length || 1)) * 10) / 10;
    if (rfa) w = Math.round(Math.min(w, 0.1 * w) * 10) / 10;
    const line = p.line && p.line.gp ? p.line : null;
    return {
      id: p.id, n: p.n, espn: p.espn || null, age: p.age + FROM, pos: (p.ps && p.ps.length ? p.ps : [p.pos]).join("/"),
      s: M(sal[0]), sals: sal.map(M), opt: opt.some(Boolean) ? opt : undefined, owed: M(sal.reduce((a, x) => a + x, 0)), thru: rfa ? null : CBA.seasonName(ly), rfa: rfa || undefined,
      rook: (p.c && p.c.rk && (p.yos ?? 9) <= 3) ? 1 : undefined,
      ppg: line ? +line.pts.toFixed(1) : p.ppg ?? null, rpg: line ? +line.reb.toFixed(1) : p.rpg ?? null, apg: line ? +line.ast.toFixed(1) : p.apg ?? null,
      mpg: line ? +line.min.toFixed(1) : p.mpg ?? null, gp: line ? line.gp : p.gp ?? null, rot: rot ? 1 : undefined, v, w,
    };
  });
  // The face of the franchise: a team's leading scorer at 25 or younger (15+ points a game) is worth more than his
  // surplus says, to his own team (the player it built around, tickets, the timeline) and to an expansion team that
  // needs a face just as badly. A $10M premium on both sides, so a young star on a big deal (Brandon Miller) gets
  // protected even when his contract reads slightly under water.
  const face = players.filter(p => p.age <= 25 && (p.ppg || 0) >= 15).sort((a, b) => b.ppg - a.ppg)[0];
  if (face && players.every(q => (q.ppg || 0) <= face.ppg)) {
    TIERS.forEach(k => { face.v[k] = Math.round((face.v[k] + 10) * 10) / 10; });
    face.w = Math.round((face.w + 10) * 10) / 10; face.fr = 1;
  }
  players.sort((a, b) => b.v[ctx.tier] - a.v[ctx.tier]);   // (the protection pass below reads this order)
  const qual = SHIELD_SECONDS[c] || [];
  let shield = null;
  if (qual.length >= 3) {
    const picks = qual.map(([y, o, fav]) => ({ y, label: pickLabel(y, o, fav), base: secondValue(c, y, o, fav) })).sort((a, b) => b.base - a.base).slice(0, 3);   // priced as the three best it could send
    const cost = {}; TIERS.forEach(k => { cost[k] = M(picks.reduce((s, x) => s + x.base * YOUTH[k], 0)); });
    shield = { picks: picks.map(x => ({ label: x.label, v: M(x.base) })), cost };
  }
  // The books, 2027-28 through 2030-31: salary already committed (contracts, rookie deals, dead money) against the cap,
  // the tax and both aprons, and whether a tax bill that season would come at repeater rates
  const clock = H.repeaterClock(c);
  const seasons = [1, 2, 3, 4].map(j => {
    const o = H.capOutlook(j).find(x => x.code === c), rc = clock.rows.find(r => r.j === j);
    return { y: CBA.seasonName(j), pay: M(o.committed), dead: M(H.dead(c, j)), holds: j === FROM ? M(o.holds) : undefined, n: o.n, cap: M(CBA.cap(j)), tax: M(CBA.tax(j)), a1: M(CBA.a1(j)), a2: M(CBA.a2(j)),
      rep: !!(rc && rc.rep), taxIn4: rc ? rc.n : null };
  });
  const histTax = clock.rows.filter(r => r.j >= -4 && r.j <= 0 && r.paid).length;
  // Draft picks 2027-2033: each season's own first and second (kept, or owed and to whom) and the ones it holds from others
  const pk = (x) => ({ y: x.y, r: x.r, from: x.from, prot: x.prot ? 1 : undefined, label: H.pickName(x) });
  const yrs = [2027, 2028, 2029, 2030, 2031, 2032, 2033];
  const own = yrs.map(y => [1, 2].map(r => {
    const x = H.W.picks.find(q => q.from === c && q.y === y && q.r === r);
    if (!x) return { y, r, st: "none" };
    if (x.owner === c) return { y, r, st: x.prot ? "prot" : "own", label: H.pickName(x) };
    return { y, r, st: "owed", to: x.owner === "OUT" ? null : x.owner, label: H.pickName(x) };
  }));
  const swaps = (H.W.swaps || []).filter(x => x.holder === c && x.y >= 2027 && x.y <= 2033).map(x => ({ y: x.y, r: x.r, with: x.from }));
  const extra = H.W.picks.filter(q => q.owner === c && q.from !== c && q.y >= 2027 && q.y <= 2033).sort((a, b) => a.y - b.y || a.r - b.r).map(pk);
  // Players on the team who aren't in the expansion draft: pending unrestricted free agents (with the cap hold their
  // Bird rights carry into the summer) and two-way players
  const holdList = H.capOutlook(FROM).find(x => x.code === c).holdList;
  const off = Object.values(H.W.P).filter(p => p.t === c && !eligible(p)).map(p => {
    const h = holdList.find(x => x.id === p.id), line = p.line && p.line.gp ? p.line : null;
    return { n: p.n, pos: (p.ps && p.ps.length ? p.ps : [p.pos]).join("/"), age: p.age + FROM, why: p.two ? "Two-way" : "Unrestricted FA",
      s0: M(H.salary(p, 0) || raw(p, 0)), hold: h ? M(h.amt) : null, rights: h ? h.kind : null,
      ppg: line ? +line.pts.toFixed(1) : null, mpg: line ? +line.min.toFixed(1) : null, gp: line ? line.gp : null };
  }).sort((a, b) => (b.ppg || 0) - (a.ppg || 0));
  return {
    code: c, name: t.name, short: t.short, off, espn: t.espn, color: t.color, color2: t.color2, w: t.w, l: t.l,
    tier: ctx.tier, po: Math.round(ctx.po * 100), pay: seasons[0].pay, tax: seasons[0].tax, a1: seasons[0].a1, a2: seasons[0].a2, cap: seasons[0].cap,
    seasons, histTax, picks: { own, extra, swaps }, shield, players,
  };
});

// The bar: with every team protecting its best eight by its own read, the best exposed player each team offers,
// league-wide. One expansion team makes 14 picks, so it takes from about the 14 teams with the most to offer; two make
// 28, still one player at most from any team, so the bar is the 28th-best team's offer.
const offers = teams.map(t => {
  const k = Math.max(0, Math.min(8, t.players.length - 1)), prot = new Set(t.players.slice(0, k).map(p => p.id));
  return t.players.filter(p => !prot.has(p.id)).map(p => p.w).sort((a, b) => b - a);
});
const nth = (a, n) => a.sort((x, y) => y - x)[Math.min(a.length - 1, n - 1)];
const bar = { 1: nth(offers.map(o => o[0] ?? -99), 14), 2: nth(offers.map(o => o[0] ?? -99), 28) };

const out = { updated: new Date().toISOString().slice(0, 10), season: "2027-28", protect: 8, bar, spread: 3, temp: 3, teams };
fs.writeFileSync(path.join(ROOT, "31st-franchise/protect/data.json"), JSON.stringify(out));
console.log("bar", bar, "teams", teams.length, "players", teams.reduce((s, t) => s + t.players.length, 0));

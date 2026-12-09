// Keeper mode: auction raises and year limits, contracts picked at signing, and the climbing snake rule run season
// after season.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

const require = createRequire(import.meta.url);
const S = require('../fantasy-kit/sports.js');
const V = require('../fantasy-kit/value.js');
const F = require('../fantasy-kit/draft.js');
const G = require('../fantasy-kit/league.js');
const Z = require('../fantasy-kit/season.js');
const WEEK = 7 * 864e5;

function world(key = 'nfl') {
  const data = JSON.parse(readFileSync(new URL(`../fantasy-kit/data/${key}.json`, import.meta.url), 'utf8'));
  const sport = S.attach(Object.assign({}, S[key]), data);
  const have = new Set(data.players.flatMap((p) => p.pos));
  const lineup = sport.lineup.filter((s) => sport.slots[s] === '*' || sport.slots[s].some((x) => have.has(x)));
  const players = data.players.map((p) => ({ ...p }));
  const scoring = Object.keys(sport.scorings)[0];
  V.evaluate(sport, players, { teams: 6, lineup, scoring, budget: 200 });
  return { sport, players, lineup, scoring };
}
function drive(D, ctx, t) {
  F.start(D, t);
  for (let i = 0; i < 40000 && D.phase === 'live'; i++) { t += 3000; F.tick(D, ctx, t); }
  return t;
}
function play(W, D, now) {
  const L = Z.begin(D, W.sport, { now });
  const ctx = G.context(L, W.players, W.sport);
  Z.catchUp(L, ctx, L.start + (G.totalWeeks(L) + 1) * WEEK + 1);
  assert.ok(L.week > G.totalWeeks(L), 'the season played out');
  return { L, ctx, end: L.start + (G.totalWeeks(L) + 2) * WEEK };
}
// a league's first season: draft and play
function first(type, season, opts = {}) {
  const W = world(opts.sport);
  const T0 = Date.UTC(2026, 8, 1);
  const D = F.create({ sport: W.sport, type, teams: 6, seed: opts.seed || 11, now: T0, lineup: W.lineup, scoring: W.scoring, botDelay: 0, budget: 200, contracts: season.contracts, bidClock: 5, nomClock: 5 });
  D.teams.forEach((t, i) => (t.color = i));
  if (opts.human) D.teams[0].owner = 'Ann';
  D.season = season;
  if (season.keeperRule) D.keeperRule = season.keeperRule;
  const ctx = F.context(D, W.players, W.sport);
  if (opts.human) {
    // Ann never bids: the bots fill the room, and then she's sold a few players at $1 so she has contracts to set
    D.teams[0].auto = true;
  }
  const now = drive(D, ctx, T0);
  assert.equal(D.phase, 'done');
  return Object.assign({ W, D }, play(W, D, now));
}
// the next season: draft (keepers already in it) and play
function next(S0) {
  const D = Z.nextDraft(S0.L, S0.ctx, S0.W.sport, null, { now: S0.end, seed: 0.3 });
  const ctx = F.context(D, S0.W.players, S0.W.sport);
  const now = drive(D, ctx, S0.end);
  assert.equal(D.phase, 'done');
  return Object.assign({ W: S0.W, D }, play(S0.W, D, now));
}
const saleOf = (D, pid) => D.sales.find((x) => x.pid === pid);

test('an auction keeper costs his price plus the yearly raise, and the raise compounds year to year', () => {
  const s1 = first('auction', { format: 'h2h', weeks: 3, playoffTeams: 2, keepers: 3, keepAuction: { raise: 4 } });
  assert.deepEqual(s1.L.settings.keepAuction, { raise: 4, pct: 0, years: 0 });
  const sale = s1.D.sales.find((x) => x.price >= 10 && s1.L.rosters[x.team].includes(x.pid));
  const c = Z.keeperCost(s1.L, sale.pid);
  assert.equal(c.price, sale.price + 4);
  assert.equal(c.kept, 1);
  const s2 = next(s1);
  const kept = s2.D.sales.filter((x) => x.keeper);
  assert.ok(kept.length > 0, 'bots kept somebody');
  for (const k of kept) {
    const before = saleOf(s1.D, k.pid);
    assert.equal(k.price, (before ? before.price : 5) + 4, 'kept at last year plus $4');
    assert.equal(k.kept, 1);
  }
  // a second year adds another $4 on top
  const k = kept.find((x) => s2.L.rosters[x.team].includes(x.pid));
  if (k) assert.equal(Z.keeperCost(s2.L, k.pid).price, k.price + 4);
});

test('a percent raise rounds up, and the old "+$5" cost is a $5 raise', () => {
  const s1 = first('auction', { format: 'h2h', weeks: 2, playoffTeams: 2, keepers: 2, keepAuction: { pct: 10 } });
  const sale = s1.D.sales.find((x) => x.price === 21 || x.price >= 11);
  assert.equal(Z.keeperCost(s1.L, sale.pid).price, Math.ceil(sale.price * 1.1 - 1e-9));
  const old = first('auction', { format: 'h2h', weeks: 2, playoffTeams: 2, keepers: 2, keeperCost: 'price5' });
  const s = old.D.sales[0];
  assert.equal(Z.keeperCost(old.L, s.pid).price, s.price + 5);
});

test('a limit on years kept sends a player back to the auction', () => {
  let s = first('auction', { format: 'h2h', weeks: 2, playoffTeams: 2, keepers: 3, keepAuction: { raise: 1, years: 2 } });
  s = next(s); s = next(s);
  const twice = s.D.sales.filter((x) => x.keeper && x.kept === 2);
  assert.ok(twice.length > 0, 'some players are in their second kept year');
  for (const k of twice) {
    if (!s.L.rosters[k.team].includes(k.pid)) continue;
    const c = Z.keeperCost(s.L, k.pid);
    assert.equal(c.no, 'done');
    assert.equal(c.price, null);
  }
  const s3 = next(s);
  for (const k of s3.D.sales.filter((x) => x.keeper)) assert.ok(k.kept <= 2, 'nobody is kept a third year');
});

test('contracts: every winner signs for 1 to max years, bots by value, and a deal runs out', () => {
  const s1 = first('auction', { format: 'h2h', weeks: 2, playoffTeams: 2, contracts: { max: 3 } });
  assert.deepEqual(s1.D.auction.contracts, { max: 3 });
  assert.deepEqual(s1.L.settings.contracts, { max: 3 });
  assert.equal(s1.L.settings.keepers, s1.D.lineup.length + s1.D.bench, 'everyone under contract can stay');
  assert.ok(s1.D.sales.every((x) => x.years >= 1 && x.years <= 3));
  assert.ok(s1.D.sales.some((x) => x.years === 3) && s1.D.sales.some((x) => x.years === 1), 'bots mix long and short deals');
  // a 1-year deal is up; a longer one stays at the raised price with a year off
  const one = s1.D.sales.find((x) => x.years === 1 && s1.L.rosters[x.team].includes(x.pid));
  assert.equal(Z.keeperCost(s1.L, one.pid).no, 'expired');
  const three = s1.D.sales.find((x) => x.years === 3 && s1.L.rosters[x.team].includes(x.pid));
  assert.deepEqual([Z.keeperCost(s1.L, three.pid).price, Z.keeperCost(s1.L, three.pid).years], [three.price, 2]);
  const s2 = next(s1);
  const carried = s2.D.sales.filter((x) => x.keeper);
  assert.ok(carried.length > 0);
  for (const k of carried) {
    const was = saleOf(s1.D, k.pid);
    assert.ok(was && was.years >= 2, 'only players with years left carried over');
    assert.equal(k.years, was.years - 1);
  }
  assert.ok(!carried.some((k) => k.pid === one.pid), 'the 1-year deal went back in the pool');
  // the 3-year deal: kept again into year 3, then gone
  const s3 = next(s2);
  const k3 = saleOf(s3.D, three.pid);
  if (k3 && k3.keeper) {
    assert.equal(k3.years, 1);
    const s4 = next(s3);
    const k4 = saleOf(s4.D, three.pid);
    assert.ok(!k4 || !k4.keeper || k4.team !== k3.team, 'his deal ran out after three seasons');
  }
});

test('contracts: a manager sets his own years until the draft ends; a contract raise applies each year', () => {
  const W = world();
  const T0 = Date.UTC(2026, 8, 1);
  const D = F.create({ sport: W.sport, type: 'auction', teams: 6, seed: 5, now: T0, lineup: W.lineup, scoring: W.scoring, botDelay: 0, budget: 200, contracts: { max: 4 }, bidClock: 5, nomClock: 5 });
  D.teams[0].owner = 'Ann';
  D.season = { format: 'h2h', weeks: 2, playoffTeams: 2, contracts: { max: 4 }, keepAuction: { raise: 2 } };
  const ctx = F.context(D, W.players, W.sport);
  F.start(D, T0);
  const pid = W.players.find((p) => p.$ > 20).id;
  assert.equal(F.record(D, ctx, 0, pid, 1, T0 + 1000).ok, true);
  const sale = saleOf(D, pid);
  assert.equal(sale.years, 1); assert.equal(sale.ask, true, 'the room asks how long');
  assert.equal(F.setYears(D, 0, pid, 5).ok, false, 'no longer than the max');
  assert.equal(F.setYears(D, 1, pid, 2).ok, false, "not another team's player");
  assert.equal(F.setYears(D, 0, pid, 4).ok, true);
  assert.equal(sale.years, 4); assert.equal(sale.ask, undefined);
  D.teams[0].auto = true;
  let t = T0 + 2000;
  for (let i = 0; i < 40000 && D.phase === 'live'; i++) { t += 3000; F.tick(D, ctx, t); }
  assert.equal(D.phase, 'done');
  assert.match(F.setYears(D, 0, pid, 2).why, /lock/);
  const s1 = play(W, D, t);
  const c = Z.keeperCost(s1.L, pid);
  assert.deepEqual([c.price, c.years], [1 + 2, 3]);
});

test('a climbing snake rule: rounds earlier each year kept, a cap on years, and "a last-round pick" climbs from the end', () => {
  const rule = { steps: [1, 3, 5], cutoff: null };
  let s = first('snake', { format: 'h2h', weeks: 2, playoffTeams: 2, keepers: 2, keeperRule: rule });
  const pk = s.D.board.find((x) => x && s.L.rosters[x.team].includes(x.pid) && F.slotInfo(s.D, x.n - 1).round >= 8);
  const r0 = F.slotInfo(s.D, pk.n - 1).round;
  assert.equal(Z.keeperCost(s.L, pk.pid).round, r0 - 1, 'first year kept: a round earlier');
  s = next(s);
  const k = s.D.board.find((x) => x && x.keeper && s.L.rosters[x.team].includes(x.pid));
  assert.ok(k, 'a keeper carried over');
  const info = Z.keepInfoOf(s.L, k.pid);
  assert.equal(info.years, 1);
  assert.equal(Z.keeperCost(s.L, k.pid).round, Math.max(1, info.base - 3), 'second year: three rounds earlier than his first');
  // last-round base: everyone kept costs the final round first, then climbs
  const s1 = first('snake', { format: 'h2h', weeks: 2, playoffTeams: 2, keepers: 2, keeperRule: { steps: [0, 2], base: 'free' } });
  const any = s1.L.rosters[1][0];
  assert.equal(Z.keeperCost(s1.L, any).round, s1.D.rounds);
});

test('old keeper leagues work as before', () => {
  const s1 = first('snake', { format: 'h2h', weeks: 2, playoffTeams: 2, keepers: 2 });
  assert.equal(s1.L.settings.keepAuction, undefined);
  assert.equal(s1.L.settings.contracts, undefined);
  const s2 = next(s1);
  assert.ok(s2.D.board.some((x) => x && x.keeper));
  const a1 = first('auction', { format: 'h2h', weeks: 2, playoffTeams: 2, keepers: 2 });
  const sale = a1.D.sales.find((x) => a1.L.rosters[x.team].includes(x.pid));
  assert.equal(Z.keeperCost(a1.L, sale.pid).price, sale.price);
  assert.ok(a1.D.sales.every((x) => x.years == null), 'no contract years without contracts');
});

test('auction keepers have to fit next year\'s budget, with $1 left for every open spot', () => {
  const s1 = first('auction', { format: 'h2h', weeks: 2, playoffTeams: 2, keepers: 12, keepAuction: { pct: 50 } });
  const t = s1.D.sales.reduce((b, x) => (s1.L.rosters[x.team].length > 5 ? x.team : b), 0);
  const all = s1.L.rosters[t].filter((pid) => !Z.keeperCost(s1.L, pid).no).slice(0, 12);
  const cost = all.reduce((sum, pid) => sum + Z.keeperCost(s1.L, pid).price, 0);
  assert.ok(cost > 200, `his roster at a 50% raise costs $${cost}`);
  const plan = Z.keeperPlan(s1.L, t, all);
  assert.equal(plan.ok, false);
  assert.match(plan.why, /leaves too little/);
  for (let i = 0; i < 6; i++) assert.equal(Z.keeperPlan(s1.L, i, Z.autoKeepers(s1.L, s1.ctx, i)).ok, true, 'the automatic picks always fit');
  // a manager's over-budget picks are trimmed to what fits when the draft is made
  s1.L.next = { picks: { [t]: all } };
  const D = Z.nextDraft(s1.L, s1.ctx, s1.W.sport, null, { now: s1.end, seed: 0.4 });
  assert.ok(D.teams[t].budget >= (D.lineup.length + D.bench - D.sales.filter((x) => x.team === t).length) * D.auction.minBid);
});

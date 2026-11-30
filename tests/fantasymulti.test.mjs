// The combined all-sport draft (fantasy-kit/multi.js, draft.js fitsRoster): one pool, every sport's roster filled
// exactly, one snake order; then each sport's league gets its picks, and an out-of-season sport holds them until its
// real season (season.js begin, D.holdUntil).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

const require = createRequire(import.meta.url);
const S = require('../fantasy-kit/sports.js'), V = require('../fantasy-kit/value.js'), F = require('../fantasy-kit/draft.js'), Z = require('../fantasy-kit/season.js'), M = require('../fantasy-kit/multi.js');
const CFG = {
  nba: { lineup: ['PG', 'SG', 'G', 'SF', 'PF', 'F', 'C', 'UTIL', 'UTIL', 'UTIL'], bench: 3, scoring: 'cats9' },
  nfl: { lineup: ['QB', 'RB', 'RB', 'WR', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DEF'], bench: 6, scoring: 'half' },
  mlb: { lineup: ['C', '1B', '2B', '3B', 'SS', 'OF', 'OF', 'OF', 'UTIL', 'UTIL', 'SP', 'SP', 'RP', 'RP', 'P', 'P', 'P', 'P'], bench: 5, scoring: 'roto5' },
};
const parts = Object.entries(CFG).map(([key, c]) => {
  const data = JSON.parse(readFileSync(new URL(`../fantasy-kit/data/${key}.json`, import.meta.url), 'utf8'));
  const sport = S.attach(Object.assign({}, S[key]), data), players = data.players.map((p) => ({ ...p }));
  V.evaluate(sport, players, { teams: 8, lineup: c.lineup, bench: c.bench, scoring: c.scoring });
  return { key, sport, players, lineup: c.lineup, bench: c.bench, scoring: c.scoring };
});
const T0 = Date.UTC(2026, 11, 1, 1, 0);
function drafted() {
  const { sport, players } = M.combine(parts);
  const D = M.create(parts, { teams: 8, seed: 9, now: T0, botDelay: 0 });
  const ctx = F.context(D, players, sport);
  F.start(D, T0);
  return { D, ctx, sport, players };
}

test('one pool: ids and positions carry their sport, and a sport\'s anyone spot takes only that sport', () => {
  const { sport, players } = M.combine(parts);
  assert.ok(players.some((p) => p.id.startsWith('nba:')) && players.some((p) => p.id.startsWith('nfl:')) && players.some((p) => p.id.startsWith('mlb:')));
  assert.ok(players.every((p) => p.pos.every((x) => x.split(':')[0] === p.sp)));
  assert.deepEqual(sport.slots['nba:UTIL'], ['nba:PG', 'nba:SG', 'nba:SF', 'nba:PF', 'nba:C']);
  assert.ok(sport.slots['nfl:FLEX'].every((x) => x.startsWith('nfl:')));
  assert.deepEqual(Object.keys(sport.groups), ['nba', 'nfl', 'mlb'], 'a filter tab for each sport');
  assert.equal(players[0].rank, 1);
});

test('bots fill every sport\'s roster exactly, in one snake order the whole way', () => {
  const { D, ctx } = drafted();
  assert.equal(D.rounds, 13 + 16 + 23);
  let t = T0; for (let i = 0; i < 3000 && D.phase !== 'done'; i++) { t += 1000; F.tick(D, ctx, t, 2000); }
  assert.equal(D.phase, 'done');
  for (const ids of F.rosters(D)) {
    const n = {}; ids.forEach((id) => (n[M.sportOf(id)] = (n[M.sportOf(id)] || 0) + 1));
    assert.deepEqual(n, { nba: 13, nfl: 16, mlb: 23 });
  }
  // a snake: round 2 runs backwards
  assert.deepEqual(D.order.slice(8, 16), D.order.slice(0, 8).reverse());
  // every sport's picks, in the order they were made
  const sp = M.split(D);
  assert.equal(sp.nba.board.length, 13 * 8); assert.equal(sp.nfl.board.length, 16 * 8); assert.equal(sp.mlb.board.length, 23 * 8);
  assert.deepEqual(sp.nba.board.map((b) => b.n), sp.nba.board.map((b, i) => i + 1));
  assert.ok(sp.nba.board.every((b) => !b.pid.includes(':')), 'back to each sport\'s own ids');
  assert.deepEqual(sp.nba.order, sp.nba.board.map((b) => b.team));
});

test('a full sport\'s roster turns down one more from it', () => {
  const { D, ctx } = drafted();
  const team = D.order[0];
  // give that team a whole basketball roster, then ask for one more basketball player
  const nba = ctx.available.filter((p) => p.sp === 'nba');
  let k = 0;
  for (const p of nba) { if (k >= 13) break; const at = D.board.findIndex((x) => !x); D.board[at] = { n: at + 1, team, pid: p.id, at: T0 }; ctx.own[p.id] = team; k++; }
  Object.assign(ctx, F.context(D, ctx.players, ctx.sport));
  const extra = ctx.available.find((p) => p.sp === 'nba');
  const r = F.canAdd(D, ctx, team, extra);
  assert.equal(r.ok, false); assert.match(r.why, /NBA roster is full/);
  assert.equal(F.canAdd(D, ctx, team, ctx.available.find((p) => p.sp === 'nfl')).ok, true, 'a football player still fits');
});

test('hand-off: a sport in season gets its picks done; one out of season holds them until its real season', () => {
  const { D, ctx } = drafted();
  let t = T0; for (let i = 0; i < 3000 && D.phase !== 'done'; i++) { t += 1000; F.tick(D, ctx, t, 2000); }
  const own = (key) => { const p = parts.find((x) => x.key === key); const d = F.create({ sport: p.sport, teams: 8, seed: 1, now: T0, lineup: p.lineup, bench: p.bench, scoring: p.scoring }); d.season = { format: 'h2h', weeks: 14, deadline: 11, playoffTeams: 4 }; d.viaClub = true; return d; };
  const nba = M.handOff(D, own('nba'), 'nba', t), mlb = M.handOff(D, own('mlb'), 'mlb', t);
  assert.equal(nba.phase, 'done'); assert.ok(!nba.viaClub); assert.ok(!nba.holdUntil, 'basketball is in season in December');
  assert.equal(nba.board.filter(Boolean).length, nba.order.length);
  assert.ok(mlb.holdUntil > t, 'baseball waits for its season');
  assert.ok(mlb.season.weeks > 14 && mlb.season.waitFor === '2027');
  assert.equal(M.handOff(D, mlb, 'mlb', t), null, 'once handed, it is left alone');
  // the season that follows: basketball next week, baseball the week after its hold, inside the real season
  const sp = (k) => parts.find((x) => x.key === k).sport;
  const Lb = Z.begin(nba, sp('nba'), { now: t, real: false }), Lm = Z.begin(mlb, sp('mlb'), { now: t, real: { season: '2026', weeks: { a: { start: '2026-09-21', end: '2026-09-27', lines: {} } } } });
  assert.ok(Lb.start - t < 8 * 864e5);
  assert.ok(Lm.start > mlb.holdUntil && S.seasonOn('mlb', new Date(Lm.start)));
  assert.equal(Lm.settings.real, true, 'scored on real games');
  assert.equal(Lm.rosters[nba.order[0]].length, 23, 'every team has its whole baseball roster');
});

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

function league(season = {}, teams = 8, key = 'nfl', scoring = 'half') {
  const data = JSON.parse(readFileSync(new URL(`../fantasy-kit/data/${key}.json`, import.meta.url), 'utf8'));
  const sport = S.attach(Object.assign({}, S[key]), data);
  const players = data.players.map((p) => ({ ...p }));
  V.evaluate(sport, players, { teams, scoring });
  const T0 = Date.UTC(2026, 9, 1);
  const D = F.create({ sport, teams, seed: 4, now: T0, scoring, botDelay: 0 });
  D.season = Object.assign({ format: 'h2h', weeks: 8, playoffTeams: 4 }, season);
  F.start(D, T0);
  let t = T0; const c = F.context(D, players, sport);
  for (let i = 0; i < 9000 && D.phase === 'live'; i++) { t += 3000; F.tick(D, c, t); }
  const L = Z.begin(D, sport, { now: t });
  return { L, ctx: G.context(L, players, sport) };
}

test('playoff odds: shares add up to the playoff spots, and the marks are certain', () => {
  const { L, ctx } = league();
  const pre = G.playoffOdds(L, ctx, { sims: 400 });
  assert.ok(pre, 'odds before week 1');
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum(pre.odds) - 4) < 1e-9, 'four spots');
  assert.ok(Math.abs(sum(pre.top) - 1) < 1e-9, 'one first place');
  assert.equal(Object.keys(pre.clinched).length + Object.keys(pre.out).length, 0, 'nobody is certain yet');
  Z.catchUp(L, ctx, L.start + 6 * WEEK + 1);
  const mid = G.playoffOdds(L, ctx, { sims: 400 });
  assert.equal(mid.weeksLeft, 2);
  const st = G.standings(L);
  // the leader is likelier in than the last-place team
  assert.ok(mid.odds[st[0].team] >= mid.odds[st[st.length - 1].team]);
  // a mark never contradicts the record: a clinched team can't be passed, an out team can't catch up
  for (const t of Object.keys(mid.clinched)) assert.equal(mid.odds[t], 1);
  for (const t of Object.keys(mid.out)) assert.equal(mid.odds[t], 0);
  assert.ok(Math.abs(sum(mid.odds) - 4) < 1e-6);
  // same league, same answer: the page doesn't flicker
  assert.deepEqual(G.playoffOdds(L, ctx, { sims: 400 }).odds, mid.odds);
  Z.catchUp(L, ctx, L.start + 8 * WEEK + 1);
  assert.equal(G.playoffOdds(L, ctx), null, 'none once the regular season is over');
});

test('playoff odds: Clinched and Out hold in every way the last week can go', () => {
  let marks = 0;
  // 40 seasons, not 6: which ones end with a team already in or out depends on the player pool, and after the pool's
  // Nov 28, 2026 update none of the first six did (so "some team was marked" failed with nothing wrong in the odds)
  for (const seed of Array.from({ length: 40 }, (_, k) => k + 1)) {
    const { L, ctx } = league({ weeks: 3, playoffTeams: 2 }, 4);
    L.seed = seed;
    Z.catchUp(L, ctx, L.start + 2 * WEEK + 1);
    const o = G.playoffOdds(L, ctx, { sims: 100 }), games = L.schedule[2];
    marks += Object.keys(o.clinched).length + Object.keys(o.out).length;
    // every result of week 3, with the team in question losing any tie on points
    for (let m = 0; m < 1 << games.length; m++) {
      for (const [mark, want] of [['clinched', true], ['out', false]]) for (const t of Object.keys(o[mark]).map(Number)) {
        const res = Object.assign({}, L.results, { 3: games.map(([a, b], k) => { const aw = (m >> k) & 1; const sa = aw ? 100 : 50, sb = aw ? 50 : 100;
          return { a, b, sa, sb, w: aw ? 'a' : 'b' }; }) });
        const st = G.standings(Object.assign({}, L, { results: res }), 3), me = st.find((r) => r.team === t);
        const ahead = st.filter((r) => r.team !== t && (want ? r.pct >= me.pct : r.pct > me.pct)).length;
        if (want) assert.ok(ahead < 2, `seed ${seed}: team ${t} marked clinched but could miss`);
        else assert.ok(ahead >= 2, `seed ${seed}: team ${t} marked out but could get in`);
      }
    }
  }
  assert.ok(marks > 0, 'some team was marked');
});

test('playoff odds: category leagues and guillotines', () => {
  const { L, ctx } = league({ weeks: 6 }, 8, 'nba', 'cats9');
  const o = G.playoffOdds(L, ctx, { sims: 200 });
  assert.ok(o && Math.abs(Object.values(o.odds).reduce((a, b) => a + b, 0) - 4) < 1e-9);
  const g = league({ format: 'guillotine' }, 8);
  assert.equal(G.playoffOdds(g.L, g.ctx), null);
});

test('playoff picture: a win never hurts, the odds sit between the win and loss odds, byes when the field needs them', () => {
  const { L, ctx } = league({ playoffTeams: 6 }, 10);
  Z.catchUp(L, ctx, L.start + 5 * WEEK + 1);
  const P = G.playoffPicture(L, ctx, { sims: 1500 });
  assert.ok(P); assert.equal(P.nBye, 2, 'six teams in an eight-team bracket: two byes');
  assert.equal(P.games.length, 5);
  for (const t of L.teams.map((x) => x.id)) {
    const x = P.team[t];
    assert.ok(x.ifWin >= x.ifLose - 1e-9, `team ${t}: a win can't hurt`);
    if (!P.clinched[t] && !P.out[t]) assert.ok(x.odds <= x.ifWin + 0.03 && x.odds >= x.ifLose - 0.03, `team ${t}: odds between`);
    assert.ok(x.bye <= x.odds + 1e-9, 'a bye means a spot');
    for (const r of x.root) { assert.ok(r.swing >= 0.05); assert.notEqual(r.team, t); assert.notEqual(r.over, t); }
  }
  const sum = Object.values(P.team).reduce((a, x) => a + x.bye, 0);
  assert.ok(Math.abs(sum - 2) < 1e-6, 'two byes in all');
  // same league, same picture
  assert.deepEqual(G.playoffPicture(L, ctx, { sims: 1500 }).team, P.team);
});

test("playoff picture: Win and you're in, Lose and you're out hold in every way the last week can go", () => {
  let lines = 0;
  for (const seed of Array.from({ length: 30 }, (_, k) => k + 1)) {
    const { L, ctx } = league({ weeks: 3, playoffTeams: 2 }, 4);
    L.seed = seed;
    Z.catchUp(L, ctx, L.start + 2 * WEEK + 1);
    const P = G.playoffPicture(L, ctx, { sims: 100 }), games = L.schedule[2];
    for (const t of L.teams.map((x) => x.id)) {
      const x = P.team[t];
      if (!x.winIn && !x.loseOut) continue;
      lines++;
      for (let m = 0; m < 1 << games.length; m++) {
        const res = Object.assign({}, L.results, { 3: games.map(([a, b], k) => { const aw = (m >> k) & 1; return { a, b, sa: aw ? 100 : 50, sb: aw ? 50 : 100, w: aw ? 'a' : 'b' }; }) });
        const g = res[3].find((r) => r.a === t || r.b === t), won = (g.a === t) === (g.w === 'a');
        const st = G.standings(Object.assign({}, L, { results: res }), 3), me = st.find((r) => r.team === t);
        if (x.winIn && won) assert.ok(st.filter((r) => r.team !== t && r.pct >= me.pct).length < 2, `seed ${seed}: team ${t} won and could miss`);
        if (x.loseOut && !won) assert.ok(st.filter((r) => r.team !== t && r.pct > me.pct).length >= 2, `seed ${seed}: team ${t} lost and could get in`);
      }
    }
  }
  assert.ok(lines > 0, 'some team had a certain line');
});

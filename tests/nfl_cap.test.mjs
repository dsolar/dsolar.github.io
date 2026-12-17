// NFL cap engine checks: node --test tests/nfl_cap.test.mjs
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';
const require = createRequire(import.meta.url);
const C = require('../nfl/lib/cap.js');
const read = p => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf8'));

// A made-up deal: $20M signing bonus over 4 years ($5M a year), base salaries 10/15/20/25, 2027 base guaranteed
const p = { id: 'x', exp: 6, t: 'AAA', c: { rows: {
  2027: [10, 5, 0, 0, 10, 15, 0], 2028: [15, 5, 0, 0, 0, 20, 0], 2029: [20, 5, 0, 0, 0, 25, 0], 2030: [25, 5, 0, 0, 0, 30, 0] } } };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b);

test('cut before June 1: all proration and guarantees now', () => {
  const e = C.effect(p, { kind: 'cut', year: 2027 });
  near(e.dead[2027], 20 + 10);
  near(e.delta[2027], -15 + 30);            // loses cap room this year
  near(e.delta[2028], -20);
});

test('cut after June 1: this year keeps its own share, the rest lands next year', () => {
  const e = C.effect(p, { kind: 'cutJune', year: 2027 });
  near(e.dead[2027], 5 + 10);
  near(e.dead[2028], 15);
  near(e.delta[2027], 0);
  near(e.delta[2028], -20 + 15);
});

test('trade: proration stays, salary goes', () => {
  const e = C.effect(p, { kind: 'trade', year: 2028 });
  near(e.dead[2028], 15);
  near(e.delta[2028], -20 + 15);
  near(e.other[2028], 15);
});

test('restructure: base above the minimum spread over the years left', () => {
  const e = C.effect(p, { kind: 'restructure', year: 2028 });
  const conv = 15 - C.minSalary(6, 2028);
  near(e.converted, conv);
  near(e.delta[2028], -conv + conv / 3);
  near(e.delta[2030], conv / 3);
  const v = C.effect(p, { kind: 'restructure', year: 2028, voids: true });
  assert.equal(v.over, 5); assert.equal(v.addsVoid, 2);
});

test('league file: every team, contracts by year, and sums near Over The Cap', () => {
  const L = read('nfl/data/league.json'), tc = read('nfl/data/teamcap.json');
  const W = C.newWorld(L, tc);
  const teams = new Set(L.players.map(x => x.t));
  assert.equal(teams.size, 32);
  // Cap space always matches Over The Cap: the gap between its total and the contracts we carry is pinned. The gap
  // itself is a parse check. A broken parse moves most teams, so the typical team must sit within $3M; one team
  // can drift further for a few days while a new signing or trade reaches one feed before the other (Dec. 2026:
  // New England, then Houston, about $20M apart), but never past $40M.
  const gaps = [];
  for (const code of teams) {
    const ty = C.teamYears(W, code, [], 2026, 2027);
    near(ty[0].space, tc.years[2026][code].space / 1e6);
    near(ty[1].space, tc.years[2027][code].space / 1e6);
    assert.ok(Math.abs(ty[1].pin) < 40, code + ' 2027 contracts within $40M of Over The Cap (' + ty[1].pin.toFixed(1) + ')');
    gaps.push(Math.abs(ty[1].pin));
  }
  gaps.sort((a, b) => a - b);
  assert.ok(gaps[16] < 3, 'the typical team\'s 2027 contracts within $3M of Over The Cap (median ' + gaps[16].toFixed(1) + ')');
  assert.ok(gaps.filter(g => g >= 15).length <= 3, 'at most three teams $15M or more off: ' + gaps.slice(-4).map(g => g.toFixed(1)));
});

test("a practice-squad player's contract from another club stays off his new team's books", () => {
  const mk = (id, t, st, otcTeam) => ({ id, n: id, t, st, pos: 'WR', age: 27, exp: 5, c: { signed: 2024, yrs: 4, value: 100, apy: 25, otcTeam, type: 'Extension', rows: { 2026: [20, 5, 0, 0, 0, 25, 0], 2027: [27, 12, 0, 0, 0, 39, 0] } } });
  const W = C.newWorld({ season: 2026, players: [mk('ps-old', 'WAS', 'DEV', 'SF'), mk('ps-own', 'WAS', 'DEV', 'WAS'), mk('traded', 'WAS', 'ACT', 'SF/WAS'), mk('claimed', 'WAS', 'ACT', 'SF')] }, null);
  assert.equal(W.byId['ps-old'].c, undefined); assert.equal(W.byId['ps-old'].c0.otcTeam, 'SF');
  assert.equal(C.capHit(W.byId['ps-old'], 2027) || 0, 0);
  for (const id of ['ps-own', 'traded', 'claimed']) near(C.capHit(W.byId[id], 2027), 39);   // his own team's deal, a trade, a waiver claim: the contract came with him
});

test('season sim: every team gets odds that add up', () => {
  const S = require('../nfl/lib/season.js');
  const L = read('nfl/data/league.json');
  const teams = Object.values(S.DIV).flat();
  const out = S.simulate(L.games, teams, { sims: 1500 });
  const sum = k => teams.reduce((a, t) => a + out.teams[t][k], 0);
  near(sum('div'), 8); near(sum('playoffs'), 14); near(sum('sb'), 1); near(sum('bye'), 2);
  for (const t of teams) assert.ok(out.teams[t].wins + out.teams[t].losses <= 17.01);
});

test('franchise tag: position price grown with the cap, or 120% of last cap hit', () => {
  const P = require('../nfl/lib/plan.js');
  const W = { season: 2026, players: [] };
  const wr = { pos: 'WR', dpos: 'WR', c: { rows: { 2026: [10, 0, 0, 0, 0, 10, 0] } } };
  near(P.tagPrice(W, wr, 2027), 27.298 * 327 / 301.2);
  const star = { pos: 'WR', dpos: 'WR', c: { rows: { 2026: [27.3, 0, 0, 0, 0, 27.3, 0] } } };
  near(P.tagPrice(W, star, 2027), 27.3 * 1.2);
});

test('draft picks: next year\'s class costs cap, the first pick the most', () => {
  const C2 = require('../nfl/lib/cap.js'), P = require('../nfl/lib/plan.js');
  const W = P.init(C2.newWorld(read('nfl/data/league.json'), read('nfl/data/teamcap.json')));
  W.draft = read('draft/nfl.json').order;
  const curve = P.rookieCurve(W);
  assert.ok(curve[1] > curve[32] && curve[32] > curve[100]);
  const first = W.draft.picks[0][3];
  assert.ok(P.rookieCost(W, first, 2027).total > 5);
});

test('player rating: on a 1-99 scale, regulars spread, better players worth more', () => {
  const C2 = require('../nfl/lib/cap.js'), P = require('../nfl/lib/plan.js');
  const W = P.init(C2.newWorld(read('nfl/data/league.json'), read('nfl/data/teamcap.json'), read('nfl/data/rating.json')));
  const qbs = W.players.filter(p => P.group(p) === 'QB' && P.share(W, p) > 0.6).map(p => P.quality(W, p));
  assert.ok(qbs.length >= 20);
  const zs = qbs.map(q => q.z).sort((a, b) => b - a);
  assert.ok(zs[0] > 1 && zs[zs.length - 1] < 0, 'starting QBs should spread both sides of average');
  for (const q of Object.values(W.quality)) {
    assert.ok(q.z >= -3 && q.z <= 3.25);
    assert.ok(q.mult >= 0.3 && q.mult <= 2.3);
  }
  // same player, same role: a higher rating means more value
  const p = W.players.find(x => P.group(x) === 'WR' && P.share(W, x) > 0.6);
  const v0 = P.value(W, p, W.season);
  W.quality[p.id] = { ...W.quality[p.id], mult: W.quality[p.id].mult + 0.5 };
  assert.ok(P.value(W, p, W.season) > v0);
});

test('rating ahead: young players climb toward their peak, older ones slide, this season unchanged', () => {
  const C2 = require('../nfl/lib/cap.js'), P = require('../nfl/lib/plan.js');
  const W = P.init(C2.newWorld(read('nfl/data/league.json'), read('nfl/data/teamcap.json'), read('nfl/data/rating.json')));
  const regs = W.players.filter(p => P.share(W, p) > 0.6 && p.age && Math.abs(P.quality(W, p).z) < 2);
  const young = regs.find(p => p.age < P.PEAK[P.group(p)] - 3), old = regs.find(p => p.age > P.PEAK[P.group(p)] + 2);
  near(P.ratingZ(W, young, W.season), P.quality(W, young).z);
  assert.ok(P.ratingZ(W, young, W.season + 2) > P.ratingZ(W, young, W.season));
  assert.ok(P.ratingZ(W, old, W.season + 1) < P.ratingZ(W, old, W.season));
  assert.ok(P.ratingZ(W, old, W.season + 2) < P.ratingZ(W, old, W.season + 1));
});

test('next contracts and tags: comparable deals, years capped by age, only real tag candidates', () => {
  const C2 = require('../nfl/lib/cap.js'), P = require('../nfl/lib/plan.js'), S = require('../nfl/lib/season.js');
  const d = read('draft/nfl.json');
  const W = P.init(C2.newWorld(read('nfl/data/league.json'), read('nfl/data/teamcap.json'), read('nfl/data/rating.json')));
  W.draft = d.order; W.future = d.future; W.sim = S.simulate(W.games, Object.keys(S.divOf), { sims: 300, seed: 3 });
  for (const p of W.players.filter(p => p.c && p.age && P.share(W, p) > 0.5).slice(0, 120)) {
    const e = P.contract(W, p, W.season + 1), age = p.age + 1;
    assert.ok(e.apy > 0 && e.yrs >= 1 && e.yrs <= 5 && e.gtd <= e.total + 1e-9 && e.comps.length > 0);
    if (age >= 33) assert.equal(e.yrs, 1);
  }
  let n = 0;
  for (const t of Object.keys(S.divOf)) for (const s of P.suggest(W, t, W.season + 1)) if (s.kind === 'tag') {
    n++; assert.ok(s.apy >= 0.65 * s.tag && P.ratingZ(W, s.p, W.season + 1) >= 0.67);
  }
  assert.ok(n <= 64);
  // expected draft slots: every slot 1-32 averages out, each team's picks sorted
  const sl = P.slots(W, W.season + 1), avg = Object.values(sl).reduce((a, x) => a + x.slot, 0) / 32;
  near(avg, 16.5);
  const pk = P.picksIn(W, 'NE', W.season + 2);
  assert.ok(pk.length >= 5 && pk.every((x, i) => i === 0 || x.en >= pk[i - 1].en));
});

test('trade value: pick chart, better players cost more, packages reach the price', () => {
  const C2 = require('../nfl/lib/cap.js'), P = require('../nfl/lib/plan.js'), S = require('../nfl/lib/season.js');
  const d = read('draft/nfl.json');
  const W = P.init(C2.newWorld(read('nfl/data/league.json'), read('nfl/data/teamcap.json'), read('nfl/data/rating.json')));
  W.draft = d.order; W.future = d.future; W.sim = S.simulate(W.games, Object.keys(S.divOf), { sims: 300, seed: 5 });
  near(P.pickPoints(1), 1000);
  assert.ok(P.pickPoints(10) > P.pickPoints(32) && P.pickPoints(32) > P.pickPoints(100));
  assert.ok(P.pickPoints(20, 1) < P.pickPoints(20));
  for (const pts of [50, 200, 450, 900]) { const n = P.pickForPoints(pts); assert.ok(P.pickPoints(n) >= pts && P.pickPoints(n + 1) < pts); }
  // the same player, rated higher, costs more
  const p = W.players.find(x => P.group(x) === 'WR' && C2.lastYear(x) >= W.season + 2 && P.role(W, x) > 0.7);
  const a = P.tradeValue(W, p).pts;
  W.quality[p.id] = { ...W.quality[p.id], z: W.quality[p.id].z + 1, mult: W.quality[p.id].mult + 0.45 };
  assert.ok(P.tradeValue(W, p).pts > a);
  const bo = P.bestOffers(W, 'NE', 'IND', 300);
  assert.ok(bo.list.length >= 1 && Math.abs(bo.list[0].net / 300 - 1) < 0.1 && bo.list[0].give.length <= 5 && bo.list[0].back.length <= 2);
  // money: the old team keeps the bonus proration as dead money, the new team pays the rest
  const q = W.players.find(x => x.c && x.c.rows[W.season + 1] && x.c.rows[W.season + 1][C2.R.pr] > 2 && C2.lastYear(x) >= W.season + 2);
  const mo = P.tradeMoney(W, q, q.t === 'NE' ? 'BUF' : 'NE', 'pre'), r = q.c.rows[W.season + 1];
  near(mo.rows[0].buyerAdds, r[C2.R.cap] - r[C2.R.pr]);
  const prLeft = Object.keys(q.c.rows).map(Number).filter(y => y > W.season).reduce((a, y) => a + q.c.rows[y][C2.R.pr], 0);
  near(mo.rows[0].sellerDead, prLeft);
  const post = P.tradeMoney(W, q, 'NE', 'post');
  near(post.rows[0].sellerDead + post.rows[1].sellerDead, prLeft);
});

test('needs, fits, cap casualties and round-based prices', () => {
  const C2 = require('../nfl/lib/cap.js'), P = require('../nfl/lib/plan.js');
  const W = P.init(C2.newWorld(read('nfl/data/league.json'), read('nfl/data/teamcap.json'), read('nfl/data/rating.json')));
  const N = P.needs(W, W.season + 1), codes = Object.keys(N);
  assert.equal(codes.length, 32);
  for (const g of P.NEED_GROUPS) {                         // grades spread across the league at every group
    const gr = codes.map(c => N[c].groups[g].grade);
    assert.ok(gr.includes('A') && gr.includes('F'), g);
  }
  for (const c of codes) assert.ok(N[c].top.length <= 4 && N[c].top.every(x => x.why));
  const cc = P.casualties(W, W.season + 1);
  assert.ok(cc.length > 10 && cc.every((x, i) => i === 0 || x.lik <= cc[i - 1].lik));
  assert.ok(!cc.some(x => /^(K|P|LS)$/.test(P.group(x.p))));
  assert.match(P.priceText(P.pickPoints(P.FIRST) * 2).long, /^two firsts/);
  assert.match(P.priceText(P.pickPoints(P.FIRST) * 2 + P.pickPoints(P.SECOND)).long, /^two firsts and a second/);
  // calibration anchors from 2026: Simmons went for two late firsts and a fourth
  const W2 = P.init(C2.newWorld(read('nfl/data/league.json'), read('nfl/data/teamcap.json'), read('nfl/data/rating.json')));
  const simmons = W2.players.find(p => p.n === 'Jeffery Simmons');
  if (simmons) { const pts = P.tradeValue(W2, simmons, 'now').pts; assert.ok(pts > 330 && pts < 600, 'Simmons ' + pts); }
  assert.match(P.priceText(P.pickPoints(50)).long, /second/);
});

test('offseason simulator: cuts free room, signings fit the cap, the draft fills needs without repeats', () => {
  const C2 = require('../nfl/lib/cap.js'), P = require('../nfl/lib/plan.js'), S = require('../nfl/lib/season.js');
  const d = read('draft/nfl.json');
  const W = P.init(C2.newWorld(read('nfl/data/league.json'), read('nfl/data/teamcap.json'), read('nfl/data/rating.json')));
  W.draft = d.order; W.future = d.future; W.board = d.players; W.sim = S.simulate(W.games, Object.keys(S.divOf), { sims: 300, seed: 9 });
  for (const t of ['NE', 'IND', 'DET', 'KC']) {
    const r = P.simulateOffseason(W, t, { cuts: true, resign: true, tag: true, fa: 4, draft: true });
    assert.ok(r.after.space >= -0.01, t + ' over the cap');
    assert.ok(r.log.signed.length <= 4 && r.log.signed.every(x => x.p.t !== t));
    const groups = r.log.drafted.map(x => x.g);
    assert.equal(r.log.drafted.length, P.picksIn(W, t, W.season + 1).length);
    assert.ok(new Set(groups.slice(0, 5)).size === Math.min(5, groups.length), t + ' drafted a position twice early');
    const off = P.simulateOffseason(W, t, {});
    assert.equal(off.log.signed.length + off.log.cuts.length + off.log.drafted.length, 0);
  }
  // a skipped free agent isn't signed
  const r1 = P.simulateOffseason(W, 'NE', { fa: 2 }), first = r1.log.signed[0];
  if (first) assert.ok(!P.simulateOffseason(W, 'NE', { fa: 2, ban: [first.p.id] }).log.signed.some(x => x.p.id === first.p.id));
});

test('offseason simulator: every team gets under the cap, borrows at most two deals for signings, and a hole it can\'t restructure away costs it in the ranking', () => {
  const C2 = require('../nfl/lib/cap.js'), P = require('../nfl/lib/plan.js'), S = require('../nfl/lib/season.js');
  const d = read('draft/nfl.json');
  const W = P.init(C2.newWorld(read('nfl/data/league.json'), read('nfl/data/teamcap.json'), read('nfl/data/rating.json')));
  W.draft = d.order; W.future = d.future; W.board = d.players; W.sim = S.simulate(W.games, Object.keys(S.divOf), { sims: 300, seed: 9 });
  const y = W.season + 1, codes = Object.keys(S.divOf), ratings = {};
  for (const [t, o] of Object.entries(W.sim.teams)) ratings[t] = o.rating;
  const room = c => P.suggest(W, c, y).filter(x => x.kind === 'restructure').reduce((a, x) => a + x.save, 0);
  const pw = P.power(W, ratings, y);
  let over = 0, borrowed = 0;
  for (const t of codes) {
    const opts = { cuts: true, resign: true, tag: true, fa: 4, rivals: true, draft: true }, r = P.simulateOffseason(W, t, opts), L = r.log;
    assert.ok(r.after.space >= -0.01, t + ' ends ' + r.after.space.toFixed(1) + ' over the cap');
    assert.ok(L.restructured.filter(x => x.why === 'fa').length <= 2, t + ' reworks at most two deals to fit free agents');
    assert.ok(L.restructured.every(x => x.save > 0), t + ': every restructure frees room');
    const ids = L.restructured.map(x => x.p.id).concat(L.forced.map(x => x.p.id), L.cuts.map(x => x.p.id));
    assert.equal(new Set(ids).size, ids.length, t + ': nobody is restructured twice, or restructured and then cut');
    if (r.before.space < 0) over++;
    if (L.restructured.some(x => x.why === 'fa')) borrowed++;
    // last-resort moves only when the planner's restructures didn't cover the hole
    if (L.forced.length || L.restructured.some(x => x.why === 'last')) assert.ok(r.before.space < 0, t + ' had room and still made last-resort moves');
    // a tag has to fit: no team tags a player and then needs last-resort moves to get under the cap
    if (L.tagged.length) assert.ok(!L.forced.length && !L.restructured.some(x => x.why === 'last'), t + ' tagged a player it couldn\'t fit');
    L.walked.concat(L.resigned).filter(x => x.noTag).forEach(x => assert.ok(x.noTag > 0 && !L.tagged.some(g => g.p.id === x.p.id), t + ': ' + x.p.n + ' is marked as an unaffordable tag'));
    // with the switch off nothing is restructured or shed for room
    const off = P.simulateOffseason(W, t, Object.assign({}, opts, { room: false }));
    assert.equal(off.log.restructured.length + off.log.forced.length, 0);
    // the room that counts: never the borrowed part
    assert.ok(r.after.credit <= Math.max(0, r.after.space) + 0.01);
    if (L.restructured.length && r.after.space >= 0) assert.ok(r.after.credit <= Math.max(0, r.after.space - L.restructured.reduce((a, x) => a + x.save, 0)) + 0.01, t + ' gets no credit for restructured room');
    // the ranking's own view of cap room: full room for a team under the cap, a dock only for what restructures can't cover
    const res = pw.find(x => x.code === t).res, cap = P.space(W, t, y);
    assert.ok(Math.abs(res.cap - cap) < 0.01);
    assert.ok(Math.abs(res.space - (cap >= 0 ? cap : Math.min(0, cap + room(t)))) < 0.01, t + ' credited room');
  }
  assert.ok(over > 0 && borrowed > 0, 'some teams start over the cap, and some borrow to sign');
});

test('value: a star hurt this season is priced at his healthy role for later seasons', () => {
  const C2 = require('../nfl/lib/cap.js'), P = require('../nfl/lib/plan.js');
  const W = P.init(C2.newWorld(read('nfl/data/league.json'), read('nfl/data/teamcap.json'), read('nfl/data/rating.json')));
  // anyone who's barely played this season but is a starter when healthy: next season is worth far more than this one
  const hurt = W.players.filter(p => p.c && p.snaps && p.snaps[3] >= 1 && P.share(W, p) < 0.3 && P.role(W, p) >= 0.8 && P.quality(W, p).z > 1 && C2.lastYear(p) > W.season);
  assert.ok(hurt.length > 0, 'some injured starters to check');
  for (const p of hurt) assert.ok(P.value(W, p, W.season + 1) > 2 * P.value(W, p, W.season), p.n);
});

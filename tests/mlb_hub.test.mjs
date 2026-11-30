// MLB hub model checks: node --test tests/mlb_hub.test.mjs
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

const require = createRequire(import.meta.url);
const M = require('../mlb/model.js');
const S = 2027;
const cfg = Object.assign({}, M.DEFAULTS, { dpw: 10 });

test('aging: young players improve, older players decline faster', () => {
  assert.ok(M.agingDelta(23) > 0 && M.agingDelta(26) > 0);
  assert.equal(M.agingDelta(28), 0);
  assert.ok(M.agingDelta(34) < M.agingDelta(30) && M.agingDelta(30) < 0);
});

test('FV grades map up the scale, plus grades sit between', () => {
  assert.ok(M.fvWar('60') > M.fvWar('55') && M.fvWar('55') > M.fvWar('50'));
  assert.ok(M.fvWar('45+') > M.fvWar('45') && M.fvWar('45+') < M.fvWar('50'));
  assert.equal(M.fvWar('50', true), M.fvWar('50') / 2);
});

test('team control: pre-arb, arbitration, free agency from service time', () => {
  const p = { g: 'sl', st: 2.5 };
  assert.equal(M.controlStatus(p, 2027, S), 'pre');
  assert.equal(M.controlStatus(p, 2028, S), 'arb1');
  assert.equal(M.controlStatus(p, 2030, S), 'arb3');
  assert.equal(M.controlStatus(p, 2031, S), 'fa');
  const kid = { g: 'min', lvl: 'AA', eta: 2028 };
  assert.equal(M.controlStatus(kid, 2027, S), 'minors');
  assert.equal(M.controlStatus(kid, 2028, S), 'pre');
  assert.equal(M.controlStatus(kid, 2034, S), 'fa');
});

test('options: club options only when worth it, player options only when bad for the team', () => {
  const good = { g: 'sl', st: 8, age: 28, rate: 4, pjs: 'dc', pj: { war: 4 }, c: { type: 'Free Agent', yrs: [[2027, 20e6, 'G', 0], [2028, 10e6, 'CO', 2e6]] } };
  assert.equal(M.yearTerms(good, 2028, S, cfg).on, true);
  const bad = Object.assign({}, good, { rate: 0.5, pj: { war: 0.5 } });
  const t = M.yearTerms(bad, 2028, S, cfg);
  assert.equal(t.on, false);
  assert.equal(t.salary, 2); // the buyout
  const po = { g: 'sl', st: 8, age: 33, rate: 0.5, pjs: 'dc', pj: { war: 0.5 }, c: { type: 'Free Agent', yrs: [[2027, 20e6, 'G', 0], [2028, 20e6, 'PO', 0]] } };
  assert.equal(M.yearTerms(po, 2028, S, cfg).on, true, 'an overpaid player keeps his option');
});

test('surplus: a cheap good player is worth more than an expensive one', () => {
  const cheap = { g: 'sl', st: 1, age: 25, rate: 4, pjs: 'dc', pj: { war: 4 } };
  const pricey = { g: 'sl', st: 9, age: 31, rate: 4, pjs: 'dc', pj: { war: 4 }, c: { type: 'Free Agent', yrs: [[2027, 45e6, 'G'], [2028, 45e6, 'G'], [2029, 45e6, 'G']] } };
  const a = M.surplus(cheap, cfg, S), b = M.surplus(pricey, cfg, S);
  // no big league record yet, so his projection leans halfway toward an average regular (youngReg)
  assert.ok(a.pv > 30, `cheap star ${a.pv}`);
  assert.ok(b.pv < 0, `overpaid star ${b.pv}`);
  assert.equal(a.rows.length, 5, 'one year of service leaves five seasons of control');
});

test('series odds: a coin flip is a coin flip, and longer series favor the better team', () => {
  assert.ok(Math.abs(M.seriesWin(0.5, 7) - 0.5) < 1e-9);
  assert.ok(M.seriesWin(0.55, 7) > M.seriesWin(0.55, 3));
});

test('playoff odds add up: 12 playoff teams, 6 division winners, 1 champion', () => {
  const teams = [];
  ['AL', 'NL'].forEach((lg) => ['East', 'Central', 'West'].forEach((div) => {
    for (let i = 0; i < 5; i++) teams.push({ abbr: lg + div + i, lg, div, wins: 70 + i * 5 });
  }));
  const o = M.simulate(teams, 2000, 1);
  const sum = (k) => Object.values(o).reduce((s, x) => s + x[k], 0);
  assert.ok(Math.abs(sum('playoff') - 12) < 1e-9);
  assert.ok(Math.abs(sum('div') - 6) < 1e-9);
  assert.ok(Math.abs(sum('ws') - 1) < 1e-9);
  assert.ok(o.ALEast4.playoff > o.ALEast0.playoff);
});

test('eligibility: shortstops can cover second and third, nobody else catches', () => {
  assert.ok(M.canPlay({ el: ['SS'] }, '2B'));
  assert.ok(M.canPlay({ el: ['SS'] }, '3B'));
  assert.ok(!M.canPlay({ el: ['SS'] }, 'C'));
  assert.ok(M.canPlay({ el: ['C'] }, 'DH'));
});

const hubPath = new URL('../mlb/data/hub.json', import.meta.url);
test('real data: 30 teams, standings average 81 wins every season', { skip: !existsSync(hubPath) }, () => {
  const hub = JSON.parse(readFileSync(hubPath, 'utf8'));
  const faPath = new URL('../mlb/data/fa.json', import.meta.url);
  const fa = existsSync(faPath) ? JSON.parse(readFileSync(faPath, 'utf8')) : { classes: {} };
  const H = new M.Hub(hub, fa, { sims: 300 });
  assert.equal(H.teams.length, 30);
  for (let y = hub.season; y < hub.season + 5; y++) {
    const st = H.standings(y);
    const avg = st.reduce((s, r) => s + r.wins, 0) / 30;
    assert.ok(Math.abs(avg - 81) < 1, `${y}: ${avg}`);
    st.forEach((r) => assert.ok(r.wins > 40 && r.wins < 122, `${r.t.abbr} ${y} ${r.wins}`));
  }
  if (H.market) assert.ok(H.cfg.dpw > 5 && H.cfg.dpw < 20, `price of a win ${H.cfg.dpw}`);
});

test('a below-replacement pre-arb player is worth nothing, never less', () => {
  const scrub = { g: 'sl', st: 0.5, age: 28, rate: -0.8, pjs: 'dc', pj: { war: -0.5 } };
  const s = M.surplus(scrub, cfg, S);
  s.rows.forEach((r) => assert.ok(r.surplus >= 0, `${r.y} ${r.surplus}`));
  const sunk = { g: 'sl', st: 9, age: 35, rate: -0.5, pjs: 'dc', pj: { war: -0.5 }, c: { type: 'Free Agent', yrs: [[2027, 20e6, 'G']] } };
  const t = M.surplus(sunk, cfg, S);
  assert.ok(Math.abs(t.rows[0].surplus + 20) < 1e-9, 'a guaranteed year costs its salary, no more');
});

test("veterans on market deals: Ohtani's pitching counts, no second-year playing time cliff", { skip: !existsSync(hubPath) }, () => {
  const hub = JSON.parse(readFileSync(hubPath, 'utf8'));
  const fa = JSON.parse(readFileSync(new URL('../mlb/data/fa.json', import.meta.url), 'utf8'));
  const H = new M.Hub(hub, fa, { sims: 100 });
  const o = H.players.find((p) => p.n === "Shohei Ohtani");
  assert.ok(H.surplus(o).total > 50, "Ohtani should be well positive");
  const big = H.players.filter((p) => p.c && p.c.aav >= 15e6 && p.g !== "min");
  const avg = big.reduce((a, p) => a + H.surplus(p).total, 0) / big.length;
  assert.ok(avg > -20, "big contracts shouldn't skew negative as a group: " + avg.toFixed(1));
  for (const p of H.players.filter((q) => q.pjs === "dc" && q.pj && q.pj.war > 3 && q.g !== "min" && !q.two).slice(0, 80)) {
    const r = H.surplus(p).rows;
    if (r.length > 1 && p.age < 29) assert.ok(r[1].war > r[0].war - 0.6, p.n + " drops " + r[0].war.toFixed(1) + " to " + r[1].war.toFixed(1));
  }
});

test('deal grades: at market is a B, a bargain an A, a QO pick costs the signing team', () => {
  const r = { aav: 15e6, tot: 60e6, yrs: 4, from: 'MIL', to: 'BOS', ctype: 'Free Agent' };
  assert.equal(M.gradeDeal(r, 4, 2.5, 70, 15, cfg).g, 'B');
  assert.equal(M.gradeDeal(r, 4, 2.5, 70, 18, cfg).g, 'A-');
  const qo = M.gradeDeal(Object.assign({}, r, { qo: 22e6 }), 4, 2.5, 70, 18, cfg);
  assert.equal(qo.pick, cfg.qoPickCost);
  assert.ok(qo.edge < M.gradeDeal(r, 4, 2.5, 70, 18, cfg).edge);
  assert.equal(M.gradeDeal(Object.assign({}, r, { qo: 22e6, to: 'MIL' }), 4, 2.5, 70, 18, cfg).pick, 0, 're-signing his own team costs no pick');
  assert.equal(M.gradeDeal({ aav: 1e6, yrs: 1 }, 1, 0, 0, 1, cfg).g, 'B');
  assert.equal(M.gradeDeal(r, 4, null, 0, 3, cfg), null);
  assert.equal(M.gradeDeal(Object.assign({}, r, { ctype: 'MiLB' }), 4, 2.5, 70, 15, cfg), null);
});

test('deal grades: a small overpay is still a B, and filling a hole buys more room', () => {
  const r = { aav: 16.5e6, tot: 66e6, yrs: 4, from: 'MIL', to: 'BOS', ctype: 'Free Agent' };
  assert.equal(M.gradeDeal(r, 4, 2.5, 70, 15, cfg).g, 'B', '10% over market is a B');
  const over = Object.assign({}, r, { tot: 70e6, aav: 17.5e6 });
  assert.equal(M.gradeDeal(over, 4, 2.5, 70, 15, cfg).g, 'B-');
  assert.equal(M.gradeDeal(over, 4, 2.5, 70, 15, cfg, { fills: true }).g, 'B', 'fills a need');
});

test('trade grades: an even swap is a B, a lopsided one runs from A+ to F, and filling a hole buys room', () => {
  assert.equal(M.gradeTrade(30, 30).g, 'B');
  assert.equal(M.gradeTrade(30, 32).g, 'B');
  assert.equal(M.gradeTrade(20, 60).g, 'A+');
  assert.equal(M.gradeTrade(60, 20).g, 'F');
  assert.equal(M.gradeTrade(2, 3.5).g, 'B'); // small swaps measure against $20M
  assert.equal(M.gradeTrade(30, 32.5).g, 'B'); // 7.7%: still a B
  assert.equal(M.gradeTrade(30, 32.5, { fills: true }).g, 'B+');
  assert.equal(M.gradeTrade(30, 32.5).net, 2.5);
});

// ---- signed free agents the depth chart doesn't show yet (placed by the data build, marked sig)
function club(extra, deals) {
  const bat = (id, pos, war, role) => ({ id, n: 'Bat ' + id, t: 'AAA', g: 'sl', pos, el: [pos], p: 0, age: 27, st: 2, rate: war, pjs: 'dc', pj: { war, pa: 600 }, role });
  const arm = (id, g, role, war) => ({ id, n: 'Arm ' + id, t: 'AAA', g, pos: g === 'sp' ? 'SP' : 'RP', role, p: 1, sp: g === 'sp' ? 1 : 0, age: 27, st: 2, rate: war, pjs: 'dc', pj: { war, ip: g === 'sp' ? 170 : 60 } });
  const players = [bat(1, 'C', 2, '1'), bat(2, '1B', 2, '2'), bat(3, '2B', 2, '3'), bat(4, '3B', 2, '4'), bat(5, 'SS', 1, '5'), bat(6, 'LF', 2, '6'), bat(7, 'CF', 2, '7'), bat(8, 'RF', 2, '8'), bat(9, 'DH', 0.5, '9'),
    arm(11, 'sp', 'SP1', 4), arm(12, 'sp', 'SP2', 3), arm(13, 'sp', 'SP3', 2), arm(14, 'sp', 'SP4', 1), arm(15, 'sp', 'SP5', 1.5),
    arm(21, 'bp', 'CL', 1), arm(22, 'bp', 'SU8', 0.6), arm(23, 'bp', 'MID', 0.2)].concat(extra);
  const hub = { season: S, teams: [{ abbr: 'AAA', name: 'Aces', lg: 'AL', div: 'East' }], players };
  return new M.Hub(hub, { classes: { [S]: deals } }, { sims: 10 });
}
const signee = (id, o) => Object.assign({ id, n: 'New ' + id, t: 'AAA', sig: 1, lvl: 'MLB', age: 30, st: 7, pjs: 'dc' }, o);
const deal = (id, yrs, tot) => ({ id, n: 'New ' + id, to: 'AAA', from: 'BBB', yrs, tot: tot * 1e6, aav: tot * 1e6 / yrs, ctype: 'Free Agent' });

test('a signed starter takes his place in the rotation and the weakest of the six goes to long relief', () => {
  const H = club([signee(50, { g: 'sp', pos: 'SP', p: 1, sp: 1, rate: 2.4, pj: { war: 2.5, ip: 170 } })], [deal(50, 3, 60)]);
  const tm = H.team('AAA', S), base = H.baseTeam('AAA');
  assert.deepEqual(tm.rot.map((e) => e.p.id), [11, 12, 50, 13, 15], 'in by projection; the 1.0 WAR starter is out');
  assert.deepEqual(tm.rot.map((e) => e.role), ['SP1', 'SP2', 'SP3', 'SP4', 'SP5']);
  assert.equal(tm.rot[2].signed, true);
  const out = tm.pen.find((e) => e.p.id === 14);
  assert.ok(out && out.role === 'LR', 'the man he bumps is the long reliever');
  assert.deepEqual(base.rot.map((e) => e.p.id), [11, 12, 13, 14, 15], 'the club he joined, as its depth chart had it');
  assert.deepEqual(base.rot.map((e) => e.role), ['SP1', 'SP2', 'SP3', 'SP4', 'SP5']);
  assert.ok(!base.pen.some((e) => e.p.id === 14));
  // his contract comes from the signing, and team WAR counts him net of the innings he takes
  const p = H.byId[50];
  assert.equal(p.c.yrs.length, 3);
  assert.equal(H.payroll('AAA', S) > H.payroll('AAA', S + 3), true);
  assert.ok(tm.pit > base.pit + 0.5 && tm.pit < base.pit + 2.5, `pitching ${base.pit.toFixed(1)} to ${tm.pit.toFixed(1)}`);
  assert.equal(tm.bat, base.bat);
});

test('a signed hitter wins the spot where he helps most; a catcher only catches; a lesser bat sits', () => {
  const H = club([
    signee(60, { g: 'bn', pos: 'SS', el: ['SS', '2B'], p: 0, rate: 3, pj: { war: 3, pa: 600 } }),
    signee(61, { g: 'bn', pos: 'C', el: ['C'], p: 0, rate: 1.5, pj: { war: 1.5, pa: 400 } }),
    signee(62, { g: 'bn', pos: '1B', el: ['1B'], p: 0, rate: 0.7, pj: { war: 0.7, pa: 300 } })],
    [deal(60, 4, 80), deal(61, 1, 5), deal(62, 1, 3)]);
  const tm = H.team('AAA', S);
  assert.equal(tm.line.SS.p.id, 60, 'shortstop is where he beats the incumbent by the most');
  assert.ok(tm.bench.some((e) => e.p.id === 5), 'the old shortstop goes to the bench');
  assert.equal(tm.line.C.p.id, 1, 'the weaker catcher backs up');
  assert.equal(tm.line.DH.p.id, 9, 'a 0.7 WAR bat does not take the DH job from a 0.5');
  assert.ok(tm.bench.some((e) => e.p.id === 61) && tm.bench.some((e) => e.p.id === 62));
  assert.equal(H.baseTeam('AAA').line.SS.p.id, 5);
  assert.deepEqual(tm.signed.map((p) => p.id).sort(), [60, 61, 62]);
});

test('a bat who beats only the DH plays his own position when he out-projects the man there', () => {
  const H = club([signee(70, { g: 'bn', pos: '2B', el: ['2B'], p: 0, rate: 2.6, pj: { war: 2.6, pa: 600 } })], [deal(70, 1, 20)]);
  const tm = H.team('AAA', S);
  assert.equal(tm.line['2B'].p.id, 70);
  assert.equal(tm.line.DH.p.id, 3, 'the second baseman he out-projects becomes the DH');
  assert.ok(tm.bench.some((e) => e.p.id === 9), 'and the old DH sits');
});

test('real data: every placed signing has a job and a contract, and rotations stay at five', { skip: !existsSync(hubPath) }, () => {
  const hub = JSON.parse(readFileSync(hubPath, 'utf8'));
  const fa = JSON.parse(readFileSync(new URL('../mlb/data/fa.json', import.meta.url), 'utf8'));
  const H = new M.Hub(hub, fa, { sims: 50 });
  const placed = H.players.filter((p) => p.sig);
  for (const p of placed) {
    assert.ok(['sl', 'bn', 'sp', 'bp'].includes(p.g), `${p.n} ${p.g}`);
    if (p.mv) continue; // moved by MLB's 40-man rosters while the depth charts were out (a trade or claim, not a signing)
    assert.ok(p.c && p.c.yrs.length >= 1, `${p.n} has his deal`);
    const row = fa.classes[hub.season].find((r) => String(r.id) === String(p.id));
    assert.ok(row && row.to === p.t, `${p.n} joins his class row`);
  }
  for (const t of H.teams) {
    const tm = H.team(t.abbr, hub.season), base = H.baseTeam(t.abbr);
    assert.ok(tm.rot.length <= Math.max(5, base.rot.length), `${t.abbr} rotation ${tm.rot.length}`);
    assert.ok(tm.war >= base.war - 0.01 && tm.war <= base.war + tm.signed.reduce((s, p) => s + Math.max(0, p.pj.war), 0) + 0.01, `${t.abbr} ${base.war.toFixed(1)} to ${tm.war.toFixed(1)}`);
  }
});

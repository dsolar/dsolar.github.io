// NBA hub and shared NBA library checks: node --test tests/nba_hub.test.mjs
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

const require = createRequire(import.meta.url);
const read = p => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf8'));
const opt = p => { try { return read(p); } catch { return null; } };
const Hub = require('../nba/hub.js');
const NC = require('../nba/lib/contracts.js');
const L = require('../nba/lib/league.js');
require('../nba/lib/season.js'); require('../nba/lib/offseason.js');
const Mo = require('../nba/lib/model.js');

const inputs = { data: read('celtics/data.json'), stats: opt('hardcap/stats.json') || {}, fixes: opt('hardcap/contracts.json'), live: opt('celtics/live.json'),
  board: opt('draft/nba.json') || {}, picks: read('nba/data/picks.json'), teams: opt('tools/draft_teams.json'),
  tpes: read('nba/data/tpes.json'), exceptions: read('nba/data/exceptions.json'), dead: read('nba/data/dead.json'), darko: opt('nba/data/darko.json'), taxhist: opt('nba/data/taxhist.json'), ratings: opt('nba/data/ratings.json'), lineups: opt('nba/data/lineups.json'), frozen: opt('nba/data/frozen.json'), moves: opt('nba/data/moves.json'), trades: opt('nba/data/trades.json'), board2028: opt('draft/nba2028.json'), ringer: opt('nba/data/ringer100.json'), valueModel: opt('nba/data/value_model.json'), deals: opt('nba/data/deals.json') };
const H = Hub.build(inputs, { sims: 300, futureSims: 100 });

test('shared library: name matching runs initials together', () => {
  assert.deepEqual(NC.nameKeys('a-j-green'), NC.nameKeys('aj-green'));
  assert.equal(NC.nameKeys('jaren-jackson-jr')[0], 'jaren-jackson');
});

test('shared library: the lottery draw keeps the worst three in the top 12 and draws everyone once', () => {
  const r = Mo.rng(5);
  const lot = Array.from({ length: 16 }, (_, k) => ({ code: 'T' + k, balls: k < 3 ? 2 : 3 }));
  for (let n = 0; n < 200; n++) {
    const order = L.lotteryDraw(lot, ['T0', 'T1', 'T2'], r);
    assert.equal(new Set(order).size, 16);
    for (const c of ['T0', 'T1', 'T2']) assert.ok(order.indexOf(c) <= 11);
  }
});

// up to 17: a pending trade can leave a team a man over for a day or two (Washington, late Dec 2026)
test('league: 30 teams, real records, standard rosters of 12 to 17', () => {
  assert.equal(H.codes.length, 30);
  for (const c of H.codes) {
    const n = H.roster0(c).length;
    assert.ok(n >= 12 && n <= 17, c + ' has ' + n);
  }
});

test('season sims: odds add up', () => {
  const s = H.standings(0);
  const sum = k => s.reduce((a, r) => a + r[k], 0);
  assert.ok(Math.abs(sum('title') - 1) < 1e-9);
  assert.ok(Math.abs(sum('playoffs') - 16) < 1e-6);
  assert.ok(Math.abs(sum('no1') - 1) < 1e-9);
  assert.ok(Math.abs(sum('projW') - 41 * 30) < 1);
  for (const r of s) assert.ok(r.avgPick >= 1 && r.avgPick <= 30);
});

test('year slider: every later season fields at least 13 and projected wins stay sane', () => {
  for (let i = 1; i < Hub.YEARS; i++) {
    const s = H.standings(i);
    assert.ok(Math.abs(s.reduce((a, r) => a + r.projW, 0) - 1230) < 15);
    for (const c of H.codes) assert.ok(H.rosterAt(c, i).length >= 13);
  }
});

test('re-signing a player keeps him on the roster after his deal ends', () => {
  const p = H.faClass().find(x => x.kind === 'UFA' && !x.keep).p;
  assert.ok(!H.rosterAt(p.t, 1).some(x => x.p.id === p.id));
  H.keep[p.id] = true; H.reset();
  assert.ok(H.rosterAt(p.t, 1).some(x => x.p.id === p.id && x.how === 're-signed'));
  delete H.keep[p.id]; H.reset();
});

test('surplus: value minus salary at the salary weight, discounted; the market view never pays past the max', () => {
  const p = H.players().sort((a, b) => H.salary(b, 0) - H.salary(a, 0))[0];
  const s = H.surplus(p, 'prod');
  assert.ok(s.rows.length >= 1);
  // (a positive surplus can trade at a role player's discount, so it may come in under value minus cost, never over)
  for (const r of s.rows) { assert.ok(Math.abs(r.cost - r.sal * (r.still ?? 1) * Math.min(1, (H.cfg.salW ?? 1) + 0.1 * Math.max(0, r.j - 1))) < 1); assert.ok(r.surplus <= r.value - r.cost + 1); if (r.value <= r.cost) assert.ok(Math.abs(r.surplus - (r.value - r.cost)) < 1); }
  const m = H.surplus(p, 'market');
  for (const r of m.rows) assert.ok(r.value <= H.CBA.maxSal(p.yos + r.j, r.j) * (r.part || 1) + 1);
});

test('picks: earlier slots are worth more, and protection only lowers a pick', () => {
  const c = inputs.picks.curve;
  for (let k = 1; k < 60; k++) assert.ok(c[k] <= c[k - 1]);
  const prot = H.W.picks.find(pk => pk.prot && pk.y === 2027);
  if (prot) {
    const free = Object.assign({}, prot, { prot: null, id: prot.id + '-x' });
    assert.ok(H.pickValue(prot, 'prod') <= H.pickValue(free, 'prod') + 1);
  }
});

test('trades: matching rules apply and value moves both ways', () => {
  const tr = { teams: ['BOS', 'UTA'], moves: [{ kind: 'k', id: '2033-2-BOS', from: 'BOS', to: 'UTA' }, { kind: 'k', id: '2033-2-UTA', from: 'UTA', to: 'BOS' }] };
  const chk = H.checkTrade(tr);
  assert.ok(chk.teams.BOS && chk.teams.UTA);
  const s = H.tradeSummary(tr);
  assert.ok(Math.abs(s.BOS.prod + s.UTA.prod) < 1);
  const three = H.checkTrade({ teams: ['BOS', 'UTA', 'MIL'], moves: [{ kind: 'k', id: '2033-2-BOS', from: 'BOS', to: 'UTA' }, { kind: 'k', id: '2033-2-UTA', from: 'UTA', to: 'MIL' }, { kind: 'k', id: '2033-2-MIL', from: 'MIL', to: 'BOS' }] });
  assert.equal(Object.keys(three.teams).length, 3);
});

test('market pricing (the option): role players the max does not hold down produce about what they would get', () => {
  const Hm = Hub.build(inputs, { sims: 50, futureSims: 20, anchor: 'market', value: 'legacy' });
  let v = 0, m = 0;
  for (const p of Hm.players()) {
    const mk = Hm.marketAt(p, 0);
    if (!(mk > 0) || mk > 0.25 * 165e6 || Hm.mpgAt(p, 0) < 15) continue;
    v += Hm.prodAt(p, 0); m += mk;
  }
  assert.ok(Math.abs(v / m - 1) < 0.1, 'production/market ' + (v / m).toFixed(3));
});

test('payroll pricing still scales the league to what it is paid', () => {
  const Hp = Hub.build(inputs, { sims: 50, futureSims: 20, anchor: 'payroll', value: 'legacy' });
  let v = 0, pay = 0;
  for (const p of Hp.players()) { v += Math.max(0, Hp.prodAt(p, 0)); pay += Hp.salary(p, 0); }
  assert.ok(Math.abs(v / pay - 1) < 0.08, 'value/pay ' + (v / pay).toFixed(3));
});

test('better-of picks: one owner per pick, and the best goes to the first team', () => {
  for (const g of H.W.pickGroups) {
    const owners = g.picks.map(id => H.W.picks.find(x => x.id === id).owner);
    assert.ok(owners.includes(g.to[0]) || Object.keys(g.bar || {}).length, g.id);
  }
  const lac = H.W.picks.find(x => x.id === '2028-1-LAC'), phi = H.W.picks.find(x => x.id === '2028-1-PHI');
  if (lac && phi && lac.group) assert.equal([lac.owner, phi.owner].filter(o => o === 'BOS').length, 1);
});

test('lineups: later seasons never start two players at the same spot', () => {
  for (const c of H.codes) {
    const lu = H.lineup(c, 2);
    assert.equal(new Set(lu.slots).size, lu.slots.length);
    assert.ok(Object.values(lu.mins).reduce((a, b) => a + b, 0) <= 241);
  }
  const now = H.lineup('BOS', 0);
  assert.ok(Math.abs(Object.values(now.mins).reduce((a, b) => a + b, 0) - 240) < 1 || Object.values(now.mins).some(m => m >= 38));
});

test('team tools: real trade exceptions and hard caps load', () => {
  const t = H.tools('BOS', 0);
  assert.ok(t.tools.some(x => x.tpe));
  assert.ok(['a1', 'a2', undefined].includes(t.hard));
  for (const c of H.codes) assert.ok(H.tools(c, 0).tools.length >= 1);
});

test('free agents by summer', () => {
  for (let i = 1; i < Hub.YEARS; i++) assert.ok(H.faClass(i).every(x => H.lastYear(x.p) === i - 1));
});

test('cash moves count against the cash limit', () => {
  const big = H.checkTrade({ teams: ['BOS', 'UTA'], moves: [{ kind: 'c', id: '99000000', amt: 99e6, from: 'BOS', to: 'UTA' }, { kind: 'k', id: '2033-2-UTA', from: 'UTA', to: 'BOS' }] });
  assert.ok(!big.teams.BOS.ok);
});

test('valuation: stars outrank cheap role players, and (legacy) the star premium setting moves them', () => {
  const star = H.valueBoard('prod')[0];
  assert.ok(H.rating(star.p, 0) > 3, 'top value is a star: ' + star.p.n);
  const Hl = Hub.build(inputs, { sims: 20, futureSims: 10, value: 'legacy' });
  const s2 = Hl.valueBoard('prod')[0];
  const before = Hl.surplus(s2.p, 'prod').pv;
  Hl.set('convex', 1.0);
  assert.ok(Hl.surplus(s2.p, 'prod').pv < before);
});

test('dead money counts in payroll; cap holds lower next summer\'s room', () => {
  assert.ok(H.dead('MIL', 0) > 0);
  const c = H.capOutlook(1);
  for (const t of c) assert.ok(t.roomHolds <= t.room + 1);
});

test('trade finder only returns legal deals', () => {
  const p = H.players().sort((a, b) => H.salary(b, 0) - H.salary(a, 0))[40];
  for (const r of H.findTrades(p.id)) assert.ok(H.checkTrade({ teams: [p.t, r.team], moves: r.moves }).ok);
});

test('live DARKO replaces the June DARKO half of a rating', () => {
  const june = { 'Jayson Tatum': [4.1, 0.2] };
  const base = Hub.build(Object.assign({}, inputs, { darko: null }), { sims: 20, futureSims: 10 });
  const live = Hub.build(Object.assign({}, inputs, { darko: { through: '2026-11-08', p: [['Jayson Tatum', 1628369, 5.1, 1.2, 34, 9]], june } }), { sims: 20, futureSims: 10 });
  const a = base.findPlayer('jayson-tatum'), b = live.findPlayer('jayson-tatum');
  assert.ok(a && b);
  assert.equal(b.darko, 6.3);
  assert.ok(b.o > a.o && b.d > a.d, 'a better DARKO than June raises both ends');
  assert.equal(live.darkoThrough, '2026-11-08');
});

test('repeater clock: Boston ducks 2026-27 and gets three standard-rate tax seasons', () => {
  const R = H.repeaterClock('BOS', { 0: false });
  assert.equal(R.n0, 3);
  assert.equal(R.nowRep, true);
  assert.equal(R.start, 1);
  assert.equal(R.run, 3);
  const paidNow = H.repeaterClock('BOS', { 0: true });
  assert.ok(paidNow.start > 1, 'paying this season pushes the reset back');
});

test('a declined team option elsewhere does not count against the new team', () => {
  const p = H.findPlayer('devin-carter');
  if (p) assert.equal(H.salary(p, 0), 0);
  assert.ok(H.payroll('BOS', 0) < 200428000, 'Boston is under the 2026-27 tax line');
});

test('ratings and lineups join to the league: apostrophe names, pbpstats team codes', () => {
  if (H.adv) {
    const q = H.adv.players.filter(r => r.q);
    assert.ok(q.filter(r => r.id).length / q.length > 0.95, 'ratings rows matched to players');
    assert.ok(H.W.P['de-aaron-fox'] ? H.W.P['de-aaron-fox'].adv : true, "De'Aaron Fox has ratings");
  }
  if (H.lu) {
    assert.equal(Object.keys(H.luTeams).length, 30);
    for (const c of Object.keys(H.luTeams)) assert.ok(H.codes.includes(c), c);
    const ids = Object.keys(H.lu.names);
    assert.ok(ids.filter(i => H.luIds[i]).length / ids.length > 0.97, 'lineup players matched');
  }
});

test('value: a top-three pick in his first season is worth something in both views', () => {
  const top = Object.values(H.W.P).filter(p => p.c && p.c.rk && p.c.rk[1] <= 3 && (p.yos || 0) === 0);
  assert.ok(top.length >= 1, 'no top-three rookies found');
  for (const p of top) {
    assert.ok(H.surplus(p, 'prod').pv > 0, p.id + ' production value ' + H.surplus(p, 'prod').pv);
    assert.ok(H.surplus(p, 'market').pv > 0, p.id + ' market value ' + H.surplus(p, 'market').pv);
  }
});

test('trade rules: frozen firsts, protected picks, the 2027 lottery bans, soft notes', () => {
  const fz = H.W.picks.find(pk => pk.frozen);
  assert.ok(fz, 'a frozen first exists');
  const other = H.codes.find(c => c !== fz.owner);
  const t = H.checkTrade({ teams: [fz.owner, other], moves: [{ kind: 'k', id: fz.id, from: fz.owner, to: other }] });
  assert.equal(t.teams[fz.owner].ok, false);
  const base = H.W.picks.find(pk => pk.r === 1 && !pk.prot && !pk.frozen && !pk.locked && pk.y === 2028);
  const prot = H.pickById(base.id + '@10');
  assert.equal(prot.newProt, 10);
  const full = H.pickValue(base, 'prod'), p10 = H.pickValue(prot, 'prod');
  assert.ok(p10 <= full + 1 && p10 > 0, 'protection lowers value: ' + p10 + ' vs ' + full);
  const lot = H.season0();
  assert.ok(lot.WAS.slots[1] === undefined || lot.WAS.slots[1] === 0, 'Washington never picks first in 2027');
  for (const s of [1, 2, 3, 4, 5]) assert.ok(!lot.UTA.slots[s], 'Utah not top five in 2027');
});

test('trade rules: no trading a player back within a year; Stepien counts the worst case', () => {
  const ware = Object.values(H.W.P).find(p => /ware/.test(p.id) && (p.noBack || []).some(x => x.team === 'MIA'));
  if (ware) {
    const t = H.checkTrade({ teams: ['MIA', ware.t], moves: [{ kind: 'p', id: ware.id, from: ware.t, to: 'MIA' }], strict: true });
    assert.equal(t.teams.MIA.ok, false, 'Miami cannot trade for a player it traded in July');
  }
  const mia29 = H.W.picks.find(pk => pk.id === '2029-1-MIA');
  if (mia29 && mia29.owner === 'MIA' && H.W.picks.find(pk => pk.id === '2028-1-MIA' && pk.atRisk)) {
    const t = H.checkTrade({ teams: ['MIA', 'BOS'], moves: [{ kind: 'k', id: '2029-1-MIA', from: 'MIA', to: 'BOS' }], strict: true });
    assert.equal(t.teams.MIA.ok, false, 'Miami can\'t trade its 2029 first while its 2028 could convey');
  }
});

test('valuation: team-aware value, poison pill, 3-2-1 lottery for future drafts', () => {
  // the worst team isn't the likeliest No. 1 under 3-2-1: its expected slot is worse than the fifth-worst team's
  const T = H.lottoTable(), ev = k => T[k].reduce((a, p, s) => a + p * s, 0);
  assert.ok(ev(1) > ev(5), 'worst record picks lower on average than fifth-worst');
  assert.ok(T[1].slice(13).every(p => p < 1e-9), 'the three worst never fall below 12th');
  // future picks run through the lottery too
  const d = H.slotDist('SAC', 2028, 1), avg = d.reduce((a, x) => a + x[0] * x[1], 0);
  assert.ok(avg > 3, `SAC 2028 expected slot ${avg} reflects the lottery, not straight order`);
  // rebuilding teams lean young; contenders don't
  const young = Object.values(H.W.P).find(p => p.age <= 23), vet = Object.values(H.W.P).find(p => p.age >= 31);
  const reb = H.codes.find(c => H.teamCtx(c).tier === 'rebuild'), con = H.codes.find(c => H.teamCtx(c).tier === 'contend');
  if (reb && con) { assert.ok(H.ageMul(young, reb) > H.ageMul(young, con)); assert.ok(H.ageMul(vet, reb) < H.ageMul(vet, con)); }
  // poison pill: a pending rookie extension counts at its average for the team taking him
  const kg = H.W.P['keyonte-george'];
  if (kg && kg.c.sal[1] > 2 * kg.c.sal[0]) assert.ok(L.pillSal(kg, 0) > kg.c.sal[0] * 2);
});

test('injuries, pick swaps and Bird rights', () => {
  const r = H.readInjury(['Out', 'Simmons underwent successful surgery Tuesday to repair a torn right Achilles tendon.', '2026-10-21']);
  assert.equal(r.season, true, 'a torn Achilles is out for the season');
  const w = H.readInjury(['Out', 'Wilson (hand) is expected to miss four to six weeks.', '2026-11-05']);
  assert.equal(w.season, false); assert.equal(w.back, '2026-12-10');
  // a contender's finder deals never bring in a player out for the season
  const con = H.codes.find(c => H.teamCtx(c).tier === 'contend');
  for (const d of H.findDeals({ team: con, mode: 'win' })) for (const m of d.moves) if (m.kind === 'p' && m.to === con) assert.ok(!(H.W.P[m.id].injury && H.W.P[m.id].injury.season), H.W.P[m.id].n);
  // a swap needs both teams to own their own pick that year
  const bad = H.checkTrade({ teams: ['MIA', 'BOS'], moves: [{ kind: 's', id: '2031-1-MIA', from: 'MIA', to: 'BOS' }] });
  assert.equal(bad.ok, false);
  // an expiring good player carries Bird rights
  const exp = Object.values(H.W.P).find(p => H.lastYear(p) === 0 && H.rating(p, 0) > 2 && !(p.c && p.c.rk));
  // (with salary counted in full, Dec. 2026, Bird rights are worth what he'd produce over his next price: never below zero)
  if (exp) assert.ok(H.birdValue(exp) >= 0);
});

test('stars re-sign in future seasons (Bird rights), lottery table sums to one', () => {
  const stars = Object.values(H.W.P).filter(p => { const e = H.lastYear(p); return e >= 0 && e < 3 && H.rating(p, 0) > 4 && p.age + e + 1 <= 31; });
  for (const p of stars) assert.ok(H.kept(p), p.n + ' should re-sign by default');
  const T = H.lottoTable();
  for (let k = 1; k <= 30; k++) assert.ok(Math.abs(T[k].reduce((a, x) => a + x, 0) - 1) < 1e-6);
});

test('every NBA Hub script parses (a stray quote in copy once broke the live page)', () => {
  for (const f of ['nba/app.js', 'nba/hub.js', 'nba/lib/cba.js', 'nba/lib/league.js', 'nba/lib/season.js', 'nba/lib/offseason.js', 'nba/lib/model.js', 'nba/lib/contracts.js']) {
    assert.doesNotThrow(() => new Function(readFileSync(new URL('../' + f, import.meta.url), 'utf8')), f);
  }
});

test('2028 class: the early board names projected 2028 rookies and links them to its own board', () => {
  if (!inputs.board2028) return;
  const r = H.rookies(2).filter(x => x.year === 2028 && x.prospect);
  assert.ok(r.length >= 20, 'named 2028 rookies: ' + r.length);
  for (const x of r) assert.equal(x.board, 'nba2028');
  assert.ok(H.rookies(1).filter(x => x.prospect).every(x => x.board === 'nba'));
});

test('could opt out: player options the model calls in, with a 20-50% chance of opting out', () => {
  for (const y of [1, 2]) for (const x of H.maybeOut(y)) {
    assert.ok(x.pOut >= 0.2 && x.pOut <= 0.5, x.p.n + ' ' + x.pOut);
    assert.ok(['PO', 'MO'].includes(x.kind));
    assert.ok(!H.faClass(y).some(f => f.p.id === x.p.id), x.p.n + ' is also in the class');
  }
});

test('option odds: a player out for the season takes his option; a max-level star opts out for the long deal', () => {
  const L = require('../nba/lib/league.js');
  const by = n => H.players().find(p => p.n === n);
  const pz = by('Kristaps Porzingis'), gi = by('Giannis Antetokounmpo');
  if (pz && pz.c.opt[1] === 'PO') assert.ok(1 - L.optionView(H.W, pz, 1).pIn < 0.2);
  if (gi && gi.c.opt[1] === 'PO') assert.ok(1 - L.optionView(H.W, gi, 1).pIn > 0.8);
});

test('default pricing: max stars mostly come out ahead, and nobody is worth more than the whole cap', () => {
  const ps = H.players().filter(p => !p.two && H.salary(p, 0) > 0);
  const top = ps.slice().sort((a, b) => H.rating(b, 0) - H.rating(a, 0)).slice(0, 25);
  const ahead = top.filter(p => H.surplus(p).rows.reduce((a, r) => a + r.value - r.sal, 0) > 0).length;
  // On-court value (Dec. 2026) prices a win at what the league pays for one, so a star on a max deal is paid about what he's
  // worth: 10 of the top 25 came out ahead over their deals in mid-December 2026 (the old convex pricing had 16). Ask for a
  // healthy share, and that most of the very best (the top five by value; Tatum on his supermax sits right at even) come out ahead.
  assert.ok(ahead >= 7, 'stars ahead ' + ahead);
  const best = ps.slice().sort((a, b) => H.prodAt(b, 0) - H.prodAt(a, 0)).slice(0, 5);
  assert.ok(best.filter(p => H.prodAt(p, 0) > H.salary(p, 0)).length >= 4, 'the top five mostly worth more than they are paid');
  assert.ok(Math.max(...ps.map(p => H.prodAt(p, 0))) < 1.1 * 165e6 * 1.05, 'top value under ~a cap');
});

test('value rating: impact mixed with box score and the Ringer, on the impact scale; impact-only is a no-op', () => {
  const V = H.valRanks(), by = n => H.players().find(p => p.n === n);
  const brown = by('Jaylen Brown'), jokic = by('Nikola Jokic'), wemb = by('Victor Wembanyama');
  assert.ok(brown.ringer && V[brown.id].cR === brown.ringer, 'Ringer rank joined');
  assert.ok(V[brown.id].val > H.rating(brown, 0), 'a high-usage scorer the Ringer likes gains on impact');
  assert.equal(V[wemb.id].vR, 1);
  for (const p of [brown, jokic]) assert.ok(Math.abs(H.valRating(p, 2) - H.rating(p, 2) - V[p.id].shift) < 1e-9, 'the gap carries into later seasons');
  const Hi = Hub.build(inputs, { sims: 20, futureSims: 10, vblend: 'imp', posAdj: 0 });
  const b2 = Hi.players().find(p => p.n === 'Jaylen Brown');
  assert.ok(Math.abs(Hi.valRating(b2, 0) - Hi.rating(b2, 0)) < 1e-9);
});

test('value: bigs are position-adjusted, young stars count their restricted free agency, early minutes lean on last season', () => {
  const by = n => H.players().find(p => p.n === n), pv = n => H.surplus(by(n)).pv, V = H.valRanks();
  assert.ok(V[by('Jalen Duren').id].pos > 0.3, 'bigs carry a positive positional offset');
  assert.ok(pv('Cooper Flagg') > pv('Payton Pritchard'));
  assert.ok(pv('Dylan Harper') > pv('Brandin Podziemski'));
  assert.ok(H.surplus(by('Cooper Flagg')).rights > 0);
  const rank = H.valueBoard().findIndex(x => x.p.n === 'Jalen Duren');
  assert.ok(rank > 12, 'Duren rank ' + (rank + 1));
  const f = by('Cooper Flagg'); assert.ok(H.rating(f, 3) - H.rating(f, 0) >= 0.6, 'a 19-year-old grows at least on the age curve');
});

test('trade finder: a star nobody can pay for gets the closest offers instead of an empty list', () => {
  const stars = H.players().slice().sort((a, b) => H.rating(b, 0) - H.rating(a, 0)).slice(0, 12);
  const star = stars.find(p => !H.findDeals({ team: p.t, mode: 'win', player: p.id }).length);
  if (!star) return;                                   // every star has a deal on today's data: nothing to fall back to
  const near = H.findDeals({ team: star.t, mode: 'win', player: star.id, closest: true });
  assert.ok(near.length > 0 && near.length <= 6, `${star.n}: ${near.length} closest offers`);
  assert.equal(new Set(near.map(d => d.team)).size, near.length, 'one offer a team');
  near.forEach((d, k) => {
    assert.ok(d.moves.some(m => m.kind === 'p' && m.id === star.id && m.from === star.t && m.to === d.team), 'he goes to the other team');
    assert.ok(H.checkTrade({ teams: [star.t, d.team], moves: d.moves }).ok, `${d.team}: legal`);
    assert.ok(d.uB.u >= 1e6, `${d.team} still comes out ahead`);
    assert.ok(d.short >= 0);
    if (k) assert.ok(d.uA.u <= near[k - 1].uA.u + 1, 'best for his team first');
  });
  // the fallback is only for a named player: a team search ignores it
  const con = H.codes.find(c => H.teamCtx(c).tier === 'contend');
  assert.equal(H.findDeals({ team: con, mode: 'win', closest: true }).length, H.findDeals({ team: con, mode: 'win' }).length);
});

test('protected picks: a pick that stays home still counts for what it turns into', () => {
  const blend = pk => (H.pickValue(pk, 'prod') + H.pickValue(pk, 'market')) / 2;
  for (const pk of H.W.picks.filter(x => x.prot)) {
    const f = H.fallback(pk), info = H.pickInfo(pk);
    assert.ok(['swap', 'roll', 'second', 'picks', 'none'].includes(f.kind), pk.id + ' has a fallback kind');
    assert.ok(f.prod >= 0 && f.market >= 0, pk.id + ' fallback is never negative');
    // never worth more than the same pick with no protection at all, plus a late first's worth of slack for a roll
    const open = (H.pickValue0(Object.assign({}, pk, { id: pk.id + '#open', prot: null, fb: null }), 'market'));
    if (f.kind === 'second' || f.kind === 'none') assert.ok(H.pickValue(pk, 'market') <= open + 3e6, pk.id + ' protected is worth no more than unprotected');
    assert.ok(H.pickTerms(pk).length > 0);
    if (f.kind === 'swap') assert.ok(f.pSwap <= f.p + 1e-9 && info.conveys + f.pSwap <= 1 + 1e-9, pk.id + ' swap odds fit inside the protected range');
  }
  // The Clippers' 2028 first, owed to Boston: outright at 17-30, a swap for Boston's own first at 1-16. It was valued
  // at the 17-30 slice alone ($0.7M with the pick projected ninth), less than a second-rounder.
  const lac = H.W.picks.find(x => x.id === '2028-1-LAC');
  if (lac && lac.owner === 'BOS' && lac.fb && lac.fb.kind === 'swap') {
    const own = H.W.picks.find(x => x.id === '2028-1-BOS'), f = H.fallback(lac);
    assert.ok(f.pSwap > 0, 'the swap comes up');
    if (H.pickInfo(lac).avg < H.pickInfo(own).avg - 3) {
      assert.ok(blend(lac) > 5e6, 'a swap up into a better slot is worth real money: ' + blend(lac));
      assert.ok(blend(lac) > H.pickValue(H.W.picks.find(x => x.id === '2033-2-BOS'), 'market') * 2, 'worth more than a second');
    }
    assert.ok(/swap/.test(H.pickName(lac)) && /swap/.test(H.pickTerms(lac)));
  }
  const roll = H.W.picks.find(x => x.fb && x.fb.kind === 'roll');
  if (roll) { const f = H.fallback(roll); assert.ok(f.steps.length >= 1 && f.steps.every(s => s.y > roll.y)); assert.equal(new Set(f.steps.map(s => s.y)).size, f.steps.length); }
});

test('market view uses this season: a player 10 games in is priced on his current minutes and points too', () => {
  const p = Object.values(H.W.P).find(x => x.line && x.line.gp >= 10 && x.ppg != null);
  if (!p) return;
  assert.ok(p.live && p.live.gp === p.line.gp);
  const lo = Math.min(p.line.pts, p.ppg) - 0.06, hi = Math.max(p.line.pts, p.ppg) + 0.06;
  assert.ok(p.live.ppg >= lo && p.live.ppg <= hi, 'the blend sits between this season and last');
});

test('tangled firsts: each rule hands every pick to exactly one real team, and nobody gets more than the terms allow', () => {
  const groups = H.W.pickGroups.filter(g => g.fn);
  assert.ok(groups.length >= 1, 'at least one tangle applies to today\'s ledger');
  const r = Mo.rng(11);
  for (const g of groups) {
    const teams = g.picks.map(id => id.split('-')[2]);
    for (let n = 0; n < 400; n++) {
      // every team a different slot, as in a real draft
      const order = Array.from({ length: 30 }, (_, k) => k + 1).sort(() => r() - 0.5), s = {};
      teams.forEach((c, k) => { s[c] = order[k]; });
      const out = g.fn(s);
      for (const c of teams) assert.ok(H.W.T[out[c]], g.id + ': ' + c + '\'s pick goes to a real team (' + out[c] + ') at ' + JSON.stringify(s));
      const count = {}; for (const c of teams) count[out[c]] = (count[out[c]] || 0) + 1;
      if (g.id === 't2028-BRK-PHI-PHO-NYK-WAS-POR-MIL') {
        assert.ok(count.BRK === (s.PHI >= 9 ? 2 : 1), 'Brooklyn gets two of four, or one of three: ' + JSON.stringify([s, out]));
        for (const c of ['NYK', 'PHO', 'WAS', 'POR', 'MIL']) assert.equal(count[c], 1, c + ' ends up with one first');
        const mine = teams.filter(c => out[c] === 'BRK').map(c => s[c]), pool = ['BRK', 'PHO', 'NYK'].concat(s.PHI >= 9 ? ['PHI'] : []).map(c => s[c]);
        assert.ok(mine.includes(Math.min(...pool)), 'Brooklyn always gets the best of the pool');
      }
      if (g.id === 't2029-POR-BOS-MIL') { const o = teams.slice().sort((a, b) => s[a] - s[b]); assert.deepEqual([out[o[0]], out[o[1]], out[o[2]]], ['POR', 'WAS', 'POR']); }
      if (g.id === 't2029-HOU-DAL-PHO') { assert.equal(count.HOU, 2); assert.equal(count.BRK, 1); }
      if (g.id === 't2028-UTA-CLE-LAL-ATL') { for (const c of teams) assert.equal(count[c], 1); assert.equal(s[teams.find(c => out[c] === 'UTA')], Math.min(s.UTA, s.CLE, s.LAL)); }
    }
    // the group's value is all handed out: what its picks are worth in total, whoever holds them
    const got = H.groupValues(g, 'market'), total = Object.values(got).reduce((a, b) => a + b, 0);
    assert.ok(total > 0 && Object.keys(got).every(c => H.W.T[c]));
  }
});

test('a first that moves takes its rookie-scale salary with it', () => {
  const pk = H.W.picks.find(x => x.r === 1 && x.y === 2027 && x.owner === x.from && !x.prot && !x.group && !x.locked && !x.frozen);
  const to = H.codes.find(c => c !== pk.owner);
  const m = { kind: 'k', id: pk.id, from: pk.owner, to };
  const sal = [1, 2, 3, 4].map(j => H.pickSalary(m, j));
  assert.ok(sal[0] > 1e6 && sal[1] > sal[0], 'the pick is paid from 2027-28 on: ' + sal);
  assert.equal(H.pickSalary(m, 0), 0, 'nothing this season');
  const s = H.tradeSummary({ teams: [pk.owner, to], moves: [m, { kind: 'k', id: '2033-2-' + to, from: to, to: pk.owner }] });
  assert.ok(Math.abs(s[pk.owner].dPay[1] + sal[0]) < 1 && Math.abs(s[to].dPay[1] - sal[0]) < 1, 'payroll moves both ways');
});

test('value range: the other 29 teams, best first; an expensive near-star swings more than a cheap role player', () => {
  const p = H.players().find(x => H.salary(x, 0) >= 40e6 && H.lastYear(x) >= 2);
  const vr = H.valueRange(p);
  assert.equal(vr.rows.length, 29);
  assert.ok(!vr.rows.some(r => r.c === p.t) && vr.hi.v >= vr.lo.v && vr.top.length === 3);
  for (let k = 1; k < vr.rows.length; k++) assert.ok(vr.rows[k - 1].v >= vr.rows[k].v);
  const cheap = H.players().find(x => H.salary(x, 0) <= 4e6 && H.lastYear(x) >= 2 && H.tradeValue(x) > 20e6);
  if (cheap) { const c = H.valueRange(cheap); assert.ok(vr.hi.v - vr.lo.v > c.hi.v - c.lo.v, 'the big salary moves more by team'); }
});

test('Bird rights: a re-signed season counts salary at the trade weight, so an expiring star is more than a rental', () => {
  const star = H.players().filter(x => H.lastYear(x) === 0 && H.faKind(x) === 'UFA' && H.valRating(x, 0) >= 3).sort((a, b) => H.valRating(b, 0) - H.valRating(a, 0))[0];
  if (!star) return;
  const tp = H.tradeParts(star);
  assert.ok(tp.bird > 0.5 * Math.max(0, tp.contract), 'his rights are worth a real share of this season: ' + tp.bird + ' vs ' + tp.contract);
  const old = Object.values(H.W.P).find(x => x.age >= 36 && H.lastYear(x) === 0 && H.salary(x, 0) > 5e6);
  if (old) assert.ok(H.birdValue(old, null, true) < H.birdValue(star, null, true));
});

test('market view: no cliff at the star line, and a deal that only shuffles the bench ranks below one that moves a starter', () => {
  const base = H.players().find(x => x.age >= 25 && x.age <= 28 && (x.yos ?? 0) >= 4 && !x.live);
  const base2 = base || H.players().find(x => x.age >= 25 && x.age <= 28 && (x.yos ?? 0) >= 4);
  const at = (r, ppg) => Mo.market(Object.assign({}, base2, { o: r, d: 0, ppg, mpg: 33, live: null, darko: null }), 0, H.W);
  const below = at(2.49, 18.9), above = at(2.5, 19);
  assert.ok(above / below < 1.1, 'a hair under star numbers is priced a hair under: ' + below + ' vs ' + above);
  assert.ok(at(1.4, 13) < at(2.0, 17) && at(2.0, 17) < above, 'and the price climbs on the way there');
  // the losing side of the grade scale: giving away about ten median firsts is a D, not a C
  assert.equal(H.gradeLetter(-100e6, 400e6), 'D');
  assert.equal(H.gradeLetter(-140e6, 600e6), 'F');
  assert.equal(H.gradeLetter(-20e6, 400e6), 'B-');
  assert.equal(H.gradeLetter(20e6, 400e6), 'B+');
});

test('role players: surplus trades at a discount, a star\'s counts in full, and a bad contract costs what it costs', () => {
  const ps = H.players().filter(x => !(x.c && x.c.rk && (x.yos ?? 9) <= 3));
  for (const p of ps) { const g = H.roleG(p); assert.ok(g >= H.cfg.roleW - 1e-9 && g <= 1 + 1e-9, p.n + ' ' + g); }
  const star = ps.filter(x => H.lastYear(x) >= 1).sort((a, b) => H.valRating(b, 0) - H.valRating(a, 0))[0];
  assert.equal(H.roleG(star), 1, 'the best player in the league is not a role player');
  // a cheap bench player with seasons left: every season's trade surplus is the full surplus times his share
  const role = ps.filter(x => H.roleG(x) < 0.45 && H.lastYear(x) >= 1 && H.salary(x, 0) <= 6e6 && H.tradeValue(x) > 5e6).sort((a, b) => H.tradeValue(b) - H.tradeValue(a))[0];
  assert.ok(role, 'there is a role player on a small deal worth something');
  const g = H.roleG(role);
  for (const mode of ['prod', 'market']) for (const r of H.surplus(role, mode).rows) {
    if (r.ov) continue;   // a team-option season counts its upside (tested below)
    const full = r.value - r.cost;
    assert.ok(Math.abs(r.surplus - (full > 0 ? full * g : full)) < 1, role.n + ' ' + r.season + ': ' + r.surplus + ' vs ' + full + ' x ' + g);
  }
  // an overpaid season is not marked down
  const bad = ps.find(x => H.roleG(x) < 0.6 && H.surplus(x, 'prod').rows.some(r => r.value - r.cost < -1e6));
  if (bad) for (const r of H.surplus(bad, 'prod').rows) if (r.value - r.cost < 0) assert.ok(Math.abs(r.surplus - (r.value - r.cost)) < 1);
  // nobody on a small deal is worth a star's haul any more: under four median firsts
  const mf = H.medianFirst();
  for (const p of ps) if (H.roleG(p) < 0.45) assert.ok(H.tradeValue(p) < 4 * mf, p.n + ' is a role player worth ' + (H.tradeValue(p) / mf).toFixed(1) + ' firsts');
});

test('team options count the upside: never below zero, never below the plain projection', () => {
  const ps = H.players().filter(x => x.c && x.c.opt && Object.values(x.c.opt).includes('TO'));
  assert.ok(ps.length > 20);
  let n = 0;
  for (const p of ps) for (const r of H.surplus(p, 'prod').rows) if (r.ov) {
    n++;
    assert.ok(r.surplus >= -1, p.n + ' ' + r.season + ' option season below zero: ' + r.surplus);
    const full = r.value - r.cost, plain = full > 0 ? full * H.roleG(p) : 0;
    assert.ok(r.surplus >= plain - 1, p.n + ' ' + r.season + ': ' + r.surplus + ' under ' + plain);
  }
  assert.ok(n > 20);
  // Nique Clifford (24th pick in 2025): his two option seasons are worth something now
  const nc = H.W.P['nique-clifford'];
  if (nc && nc.c.opt && nc.c.opt[1] === 'TO' && !(nc.c.dec && nc.c.dec[1])) assert.ok(H.surplus(nc, 'prod').rows.filter(r => r.ov && r.surplus > 0).length >= 1);
});

test('Denver\'s second first to Oklahoma City: top-5 protected in 2029, rolls to 2030, then a second', () => {
  const pk = H.W.picks.find(x => x.id === '2029-1-DEN');
  if (!pk || pk.owner !== 'OKC') return;
  assert.deepEqual([pk.prot.lo, pk.prot.hi, pk.prot.back], [1, 5, 'DEN']);
  const fb = H.fallback(pk);
  assert.equal(fb.kind, 'roll');
  assert.equal(fb.steps[0].y, 2030);
  assert.ok(fb.p > 0 && fb.p < 0.5 && fb.prod > 0 && fb.market > 0);
  assert.equal((H.W.picks.find(x => x.id === '2030-1-DEN') || {}).atRisk, '2029-1-DEN', 'Denver can\'t count on its 2030 first until this one conveys');
});

test('market view: a veteran scorer keeps his role, and a new contract counts as evidence of what teams pay', () => {
  // a prime-age veteran who scores more than his rating implies is still a scorer two seasons out (the hub's flag)
  const vet = { id: 'x-vet', age: 28, yos: 7, o: 1.2, d: 0, ppg: 20, mpg: 34, h: 0.9, c: { sal: [30e6, 32e6, 34e6] } };
  const now = Mo.statLine(vet, H.W.season, H.W), later = Mo.statLine(vet, H.W.season + 2, H.W);
  assert.ok(now.ppg - later.ppg < 1.5 && now.mpg - later.mpg < 2, 'two seasons on: ' + later.ppg + ' points, ' + later.mpg + ' minutes');
  // Banner 19 doesn't set the flag and keeps its own fade
  const plain = Object.assign({}, H.W, { gapFade: undefined, roleStays: false });
  assert.ok(now.ppg - Mo.statLine(vet, H.W.season + 2, plain).ppg > 3, 'without the flag the old fade still runs');
  // role minutes off a smooth curve: no five-minute step at a rating of 1.0
  assert.ok(Math.abs(Mo.roleMinS(1.0) - Mo.roleMinS(0.99)) < 0.1 && Mo.roleMinS(1) === Mo.roleMin(1));
  // the contract as evidence: a long deal above the fitted price lifts the market view toward the salary, never past it
  const ps = H.players().filter(x => !x.rook);
  const long = ps.filter(x => x.age <= 28 && H.lastYear(x) >= 3 && H.salary(x, 0) > 1.4 * H.marketAt(x, 0) && H.marketAt(x, 0) < 0.6 * H.CBA.maxSal(x.yos ?? 3, 0)).sort((a, b) => H.salary(b, 0) - H.salary(a, 0))[0];
  assert.ok(long, 'someone is on a long deal well above the fitted price');
  assert.ok(H.marketVal(long, 0) > H.marketAt(long, 0) + 1e6 && H.marketVal(long, 0) < H.salary(long, 0), long.n + ': ' + H.marketAt(long, 0) + ' < ' + H.marketVal(long, 0) + ' < ' + H.salary(long, 0));
  // a deal in its last season, and a salary under the fit, add nothing
  // an older contract (three seasons left or fewer) and a player past his prime (31 and up) get nothing from it:
  // a bad old deal reads exactly as the fit has it
  const stale = ps.filter(x => (H.lastYear(x) <= 2 || x.age >= 31) && H.salary(x, 0) > 1.3 * H.marketAt(x, 0) && H.marketAt(x, 0) < 0.6 * H.CBA.maxSal(x.yos ?? 3, 0));
  assert.ok(stale.length > 5, 'there are old deals above the fitted price');
  for (const x of stale) assert.ok(Math.abs(H.marketVal(x, 0) - H.marketAt(x, 0)) < 1, x.n + ' (' + x.age + ', ' + (H.lastYear(x) + 1) + ' seasons left) is lifted by an old contract');
  // and past 30 a veteran's scoring fades the way it always did
  const old = Object.assign({}, vet, { id: 'x-old', age: 33 });
  assert.ok(Math.abs(Mo.statLine(old, H.W.season + 2, H.W).ppg - Mo.statLine(old, H.W.season + 2, plain).ppg) < 1.2, 'a 33-year-old is on the old fade');
  const cheap = ps.find(x => H.lastYear(x) >= 3 && H.salary(x, 0) < 0.7 * H.marketAt(x, 0) && H.marketAt(x, 0) < 0.6 * H.CBA.maxSal(x.yos ?? 3, 0));
  if (cheap) assert.ok(Math.abs(H.marketVal(cheap, 0) - H.marketAt(cheap, 0)) < 1);
  for (const x of ps) assert.ok(H.marketVal(x, 0) <= Math.max(H.CBA.maxSal(x.yos ?? 3, 0), H.prodAt(x, 0)) + 1, x.n + ' is priced past the max');
});

test('old stars: the market fade reaches a star, and Bird rights stop where a career does', () => {
  // a 37-year-old still putting up star numbers is not priced at the max (the hub's flag); Banner 19 is unchanged
  const old = { id: 'x-oldstar', age: 37, yos: 16, o: 3.6, d: 0.2, ppg: 25, mpg: 33, h: 0.8, c: { sal: [50e6] } };
  const cba = H.CBA, top = 0.95 * cba.maxSal(16, H.W.season);
  const hub = Mo.market(old, H.W.season, H.W), plain = Mo.market(old, H.W.season, Object.assign({}, H.W, { oldStars: false }));
  assert.ok(Math.abs(plain - top) < 1, 'without the flag a star is priced at the max at any age');
  assert.ok(Math.abs(hub - top * Math.pow(0.85, 4)) < 1e5, 'at 37 the fade is four seasons deep: ' + hub + ' vs ' + top);
  // a 30-year-old star is untouched
  const prime = Object.assign({}, old, { id: 'x-primestar', age: 30, yos: 9 });
  assert.equal(Mo.market(prime, H.W.season, H.W), Mo.market(prime, H.W.season, Object.assign({}, H.W, { oldStars: false })));
  // nobody's Bird rights are worth anything if every season they cover comes at 39 or older
  for (const p of H.players()) if (p.age + H.lastYear(p) + 1 >= 39) assert.ok(H.birdValue(p) < 1, p.n + ' (' + p.age + ') has Bird rights worth ' + H.birdValue(p));
});

test('trade finder: one deal per headliner and three per partner at most', () => {
  for (const A of ['MEM', 'DAL']) {
    const out = H.findDeals({ team: A });
    assert.ok(out.length >= 3, A + ' gets a list');
    const head = c => { const best = dir => c.moves.filter(m => m.kind === 'p' && m[dir] === A).map(m => H.W.P[m.id]).sort((x, y) => H.tradeValue(y) - H.tradeValue(x))[0]; const h = best('to') || best('from'); return c.team + ':' + (h ? h.id : ''); };
    const heads = out.map(head), per = {};
    assert.equal(new Set(heads).size, heads.length, A + ': the same headliner from the same team twice: ' + heads.join(', '));
    for (const c of out) per[c.team] = (per[c.team] || 0) + 1;
    for (const [t, n] of Object.entries(per)) assert.ok(n <= 3, A + ' lists ' + t + ' ' + n + ' times');
    for (const c of out) assert.ok(H.checkTrade({ teams: [A, c.team], moves: c.moves }).ok, 'every listed deal is legal');
  }
});

test('on-court value: wins over replacement at the league price of a win, games and survival fit to history', () => {
  assert.ok(inputs.valueModel && H.warOn(), 'the value model is loaded and on by default');
  const w = H.findPlayer('victor-wembanyama'), cur = H.findPlayer('stephen-curry');
  // the league's price of a win comes from this season's payroll: about $5-6M
  assert.ok(H.perWin() > 4e6 && H.perWin() < 7e6, 'per win ' + H.perWin());
  // the best player in the league: Front Office Dashboard's scale ($63M), not the old $139M
  const v = H.prodAt(w, 0);
  assert.ok(v > 55e6 && v < 100e6, 'Wembanyama ' + v);
  // nobody is projected for more games than the model's ceiling (92%), and a 38-year-old's year four is a long shot
  for (const p of H.players().slice(0, 120)) { const x = H.warAt(p, 1); assert.ok(x.games <= 82 * 0.92 + 0.01, p.id); }
  assert.ok(H.vmIn(cur).s[4] < H.vmIn(w).s[4], 'survival falls with age');
  // value is linear in wins: the same player with a point more impact (your own read) gains about 2.75 x minutes share of a win
  const base = H.warAt(w, 1).war; H.setAdj(w.id, 1); const up = H.warAt(w, 1).war; H.setAdj(w.id, 0);
  assert.ok(up > base && up - base < 3, 'a point of impact ' + (up - base));
  // the market view is a salary forecast (never past the max); trade value averages on-court value with the market's
  // read (near the max, on-court value stands in for it), or uses on-court value alone with tradeMix "court"
  for (let j = 0; j < 3; j++) assert.ok(H.marketVal(w, j) <= H.CBA.maxSal((w.yos ?? 3) + j, j) + 1);
  const tp = H.tradeParts(w), sp = H.surplus(w, 'tprod'), st = H.surplus(w, 'tmarket');
  assert.ok(Math.abs(tp.total - ((sp.pv + st.pv) / 2 + tp.bird)) < 1);
  H.set('tradeMix', 'court');
  const tc = H.tradeParts(w);
  assert.ok(Math.abs(tc.total - (sp.pv + tc.bird)) < 1);
  H.set('tradeMix', 'blend');
});

test('on-court value: the legacy model is one setting away', () => {
  const Hl = Hub.build(inputs, { sims: 20, futureSims: 10, value: 'legacy' });
  assert.ok(!Hl.warOn());
  const w = Hl.findPlayer('victor-wembanyama');
  assert.ok(Hl.prodAt(w, 0) > 100e6, 'legacy prices a star past $100M');
  // and with no model file the hub falls back to legacy on its own
  const Hn = Hub.build(Object.assign({}, inputs, { valueModel: null }), { sims: 20, futureSims: 10 });
  assert.ok(!Hn.warOn());
});

test('on-court value: the trade-only star premium raises a star\'s trade value and leaves his on-court value alone', () => {
  const w = H.findPlayer('victor-wembanyama');
  H.set('starPrem', 0);
  const v0 = H.prodAt(w, 1), t0 = H.tradeValue(w);
  H.set('starPrem', 0.1);
  assert.ok(Math.abs(H.prodAt(w, 1) - v0) < 1, 'value unchanged');
  assert.ok(H.tradeValue(w) > t0, 'trade value up');
  H.set('starPrem', 0.1);
});

test('trade finder, get a player: kinds of construction from easy yes to long shot, each legal', () => {
  // a role player on a cheap deal, wanted by a team with a trade exception
  const A = H.codes.find(c => (H.W.T[c].tpes || []).some(x => x.amt >= 10e6));
  const want = Object.values(H.W.P).filter(p => p.t !== A && !p.two && H.salary(p, 0) > 3e6 && H.salary(p, 0) < 9e6 && H.mpgAt(p, 0) >= 15 && !(p.injury && p.injury.season))
    .sort((a, b) => H.tradeValue(b) - H.tradeValue(a));
  let list = [], p = null;
  for (const q of want.slice(0, 12)) { list = H.findDeals({ team: A, mode: 'get', player: q.id }); if (new Set(list.map(d => d.tier)).size >= 2 && new Set(list.map(d => d.kind)).size >= 2) { p = q; break; } }
  assert.ok(p, 'some role player has deals at two levels and of two kinds for ' + A);
  for (const d of list) {
    assert.equal(d.team, p.t, 'every deal is with his team');
    assert.ok(d.moves.some(m => m.kind === 'p' && m.id === p.id && m.from === p.t && m.to === A), 'he goes to ' + A);
    assert.ok(H.checkTrade({ teams: [A, p.t], moves: d.moves }).ok, 'legal');
    assert.ok(['picks', 'players', 'swap', 'bad', 'core'].includes(d.kind) && [0, 1, 2, 3].includes(d.tier));
    assert.ok(['tpe', 'room', 'match'].includes(d.how));
    if (d.kind === 'swap') assert.ok(d.moves.some(m => m.kind === 's' && m.from === A));
  }
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1], b = list[i];
    assert.ok(a.tier < b.tier || (a.tier === b.tier && a.uA.u >= b.uA.u - 1), 'most acceptable first, then cheapest for the buyer');
  }
  // the most acceptable group is one his team comes out well ahead on; the least, one it would want more for
  if (list[0].tier <= 1) assert.ok(list[0].uB.u > 0);
  // his team throws in salary, never its young players
  for (const d of list) for (const m of d.moves) if (m.kind === 'p' && m.from === p.t && m.id !== p.id && !(d.kind === 'bad')) assert.ok(!(H.W.P[m.id].age <= 24), H.W.P[m.id].n);
  assert.deepEqual(H.findDeals({ team: p.t, mode: 'get', player: p.id }), [], 'his own team can\'t trade for him');
});

test('trade finder, get a player: the buyer\'s limits (payroll line, keep firsts, keep young players) hold on every deal', () => {
  const A = H.codes.find(c => (H.W.T[c].tpes || []).some(x => x.amt >= 10e6));
  const want = Object.values(H.W.P).filter(p => p.t !== A && !p.two && H.salary(p, 0) > 3e6 && H.salary(p, 0) < 9e6 && H.mpgAt(p, 0) >= 15 && !(p.injury && p.injury.season))
    .sort((a, b) => H.tradeValue(b) - H.tradeValue(a));
  const p = want.find(q => H.findDeals({ team: A, mode: 'get', player: q.id }).length >= 2);
  assert.ok(p);
  const young = q => q.age <= 24 || !!(q.c && q.c.rk && (q.yos ?? 9) <= 3);
  for (const under of ['tax', 'a1', 'a2']) for (const d of H.findDeals({ team: A, mode: 'get', player: p.id, under }))
    assert.ok(H.checkTrade({ teams: [A, p.t], moves: d.moves }).teams[A].P2 <= require('../nba/lib/cba.js').levelAmt(under, 0), under);
  for (const d of H.findDeals({ team: A, mode: 'get', player: p.id, noFirsts: true, keepYoung: true })) for (const m of d.moves) {
    if (m.from !== A) continue;
    assert.ok(m.kind !== 's' && !(m.kind === 'k' && H.pickById(m.id).r === 1), 'no firsts or swaps');
    if (m.kind === 'p') assert.ok(!young(H.W.P[m.id]), 'no young players: ' + H.W.P[m.id].n);
  }
});

test('cap lines: going into the tax costs the payout share (and a repeater year), getting under earns it, aprons count too', () => {
  const CB = require('../nba/lib/cba.js'), share = H.taxPayout();
  assert.ok(share > 0, 'some team pays tax, so there is a payout');
  const under = H.codes.find(c => { const p = H.payroll(c, 0); return p < CB.tax(0) - 1e6 && p > CB.tax(0) - 10e6; });
  if (under) {
    // (scaled by how much the team cares about tax, H.taxW)
    const gap = CB.tax(0) - H.payroll(under, 0), into = H.lineEffect(under, [gap + 1e6, 0]);
    assert.ok(into.v <= -share * H.taxW(under) + 1, 'into the tax costs at least the payout share');
    assert.equal(into.notes[0].k, 'intotax');
    assert.equal(H.lineEffect(under, [gap - 0.5e6, 0]).v, 0, 'staying under costs nothing extra');
  }
  const over = H.codes.find(c => { const p = H.payroll(c, 0); return p > CB.tax(0) + 1e6 && p < CB.a1(0); });
  if (over) {
    const out = H.lineEffect(over, [CB.tax(0) - H.payroll(over, 0) - 1e6, 0]);
    assert.ok(out.v >= share * H.taxW(over) - 1 && out.notes.some(n => n.k === 'undertax'), 'getting under earns the share back');
  }
  const a1 = H.codes.find(c => { const p = H.payroll(c, 0); return p > CB.tax(0) && p < CB.a1(0); }) || under;
  const e = H.lineEffect(a1, [CB.a1(0) - H.payroll(a1, 0) + 1e6, 0]);
  assert.ok(e.notes.some(n => n.k === 'overa1'), 'crossing the first apron is noted');
});

test('trade finder, sell a player: buyers across the league at every level, each legal, a different buyer in a group and kind', () => {
  const A = H.codes.find(c => H.teamCtx(c).tier === 'contend');
  const p = Object.values(H.W.P).filter(q => q.t === A && !q.two && H.salary(q, 0) > 6e6 && H.salary(q, 0) < 20e6 && !(q.injury && q.injury.season) && !(q.noTrade && q.noTrade > H.asOf)).sort((a, b) => H.tradeValue(b) - H.tradeValue(a))[0];
  // (a player who just signed an extension can't be traded for six months: Pritchard, Dec. 2026)
  const list = H.findDeals({ team: A, mode: 'give', player: p.id });
  assert.ok(list.length >= 3, A + ' can trade ' + p.n);
  assert.ok(new Set(list.map(d => d.team)).size >= 2, 'more than one buyer');
  const seen = new Set();
  for (const d of list) {
    assert.ok(d.moves.some(m => m.kind === 'p' && m.id === p.id && m.from === A && m.to === d.team), 'he goes to the buyer');
    assert.ok(H.checkTrade({ teams: [A, d.team], moves: d.moves }).ok, 'legal');
    for (const m of d.moves) if (m.kind !== 'p') assert.equal(m.from, d.team, 'picks come from the buyer');
    const k = d.tier + d.kind + d.team; assert.ok(!seen.has(k), 'one deal per buyer in a group and kind'); seen.add(k);
  }
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].tier <= list[i].tier, 'most acceptable first');
});

test('trade finder, start from a team: each goal searches its own way, and win now adds wins this season', () => {
  const A = H.codes.find(c => H.teamCtx(c).tier === 'contend');
  const win = H.findDeals({ team: A, mode: 'goal', goal: 'win' });
  assert.ok(win.length >= 2, A + ' has win-now deals');
  for (const d of win) {
    assert.equal(d.dir, 'get');
    assert.ok(d.uA.dw > 0, 'adds wins');
    assert.ok(H.checkTrade({ teams: [A, d.team], moves: d.moves }).ok, 'legal');
  }
  for (const d of H.findDeals({ team: A, mode: 'goal', goal: 'picks' })) assert.equal(d.dir, 'give');
  const CB = require('../nba/lib/cba.js');
  const over = H.codes.find(c => H.payroll(c, 0) > CB.tax(0) + 2e6);
  for (const d of H.findDeals({ team: over, mode: 'goal', goal: 'tax' })) assert.ok(H.checkTrade({ teams: [over, d.team], moves: d.moves }).teams[over].P2 <= CB.tax(0), 'ends under the tax');
  const under = H.codes.find(c => H.payroll(c, 0) < CB.tax(0));
  assert.deepEqual(H.findDeals({ team: under, mode: 'goal', goal: 'tax' }), [], 'already under: nothing to do');
});

test('real trades, graded: every deal in nba/data/deals.json has a letter, the pieces, the seasons and a read for each team', (tc) => {
  const book = JSON.parse(readFileSync(new URL('../nba/data/deals.json', import.meta.url), 'utf8'));
  assert.ok(book.deals.length >= 4);
  for (const d of book.deals) {
    // (an earlier season's league carries no trade exceptions or cash, so its legality check means nothing.) A trade the
    // hub found on its own (tools/nba_auto_deals.mjs) went through, so a failed check there means the hub's cap picture
    // is off somewhere (the Davis trade found the Warriors filed under the wrong mid-level): it's reported here, and the
    // fix goes into the hub's data
    assert.ok(d.graded, `${d.id} graded`);
    if (!d.asof && !d.graded.legal) { if (d.auto) tc.diagnostic(`${d.id}: the hub's cap check rejects a trade that went through`); else assert.fail(`${d.id} legal`); }
    for (const c of d.teams) {
      const t = d.graded.teams[c];
      assert.match(t.letter, /^[A-DF][+-]?$/, `${d.id} ${c} letter`);
      // an earlier season's deal (graded by tools/nba_asof.mjs): that season's years, no rotation or read kept, and a
      // salary dump can leave one side with only cash coming back
      if (d.asof) { assert.ok(t.pieces.length && t.years.length && t.years[0].season === (d.window === '2026 deadline' ? '2025-26' : '2026-27') && d.window, `${d.id} ${c} earlier season`); continue; }
      assert.ok(t.pieces.some((x) => x.dir === 'in') && t.pieces.some((x) => x.dir === 'out'), `${d.id} ${c} pieces both ways`);
      assert.ok(t.years.length && t.years[0].season === '2026-27', `${d.id} ${c} seasons`);
      assert.ok(t.rotation.after.length >= 7, `${d.id} ${c} rotation`);
      // the read is written by hand, so a trade the hub found on its own shows without one until it's written
      if (d.auto && !(d.read && d.read[c])) continue;
      assert.ok(d.read && d.read[c] && !/undefined|NaN|\u2014/.test(d.read[c]), `${d.id} ${c} read`);
    }
  }
  // the Davis trade: the Warriors used the taxpayer mid-level on Melton (hard-capped at the second apron, not the first),
  // so it passes, with their unprotected 2032 first in it and Golden State between the aprons before and after
  const dv = book.deals.find((d) => d.id === 'gsw-was-2026-12-31');
  assert.ok(dv.graded.legal && dv.moves.some((m) => m.kind === 'k' && m.id === '2032-1-GSW' && m.to === 'WAS'));
  assert.ok(dv.graded.teams.GSW.years[0].lineBefore === 'a1' && dv.graded.teams.GSW.years[0].lineAfter === 'a1');
  const ex = JSON.parse(readFileSync(new URL('../nba/data/exceptions.json', import.meta.url), 'utf8'));
  assert.equal(ex.teams.GSW.kind, 'tmle');
  // tonight's Gordon deal: Denver drops under the second apron and its tax bill near ESPN's $75.3M to $29M, the
  // Clippers go into the tax
  const g = book.deals.find((d) => d.id === 'den-lac-2026-12-16').graded.teams;
  assert.ok(g.DEN.keys.includes('Under the 2nd apron'));
  assert.ok(Math.abs(g.DEN.years[0].taxBefore - 75.3e6) < 2e6 && Math.abs(g.DEN.years[0].taxAfter - 29e6) < 6e6);
  assert.ok(g.LAC.keys.includes('Into the tax'));
});

test('tax counts by how much a team cares: its owner\'s appetite and where it stands', () => {
  const app = (c) => H.W.T[c].fo && H.W.T[c].fo.tax;
  for (const c of H.codes) { const w = H.taxW(c); assert.ok(w > 0 && w <= 1, c + ' ' + w); }
  const pay = H.codes.find((c) => app(c) === 'pay' && H.teamCtx(c).tier === 'contend'), never = H.codes.find((c) => app(c) === 'never' && H.teamCtx(c).tier === 'rebuild');
  if (pay && never) assert.ok(H.taxW(pay) < H.taxW(never));
  // the same payroll change costs a paying contender less than it would with every dollar counted
  if (pay) { const d = [20e6, 20e6, 0, 0, 0], a = H.taxValue(pay, d).v; H.set('taxAppetite', false); const b = H.taxValue(pay, d).v; H.set('taxAppetite', true); assert.ok(a >= b, a + ' vs ' + b); }
});

test('the 2026 deadline, graded as it stood: every deal there, picks as they projected then, and none of it moves today\'s league', () => {
  const book = JSON.parse(readFileSync(new URL('../nba/data/deals.json', import.meta.url), 'utf8'));
  const past = book.deals.filter((d) => d.asof === '2026-02-04');
  assert.ok(past.length >= 25 && past.every((d) => d.window === '2026 deadline' && d.date <= '2026-02-05'));
  // Indiana's 2026 first (to the Clippers only at 5-9): a coin flip that day under the old lottery, not where it landed
  const z = past.find((d) => d.id === 'ind-lac-2026-02-05');
  const pk = z.graded.teams.LAC.pieces.find((x) => x.kind === 'k' && /2026 1st/.test(x.name));
  assert.match(pk.name, /5-9/);
  assert.ok(pk.proj.conveys > 0.35 && pk.proj.conveys < 0.75 && pk.proj.lo >= 5 && pk.proj.hi <= 9, JSON.stringify(pk.proj));
  assert.ok(z.landed && /No\. 5/.test(z.landed['2026-1-IND']) && /Wagler/.test(z.since));
  // the seasons are labeled from 2025-26, and the picks by their real years
  assert.ok(past.every((d) => Object.values(d.graded.teams).every((t) => t.years[0].season === '2025-26' && t.pieces.every((x) => !/2033/.test(x.name)))));
  // last season's moves don't touch today's rosters or pick ledger: Zubac is a Pacer, and Indiana's 2029 first is the Clippers'
  assert.equal(H.W.P['ivica-zubac'] && H.W.P['ivica-zubac'].t, 'IND');
  const p29 = H.W.picks.find((x) => x.id === '2029-1-IND'); if (p29) assert.equal(p29.owner, 'LAC');
});

test('the 2026 draft and offseason, graded the day of each trade: swaps named, and a sign-and-trade saves its sender nothing', () => {
  const book = JSON.parse(readFileSync(new URL('../nba/data/deals.json', import.meta.url), 'utf8'));
  const summer = book.deals.filter((d) => d.window === '2026 offseason' || d.window === '2026 draft');
  assert.ok(summer.length >= 20 && summer.every((d) => d.asof === d.date && d.date >= '2026-06-20' && d.date <= '2026-10-01'));
  // every piece has a readable name (no raw pick ids like 2030-1-MIA)
  for (const d of summer) for (const t of Object.values(d.graded.teams)) for (const x of t.pieces) assert.ok(!/^\d{4}-[12]-[A-Z]{3}$/.test(x.name), d.id + ' ' + x.name);
  // Denver sent Peyton Watson in a sign-and-trade: no tax or cap-line savings for it
  const w = summer.find((d) => d.id === 'cle-five-team-2026-08-20');
  if (w) assert.ok(w.graded.teams.DEN.tax === 0 && w.graded.teams.DEN.line === 0);
});

test('picks traded in graded deals move even before the ledger source catches up', () => {
  // Dec. 2026: Brooklyn sent New Orleans its 2028 second and its share of Houston's 2029 three-pick tangle;
  // Denver sent the Clippers Cleveland's 2031 first
  assert.equal(H.pickById('2028-2-BRK').owner, 'NOP');
  assert.equal(H.pickById('2031-1-CLE').owner, 'LAC');
  const g = ['HOU', 'DAL', 'PHO'].map(c => H.pickById('2029-1-' + c).owner);
  assert.ok(g.includes('NOP') && !g.includes('BRK'), 'the Nets share of the 2029 Houston tangle is the Pelicans now: ' + g);
  assert.ok(/Pelicans/.test(H.pickById('2029-1-HOU').note || ''), 'and the note says so');
});

test('a traded player keeps his contract while the contract feed still lists his old team', () => {
  // Dec. 17, 2026: the feed still had Gordon under Denver and Hachimura under the Clippers the day after their trade
  for (const id of ['aaron-gordon', 'rui-hachimura', 'zeke-nnaji']) {
    const p = H.W.P[id];
    assert.ok(p && !p.two, id + ' is on a standard contract, not a two-way');
    assert.ok(H.salary(p, 0) > 5e6, id + ' keeps his salary');
  }
});

test('dead money runs every season it is owed, and this season has every waived contract', () => {
  // stretched deals stay on the books for years: Lillard and Beal through 2029-30, Little through 2030-31
  assert.ok(H.dead('MIL', 3) > 22e6 && H.dead('MIL', 4) === 0, 'Lillard through 2029-30');
  assert.ok(H.dead('PHO', 3) > 22e6 && Math.abs(H.dead('PHO', 4) - 3107143) < 1, 'Beal through 2029-30, Little a year more');
  // Memphis: Caldwell-Pope's buyout, Russell, Clayton and Peavy waived, Anthony and Diakite stretched
  assert.ok(H.dead('MEM', 0) > 34e6 && Math.abs(H.dead('MEM', 1) - 3.7e6) < 1, 'Memphis dead money ' + H.dead('MEM', 0));
});

test("the Knicks' 2027 first the Pelicans hold turns into two seconds if it stays in its top-16 protection", () => {
  const pk = H.pickById('2027-1-NYK'), f = H.fallback(pk);
  assert.equal(f.kind, 'picks');
  assert.deepEqual(f.ids, ['2029-2-MEM', '2031-2-BRK']);
  assert.ok(/two 2nds/.test(H.pickTerms(pk)) && /Grizzlies' 2029 2nd and Nets' 2031 2nd/.test(H.pickFallbackText(pk)));
});

test('trade targets: every player has a reason and a best fit that is not his own team', () => {
  const T = H.tradeTargets();
  assert.ok(T.length > 30);
  for (const x of T) {
    assert.ok(x.why.length > 0 && x.best && x.best !== x.t, x.id);
    if (x.why.includes('vet')) assert.ok(x.age >= 28 && x.tier === 'rebuild', x.id + ' vet on a rebuilding team');
    if (x.why.includes('dump')) assert.ok(x.line && x.under >= 0, x.id + ' clears a line');
  }
  // the best fit is the contender he's worth most to, and the runner-up is a different team worth no more
  for (const x of T) if (x.next) assert.ok(x.next !== x.best && x.nextV <= x.bestV + 1, x.id);
  // at least a handful of teams show up as someone's best fit
  assert.ok(new Set(T.map(x => x.best)).size >= 6);
});

test('rankings count health and minutes: a player out for the season adds nothing this season, and stepping away cuts next season too', () => {
  const p = Object.values(H.W.P).filter(q => !q.rook && !q.injury && q.line && q.line.gp >= 10 && H.valRanks()[q.id]).sort((a, b) => H.valRanks()[b.id].wins - H.valRanks()[a.id].wins)[5];
  const before = { ...H.valRanks()[p.id] };
  // (a top-20 player by wins: injured players ahead of him in the ranking can push the sixth-best healthy one past 10)
  assert.ok(before.w0 > 0 && before.w1 > 0 && before.wR <= 20, p.n + ' is No. ' + before.wR);
  p.injury = { st: 'Out', note: 'He announced he is stepping away from basketball.', season: true, away: true };
  H.setAdj('__clear', 0);
  const o = H.valRanks()[p.id];
  assert.equal(o.w0, 0);
  assert.ok(o.w1 <= before.w1 * 0.31, 'next season ' + o.w1 + ' vs ' + before.w1);
  assert.ok(o.wR > before.wR && o.out);
  assert.equal(o.vR, before.vR, 'the per-possession rating rank is untouched');
  delete p.injury; H.setAdj('__clear', 0);
});

test('trades count salary in full, like contract surplus (Dec. 19, 2026)', () => {
  assert.equal(H.cfg.salW ?? 1, 1);
  assert.equal(H.cfg.tradeSalW, 1);
  const p = Object.values(H.W.P).filter(q => !q.rook && H.salary(q, 0) > 40e6).sort((a, b) => H.salary(b, 0) - H.salary(a, 0))[3];
  const full = H.surplus(p, 'tprod').pv, s0 = H.cfg.tradeSalW;
  H.set('tradeSalW', 0.65); const at65 = H.surplus(p, 'tprod').pv; H.set('tradeSalW', s0);
  assert.ok(at65 > full + 10e6, p.n + ': ' + at65 + ' vs ' + full);
});

test('draft class strength: a 2027 No. 1 counts less than an average No. 1, a 2028 No. 1 a bit more, later drafts as average', () => {
  assert.ok(H.classMul(2027, 1) < H.classMul(2027, 5) && H.classMul(2027, 5) < H.classMul(2027, 20) && H.classMul(2027, 20) < 1);
  assert.equal(H.classMul(2027, 2), H.classMul(2027, 14));
  assert.ok(H.classMul(2028, 1) > 1 && H.classMul(2029, 1) === 1 && H.classMul(2031, 40) === 1);
  const pk = H.pickById('2027-1-' + H.codes.slice().sort((a, b) => H.pickInfo(H.pickById('2027-1-' + a)).avg - H.pickInfo(H.pickById('2027-1-' + b)).avg)[0]);
  const on = H.pickValue(pk); H.set('classAdj', false); const off = H.pickValue(pk); H.set('classAdj', true);
  assert.ok(on < off * 0.9 && on > off * 0.75, pk.id + ': ' + on + ' vs ' + off);
});

test("Trade Targets, buyer's view: every player is worth more to the buyer than to his team, and young cores stay off the list", () => {
  const con = H.codes.find(c => H.teamCtx(c).tier === 'contend');
  const list = H.buyerTargets(con);
  assert.ok(list.length > 5, con + ' has ' + list.length);
  for (const x of list) {
    assert.notEqual(x.t, con);
    assert.ok(x.gain >= 2e6 && x.bestV > x.own, x.id);
  }
  // a team's top three by rating aren't offered if they're 27 or under
  for (const c of H.codes) {
    const top3 = Object.values(H.W.P).filter(q => q.t === c && !q.two && H.salary(q, 0) > 0).sort((a, b) => H.rating(b, 0) - H.rating(a, 0)).slice(0, 3);
    for (const q of top3) if (q.age <= 27) assert.ok(!list.some(x => x.id === q.id), q.n);
  }
  for (let k = 1; k < list.length; k++) assert.ok(list[k - 1].bestV >= list[k].bestV);
});

test('second-round tangles: 2028 Utah gets the worst of four and Charlotte the rest, 2031 Oklahoma City the better of two, 2029 conditional 2nds go to the likelier team', () => {
  const g = H.groupOf(H.pickById('2028-2-LAC'));
  if (g) {
    const own = H.assignGroup(g, { '2028-2-DET': 10, '2028-2-CHO': 5, '2028-2-LAC': 20, '2028-2-MIA': 15, '2028-2-NYK': 25 });
    assert.equal(own['2028-2-NYK'], 'UTA'); assert.equal(own['2028-2-CHO'], 'CHO'); assert.equal(own['2028-2-LAC'], 'CHO'); assert.equal(own['2028-2-DET'], 'CHO');
    const own2 = H.assignGroup(g, { '2028-2-DET': 28, '2028-2-CHO': 5, '2028-2-LAC': 20, '2028-2-MIA': 15, '2028-2-NYK': 3 });
    assert.equal(own2['2028-2-DET'], 'PHI'); assert.equal(own2['2028-2-LAC'], 'UTA');
  }
  const h = H.groupOf(H.pickById('2031-2-HOU'));
  if (h) {
    assert.deepEqual(H.assignGroup(h, { '2031-2-ATL': 10, '2031-2-HOU': 5 }), { '2031-2-ATL': 'HOU', '2031-2-HOU': 'OKC' });
    assert.deepEqual(H.assignGroup(h, { '2031-2-ATL': 10, '2031-2-HOU': 27 }), { '2031-2-ATL': 'OKC', '2031-2-HOU': 'BOS' });
  }
  for (const id of ['2029-2-DEN', '2029-2-MIN']) { const p = H.pickById(id); if (p && p.cond) { assert.ok([p.cond.yes, p.cond.no].includes(p.owner)); assert.match(p.note, /%/); } }
});

test("a rebuilding team's own star is valued like a middle team would, and only by his own team", () => {
  const stars = Object.values(H.W.P).filter(p => H.franchise(p, p.t));
  for (const p of stars) {
    assert.equal(H.teamCtx(p.t).tier, 'rebuild');
    const other = H.codes.find(c => c !== p.t && H.teamCtx(c).tier === 'rebuild');
    if (other) assert.ok(!H.franchise(p, other));
  }
  assert.ok(stars.length <= 30);
});

test('this season is priced by title and playoff odds: a win is worth more to a team near the top, nothing to a rebuilding team', () => {
  const odds = H.oddsBase(), byTitle = H.codes.slice().sort((a, b) => odds[b].title - odds[a].title);
  const top = byTitle[0], fringe = byTitle.find(c => H.teamCtx(c).tier === 'contend' && odds[c].title < 0.02);
  const per = c => { const s = H.oddsSlope(c); return H.winNow(c, 1, s.t, s.p); };
  if (fringe) assert.ok(per(top) > per(fringe), top + ' vs ' + fringe);
  const reb = H.codes.find(c => H.teamCtx(c).tier === 'rebuild');
  if (reb) assert.equal(per(reb), 0);
  // a trade's before and after run on the same dice: a deal with nothing in it changes nothing
  const sum = H.tradeSummary({ teams: [top, reb || byTitle[1]], moves: [] });
  assert.ok(Math.abs(sum[top].titleAfter - sum[top].titleBefore) < 1e-9);   // (to rounding: the sums add in a different order)
});

test('grades: B is within $5M of even, so a team that comes out behind reads lower than one that comes out ahead', () => {
  assert.equal(H.gradeLetter(0.2e6, 45e6), 'B');
  assert.equal(H.gradeLetter(-5.5e6, 45e6), 'B-');
  assert.equal(H.gradeLetter(7.8e6, 60e6), 'B+');
});

test("a player card's value steps add up to his full-season value", () => {
  const p = H.players().filter(q => H.vmIn(q)).sort((a, b) => H.rating(b, 0) - H.rating(a, 0))[10];
  const v = H.valueSteps(p, 0);
  assert.ok(Math.abs(v.still * (v.base + v.reg + v.playoff) - v.total) < 1);
  const row = H.surplus(p, 'prod').rows[0];
  assert.ok(Math.abs(row.value / row.part / (1 - H.outShare(p)) - v.total) < 1e5, p.n);
});

test("the Ringer's Top 100 moves dollar values a little: capped, faded, and never for the injured or an earlier season", () => {
  if (!H.ringer) return;
  const ps = H.players().filter(q => H.vmIn(q));
  const sh = ps.map(q => H.ringShift(q));
  assert.ok(sh.some(x => x > 0) && sh.some(x => x < 0), 'pulls both ways');
  assert.ok(sh.every(x => Math.abs(x) <= H.cfg.ringerCap + 1e-9), 'capped');
  // off the list with under 10 games in season: no pull (the list leaves off the injured)
  for (const q of ps) if (!q.ringer && q.line && q.line.gp < 10 && H.ringerInSeason) assert.equal(H.ringShift(q), 0, q.n);
  // the pull fades a quarter a season out, and the Rankings page's own read leaves it out
  const p = ps.find(q => Math.abs(H.ringShift(q)) > 0.1);
  if (p) {
    const d0 = H.warAt(p, 0).r - H.warAt(p, 0, true).r, d2 = H.warAt(p, 2).r - H.warAt(p, 2, true).r, d4 = H.warAt(p, 4).r - H.warAt(p, 4, true).r;
    assert.ok(Math.abs(d0 - H.ringShift(p)) < 1e-9 && Math.abs(d2 - H.ringShift(p) / 2) < 1e-9 && Math.abs(d4) < 1e-9, p.n);
  }
});

test("a rookie's DARKO is averaged over his last ten days in the value model; anyone with an NBA season behind him uses today's", () => {
  const dk = JSON.parse(readFileSync(new URL('../nba/data/darko.json', import.meta.url), 'utf8'));
  if (!dk.hist) return;
  const vmp = JSON.parse(readFileSync(new URL('../nba/data/value_model.json', import.meta.url), 'utf8')).players;
  const prev = (JSON.parse(readFileSync(new URL('../hardcap/stats.json', import.meta.url), 'utf8')).avg || {})['2026'] || {};
  let rook = 0, vet = 0;
  for (const p of H.players()) {
    if (p.dpm == null || !p.nba) continue;
    const r = dk.p.find((x) => x[1] === p.nba); if (!r) continue;
    const today = +(r[2] + r[3]).toFixed(2), h = dk.hist[r[0]];
    if (vmp[p.nba] || prev[p.id]) { assert.equal(p.dpm, today, p.n); vet++; continue; }
    if (!h || h.length < 3 || (+r[5] || 0) >= 60) continue;
    const last = h.slice(-10), avg = last.reduce((t, x) => t + x[1], 0) / last.length, f = Math.min(1, Math.max(0, ((+r[5] || 0) - 30) / 30));
    assert.ok(Math.abs(p.dpm - (f * today + (1 - f) * avg)) < 0.011, p.n); rook++;
  }
  assert.ok(vet > 100 && rook > 5, `${vet} veterans, ${rook} rookies`);
});

test('likely sellers: ranked, each with something to sell, and a contender only as shedding salary', () => {
  const S = H.sellers();
  assert.ok(S.length > 4);
  for (let i = 1; i < S.length; i++) assert.ok(S[i - 1].score >= S[i].score);
  for (const x of S) {
    assert.ok(x.chips.length || x.dumps.length, x.t);
    if (H.teamCtx(x.t).tier === 'contend') assert.equal(x.kind, 'shed', x.t);
    for (const id of x.chips) assert.equal(H.W.P[id].t, x.t);
  }
});

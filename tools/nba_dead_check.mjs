// Dead money check: every contract the daily feed (hardcap/stats.json, from Basketball-Reference) still lists under a
// team the player isn't on is either dead money that team owes (nba/data/dead.json "teams") or marked not owed
// (dead.json "notOwed": a declined option, a non-guaranteed deal, a trade the feed hasn't caught). Anything else is a
// waiver or buyout the hand-kept file is missing, which leaves that team's payroll short (Dec. 2026: Memphis was $30M
// light). tools/nba_fresh.mjs runs it every afternoon and fails, which emails, when something's missing.
// Usage: node tools/nba_dead_check.mjs
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const NC = require('../nba/lib/contracts.js');
const read = (p) => { try { return JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf8')); } catch { return null; } };
const CODE = { BKN: 'BRK', CHA: 'CHO', PHX: 'PHO' }, fix = (c) => CODE[c] || c;
const slug = (n) => String(n).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const key = (id) => NC.nameKeys(slug(id))[0].replace(/-/g, '');            // hyphens out: "d-angelo" and "dangelo" match

export function deadCheck() {
  const stats = read('hardcap/stats.json') || {}, dead = read('nba/data/dead.json') || {}, moves = read('nba/data/moves.json') || {}, deals = read('nba/data/deals.json') || {}, trades = read('nba/data/trades.json') || {};
  const onTeam = {};
  for (const [id, r] of Object.entries(stats.rosters || {})) onTeam[key(id)] = fix(r[0]);
  for (const [id, t] of Object.entries(moves.snap || {})) if (t && t !== 'FA' && !onTeam[key(id)]) onTeam[key(id)] = fix(t);
  // trades: a player's contract row can sit with the team that traded him until the feed catches up
  const traded = {};
  const addT = (k, from, to) => { (traded[k] = traded[k] || []).push([fix(from || ''), fix(to || '')]); };
  for (const m of moves.moves || []) if (m.kind === 'trade') addT(key(m.id), m.from, m.to);
  for (const d of deals.deals || []) if (!d.asof) for (const m of d.moves || []) if (m.kind === 'p') addT(key(m.id), m.from, m.to);
  for (const t of trades.trades || []) for (const [n, from, to] of t.p || []) addT(key(n), from, to);
  const owed = {};
  for (const [c, rows] of Object.entries(dead.teams || {})) for (const r of rows) owed[c + '|' + key(String(r.n).replace(/\s*\(.*$/, ''))] = 1;
  const notOwed = Object.fromEntries(Object.entries(dead.notOwed || {}).map(([id, why]) => [key(id), why]));
  const missing = [], covered = [];
  for (const [id, row] of Object.entries(stats.contracts || {})) {
    const k = key(id), now = onTeam[k] || null;
    for (const r of [row.slice(0, 3), ...row.slice(3)]) {
      const team = fix(r[0]), sal = r[1] || [];
      if (!(sal[0] > 0) || team === now) continue;
      if (now && (traded[k] || []).some(([f]) => f === team)) continue;          // traded away; the feed hasn't caught up
      const x = { team, id, now: now || 'off every roster', sal: sal.filter((v) => v > 0), opt: r[2] || {} };
      if (owed[team + '|' + k] || notOwed[k]) covered.push(x); else missing.push(x);
    }
  }
  return { missing, covered };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { missing, covered } = deadCheck();
  console.log(`dead money: ${covered.length} contracts off their team accounted for, ${missing.length} not`);
  for (const x of missing) console.log(`  ${x.team} ${x.id} (now ${x.now}): $${x.sal.map((v) => (v / 1e6).toFixed(2) + 'M').join(', ')}${Object.keys(x.opt).length ? ' options ' + JSON.stringify(x.opt) : ''}`);
}

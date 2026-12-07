// The NBA Line maker's track record: before each game, the hub's own line as the page would set it (ratings, tonight's
// injury report, home court and rest), saved to nba/data/lines_log.json; after it, the final score. The page grades
// these against the closing line (nba/data/lines_hist.json) and the result. Runs after tools/tonight_pull.py.
// Usage: node tools/nba_lines_log.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url);
const read = p => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const opt = p => { try { return read(p); } catch { return null; } };
const Hub = require('../nba/hub.js');
require('../nba/lib/season.js'); require('../nba/lib/offseason.js');

const inputs = {
  data: read('celtics/data.json'), stats: opt('hardcap/stats.json') || {}, fixes: opt('hardcap/contracts.json'), live: opt('celtics/live.json'),
  board: opt('draft/nba.json') || {}, picks: read('nba/data/picks.json'), teams: opt('tools/draft_teams.json'),
  tpes: opt('nba/data/tpes.json'), exceptions: opt('nba/data/exceptions.json'), dead: opt('nba/data/dead.json'), darko: opt('nba/data/darko.json'),
  taxhist: opt('nba/data/taxhist.json'), ratings: opt('nba/data/ratings.json'), lineups: opt('nba/data/lineups.json'), frozen: opt('nba/data/frozen.json'),
  moves: opt('nba/data/moves.json'), trades: opt('nba/data/trades.json'),
};
const H = Hub.build(inputs, {});
H.lmSetBpi((opt('nba/data/bpi.json') || {}).teams);
const T = opt('nba/data/tonight.json') || { games: [] };
const LOG_PATH = new URL('nba/data/lines_log.json', root);
const log = opt('nba/data/lines_log.json') || {};

const byEspn = {};
Object.keys(H.teams).forEach(c => { byEspn[String(H.teams[c].espn || c).toUpperCase()] = c; });
const code = ab => byEspn[String(ab || '').toUpperCase()];

// game days we know of, for back-to-backs and three-in-four
const days = {};
const add = (d, x, y) => { (days[d] = days[d] || {})[x] = 1; days[d][y] = 1; };
T.games.forEach(g => { const a = code(g.a.ab), h = code(g.h.ab); if (a && h) add(g.day, a, h); });
(H.W.sched || []).forEach(g => add(g.d, g.a, g.h));
const before = (d, n) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() - n); return t.toISOString().slice(0, 10); };
const played = (c, d) => !!(days[d] && days[d][c]);
const rest = (c, d) => {
  let v = 0;
  if (played(c, before(d, 1))) v -= H.LM.B2B;
  if ([1, 2, 3].filter(n => played(c, before(d, n))).length >= 2) v -= H.LM.THREE;
  return v;
};
const r1 = x => Math.round(x * 10) / 10;

let pre = 0, done = 0;
for (const g of T.games) {
  const a = code(g.a.ab), h = code(g.h.ab);
  if (!a || !h) continue;
  if (g.st === 'pre') {
    const team = c => H.lmFull(c) + H.lmInjuries(c).inj;
    const hca = g.neutral ? 0 : (H.LM.HCA_TEAM[h] != null ? H.LM.HCA_TEAM[h] : H.LM.HCA);
    const m = team(h) - team(a) + hca + rest(h, g.day) - rest(a, g.day);
    log[g.id] = { d: g.day, a, h, hub: r1(m), at: T.updated || new Date().toISOString() };
    pre++;
  } else if (g.st === 'post' && log[g.id] && log[g.id].hs == null && g.h.s != null && g.a.s != null) {
    log[g.id].hs = g.h.s; log[g.id].as = g.a.s;
    done++;
  }
}
writeFileSync(LOG_PATH, JSON.stringify(log));
console.log('nba lines log:', pre, 'lines set,', done, 'finals added,', Object.keys(log).length, 'games logged');

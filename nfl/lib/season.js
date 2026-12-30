/* NFL Hub: team ratings and the rest of the season, simulated.

   Ratings: each team's strength in points against an average team, fit by least squares to two things this season:
   the betting market's point spreads (every game that had a line, weight 1; the market already knows about injuries
   and quarterback changes) and actual scoring margins (weight 0.35), pulled toward zero so a few games don't make a
   team look like a juggernaut. Home field is worth 1.6 points.

   The simulation plays every remaining game 10,000 times: the posted spread where there is one, otherwise the rating
   gap, with a final margin spread of 13.5 points (about how far real results land from the line). Each run also
   nudges every team's rating a little, since we don't know them exactly. Then the playoffs: four division winners
   and three wild cards per conference, the top seed gets the bye, higher seed hosts, and a neutral Super Bowl.
   Ties for a spot break on division record (for division titles) or conference record (wild cards), then a coin flip:
   a simplified version of the NFL's tiebreakers. */
(function (root) {
  "use strict";
  const S = {};
  S.DIV = {
    "AFC East": ["BUF", "MIA", "NE", "NYJ"], "AFC North": ["BAL", "CIN", "CLE", "PIT"], "AFC South": ["HOU", "IND", "JAX", "TEN"], "AFC West": ["DEN", "KC", "LV", "LAC"],
    "NFC East": ["DAL", "NYG", "PHI", "WAS"], "NFC North": ["CHI", "DET", "GB", "MIN"], "NFC South": ["ATL", "CAR", "NO", "TB"], "NFC West": ["ARI", "LAR", "SF", "SEA"]
  };
  S.divOf = {}; S.confOf = {};
  for (const [d, ts] of Object.entries(S.DIV)) for (const t of ts) { S.divOf[t] = d; S.confOf[t] = d.slice(0, 3); }
  const HFA = 1.6, SD = 13.5;
  S.HFA = HFA;
  // Normal CDF
  const Phi = x => { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2); const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; };
  S.winProb = (spreadHome) => Phi(spreadHome / SD);

  // games: [type, week, date, away, home, awayScore, homeScore, spread (home favored +), neutral, divGame]
  // opts.tau: count recent weeks more, each week back weighing exp(-1/tau) as much (the line maker uses 4 with a
  // lighter pull toward average, 0.15: tested on weeks 6-14, that missed the next week's market lines by 1.90 points on
  // average, against 2.07 for equal weights and the full pull)
  S.decay = (games, tau) => {
    if (!tau) return () => 1;
    const top = Math.max(...games.filter(g => g[0] === "REG" && (g[7] != null || g[5] != null)).map(g => g[1]));
    return wk => Math.exp(-(top - wk) / tau);
  };
  S.ratings = (games, teams, opts) => {
    const dw = S.decay(games, opts && opts.tau);
    const idx = {}; teams.forEach((t, i) => { idx[t] = i; });
    const n = teams.length, A = Array.from({ length: n }, () => new Float64Array(n)), b = new Float64Array(n);
    const add = (h, a, y, w, neutral) => {
      const i = idx[h], j = idx[a]; if (i == null || j == null) return;
      const yy = y - (neutral ? 0 : HFA);
      A[i][i] += w; A[j][j] += w; A[i][j] -= w; A[j][i] -= w; b[i] += w * yy; b[j] -= w * yy;
    };
    for (const g of games) {
      if (g[0] !== "REG") continue;
      const d = dw(g[1]);
      if (g[7] != null) add(g[4], g[3], g[7], d, g[8]);
      if (g[5] != null && g[6] != null) add(g[4], g[3], Math.max(-21, Math.min(21, g[6] - g[5])), 0.35 * d, g[8]);
    }
    const pull = opts && opts.pull != null ? opts.pull : 0.6;
    for (let i = 0; i < n; i++) A[i][i] += pull;                      // pull toward average
    // solve A r = b (Gaussian elimination; small system)
    const M = A.map((row, i) => Array.from(row).concat([b[i]]));
    for (let c = 0; c < n; c++) {
      let piv = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      [M[c], M[piv]] = [M[piv], M[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    const out = {}; teams.forEach((t, i) => { out[t] = M[i][n] / M[i][i]; });
    const mean = teams.reduce((s, t) => s + out[t], 0) / n;
    teams.forEach(t => { out[t] -= mean; });
    return out;
  };

  // Records so far
  S.records = (games, teams) => {
    const R = {}; teams.forEach(t => { R[t] = { w: 0, l: 0, t: 0, dw: 0, dl: 0, cw: 0, cl: 0, pf: 0, pa: 0 }; });
    for (const g of games) {
      if (g[0] !== "REG" || g[5] == null) continue;
      tally(R, g[3], g[4], g[5], g[6], g[9]);
    }
    return R;
  };
  function tally(R, a, h, as, hs, div) {
    const A = R[a], H = R[h]; if (!A || !H) return;
    const conf = S.confOf[a] === S.confOf[h];
    A.pf += as; A.pa += hs; H.pf += hs; H.pa += as;
    if (as === hs) { A.t++; H.t++; if (div) { A.dw += 0.5; A.dl += 0.5; H.dw += 0.5; H.dl += 0.5; } if (conf) { A.cw += 0.5; A.cl += 0.5; H.cw += 0.5; H.cl += 0.5; } return; }
    const W = as > hs ? A : H, L = as > hs ? H : A;
    W.w++; L.l++;
    if (div) { W.dw++; L.dl++; }
    if (conf) { W.cw++; L.cl++; }
  }

  function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function gauss(r) { let u = 0, v = 0; while (u === 0) u = r(); while (v === 0) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

  S.simulate = (games, teams, opts) => {
    opts = opts || {};
    // recency-weighted ratings (each week back counts about 22% less, a light pull toward average): on
    // weeks 6 through 14 they missed the next week's market lines by 1.9 points, against 2.1 for weighing every week the same
    const sims = opts.sims || 10000, r = rng(opts.seed || 2026), rat = S.ratings(games, teams, S.RATE_OPTS), base = S.records(games, teams);
    teams.forEach(t => { rat[t] *= S.RATE_STRETCH; });
    const left = games.filter(g => g[0] === "REG" && g[5] == null);
    // the playoffs as played: once nflverse lists a round (game types WC, DIV, CON, SB), its matchups are real, and a
    // finished game's winner is the winner in every simulated season
    const post = games.filter(g => g[0] !== "REG"), done = {};
    for (const g of post) if (g[5] != null && g[6] != null && g[5] !== g[6]) done[[g[3], g[4]].sort().join("-")] = g[6] > g[5] ? g[4] : g[3];
    const wc = { AFC: [], NFC: [] };
    for (const g of post) if (g[0] === "WC" && S.confOf[g[4]]) wc[S.confOf[g[4]]].push([g[4], g[3]]);      // [home, away]
    const out = {}; teams.forEach(t => { out[t] = { wins: 0, losses: 0, div: 0, playoffs: 0, bye: 0, rd: 0, cg: 0, conf: 0, sb: 0, seeds: new Array(8).fill(0), winDist: new Array(18).fill(0), pick: 0, pickDist: new Array(33).fill(0) }; });
    const winP = new Map();                                               // each remaining game's average home win chance
    const pct = rec => (rec.w + 0.5 * rec.t) / Math.max(1, rec.w + rec.l + rec.t);
    for (let s = 0; s < sims; s++) {
      const R = {}, noise = {};
      for (const t of teams) { const b0 = base[t]; R[t] = Object.assign({}, b0); noise[t] = gauss(r) * 1.5; }
      for (const g of left) {
        const a = g[3], h = g[4];
        const sp = g[7] != null ? g[7] + (noise[h] - noise[a]) : rat[h] - rat[a] + (g[8] ? 0 : HFA) + noise[h] - noise[a];
        const p = S.winProb(sp), hw = r() < p;
        if (s === 0) winP.set(g, S.winProb(g[7] != null ? g[7] : rat[h] - rat[a] + (g[8] ? 0 : HFA)));
        tally(R, a, h, hw ? 0 : 1, hw ? 1 : 0, g[9]);
      }
      // seeds
      const seedsBy = {};
      for (const conf of ["AFC", "NFC"]) {
        const winners = [], rest = [];
        for (const [d, ts] of Object.entries(S.DIV)) {
          if (!d.startsWith(conf)) continue;
          const order = ts.slice().sort((x, y) => (pct(R[y]) - pct(R[x])) || ((R[y].dw - R[y].dl) - (R[x].dw - R[x].dl)) || (r() - 0.5));
          winners.push(order[0]); rest.push(...order.slice(1));
          out[order[0]].div++;
        }
        const ord = (x, y) => (pct(R[y]) - pct(R[x])) || ((R[y].cw - R[y].cl) - (R[x].cw - R[x].cl)) || (r() - 0.5);
        winners.sort(ord); rest.sort(ord);
        let seeds = winners.concat(rest.slice(0, 3));
        // the field is set: seed 1 sits out the Wild Card round, its hosts are seeds 2-4 (by record), each guest the
        // seed its host faces (7, 6, 5), so the simulated bracket is the real one
        if (wc[conf].length === 3) {
          const inWc = new Set(wc[conf].flat()), hosts = wc[conf].map(x => x[0]).sort(ord);
          const bye = teams.filter(t => S.confOf[t] === conf && !inWc.has(t)).sort(ord)[0];
          seeds = [bye].concat(hosts).concat(hosts.slice().reverse().map(h => wc[conf].find(x => x[0] === h)[1]));
        }
        seeds.forEach((t, i) => { out[t].playoffs++; out[t].seeds[i]++; });
        out[seeds[0]].bye++;
        seedsBy[conf] = seeds;
      }
      // playoffs
      const game = (hi, lo, neutral) => done[[hi, lo].sort().join("-")] || (S.winProb(rat[hi] - rat[lo] + noise[hi] - noise[lo] + (neutral ? 0 : HFA)) > r() ? hi : lo);
      const champ = {}, exit = {};                                        // round each playoff team went out in
      for (const conf of ["AFC", "NFC"]) {
        const sd = seedsBy[conf];
        sd.forEach(t => { exit[t] = 1; });
        let alive = [sd[0], game(sd[1], sd[6]), game(sd[2], sd[5]), game(sd[3], sd[4])];
        alive.forEach(t => { exit[t] = 2; });
        alive.sort((x, y) => sd.indexOf(x) - sd.indexOf(y));
        const d1 = game(alive[0], alive[3]), d2 = game(alive[1], alive[2]);
        exit[d1] = exit[d2] = 3;
        const [hi, lo] = sd.indexOf(d1) < sd.indexOf(d2) ? [d1, d2] : [d2, d1];
        champ[conf] = game(hi, lo);
        exit[champ[conf]] = 4;
        out[champ[conf]].conf++;
      }
      const winner = game(champ.AFC, champ.NFC, true);
      exit[winner] = 5; out[winner].sb++;
      // draft order: non-playoff teams worst record first, then playoff teams by the round they went out in
      const ord = teams.slice().sort((x, y) => ((exit[x] || 0) - (exit[y] || 0)) || (pct(R[x]) - pct(R[y])) || (r() - 0.5));
      ord.forEach((t, i) => { out[t].pick += i + 1; out[t].pickDist[i + 1]++; });
      for (const t of teams) { if ((exit[t] || 0) >= 2) out[t].rd++; if ((exit[t] || 0) >= 3) out[t].cg++; }
      for (const t of teams) { out[t].wins += R[t].w + 0.5 * R[t].t; out[t].losses += R[t].l + 0.5 * R[t].t; out[t].winDist[Math.min(17, Math.round(R[t].w + 0.5 * R[t].t))]++; }
    }
    for (const t of teams) {
      const o = out[t];
      ["wins", "losses", "div", "playoffs", "bye", "rd", "cg", "conf", "sb"].forEach(k => { o[k] /= sims; });
      o.seeds = o.seeds.map(v => v / sims); o.winDist = o.winDist.map(v => v / sims);
      o.pick /= sims; o.pickDist = o.pickDist.map(v => v / sims);
      o.rating = rat[t]; o.rec = base[t];
    }
    for (const g of post) if (g[5] == null && rat[g[3]] != null && rat[g[4]] != null) winP.set(g, S.winProb(g[7] != null ? g[7] : rat[g[4]] - rat[g[3]] + (g[8] ? 0 : HFA)));
    return { teams: out, ratings: rat, records: base, winP, left, sims };
  };

  /* The playoff picture today: the seeds if the season ended now (division winners 1-4, then three wild cards), the
     teams still in the hunt, and marks that are certain rather than simulated, worked out from records alone:
       z  clinched the top seed and the bye: nobody else in the conference can reach its worst case
       y  clinched the division: no division rival can reach its worst case
       x  clinched a playoff spot: even losing out, too few teams can pass it (a division with nobody who can reach
          its worst case still sends a winner, so that division counts one)
       e  eliminated: can't win the division, and seven conference teams are already sure to finish ahead of its best
     A tie on record counts against the team being checked, so a mark is never wrong; it can only come a week late
     next to the NFL's full tiebreakers. Today's order breaks ties on division record (division titles), then
     conference record, then point differential: a simplified version of the NFL's tiebreakers.
     { AFC: { seeds: [team x7], hunt: [team], out: [team] }, NFC: {...}, marks: { team: "z"|"y"|"x"|"e" }, left: { team: games left } } */
  S.picture = (games, teams) => {
    const R = S.records(games, teams), left = {}, marks = {};
    teams.forEach(t => { left[t] = 0; });
    for (const g of games) if (g[0] === "REG" && g[5] == null) { if (left[g[3]] != null) left[g[3]]++; if (left[g[4]] != null) left[g[4]]++; }
    const W = t => R[t].w + 0.5 * R[t].t, lo = t => W(t), hi = t => W(t) + left[t];
    const pct = t => (R[t].w + 0.5 * R[t].t) / Math.max(1, R[t].w + R[t].l + R[t].t);
    const diff = (a, b) => (b[0] - b[1]) - (a[0] - a[1]);
    const ordDiv = (x, y) => (pct(y) - pct(x)) || diff([R[x].dw, R[x].dl], [R[y].dw, R[y].dl]) || diff([R[x].cw, R[x].cl], [R[y].cw, R[y].cl]) || ((R[y].pf - R[y].pa) - (R[x].pf - R[x].pa)) || (x < y ? -1 : 1);
    const ordConf = (x, y) => (pct(y) - pct(x)) || diff([R[x].cw, R[x].cl], [R[y].cw, R[y].cl]) || ((R[y].pf - R[y].pa) - (R[x].pf - R[x].pa)) || (x < y ? -1 : 1);
    const out = { marks, left };
    for (const conf of ["AFC", "NFC"]) {
      const divs = Object.entries(S.DIV).filter(([d]) => d.startsWith(conf)), cts = divs.flatMap(([, ts]) => ts).filter(t => R[t]);
      const winners = [], rest = [];
      for (const [, ts] of divs) { const o = ts.filter(t => R[t]).sort(ordDiv); winners.push(o[0]); rest.push(...o.slice(1)); }
      winners.sort(ordConf); rest.sort(ordConf);
      const seeds = winners.concat(rest.slice(0, 3));
      for (const t of cts) {
        const mates = S.DIV[S.divOf[t]].filter(u => u !== t && R[u]), others = cts.filter(u => u !== t);
        const reach = u => hi(u) >= lo(t);                                   // could finish level with or ahead of t's worst
        const div = !mates.some(reach);
        let threat = mates.filter(reach).length;
        for (const [d, ts] of divs) if (d !== S.divOf[t]) threat += Math.max(1, ts.filter(u => R[u] && reach(u)).length);
        const spot = div || threat < 7;
        const bye = div && !others.some(reach);
        const sure = u => lo(u) > hi(t);                                     // already sure to finish ahead of t's best
        const gone = !div && mates.some(sure) && others.filter(sure).length >= 7;
        if (bye) marks[t] = "z"; else if (div) marks[t] = "y"; else if (spot) marks[t] = "x"; else if (gone) marks[t] = "e";
      }
      const hunt = rest.slice(3).filter(t => marks[t] !== "e"), gone = cts.filter(t => marks[t] === "e").sort(ordConf);
      out[conf] = { seeds, hunt, out: gone };
    }
    return out;
  };

  // A short fingerprint of the games list, so a simulation saved ahead of time (tools/nfl_sim.js) is only used
  // when it was run on exactly these games
  S.RATE_OPTS = { tau: 4, pull: 0.15 }; S.RATE_STRETCH = 1.0; S.MODEL = "r3";
  S.gamesKey = games => { const s = JSON.stringify(games || []); let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + "." + s.length + "." + S.MODEL; };
  // Turn a saved simulation back into what S.simulate returns: the remaining games and their win chances point at
  // this page's own game rows again
  S.hydrate = (saved, games) => {
    const sim = saved.sim, rat = sim.ratings, winP = new Map();
    const left = games.filter(g => g[0] === "REG" && g[5] == null);
    for (const g of left) { const a = g[3], h = g[4]; winP.set(g, S.winProb(g[7] != null ? g[7] : rat[h] - rat[a] + (g[8] ? 0 : HFA))); }
    for (const g of games) if (g[0] !== "REG" && g[5] == null && rat[g[3]] != null && rat[g[4]] != null) winP.set(g, S.winProb(g[7] != null ? g[7] : rat[g[4]] - rat[g[3]] + (g[8] ? 0 : HFA)));
    return Object.assign({}, sim, { winP, left });
  };

  if (typeof module !== "undefined" && module.exports) module.exports = S;
  root.NFLSeason = S;
})(typeof window !== "undefined" ? window : globalThis);

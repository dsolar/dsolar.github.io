// Fits the NBA Hub's on-court value model (nba/data/value_model.json) from about 20 seasons of player history.
//
// Where the history comes from: Basketball-Reference season tables (age, games, minutes, BPM, rates), nbarapm.com's
// metric history (DARKO, LEBRON, single-season RAPM and position mix, which also matches Basketball-Reference ids to
// NBA ids) and Spotrac's free-agent and extension lists (for the contract backtest). Those sites don't allow the
// site's GitHub job to fetch them, so they're pulled in a real browser into a scratch table (research_nba, see the
// Dec. 2026 audit) and this script reads them back from there. It runs in a browser on davidsolar.dev/nba/ (paste
// it into the console, or run it with a browser automation tool), and leaves its output in window.VM.
//
// What it fits:
//   kfit[k]  impact k seasons ahead (k = 1..4), as DARKO, from DARKO now, age (growth under 23, decline from 26,
//            easing after 30), archetype group (creator, big, stretch big), recent availability and the gaps between
//            DARKO and LEBRON, single-season RAPM and BPM. Fit on players with 800+ minutes, 2011 on.
//   avail    share of his team's games he plays next season, from the last three seasons, age, minutes and size.
//            Fit on 2014-2025 (the load-management era; the bubble seasons aren't targets).
//   surv[k]  chance he still plays 300+ minutes k seasons out, by DARKO and age (with a term for players under 25).
//   youth    young players: the projection never sits below today's DARKO before this age (tuned on the contracts).
// Then it lists every current player's inputs the hub can't compute itself (availability two and three seasons back,
// LEBRON, a blended BPM, position, archetype group), keyed by NBA id.
(async () => {
  const SB = "https://baxrczyufqbzrogftmyn.supabase.co/rest/v1/rpc/", KEY = "sb_publishable_brDXGevzcoI7mBaPO7Plow_yaUy4gk4";
  const RG = async (k) => (await fetch(SB + "research_get", { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify({ p_key: k }) })).json();
  const log = (window.VMLOG = []);
  const D = {};
  for (const k of ["darko", "lebron", "laker:a", "laker:b", "spotrac:deals"]) D[k] = await RG(k);
  D.bb = {};
  const NOW = new Date().getMonth() >= 9 ? new Date().getFullYear() + 1 : new Date().getFullYear();   // this season's end year
  for (let y = 2005; y <= NOW; y++) D.bb[y] = await RG("bbref:" + y);
  const rows = (o) => o.rows.map((r) => Object.fromEntries(o.cols.map((c, i) => [c, r[i]])));

  // ---------- linear algebra ----------
  const ols = (X, y, w, lam = 1e-4) => {
    const k = X[0].length, A = Array.from({ length: k }, () => Array(k).fill(0)), b = Array(k).fill(0);
    for (let i = 0; i < X.length; i++) { const wi = w ? w[i] : 1, x = X[i]; for (let a = 0; a < k; a++) { b[a] += wi * x[a] * y[i]; for (let c = 0; c < k; c++) A[a][c] += wi * x[a] * x[c]; } }
    for (let a = 1; a < k; a++) A[a][a] += lam * A[a][a] + lam;
    const M = A.map((r, i) => [...r, b[i]]);
    for (let i = 0; i < k; i++) {
      let p = i; for (let r = i + 1; r < k; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r; [M[i], M[p]] = [M[p], M[i]];
      for (let r = 0; r < k; r++) if (r !== i) { const f = M[r][i] / M[i][i]; for (let c = i; c <= k; c++) M[r][c] -= f * M[i][c]; }
    }
    return M.map((r, i) => +(r[k] / r[i]).toFixed(4));
  };
  const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
  const rmse = (p, y, w) => { let s = 0, ws = 0; for (let i = 0; i < y.length; i++) { const wi = w ? w[i] : 1; s += wi * (p[i] - y[i]) ** 2; ws += wi; } return Math.sqrt(s / ws); };
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  // ---------- player-seasons ----------
  const lk = [...rows(D["laker:a"]), ...rows(D["laker:b"])];
  const slug2id = {}; for (const r of lk) if (r.bbref && r.nba_id) slug2id[r.bbref] = r.nba_id;
  const T = {}, key = (id, s) => id + ":" + s, LEN = { 2012: 66, 2020: 72, 2021: 72 }, multi = /^(TOT|\dTM)$/;
  for (const [ys, bb] of Object.entries(D.bb)) {
    const y = +ys, A = bb.acols, P = bb.pcols;
    const objs = (arr, cols) => arr.map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i]])));
    const pick = (arr) => { const by = {}; for (const o of arr) if (!by[o.slug] || multi.test(o.team_name_abbr)) by[o.slug] = o; return by; };
    const adv = objs(bb.adv, A), a = pick(adv), p = pick(objs(bb.pg, P));
    const tg = {}; for (const o of adv) if (!multi.test(o.team_name_abbr)) tg[o.team_name_abbr] = Math.max(tg[o.team_name_abbr] || 0, o.games || 0);
    const len = y === NOW ? Math.max(...Object.values(tg)) : LEN[y] || 82;
    for (const [slug, o] of Object.entries(a)) {
      const id = slug2id[slug]; if (!id) continue;
      const q = p[slug] || {}, tl = y === NOW && !multi.test(o.team_name_abbr) ? tg[o.team_name_abbr] || len : len;
      T[key(id, y)] = { id, s: y, name: o.name, age: o.age, pos: o.pos, g: o.games, mp: o.mp, len: tl, av: Math.min(1, (o.games || 0) / tl),
        usg: o.usg_pct, par3: o.fg3a_per_fga_pct, ftr: o.fta_per_fga_pct, orb: o.orb_pct, drb: o.drb_pct, astp: o.ast_pct, stl: o.stl_pct, blk: o.blk_pct,
        bpm: o.bpm, mpg: q.mp_per_g, ppg: q.pts_per_g };
    }
  }
  for (const r of rows(D.darko)) { const t = T[key(r.nba_id, r.season)]; if (t) t.dk = r.dpm; }
  for (const r of rows(D.lebron)) { const t = T[key(r.nba_id, r.year)]; if (t) t.lb = r.lebron; }
  for (const r of lk) { const t = T[key(r.nba_id, r.year)]; if (t) { t.rapm = r.rapm; t.big = ((r.c || 0) + 0.5 * (r.pf || 0)) / 100; } }
  const TL = Object.values(T);
  log.push("player-seasons " + TL.length);

  // ---------- archetype groups (within-season percentiles among 500+ minute players) ----------
  const bySeason = {}; for (const t of TL) (bySeason[t.s] = bySeason[t.s] || []).push(t);
  const feats = { usg: (t) => t.usg, ast: (t) => t.astp, p3: (t) => (t.par3 ?? 0) * (t.usg ?? 0), reb: (t) => (t.orb ?? 0) + (t.drb ?? 0), blk: (t) => t.blk, stl: (t) => t.stl, ftr: (t) => t.ftr };
  for (const arr of Object.values(bySeason)) {
    const pool = arr.filter((t) => t.mp >= 500);
    for (const [f, fn] of Object.entries(feats)) {
      const vals = pool.map(fn).filter((v) => v != null).sort((a, b) => a - b);
      for (const t of arr) { const v = fn(t); if (v == null) continue; let lo = 0, hi = vals.length; while (lo < hi) { const m = (lo + hi) >> 1; if (vals[m] < v) lo = m + 1; else hi = m; } t["q_" + f] = lo / Math.max(1, vals.length); }
    }
  }
  const last = {};
  for (const t of [...TL].sort((a, b) => a.s - b.s)) {
    if (t.big != null) last[t.id] = t.big; else if (last[t.id] != null) t.big = last[t.id]; else t.big = /C/.test(t.pos) ? 0.9 : /PF/.test(t.pos) ? 0.5 : 0.1;
  }
  // 0 wing or role player, 1 creator, 2 big, 3 stretch big
  const group = (t) => {
    const q = (k) => t["q_" + k] ?? 0.5;
    if (t.big >= 0.55) return q("p3") >= 0.45 ? 3 : 2;
    if (q("usg") >= 0.75 || q("ast") >= 0.7) return 1;
    return 0;
  };
  for (const t of TL) t.gr = group(t);

  // ---------- the projection ----------
  // x(t, av2): DARKO, youth, age past 26 and 30, DARKO x those, group, group x age past 28, low availability x age, metric gaps
  const X = (t, av2, rapmGap) => {
    const a = t.age, r = t.dk;
    return [1, r, Math.max(0, 23 - a), Math.max(0, a - 26), Math.max(0, a - 30), r * Math.max(0, a - 26), r * Math.max(0, 23 - a),
      +(t.gr === 1), +(t.gr === 2), +(t.gr === 3), +(t.gr === 1) * Math.max(0, a - 28), +(t.gr === 2) * Math.max(0, a - 28), +(t.gr === 3) * Math.max(0, a - 28),
      Math.max(0, 0.7 - av2) * Math.max(0, a - 26), (t.lb ?? r) - r, rapmGap ?? (t.rapm ?? r) - r, (t.bpm ?? r) - r];
  };
  const kfit = {}, report = {};
  for (let k = 1; k <= 4; k++) {
    const P = [];
    for (const t of TL) {
      if (t.s < 2011 || t.s + k >= NOW || t.mp < 800 || t.dk == null) continue;
      const n = T[key(t.id, t.s + k)], p = T[key(t.id, t.s - 1)]; if (!n || n.mp < 300 || n.dk == null) continue;
      P.push({ x: X(t, p ? (t.av + p.av) / 2 : t.av), y: n.dk, w: Math.min(t.mp, n.mp) / 1000, s: t.s });
    }
    const tr = P.filter((q) => q.s <= 2016), te = P.filter((q) => q.s >= 2017), b = ols(tr.map((q) => q.x), tr.map((q) => q.y), tr.map((q) => q.w));
    report["k" + k] = { n: P.length, testRmse: +rmse(te.map((q) => dot(q.x, b)), te.map((q) => q.y), te.map((q) => q.w)).toFixed(3) };
    kfit[k] = ols(P.map((q) => q.x), P.map((q) => q.y), P.map((q) => q.w));
  }
  // impact now: DARKO, nudged by the gaps the one-season-ahead fit finds informative (LEBRON, BPM, RAPM)
  const now = { lb: kfit[1][14], rapm: kfit[1][15], bpm: kfit[1][16] };

  // ---------- availability ----------
  const AX = (t, p1, p2) => [1, t.av, p1 ? p1.av : t.av, p2 ? p2.av : p1 ? p1.av : t.av, p1 ? 0 : 1, Math.max(0, t.age - 28), Math.max(0, t.age - 32), t.big, (t.mpg || 20) / 36];
  const AP = [];
  for (const t of TL) {
    if (t.s < 2014 || t.s >= NOW - 1 || t.mp < 500 || t.s === 2019 || t.s === 2020) continue;
    const n = T[key(t.id, t.s + 1)], n2 = T[key(t.id, t.s + 2)]; let y; if (n) y = n.av; else if (n2) y = 0; else continue;
    AP.push({ x: AX(t, T[key(t.id, t.s - 1)], T[key(t.id, t.s - 2)]), y });
  }
  const avail = ols(AP.map((q) => q.x), AP.map((q) => q.y), null);

  // ---------- still in the league ----------
  // (the youth term matters: without it a 23-year-old rotation player was given a 21% chance of being out of the league
  // within three seasons, against 13% in the history, which marked young players' deals down by about a win)
  const SX = (t) => [1, clamp(t.dk, -3, 6), Math.max(0, t.age - 28), Math.max(0, t.age - 32), Math.max(0, t.age - 35), Math.max(0, 25 - t.age)];
  const surv = {};
  for (let k = 1; k <= 4; k++) {
    const S = [];
    for (const t of TL) { if (t.s < 2008 || t.s + k >= NOW || t.mp < 800 || t.dk == null) continue; const n = T[key(t.id, t.s + k)]; S.push({ x: SX(t), y: n && n.mp >= 300 ? 1 : 0 }); }
    surv[k] = ols(S.map((q) => q.x), S.map((q) => q.y), null);
  }

  // ---------- the contract backtest: what deals delivered vs what the model said at signing ----------
  const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, "").replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");
  const byName = {}; for (const t of TL) byName[norm(t.name) + ":" + t.s] = t;
  const num = (s) => +String(s).replace(/[$,%]/g, "");
  const deals = [];
  for (const [k, tab] of Object.entries(D["spotrac:deals"])) {
    if (!tab) continue; const fa = k.startsWith("fa"), y = +k.slice(fa ? 2 : 3);
    for (const r of tab.rows) {
      if (!r[0]) continue;
      const nm = norm(r[0].replace(/^_\/id\/\d+\//, "")), pre = fa ? y : num(r[5]) - 1, yrs = num(fa ? r[5] : r[6]), pct = num(fa ? r[8] : r[9]);
      const t = byName[nm + ":" + pre]; if (t) deals.push({ t, yrs, pct });
    }
  }
  const W = (r, mp) => 2.75 * Math.max(0, r + 2) * mp / 3936;
  const project = (t, k, youth) => {
    const p = T[key(t.id, t.s - 1)], av2 = p ? (t.av + p.av) / 2 : t.av;
    let r = dot(X(t, av2), kfit[k]);
    if (t.age + k <= youth) r = Math.max(r, t.dk);
    return r;
  };
  const back = (youth) => {
    const out = { all: [0, 0, 0], young: [0, 0, 0], big: [0, 0, 0] };
    for (const d of deals) {
      const t = d.t; if (t.mp < 800 || t.dk == null || t.s < 2012 || t.s > 2021 || !(d.yrs >= 1)) continue;
      const yrs = Math.min(4, d.yrs); if (t.s + yrs >= NOW) continue;
      const p = T[key(t.id, t.s - 1)], p2 = T[key(t.id, t.s - 2)], mpg = t.mpg || t.mp / Math.max(1, t.g);
      const av = clamp(dot(AX(t, p, p2), avail), 0.3, 0.92);
      let real = 0, pred = 0;
      for (let k = 1; k <= yrs; k++) {
        const n = T[key(t.id, t.s + k)]; real += n && n.dk != null ? W(n.dk, n.mp * 82 / n.len) : 0;
        const s = clamp(dot(SX(t), surv[k]), 0.05, 1), avk = clamp(av - 0.016 * (Math.max(0, t.age + k - 28) - Math.max(0, t.age + 1 - 28)), 0.3, 0.92);
        pred += s * W(project(t, k, youth), 82 * avk * mpg);
      }
      const e = pred - real;
      for (const g of ["all", t.age < 27 ? "young" : null, d.pct >= 20 ? "big" : null]) if (g) { out[g][0] += e; out[g][1] += e * e; out[g][2]++; }
    }
    const f = (a) => ({ n: a[2], bias: +(a[0] / a[2]).toFixed(2), rmse: +Math.sqrt(a[1] / a[2]).toFixed(2) });
    return { all: f(out.all), young: f(out.young), big: f(out.big) };
  };
  const tries = {}; for (const y of [0, 25, 26, 27]) tries[y] = back(y);
  const youth = +Object.entries(tries).sort((a, b) => a[1].all.rmse - b[1].all.rmse)[0][0];
  report.youth = tries;

  // ---------- every current player's inputs ----------
  const players = {};
  for (const c of TL.filter((t) => t.s === NOW)) {
    const p1 = T[key(c.id, NOW - 1)], p2 = T[key(c.id, NOW - 2)], p3 = T[key(c.id, NOW - 3)];
    const mpS = (c.mp || 0) + (p1 ? p1.mp : 0), bpm = mpS ? ((c.bpm || 0) * (c.mp || 0) + (p1 ? (p1.bpm || 0) * p1.mp : 0)) / mpS : c.bpm;
    // LEBRON the same way: this season and last by minutes. This season's alone runs compressed early on (in mid-December
    // its spread was about half DARKO's), and the fit learned from full seasons, so on its own it marked stars down.
    const lmp = (c.lb != null ? c.mp || 0 : 0) + (p1 && p1.lb != null ? p1.mp || 0 : 0);
    const lb = lmp ? ((c.lb != null ? c.lb * (c.mp || 0) : 0) + (p1 && p1.lb != null ? p1.lb * p1.mp : 0)) / lmp : c.lb ?? (p1 ? p1.lb : null);
    const gr = p1 && p1.mp > c.mp ? p1.gr : c.gr;
    // [last season's games share, the season before, two before, LEBRON, BPM (this season and last, by minutes), size, group]
    players[c.id] = [p1 ? +p1.av.toFixed(3) : null, p2 ? +p2.av.toFixed(3) : null, p3 ? +p3.av.toFixed(3) : null, lb != null ? +lb.toFixed(2) : null,
      bpm != null ? +bpm.toFixed(2) : null, +(c.big ?? 0.1).toFixed(2), gr];
  }
  window.VM = { fit: { kfit, avail, surv, now, youth }, report, players, cols: ["av1", "av2", "av3", "lebron", "bpm", "big", "group"] };
  log.push("players " + Object.keys(players).length + " youth " + youth);
  return log.join(" | ");
})();

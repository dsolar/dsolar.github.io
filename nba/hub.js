/* NBA Hub: the model. No DOM, no network: the page and the tests both load it.

   Everything is built on the shared NBA library (nba/lib): Banner 19's ratings, aging, contract value, cap rules and
   trade checks, and Hard Cap's contract merge. The league is assembled fresh on every load from feeds that already
   refresh every day:
     celtics/data.json      the cap sheet: every player's rating, health, contract and the CBA figures
     hardcap/stats.json     contracts (Basketball-Reference) and rosters, injuries, season BPM (twice a day)
     hardcap/contracts.json hand-checked contract fixes
     celtics/live.json      standings (every morning)
     draft/nba.json         the 2027 draft order, who owns each pick, every future pick owed, the consensus board
     nba/data/picks.json    what each draft slot is worth, from 2001-2018 drafts (tools/nba_pick_curve.py)

   Seasons are indexed from 2026-27 = 0, the same as the library. Money is whole dollars. */
(function (root) {
  "use strict";
  const req = (k, f) => root[k] || (typeof require !== "undefined" ? require(f) : null);
  const CBA = req("CBA", "./lib/cba.js");
  const Mo = req("Model", "./lib/model.js");
  const L = req("League", "./lib/league.js");
  if (typeof require !== "undefined" && !L.playoffs) { require("./lib/season.js"); require("./lib/offseason.js"); }
  const NC = req("NbaContracts", "./lib/contracts.js");

  const YEARS = 5;
  const sum = a => a.reduce((s, x) => s + x, 0);
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const money = v => "$" + (v / 1e6).toFixed(1) + "M";
  // The draft board and the team file use ESPN-style codes for three teams
  const CODE = { BKN: "BRK", CHA: "CHO", PHX: "PHO" };
  const fix = c => CODE[c] || c;

  const DEFAULTS = {
    sims: 1000,          // simulated rest-of-seasons for this season's odds
    futureSims: 400,     // quick simulated seasons for later years
    disc: 0,             // yearly discount on surplus. Off by default so values and contracts read in real dollars (set it on
                         // the page, 7% is about the cap's growth, to see today's cap dollars)
    anchor: "payroll",   // price of production: "payroll" (the league's production adds up to its payroll) or "market" (what teams pay players the max doesn't hold down)
    winPrice: 1.15,      // the price of a win as a multiple of the league's spending above replacement per marginal win. Dec. 2026:
                         // veterans paid $5M to the max earn about 87% of the production this prices them at, so free agency pays
                         // about 1.15x; outside models run $4.5M (spending above replacement) to $7.7M (what the market paid)
    starPrem: 0.1,       // star scarcity (Dec. 2026, kept small): the league's top 15 by rating almost never become available,
                         // so trades pay a little extra: +10% for No. 1, tapering to nothing past No. 15 (prodT). The old
                         // per-point premium (0.3 a point past +3) put Wembanyama at $790M
    tradeMix: "court",   // with on-court value on: trade value uses it alone ("court", the default) or averages it with the market view ("blend")
    value: "war",        // how production is priced: "war" (wins over replacement at the league's price of a win, fit to
                         // history: nba/data/value_model.json) or "legacy" (impact^convex scaled to payroll, before Dec. 2026)
    mode: "prod",        // "prod": what he should produce; "market": what teams would pay him
    fill: true,          // teams fill open roster spots with free agents they can afford
    blend: 2500,         // minutes of this season's BPM it takes to move a rating halfway
    growth: 0.5,         // share of a young player's projected improvement that counts in his value
    lean: 1,             // how strongly a team's situation tilts values (age, picks, this season for rebuilders); 0 = no tilt
    salW: 1,             // what a dollar of salary costs a team in value. Dec. 2026: in full, as every public surplus model
                         // counts it (production starts at the replacement's pay, so the replacement nets out). Was 50% (and
                         // 75% before that), which halved the overpaid part of big deals too: De'Aaron Fox and Jaylen Brown
                         // read as positive.
    tradeSalW: 1,        // the same, for what a player trades for (the trade views, a team's own value, Bird rights). Dec. 19,
                         // 2026: in full, with trade value on on-court value alone ("an overpaid scorer reads as the cost he
                         // is"). It was 65%, fit to 15 real trades (RMS imbalance $18.5M at 65% against $28.9M in full); that
                         // matches what teams paid, but it let Trae Young's $46M and $49M read as a small plus on court value
                         // of about $25M a season. The grades judge whether a team was right, not whether it paid the going
                         // rate. (A team well under the tax, or rebuilding, still counts this season's salary for a little
                         // less: H.salWeight.)
    gapFade: 1,          // market view: what is left each season of a veteran's scoring and minutes above what his rating implies (M.statLine); 1 = his role holds
    paid: 0.8,           // market view: share of the gap between a player's salary and the fitted price that counts as evidence (see paidUp)
    ringerOut: true,     // a player with under 10 games this season isn't marked down for missing an in-season Top 100
    ringerW: 0.2,        // how far the Ringer's Top 100 pulls a player's on-court rating toward where its panel ranks him (0: off)
    ringerCap: 0.6,      // ... at most this many points (about $5M a season for a starter), fading a quarter a season out
    roleW: 0.4,          // what a role player's surplus trades for, as a share of full price (see roleG): 1 turns it off
    roleLo: 0.11,        // his value as a share of the cap at or under which he's a role player...
    roleHi: 0.20,        // ...and at or over which his surplus counts in full
    convex: 1.5,         // production = minutes x (impact above replacement) ^ convex
    posAdj: 0.5,         // share of each position's average impact gap to the league taken out of value (bigs rate high)
    vblend: "bal",       // what a player's value rating counts (VBLEND): impact only, or impact blended with his box score
                         // and the Ringer's Top 100. Only prices players; win projections stay on impact
    blendRookie: 1000,   // a first- or second-year player's rating is mostly a draft-slot guess, so his play moves it faster
  };

  // Value rating mixes: impact (Banner, BPM, DARKO), box production (Game Score per 100) and consensus (the Ringer's Top 100)
  const VBLEND = { imp: [1, 0, 0], bal: [0.55, 0.25, 0.2], box: [0.4, 0.4, 0.2], con: [0.4, 0.25, 0.35] };
  // Hollinger's Game Score, per 100 possessions, rebuilt from the blended rate stats in ratings.json (shots from points
  // and true shooting, assists from assist points, boards and blocks from their rates)
  function gs100(s) {
    if (!s || s.pts100 == null || !s.ts) return null;
    const ff = s.fta_fga ?? 0.25, tsa = s.pts100 / (2 * s.ts), fga = tsa / (1 + 0.44 * ff), fta = ff * fga, ft = (s.pft ?? 0.75) * fta;
    const p3m = (s.p3 || 0) * (s.fg3a100 || 0), fg = Math.max(0, (s.pts100 - ft - p3m) / 2) + p3m;
    const ast = (s.astpts100 || 0) / 2.25, orb = (s.orb || 0) * 0.45, drb = (s.drb || 0) * 0.45, blk = (s.blk || 0) * 0.5, tov = (s.tov || 0) * tsa / (100 - (s.tov || 0));
    return s.pts100 + 0.4 * fg - 0.7 * fga - 0.4 * (fta - ft) + 0.7 * orb + 0.3 * drb + (s.stl || 0) + 0.7 * ast + 0.7 * blk - tov;
  }

  function build(inp, opts) {
    const cfg = Object.assign({}, DEFAULTS, opts || {});
    const data = inp.data, stats = inp.stats || {}, live = inp.live || null, board = inp.board || {};
    const curve = (inp.picks && inp.picks.curve) || [];
    CBA.init(data.cba);

    // ---------- The league today ----------
    const nba = NC.latestContracts(data, stats, inp.fixes || null);
    const idx = NC.rosterIndex(stats);
    const players = [];
    const injured = {};
    // What an injury report means for this season: the feed gives a status (Out, Day-To-Day) and the latest news line.
    // A torn Achilles or ACL, or a note that says so, is out for the season; "four weeks", "re-evaluated in four
    // months" and the like give a return date from the note's date. A bare "Out" with no timeline gets a week.
    const SEASON_END = "2027-04-11";
    const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
    const readInjury = inj => {
      const st = inj[0] || "", note = inj[1] || "", date = inj[2] || null, out = { st, note, date, season: false, back: null };
      if (/out for the (rest of the )?season|season-ending|remainder of the season|miss the (entire |rest of the |20\d\d-\d\d )?season|torn (right |left )?(achilles|acl)|(achilles|acl) (tear|rupture|surgery|reconstruction)|stepping away from basketball|step away from basketball|announced (his|her) retirement/i.test(note)) { out.season = true; out.away = /step(ping)? away|retire/i.test(note); return out; }
      const n = x => (/^\d+$/.test(x) ? +x : NUM[String(x).toLowerCase()] || 0);
      let wk = 0, m;
      if ((m = /(\w+)\s*(?:to|-)\s*(\w+)\s+(weeks|months)/i.exec(note))) wk = (n(m[1]) + n(m[2])) / 2 * (/month/i.test(m[3]) ? 4.3 : 1);
      else if ((m = /(?:at least|approximately|about|another|re-evaluated in|for)\s+(?:approximately |about |another )?(\w+)\s+(?:more |additional |further )?(weeks?|months?)/i.exec(note))) wk = n(m[1]) * (/month/i.test(m[2]) ? 4.3 : 1);
      else if (/\b(several|a few|multiple|few) weeks\b/i.test(note)) wk = 3;   // "will miss several weeks"
      else if (/\b(several|a few|multiple|few) months\b/i.test(note)) wk = 13;
      else if (/\bmonths\b/i.test(note)) wk = 13;                     // "will miss months"
      // ruled out for one game (rest, illness, "out for Wednesday's game") with no timeline: two days, not a week
      else if (/^out$/i.test(st) && /(ruled out|\bout\b|won'?t play|will not play|will miss|sit out)[^.]*\b(for|in)\s+(\w+day'?s|tonight'?s|the|both ends of)\b[^.]*\bgames?\b/i.test(note)) { wk = 2 / 7; out.guess = true; out.one = true; }
      else if (/^out$/i.test(st)) { wk = 1; out.guess = true; }       // a placeholder for playing time, not a return date
      if (wk > 0 && date) { const d = new Date(date + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + Math.round(wk * 7)); out.back = d.toISOString().slice(0, 10); if (out.back >= SEASON_END) { out.season = true; out.back = null; } }
      return out;
    };
    // the share of what's left of this season he'll miss
    const outShare = p => {
      const j = p.injury; if (!j) return 0; if (j.season) return 1;
      const day = x => new Date(x + "T12:00:00Z").getTime(), left = day(SEASON_END) - day(asOf);
      // still listed as out past the note's timeline: another week
      let back = j.back && j.back > asOf ? day(j.back) : /^out$/i.test(j.st) ? day(asOf) + 7 * 864e5 : 0;
      return back && left > 0 ? clamp((back - day(asOf)) / left, 0, 1) : 0;
    };
    const seenName = new Set();
    // DARKO, pulled daily from darko.app: half of every cap-sheet rating is DARKO as of June 3, so swap in today's
    const slug = (n) => n.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/['’.]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    // both spellings of an apostrophe name: "deaaron-fox" and "de-aaron-fox" (the cap sheet's)
    const keysOf = (n) => [...new Set([NC.nameKeys(slug(n))[0], NC.nameKeys(slug(n.replace(/['’]/g, " ")))[0]])];
    const dk = inp.darko && inp.darko.p ? {} : null, dkJune = {};
    if (dk) {
      for (const r of inp.darko.p) for (const k of keysOf(r[0])) dk[k] = dk[k] ? "?" : r;
      for (const [n, v] of Object.entries(inp.darko.june || {})) for (const k of keysOf(n)) dkJune[k] = v;
    }
    const DARKO_W = 0.5;
    // A rookie: with no NBA history behind it, his DARKO can jump a point after one game (Yaxel Lendeborg went -1.0,
    // +0.7, -0.9 on three straight days in Dec. 2026), and his dollar value, spread over a cheap multi-year deal, swung
    // from $18M to $83M with it. So the value model takes the average of his last ten daily ratings (darko.json's hist)
    // instead, up to 30 games, fading to today's alone by 60 (cfg.dkSmooth false: today's for everyone). Only rookies:
    // a veteran back from an injury has few games this season but years of history, and a second-year player's rise
    // (Cooper Flagg's) is real, which an average would only lag.
    const smoothDk = (today, dr, pid) => {
      // (a rookie here: no earlier NBA season in the value model's career file and no minutes last season in the box
      // score feed; the contract feed's years of service count college seasons for some, Lendeborg's as 4, and the
      // career file misses a few veterans, Shaedon Sharpe and Mark Williams among them)
      const vmp = inp.valueModel && inp.valueModel.players, prev = stats.avg && stats.avg[String(2026)];
      if (cfg.dkSmooth === false || !inp.darko.hist || !vmp || vmp[dr[1]] || (prev && prev[pid])) return today;
      const g = +dr[5] || 0, h = inp.darko.hist[dr[0]];
      if (g >= 60 || !h || h.length < 3) return today;
      const last = h.slice(-10), avg = last.reduce((t, x) => t + x[1], 0) / last.length;
      const f = clamp((g - 30) / 30, 0, 1);
      return +(f * today + (1 - f) * avg).toFixed(2);
    };
    // Players traded since the contract feed last caught up: the graded deals (nba/data/deals.json) and the daily
    // roster moves. His contract row still sits with the team that sent him, which otherwise reads as dead money there
    // and a two-way deal here (Dec. 2026: Gordon and Hachimura the day after their trade).
    const tradedTo = {};
    // (a deal from an earlier season, graded against that season's league, says nothing about today's rosters)
    for (const d of (inp.deals && inp.deals.deals) || []) if (!d.asof) for (const m of d.moves || []) if (m.kind === "p") tradedTo[m.id] = { from: fix(m.from), to: fix(m.to) };
    for (const m of (inp.moves && inp.moves.moves) || []) if (m.kind === "trade") tradedTo[m.id] = { from: fix(m.from), to: fix(m.to) };
    const lag = (p, rows) => { const x = tradedTo[p.id]; return !!x && x.to === p.t && rows.some(r => fix(r[0]) === x.from); };
    for (const p0 of nba.players) {
      // the same player under two spellings ("a-j-green" on the cap sheet, "aj-green" in a hand fix): keep the first
      const nk = NC.nameKeys(p0.id)[0] + "|" + p0.t;
      if (seenName.has(nk)) continue;
      seenName.add(nk);
      const p = JSON.parse(JSON.stringify(p0));
      if (!p.c || !p.c.sal) p.c = { sal: [0, 0, 0, 0, 0], opt: {} };
      const now = NC.nbaTeam(p, idx);
      if (now) p.t = now;
      const recent = stats.wk ? Object.keys(stats.wk).map(Number).sort((a, b) => b - a).slice(0, 2).some(w => stats.wk[w][p.id]) : false;
      if ((now === null && !recent) || p.noDeal) continue;            // off every roster: not part of the league now
      if (p.deal) p.two = true;                                       // two-way and 10-day deals aren't standard spots
      const bb0 = stats.contracts && stats.contracts[p.id];
      if (p.limbo && !(bb0 && lag(p, [bb0.slice(0, 3), ...bb0.slice(3)]))) p.two = true;   // his contract row is dead money; he plays on a two-way
      const r = stats.rosters && (stats.rosters[p.id] || stats.rosters[NC.nameKeys(p.id)[0]]);
      if (r && r[3]) p.espn = +r[3];
      if (p.c.opt) delete p.c.opt[0];                                 // this season's calls are made: he's on the roster
      if (p.o == null) { p.o = -1.6; p.d = -0.4; }
      if (p.yos == null) p.yos = 1;
      p.o0 = p.o; p.d0 = p.d;
      // Today's DARKO in place of June's (DARKO already folds in this season's games). A player DARKO didn't rate
      // in June (this year's rookies) moves halfway from his draft-slot guess to DARKO's number.
      const inj0 = stats.inj && stats.inj[p.id];
      const out0 = inj0 && readInjury(inj0).season;
      const dr = dk && dk[NC.nameKeys(p.id)[0]];
      if (dr && dr !== "?" && !out0) {                              // DARKO shrinks players who sit; leave the season-long injured be
        const jn = dkJune[NC.nameKeys(p.id)[0]];
        if (jn) { p.o += DARKO_W * (dr[2] - jn[0]); p.d += DARKO_W * (dr[3] - jn[1]); }
        else { p.o += DARKO_W * (dr[2] - p.o); p.d += DARKO_W * (dr[3] - p.d); }
        p.o = +p.o.toFixed(2); p.d = +p.d.toFixed(2);
        p.darko = +(dr[2] + dr[3]).toFixed(1);
      }
      // the value model (H.prodAt) starts from today's DARKO for everyone it rates, the season-long injured included
      if (dr && dr !== "?") { p.dpm = +(dr[2] + dr[3]).toFixed(2); if (dr[1]) p.nba = +dr[1]; p.dpm = smoothDk(p.dpm, dr, p.id); }
      // This season so far: Basketball-Reference's BPM, faded in by minutes played. With today's DARKO in, the box
      // score only moves the other half of the rating (RAPM, CraftedNBA, last year's box score), so it counts half.
      const v = stats.vorp && (stats.vorp[p.id] || stats.vorp[NC.nameKeys(p.id)[0]]);
      const a = stats.avg && stats.avg[String(2027)] && stats.avg[String(2027)][p.id];
      const mins = a ? a[0] * a[1] : 0;
      if (v && mins > 0) {
        const w = (p.darko != null ? 1 - DARKO_W : 1) * mins / (mins + ((p.yos ?? 3) <= 1 ? cfg.blendRookie : cfg.blend));
        const shift = w * (v[1] - (p.o + p.d));
        p.o = +(p.o + shift * 0.6).toFixed(2); p.d = +(p.d + shift * 0.4).toFixed(2);
        p.form = +shift.toFixed(2); p.bpm = v[1]; p.vorp = v[0];
      }
      if (a) p.line = { gp: a[0], min: a[1], pts: a[7], reb: a[8], ast: a[10] };
      // The market view prices points and minutes. Those came only from last season's line, so a player whose role
      // changed (34 minutes now, 26 then) was priced on the old one all year. From 10 games in, this season's line
      // counts, with last season's as 20 games of evidence beside it.
      if (a && a[0] >= 10 && a[1] > 0) {
        const k = p.ppg != null && p.mpg != null ? 20 : 0, mix = (now, last) => (a[0] * now + k * (last || 0)) / (a[0] + k);
        p.live = { gp: a[0], ppg: +mix(a[7], p.ppg).toFixed(1), mpg: +mix(a[1], p.mpg).toFixed(1) };
      }
      const inj = stats.inj && stats.inj[p.id];
      if (inj) {
        p.inj = inj[0];
        p.injury = readInjury(inj);
        if (p.injury.season) injured[p.id] = true;
      }
      players.push(p);
    }
    // Availability. The cap sheet's health is last season's share of games played, so one long, one-off injury (a
    // torn Achilles) read as a player who'll always miss that much. One season says only so much about the next
    // (about 40% carries over), so shrink it toward a typical 85%, then add this season's games played out of his
    // team's games, with the history worth two seasons, so a short early injury barely moves it.
    const teamG = {};
    for (const p of players) if (p.line) teamG[p.t] = Math.max(teamG[p.t] || 0, p.line.gp);
    for (const p of players) {
      const h0 = 0.85 + 0.4 * ((p.h ?? 0.85) - 0.85), G = teamG[p.t] || 0, gp = Math.min(G, p.line ? p.line.gp : 0);
      p.h0 = p.h ?? 0.85; p.gpNow = gp; p.teamG = G;
      p.h = +clamp(G ? (h0 * 160 + gp) / (160 + G) : h0, 0.4, 0.96).toFixed(3);
    }
    // Over 15 standard contracts: anyone whose contract row sits with another team is playing on a two-way or 10-day
    // deal here while his old team pays off the rest (a waived player catching on), so he doesn't take a spot
    const count = {};
    for (const p of players) if (!p.two && p.c.sal[0]) count[p.t] = (count[p.t] || 0) + 1;
    for (const p of players) {
      const bb = stats.contracts && stats.contracts[p.id];
      const rows = bb ? [bb.slice(0, 3), ...bb.slice(3)] : [];
      if (p.two || !rows.length || rows.some(r => r[0] === p.t) || lag(p, rows)) continue;
      // His only contract is an old team's option for this season, and he's playing somewhere else: the option was
      // declined, so nobody owes it, and he's here on a new deal the feeds don't price yet (two-way or camp deal)
      const declined = rows.every(r => r[2] && r[2]["0"] === "TO");
      if (declined) { p.two = true; p.declinedBy = rows[0][0]; p.c = { sal: [0, 0, 0, 0, 0], opt: {} }; count[p.t]--; continue; }
      if (count[p.t] > 15) { p.two = true; p.deadElsewhere = rows[0][0]; count[p.t]--; }
    }
    // Banner 19's world, set to today: real records, this season's remaining schedule, the real pick ledger
    const asOf = (live && live.updated ? live.updated : stats.updated || "2026-11-09").slice(0, 10);
    const W = L.newWorld(Object.assign({}, data, { players }), live ? Object.assign({}, live, { players: null }) : null, 19);
    W.phase = "reg"; W.date = asOf; W.deadline = "2027-02-11";     // the 2026-27 trade deadline (Feb. 11, 3 p.m. ET)
    for (const p of Object.values(W.P)) if (!p.c.sal.length) p.c.sal = [0, 0, 0, 0, 0];
    // a player acquired by trade can't be combined with other salaries for two months (from the daily roster changes)
    if (inp.moves && inp.moves.moves) for (const m of inp.moves.moves) {
      if (m.kind === "sign") continue;                     // the two-month wait is for players acquired by trade
      const p = W.P[m.id] || W.P[Object.keys(W.P).find(k => NC.nameKeys(k)[0] === NC.nameKeys(m.id)[0])];
      if (!p || p.t !== m.to) continue;
      const d = new Date(m.date + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + 60);
      const until = d.toISOString().slice(0, 10);
      if (until > asOf) { p.aggOk = until; p.joined = m.date; }
    }
    // free agents signed this summer can't be traded until Dec. 15 (rookie-scale signings excepted)
    for (const p of Object.values(W.P)) if (p.c && p.c.signed === 0 && !(p.c.rk && p.c.rk[1] > 0) && asOf < "2026-12-15") p.tradeOk = "2026-12-15";
    // The real tax history (the world starts with a rough one): who finished over the line in each of the last five seasons
    if (inp.taxhist && inp.taxhist.paid) {
      for (const c of Object.keys(W.T)) {
        W.T[c].taxHist = {};
        for (const [k, list] of Object.entries(inp.taxhist.paid)) W.T[c].taxHist[k] = list.includes(c);
      }
    }
    const rec = L.liveStart(W);
    L.newSchedule(W, rec);
    const played = rec ? sum(Object.values(rec).map(x => x.w + x.l)) / 30 : 0;
    const frac0 = clamp((82 - played) / 82, 0, 1);                 // share of this season still to play
    const codes = Object.keys(W.T);
    const teamInfo = {};
    const brand = (inp.teams && inp.teams.nba) || {};
    for (const c of codes) {
      const raw = Object.entries(brand).find(([k]) => fix(k) === c);
      const b = raw ? raw[1] : {};
      teamInfo[c] = { code: c, name: W.T[c].name, short: b.name || W.T[c].name.split(" ").pop(), city: b.city || "", conf: W.T[c].conf,
        color: (b.c && b.c[0]) || "#33415c", color2: (b.c && b.c[1]) || "#888", espn: b.espn || c.toLowerCase(), w: W.T[c].w, l: W.T[c].l };
    }
    // Pick ledger: 2027 from the current draft order (who owns each team's pick), 2028-33 from every future pick owed
    setPicks(W, board, codes);
    // (cfg.asof: an earlier season's league, built by tools/nba_asof.mjs in shifted years: today's hand-entered pick
    // terms and fixes below would land on the wrong picks there, so they're left out)
    if (!cfg.asof) tangles(W);
    dealPicks(W, inp.deals);
    // What a protected pick turns into when it doesn't convey, where the ledger source doesn't say (from the trade reports)
    const FALLBACKS = { "2027-1-NYK": { owner: "NOP", fb: { kind: "picks", ids: ["2029-2-MEM", "2031-2-BRK"] } } };   // Hoops Rumors, Dec. 12, 2026
    // Owners the ledger source still has wrong: Indiana's unprotected 2029 first went to the Clippers in the Feb. 2026
    // Ivica Zubac trade (ESPN, Feb. 5, 2026); the RealGM pull of Dec. 9 still lists it with Indiana
    const OWNERS = { "2029-1-IND": { was: "IND", owner: "LAC" } };
    if (!cfg.asof) for (const [id, x] of Object.entries(OWNERS)) { const p = W.picks.find(q => q.id === id); if (p && p.owner === x.was) p.owner = x.owner; }
    if (!cfg.asof) for (const [id, x] of Object.entries(FALLBACKS)) { const p = W.picks.find(q => q.id === id); if (p && p.prot && p.owner === x.owner) p.fb = x.fb; }
    W.roleStays = true;        // market view: a veteran's role holds (see M.statLine)
    W.starRamp = true;         // market view: almost-stars are priced part of the way to the max (see M.market)
    if (cfg.oldStars !== false) W.oldStars = true;   // market view: the old-age fade reaches stars too (see M.market)
    if (cfg.gapFade != null) W.gapFade = cfg.gapFade;   // market view: a veteran's scoring above his rating fades slowly (see M.statLine)
    // Denver owes Oklahoma City two firsts that hang together: the 2027 pick (top-5 protected, rolling to 2028 and 2029)
    // and a second one two years after the first conveys (2029 if the 2027 pick goes, 2030 if it rolls to 2028)
    if (!cfg.asof) { const a = W.picks.find(x => x.id === "2027-1-DEN"), b = W.picks.find(x => x.id === "2029-1-DEN");
      if (a && a.owner === "OKC") a.note = "Top-5 protected (rolls to 2028, 2029)" + (a.note && !/protected/i.test(a.note) ? "; " + a.note : "");
      if (b && b.owner === "OKC") b.note = "Top-5 protected; the second of two Denver firsts to OKC, conveying two years after the 2027 pick does (2030 if that one rolls to 2028)"; }
    // a team can't reacquire by trade a player it traded away within the past year (nba/data/trades.json)
    if (inp.trades && inp.trades.trades) {
      const byKey = {}; for (const id of Object.keys(W.P)) byKey[NC.nameKeys(id)[0]] = id;
      const keyOf = n => [NC.nameKeys(slug(n))[0], NC.nameKeys(slug(n.replace(/['’]/g, " ")))[0]].map(k => byKey[k]).find(Boolean);
      for (const t of inp.trades.trades) for (const [n, from] of t.p) {
        if (!from) continue;
        const p = W.P[keyOf(n)];
        if (!p || p.t === from) continue;
        const d = new Date(t.date + "T12:00:00Z"); d.setUTCFullYear(d.getUTCFullYear() + 1);
        const until = d.toISOString().slice(0, 10);
        if (until > asOf) (p.noBack = p.noBack || []).push({ team: from, date: t.date, until });
      }
    }
    // and trades since, as the daily roster snapshot saw them (a player straight from one team to another)
    if (inp.moves && inp.moves.moves) for (const m of inp.moves.moves) {
      if (m.kind !== "trade" || !m.from || m.from === "FA") continue;
      const p = W.P[m.id] || W.P[Object.keys(W.P).find(k => NC.nameKeys(k)[0] === NC.nameKeys(m.id)[0])];
      if (!p || p.t === m.from || (p.noBack || []).some(x => x.team === m.from && x.date >= m.date)) continue;
      const d = new Date(m.date + "T12:00:00Z"); d.setUTCFullYear(d.getUTCFullYear() + 1);
      const until = d.toISOString().slice(0, 10);
      if (until > asOf) (p.noBack = p.noBack || []).push({ team: m.from, date: m.date, until });
    }
    // Stepien worst case: a protected first that rolls over can convey in a later year instead, so the team can't count
    // on owning its own first in those years either ("Lottery protected; unprotected in 2028")
    const ruleNotes = {};   // the draft board's pick rules carry rollover notes the picks file sometimes doesn't
    for (const x of ((((inp.board || {}).rules || {}).first) || [])) if (x.orig && x.note) ruleNotes[`${(inp.board.rules.year || 2027)}-1-${NC.teamCode ? NC.teamCode(x.orig) : x.orig}`] = x.note;
    for (const pk of W.picks) {
      if (pk.r !== 1 || pk.owner === pk.from) continue;
      const notes = [pk.note, ruleNotes[pk.id], ruleNotes[pk.id.replace(/PHO$/, "PHX").replace(/BRK$/, "BKN").replace(/CHO$/, "CHA")]].filter(Boolean).join(" ");
      const yrs = pk.fb && pk.fb.kind === "roll" ? (pk.fb.years || []).map(x => x.y) : []; let m;   // (a roll-over spelled out in the ledger)
      const re = /(?:unprotected in|rolls to)\s+([\d, and]+)/gi;
      while ((m = re.exec(notes))) for (const y of m[1].match(/\d{4}/g) || []) yrs.push(+y);
      for (const y of yrs) { const own = W.picks.find(x => x.r === 1 && x.from === pk.from && x.y === y); if (own) own.atRisk = pk.id; }
    }
    // What a protected first turns into when it lands in its protected range. A pick that didn't convey isn't worth
    // nothing: it rolls to a later year, becomes a second-rounder, or (the Clippers' 2028 first, owed to Boston) turns
    // into a swap. The ledger can spell it out (the row's last field); otherwise the terms are read from the notes:
    // "rolls to 2028, 2029" keeps the same protection in those years, "unprotected in 2028" drops it, "extinguished"
    // means nothing comes back, and anything else is the usual second-round pick.
    for (const pk of W.picks) {
      if (!pk.prot || pk.fb) continue;
      if (pk.r !== 1 || pk.prot.back !== pk.from) { pk.fb = { kind: "none" }; continue; }
      const notes = [pk.note, ruleNotes[pk.id], ruleNotes[pk.id.replace(/PHO$/, "PHX").replace(/BRK$/, "BKN").replace(/CHO$/, "CHA")]].filter(Boolean).join(" ");
      const years = []; let m;
      const re = /(unprotected in|rolls to)\s+([\d, and]+)/gi;
      while ((m = re.exec(notes))) for (const y of m[2].match(/\d{4}/g) || []) if (+y > pk.y && !years.some(x => x.y === +y)) years.push(/^un/i.test(m[1]) ? { y: +y } : { y: +y, lo: pk.prot.lo, hi: pk.prot.hi });
      pk.fb = years.length ? { kind: "roll", years: years.sort((a, b) => a.y - b.y) } : /extinguish/i.test(notes) ? { kind: "none" } : { kind: "second" };
    }
    // second-apron penalty: a team's first seven years out is frozen for finishing a season over the second apron
    if (inp.frozen && inp.frozen.frozen) for (const [y, list] of Object.entries(inp.frozen.frozen))
      for (const pk of W.picks) if (pk.r === 1 && pk.y === +y && list.includes(pk.from) && pk.owner === pk.from) pk.frozen = true;
    // Every team's real trade exceptions, mid-level use and hard caps
    const tp = (inp.tpes && inp.tpes.teams) || {}, ex = (inp.exceptions && inp.exceptions.teams) || {};
    for (const c of codes) {
      const t = W.T[c];
      t.tpes = (tp[c] || []).filter(x => !x.exp || x.exp >= asOf).map((x, k) => ({ id: "tpe-" + c + "-" + k, amt: x.amt, orig: x.amt, from: x.from, made: x.made, exp: x.exp, season: x.season ?? -1 }));
      const e = ex[c];
      t.used = {}; t.hard = {}; t.hardWhy = {};
      if (e) {
        if (e.kind === "ntmle") { t.used[0] = { ntmle: e.used }; if (e.used > 0) { t.hard[0] = "a1"; t.hardWhy[0] = "Used the non-taxpayer mid-level" + (e.on ? " (" + e.on + ")" : ""); } }
        else if (e.kind === "tmle") { t.used[0] = { tmle: e.used, ntmleOff: true }; if (e.used > 0) { t.hard[0] = "a2"; t.hardWhy[0] = "Used the taxpayer mid-level" + (e.on ? " (" + e.on + ")" : ""); } }
        else if (e.kind === "room") t.used[0] = { room: true, rmle: e.used };
        t.mleNote = e.on ? e.on : "";
      }
      if (((inp.exceptions || {}).baeUsedLastYear || []).includes(c)) t.used[-1] = { bae: 1 };
      // this season's bi-annual: what's left of it, and any use hard-caps the team at the first apron
      const bu = ((inp.exceptions || {}).baeUsed || {})[c];
      if (bu && bu.used > 0) {
        t.used[0] = Object.assign(t.used[0] || {}, { bae: bu.used, baeOn: bu.on || "" });
        if (t.hard[0] !== "a1") { t.hard[0] = "a1"; t.hardWhy[0] = "Used the bi-annual exception" + (bu.on ? " (" + bu.on + ")" : ""); }
      }
      t.dead = (((inp.dead || {}).teams || {})[c] || []).map(d => ({ n: d.n, sal: d.sal.slice(), why: "Dead money" }));
    }
    const dec = L.decider(W);

    const H = { cfg, W, CBA, Mo, L, teams: teamInfo, codes, asOf, frac0, played, injured, curve, board, set, reset: () => memo.clear(), readInjury, outShare };
    const memo = new Map();
    const cache = (k, f) => { if (!memo.has(k)) memo.set(k, f()); return memo.get(k); };
    function set(k, v) { cfg[k] = v; memo.clear(); }

    // Skill ratings (tools/nba_ratings.py): joined to the league by name; a row with no contract here still shows
    H.adv = inp.ratings && inp.ratings.players ? inp.ratings : null;
    if (H.adv) {
      const byKey = {};
      for (const p of Object.values(W.P)) byKey[NC.nameKeys(p.id)[0]] = byKey[NC.nameKeys(p.id)[0]] ? "?" : p;
      for (const r of H.adv.players) {
        const p = keysOf(r.n).map(k => byKey[k]).find(x => x && x !== "?");
        if (p) { r.id = p.id; p.adv = r; if (!r.t) r.t = p.t; }
      }
    }
    // The Ringer's Top 100 (nba/data/ringer100.json), joined by name
    H.ringer = inp.ringer && inp.ringer.players ? inp.ringer : null;
    // an in-season update (three weeks or more past opening night) ranks who's playing
    H.ringerInSeason = !!(H.ringer && H.ringer.updated && stats.opener && (Date.parse(H.ringer.updated) - Date.parse(stats.opener)) / 864e5 >= 21);
    if (H.ringer) {
      const byKey = {};
      for (const p of Object.values(W.P)) { const k = NC.nameKeys(p.id)[0]; byKey[k] = byKey[k] ? "?" : p; }
      for (const x of H.ringer.players) { const p = keysOf(x.n).map(k => byKey[k]).find(q => q && q !== "?"); if (p) { x.id = p.id; p.ringer = x.rk; } }
    }
    // Value rating: impact, box production and consensus, each put on the impact scale by rank (the 20th-best box score
    // gets the impact of our 20th-best player), then mixed (cfg.vblend). A box line from few minutes counts for less, and
    // a part a player doesn't have (no Top 100 rank) hands its weight to the others. The gap to his impact today carries
    // into later seasons, so aging still runs off the impact projection.
    H.gs100 = gs100;
    H.adj = {};
    H.setAdj = (id, v) => { if (v) H.adj[id] = v; else delete H.adj[id]; memo.clear(); };
    const adjKey = () => Object.keys(H.adj).sort().map(k => k + H.adj[k]).join(",");
    H.valRanks = () => cache("vr" + cfg.vblend + cfg.posAdj + adjKey(), () => {
      const [wi, wb, wc] = VBLEND[cfg.vblend] || VBLEND.bal, out = {};
      const pool = Object.values(W.P).filter(p => !p.rook && p.adv && p.adv.mp >= 400 && gs100(p.adv.s) != null);
      const rankIn = (arr, v) => { let k = 0; while (k < arr.length && arr[k] > v) k++; return k; };
      // Position: impact metrics rate bigs well above guards and wings (rebounds and rim protection show up loudly in
      // plus-minus), but teams pay bigs far less for the same rating because they're easier to replace. Take out a
      // share (cfg.posAdj) of each position's gap to the league in value only. Game Score leans big too, so box
      // scores rank within position.
      const grp = p => (p.pos === "B" ? "B" : p.pos === "G" ? "G" : "W"), mean = a => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
      const all = mean(pool.map(p => H.rating(p, 0))), posOff = {};
      for (const g of ["G", "W", "B"]) posOff[g] = (cfg.posAdj ?? 0.5) * (mean(pool.filter(p => grp(p) === g).map(p => H.rating(p, 0))) - all);
      const adjR = p => H.rating(p, 0) - (posOff[grp(p)] || 0);
      const imp = pool.map(adjR).sort((a, b) => b - a), raw = pool.map(p => H.rating(p, 0)).sort((a, b) => b - a);
      const gsBy = {}; for (const g of ["G", "W", "B"]) gsBy[g] = pool.filter(p => grp(p) === g).map(p => gs100(p.adv.s)).sort((a, b) => b - a);
      const gsv = pool.map(p => gs100(p.adv.s)).sort((a, b) => b - a);
      const at = k => imp[clamp(Math.round(k), 0, imp.length - 1)];
      // Not making the Ringer's Top 100 says something too: a player we'd rank higher reads as about No. 115 there
      const OUT100 = at(114);
      for (const p of Object.values(W.P)) {
        if (p.rook) continue;
        const r0 = H.rating(p, 0), ra = adjR(p), g = p.adv ? gs100(p.adv.s) : null, o = { imp: r0, iR: rankIn(raw, r0) + 1, pos: posOff[grp(p)] || 0 };
        let sum = wi * ra, w = wi;
        if (g != null) {
          const arr = gsBy[grp(p)], q = rankIn(arr, g) / Math.max(1, arr.length);   // share of his position ahead of him
          o.gs = g; o.bR = rankIn(gsv, g) + 1; o.box = at(q * imp.length); const wt = wb * Math.min(1, (p.adv.mp || 0) / 1500); sum += wt * o.box; w += wt;
        }
        if (p.ringer) { o.cR = p.ringer; o.con = at(p.ringer - 1); sum += wc * o.con; w += wc; }
        // (unless he's barely played this season: the list ranks who's playing, and leaves off the injured)
        else if (H.ringer && p.adv && p.adv.mp >= 400 && !(cfg.ringerOut && p.line && p.line.gp < 10 && H.ringerInSeason)) { o.con = Math.min(ra, OUT100); sum += wc * o.con; w += wc; }
        o.val = sum / w;
        // your own read (H.adj, set on the player card): added on top, in value only
        const mine = H.adj && H.adj[p.id]; if (mine) { o.adj = mine; o.val += mine; }
        o.shift = o.val - r0; out[p.id] = o;
      }
      const vs = Object.values(out).filter(o => o.gs != null || o.cR).map(o => o.val).sort((a, b) => b - a);
      for (const o of Object.values(out)) o.vR = rankIn(vs, o.val) + 1;
      // What a player adds, not just how good he is when he plays: projected wins over the rest of this season (the
      // games he'll miss taken out) plus next season (his odds of still playing in). Minutes and health count here; the
      // rating above is per possession, so a 12-minute big or a star who's played twice can rank high on it.
      for (const p of Object.values(W.P)) {
        const o = out[p.id]; if (!o) continue;
        const a = H.warAt(p, 0, true), b = H.warAt(p, 1, true);
        o.w0 = a.war * frac0 * (1 - outShare(p)); o.w1 = b.war * b.s; o.wins = o.w0 + o.w1; o.out = !!(p.injury && p.injury.season);
      }
      const ws = Object.values(out).filter(o => o.gs != null || o.cR).map(o => o.wins).sort((a, b) => b - a);
      for (const o of Object.values(out)) o.wR = rankIn(ws, o.wins) + 1;
      return out;
    });
    H.valRating = (p, i) => { const o = p.rook ? null : H.valRanks()[p.id]; return H.rating(p, i) + (o ? o.shift : 0); };

    // ---------- Contracts, re-signings and who's on each team in a season ----------
    H.keep = {};                     // user calls on expiring players: id -> true (re-sign) / false (let go)
    H.salary = (p, i) => CBA.salaryIn(p, i, dec);
    H.kicker = p => CBA.kicker(p, 0, dec);           // trade kicker this season, paid by the team that trades for him
    H.lastYear = p => CBA.lastYear(p, dec, 0);
    H.faKind = p => {
      const c = p.c || {}, n = H.lastYear(p) + 1;
      const rookie = (c.rk && c.rk[1] > 0 && c.rk[1] <= 30) || c.rfa;
      return rookie && (p.yos || 0) + n - 1 <= 4 ? "RFA" : "UFA";
    };
    // Ratings ahead: decline counts in full, but only part of a young player's projected growth (cfg.growth),
    // since a lot of projected growth never shows up. Rookies on the slider grow on their own draft-slot curve.
    H.rating = (p, i) => {
      if (p.rook) return rookRating(p, i);
      const r0 = Mo.r(p), r = Mo.rAhead(p, i);
      return r > r0 ? r0 + (r - r0) * cfg.growth : r;
    };
    const marketAt = (p, i) => Mo.market(p, i, W);
    // Minutes: what he's actually playing this season (3+ games), fading toward what his rating earns in later years
    // Early in the season a few games say little, so last season's minutes count as 10 games of evidence
    const LASTAVG = (stats.avg && stats.avg[String(2026)]) || {};
    const mpgNow = p => {
      const now = p.line && p.line.gp >= 1 ? p.line : null, last = LASTAVG[p.id], k = last && last[0] >= 20 ? 10 : 0;
      if (!k) return now && now.gp >= 3 ? now.min : null;
      return ((now ? now.gp * now.min : 0) + k * last[1]) / ((now ? now.gp : 0) + k);
    };
    // The minutes a rating earns (Banner 19's role minutes, smoothed so a rating crossing a line doesn't jump)
    const ROLE = [[-3, 10], [-2, 17], [-0.9, 25], [1, 30], [2, 32], [4, 34]];
    const roleMin = r => { if (r <= ROLE[0][0]) return ROLE[0][1]; for (let k = 1; k < ROLE.length; k++) if (r <= ROLE[k][0]) { const [a, x] = ROLE[k - 1], [b, y] = ROLE[k]; return x + (y - x) * (r - a) / (b - a); } return 34; };
    H.mpgAt = (p, i) => {
      const r = H.rating(p, i), base = roleMin(r), a = mpgNow(p);
      if (a == null || p.rook) return base;
      // A gap to the minutes his rating earns fades 15% a season, except a veteran (25+) playing less than his rating
      // earns: his coaches see him every day, so that gap is information, not noise, and it stays
      const gap = a - roleMin(H.rating(p, 0));
      return clamp(base + gap * (gap < 0 && p.age >= 25 ? 1 : Math.pow(0.85, i)), 0, 38);
    };
    // Production: Stephen Noh's salary model (minutes times impact, scaled to the cap) on real minutes, then scaled
    // once so the whole league's production adds up to what the whole league is paid this season. A dollar of
    // production costs what teams actually pay for it, on average; surplus is who's ahead of that and who's behind.
    const CAP_2526 = 154_647_000;
    // Impact above replacement (-2.5, the level of a free minimum-salary player) counts more than linearly
    // (cfg.convex): minutes and roster spots are scarce, so one +4 player is worth far more than two +1 players,
    // and teams can't buy stars at any price because the max holds their pay down. Linear pricing made cheap
    // role players outrank stars.
    const rawProd = (p, i) => {
      const r = H.valRating(p, i), games = Math.min(76, 82 * (p.h ?? 0.85));
      // minutes for valuation: the role his rating earns anywhere, plus part (cfg.minCtx) of what his own team's depth
      // chart adds or takes away, since a starter on a thin roster isn't paid for minutes he'd lose on a good one
      const mv = roleMin(r) + (cfg.minCtx ?? 1) * (H.mpgAt(p, i) - roleMin(r));
      const v = games * mv * Math.pow(Math.max(0, r - (cfg.repl ?? -2.5)), cfg.convex);
      return v * CBA.cap(i) / CAP_2526;
    };
    // The price of production. "market" (the default): what teams pay for it on the open market, read off players the
    // max doesn't hold down (market price under a quarter of the cap) who play real minutes, so a role player's
    // production is worth about what role players get, and a star's runs past his max. "payroll": scaled so the whole
    // league's production adds up to the whole league's payroll (which also spreads sunk money from bad contracts
    // onto everyone who produces, so it runs rich).
    const Kfor = () => cache("K" + cfg.vblend + cfg.posAdj + adjKey() + cfg.convex + cfg.growth + (cfg.repl ?? -2.5) + cfg.anchor + (cfg.minCtx ?? 1), () => {
      let sv = 0, ss = 0;
      for (const p of Object.values(W.P)) {
        if (p.two) continue;
        if (cfg.anchor === "payroll") { const sal = CBA.salaryIn(p, 0, dec); if (!sal) continue; sv += rawProd(p, 0); ss += sal; continue; }
        const m = marketAt(p, 0), rp = rawProd(p, 0);
        if (!(m > 0) || m > 0.25 * CBA.cap(0) || H.mpgAt(p, 0) < 15) continue;
        sv += rp; ss += m;
      }
      return sv > 0 ? ss / sv : 1;
    });
    Object.defineProperty(H, "K", { get: Kfor });
    const prodLegacy = (p, i) => Math.max(CBA.minSal((p.yos ?? 3) + i, i), Kfor() * rawProd(p, i));

    // ---------- On-court value (cfg.value "war", the default since Dec. 2026) ----------
    // What a player is worth on the court: the wins he adds over a replacement player, at what the league pays for a
    // win, plus the minimum a replacement would cost, for each season weighted by the chance he's still playing.
    // Fit to 22 seasons of careers (tools/nba_value_fit.js, nba/data/value_model.json; the Dec. 2026 audit):
    //  - impact now: today's DARKO, nudged by the gaps to LEBRON and BPM that history says DARKO under-reads
    //  - impact ahead: DARKO k seasons out from DARKO, age, archetype group, availability and those gaps. Good players
    //    give back value from 26; young players grow; the projection never sits under today's DARKO through 27
    //  - games: the share he plays next season, from his last three seasons, age, minutes and size (2014-2025: starters
    //    play about three in four games now, not the 85% the old model assumed)
    //  - still playing: the chance he's in the league k seasons out, by DARKO and age
    //  - wins: 2.75 per point of net rating; replacement is -2.0 per 100 (Basketball-Reference's VORP line)
    //  - price: this season's payroll above what 30 rosters of minimum players would cost, over the 825 wins a league of
    //    teams wins above 30 replacement teams (about $5.5M a win in 2026-27), growing with the cap
    // It replaces impact to the 1.5 power (cfg.convex), the 85% health default and hand injury list, the age-only curve and
    // half-counted growth (cfg.growth), the impact/box/Ringer blend (cfg.vblend) and the position discount (cfg.posAdj),
    // which all stay in place for cfg.value "legacy". Your own adjustments (H.adj) still add to his impact.
    const VM = inp.valueModel && inp.valueModel.fit ? inp.valueModel : null;
    const REPL = -2.0, WPP = 2.75;
    H.REPL = REPL;
    const vmDot = (a, b) => a.reduce((s, x, k) => s + x * b[k], 0);
    const normPdf = x => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);
    // expected value of max(0, X) for X ~ N(mu, sig): a player projected near replacement still has an upside
    const posPart = (mu, sig) => sig > 0 ? mu * Mo.phi(mu / sig) + sig * normPdf(mu / sig) : Math.max(0, mu);
    H.vmIn = p => cache("vmi" + p.id, () => {
      if (!VM || p.rook || p.dpm == null) return null;
      const row = (p.nba && VM.players[p.nba]) || (p.adv && p.adv.nba && VM.players[p.adv.nba]) || null;
      const [av1, av2, av3, lb, bpm, big, gr] = row || [null, null, null, null, null, p.pos === "B" ? 0.8 : 0.1, 0];
      // games share: last season plus this one so far, then the two before
      // A season lost whole to one injury, after a healthy one, isn't the habit a partly missed season is: from 2008 to
      // 2026, starters who played under a quarter of the games after a healthy season played 68% the season they came
      // back, more than players who'd missed half (61%). The fit counts the lost season at face value and had them at
      // about 55%, so it counts here as a season of half his games (cfg.lostSeason; Haliburton's Achilles year).
      // (no row for last season at all, with a healthy one before it: he missed all of it)
      const lost = (av1 == null || av1 < 0.25) && av2 != null && av2 >= 0.6;
      const av1e = lost ? Math.max(av1 || 0, cfg.lostSeason ?? 0.5) : av1;
      const G = p.teamG || 0, cur = G ? (p.gpNow || 0) / G : null;
      const a1 = av1e != null ? (cur != null ? (av1e * 82 + cur * G) / (82 + G) : av1e) : cur != null && G >= 10 ? cur : null;
      const mpg = H.mpgAt(p, 0), age = p.age || 27, A = VM.fit.avail;
      const hist = a1 != null;
      const x = [1, hist ? a1 : 0.75, av2 ?? (hist ? a1 : 0.75), av3 ?? av2 ?? (hist ? a1 : 0.75), hist && av2 != null ? 0 : 1, Math.max(0, age - 28), Math.max(0, age - 32), big ?? 0.1, mpg / 36];
      const avail = clamp(vmDot(x, A), 0.3, 0.92);
      const dk = p.dpm, gap = (v, w) => v != null ? w * (v - dk) : 0;
      const r0 = dk + gap(lb, VM.fit.now.lb) + gap(bpm, VM.fit.now.bpm);
      const av2y = a1 != null ? (a1 + (av2 ?? a1)) / 2 : 0.75;
      const fx = [1, dk, Math.max(0, 23 - age), Math.max(0, age - 26), Math.max(0, age - 30), dk * Math.max(0, age - 26), dk * Math.max(0, 23 - age),
        +(gr === 1), +(gr === 2), +(gr === 3), +(gr === 1) * Math.max(0, age - 28), +(gr === 2) * Math.max(0, age - 28), +(gr === 3) * Math.max(0, age - 28),
        Math.max(0, 0.7 - av2y) * Math.max(0, age - 26), lb != null ? lb - dk : 0, 0, bpm != null ? bpm - dk : 0];
      const r = [r0], s = [1];
      for (let k = 1; k <= 4; k++) {
        let v = vmDot(fx, VM.fit.kfit[k]);
        if (age + k <= VM.fit.youth) v = Math.max(v, r0);         // young: never below where he is today
        r.push(v);
        s.push(clamp(vmDot([1, clamp(dk, -3, 6), Math.max(0, age - 28), Math.max(0, age - 32), Math.max(0, age - 35), Math.max(0, 25 - age)], VM.fit.surv[k]), 0.05, 1));
      }
      // past four seasons: keep the last season's trend going
      r.push(r[4] + (r[4] - r[3])); s.push(clamp(s[4] * s[4] / Math.max(0.05, s[3]), 0.05, 1));
      return { r, s, avail, a1, gr, big, lb, bpm };
    });
    // the league's price of a win this season, and the wins a season of his adds
    const perWin = () => cache("perWin", () => {
      let pay = 0;
      for (const p of Object.values(W.P)) if (!p.two) pay += CBA.salaryIn(p, 0, dec) || 0;
      const replWins = 41 + WPP * 5 * REPL, marg = 1230 - 30 * replWins;              // wins above 30 replacement teams
      return Math.max(1e6, (cfg.winPrice ?? 1) * (pay - 30 * 15 * CBA.minSal(2, 0)) / marg);
    });
    H.perWin = perWin;
    const AWAY_BACK = 0.3;
    // The Ringer's Top 100 in the dollar values (Dec. 2026): its panel catches what impact stats miss on small samples,
    // new roles and young players, and it's closer to how front offices price players. A player's rating moves part of
    // the way (cfg.ringerW) toward the rating of whoever sits at his Ringer rank on our own list, capped (cfg.ringerCap)
    // so reputation can't carry a fading veteran, and the pull fades a quarter a season out. Off the list: someone we
    // rank above No. 115 is pulled down toward it, unless he's barely played (the list leaves off the injured).
    // Before, the Ringer only moved the value rank on the Players page, never a dollar value.
    H.ringShift = p => cache("rgs" + p.id + cfg.ringerW + cfg.ringerCap, () => {
      const w = cfg.ringerW ?? 0.2; if (!w || !H.ringer || p.rook || cfg.asof) return 0;   // (an earlier season's world: today's list doesn't apply)
      const v = H.vmIn(p); if (!v) return 0;
      const list = cache("rgsList", () => Object.values(W.P).filter(q => !q.rook && q.adv && q.adv.mp >= 400 && H.vmIn(q)).map(q => H.vmIn(q).r[0]).sort((a, b) => b - a));
      if (!list.length) return 0;
      const at = k => list[clamp(Math.round(k), 0, list.length - 1)], r0 = v.r[0];
      let gap = 0;
      if (p.ringer) gap = at(p.ringer - 1) - r0;
      else if (p.adv && p.adv.mp >= 400 && !(cfg.ringerOut && p.line && p.line.gp < 10 && H.ringerInSeason)) gap = Math.min(0, at(114) - r0);
      const c = cfg.ringerCap ?? 0.6;
      return clamp(w * gap, -c, c);
    });
    H.warAt = (p, i, noRing) => {     // (noRing: the stats' read alone, for the Rankings page's comparison with the Ringer)
      const v = H.vmIn(p), adj = ((H.adj && H.adj[p.id]) || 0) + (v && !noRing ? H.ringShift(p) * Math.max(0, 1 - 0.25 * i) : 0);
      let r, s = 1, av;
      if (v) {
        const k = Math.min(i, 5);
        r = v.r[k] + adj; s = v.s[k];
        const age1 = (p.age || 27) + 1, agek = (p.age || 27) + Math.max(1, i);
        av = clamp(v.avail - 0.016 * (Math.max(0, agek - 28) - Math.max(0, age1 - 28)) + 0.02 * (Math.max(0, agek - 32) - Math.max(0, age1 - 32)), 0.3, 0.92);
      } else {
        // no DARKO (this year's draft picks, a few two-way players): the rating path the rest of the hub uses
        r = H.rating(p, i) + adj; av = Math.min(0.85, p.h ?? 0.75);
      }
      // stepping away from the game (or retiring): this season's gone, and a return after it is far from sure
      if (i >= 1 && p.injury && p.injury.away) s *= AWAY_BACK;
      const sig = VM ? VM.fit.sigma[Math.min(i, 4)] : 0;
      const war = WPP * posPart(r - REPL, sig) * H.mpgAt(p, i) * 82 * av / 3936;
      return { r, s, av, games: 82 * av, war };
    };
    // Regular season and playoffs: a season's value is mostly its wins, but a share is what a player brings in the
    // playoffs (PLAYOFF_SHARE), and there the games he sat in the regular season don't matter, only whether he's there.
    // Older players miss more games, and part of that is planned rest, not injury: none at 30, rising to half of what
    // they miss by 35. So a 38-year-old who plays 52 games counts as there for about 70% of the playoffs, not 63%.
    // Wins shown are still regular-season wins; this is in value only.
    const PLAYOFF_SHARE = 0.3;
    H.playoffAvail = (p, i, av) => { const a = (p.age || 27) + i, rest = clamp((a - 30) / 10, 0, 0.5); return Math.min(0.95, av + rest * (1 - av)); };
    // Playoff minutes: rotations shrink in the playoffs, and the best players play more. A player's playoff minutes rise
    // toward 37 a game by how good he is (all the way from +3 per 100 up; Curry's 29 regular-season minutes become about
    // 37), and a below-average player's shrink a little (up to 15% at -2). So the playoff share of a season leans on
    // the stars who'd carry it, not on regular-season volume.
    H.playoffMpg = (p, i, r) => { const m = H.mpgAt(p, i); if (!(m > 0)) return 0; return r >= 0 ? m + clamp(r / 3, 0, 1) * Math.max(0, 37 - m) : m * (1 - 0.15 * clamp(-r / 2, 0, 1)); };
    // a season's value multiplier for the playoffs: share phi of it at playoff availability and playoff minutes
    H.playoffK = (p, i, w, phi) => { if (!(w.av > 0)) return 1; const m = H.mpgAt(p, i), pm = m > 0 ? H.playoffMpg(p, i, w.r) / m : 1; return ((1 - phi) * w.av + phi * H.playoffAvail(p, i, w.av) * pm) / w.av; };
    // a season's value, piece by piece, for the player card: wins at the price of a win, the playoff share's extra, and
    // a replacement's pay (production starts there), all for a full season
    H.valueSteps = (p, i) => {
      const w = H.warAt(p, i); if (!w) return null;
      const pw = perWin() * CBA.cap(i) / CBA.cap(0), k = H.playoffK(p, i, w, PLAYOFF_SHARE), base = CBA.minSal((p.yos ?? 3) + i, i);
      return { r: w.r, mpg: H.mpgAt(p, i), pmpg: H.playoffMpg(p, i, w.r), games: w.games, av: w.av, pav: H.playoffAvail(p, i, w.av), wins: w.war, perWin: pw,
        reg: w.war * pw, playoff: w.war * pw * (k - 1), base, still: w.s, total: w.s * (base + w.war * pw * k), share: PLAYOFF_SHARE };
    };
    const prodWar = (p, i) => cache("pw" + p.id + "|" + i + adjKey(), () => {
      const w = H.warAt(p, i), k = H.playoffK(p, i, w, PLAYOFF_SHARE);
      return w.s * (CBA.minSal((p.yos ?? 3) + i, i) + w.war * k * perWin() * CBA.cap(i) / CBA.cap(0));
    });
    const warOn = () => VM && cfg.value !== "legacy";
    const prodAt = (p, i) => warOn() ? prodWar(p, i) : prodLegacy(p, i);
    H.prodAt = prodAt; H.marketAt = marketAt; H.warOn = warOn;
    // The market view as a value (not a salary): contracts stop at the max, so for a player the market would pay the
    // max, what he'd fetch above it is invisible in contracts. There the market can't price him, and his production
    // stands in. Without this, every max player's market surplus sat near zero and averaging it in halved stars'
    // trade value (SGA's market view had him worth $35M over four years against $303M by production).
    // A player's own contract is evidence of what teams pay. The fit above prices points and minutes, and for players
    // paid $28M or more it comes in at 75% of their salary at the median: it had Jaren Jackson Jr. at $23M the season
    // after a team gave him $49M and another gave three firsts for him. So a share (cfg.paid) of the gap between
    // his salary and the fit is added back, for new deals only (four or more seasons left, which means signed in
    // the last two summers or so; the contract data has no signing dates) and for players still in their
    // prime (in full through 28, nothing from 31), fading 20% a season. Upward only: a salary under the
    // fit (rookie scale, a minimum, a deal signed before a breakout) says nothing about what he'd get.
    const paidUp = p => cache("paid" + p.id, () => {
      if (!(cfg.paid > 0) || p.rook) return 0;
      const left = H.lastYear(p) + 1, sal = H.salary(p, 0);
      // New deals for players still in their prime only. An old contract says what he was worth when he signed it,
      // and a team paying a player past 30 is paying for what he was: neither should make a bad contract look better.
      const fresh = left >= (cfg.paidFrom ?? 4) ? 1 : 0, prime = clamp(((cfg.paidAge ?? 31) - (p.age || 27)) / 3, 0, 1);
      return cfg.paid * fresh * prime * Math.max(0, sal - marketAt(p, 0)) / CBA.cap(0);
    });
    const marketVal = (p, i) => {
      const yos = (p.yos ?? 3) + i;
      const m = Math.min(CBA.maxSal(yos, i), marketAt(p, i) + paidUp(p) * CBA.cap(i) * Math.pow(cfg.paidFade ?? 0.8, i));
      // (eased in as his price climbs from 75% to 95% of the max, so a player just short of it isn't on another rule)
      // With on-court value on, the market view is what it says: his price on the open market, max included, a forecast of
      // his next contract rather than a second opinion on his worth (trade value uses marketValT below)
      if (warOn()) return m;
      const mx = CBA.maxSal(yos, i), u = clamp((m / mx - 0.75) / 0.2, 0, 1);
      return m + u * Math.max(0, prodAt(p, i) - m);
    };
    H.marketVal = marketVal;
    // The market view as trades use it: his market price, except near the max, where contracts can't show what teams
    // would pay and his on-court value stands in (the same easing as the legacy market view)
    const marketValT = (p, i) => {
      const yos = (p.yos ?? 3) + i, mx = CBA.maxSal(yos, i);
      const m = Math.min(mx, marketAt(p, i) + paidUp(p) * CBA.cap(i) * Math.pow(cfg.paidFade ?? 0.8, i)), u = clamp((m / mx - 0.75) / 0.2, 0, 1);
      return m + u * Math.max(0, prodT(p, i) - m);
    };
    // On-court value as trades see it: stars carry a premium (cfg.starPrem per point of impact past +3). Teams give more for
    // one +6 player than for two +3s (stars are scarce, the max keeps them cheap, and one moves a contender's title odds far
    // more), and the old convex pricing matched what teams paid in picks for stars better than linear wins did. Value and
    // surplus on the cards stay linear; only trade value, the grades and the finder use this.
    function prodT(p, i) {
      const v = prodAt(p, i);
      if (!warOn() || !(cfg.starPrem > 0)) return v;
      const k = starRank()[p.id];
      return k ? v * (1 + cfg.starPrem * (16 - k) / 15) : v;
    }
    // the league's top 15 by this season's rating (players on standard deals)
    const starRank = () => cache("starRank", () => {
      const out = {};
      Object.values(W.P).filter(p => !p.two && H.salary(p, 0) > 0).sort((a, b) => H.rating(b, 0) - H.rating(a, 0)).slice(0, 15).forEach((p, k) => { out[p.id] = k + 1; });
      return out;
    });
    // what a season's salary costs in value: the part over the minimum (the replacement's pay), at the salary weight
    // Production already starts at the replacement's pay (prodWar: the minimum plus wins over replacement at the price of
    // a win), so a full salary against it is the same as salary over the minimum against wins over replacement: the
    // replacement nets out. The cost is the whole salary.
    const overMin = (sal) => sal;
    H.prodT = prodT;
    // A new deal for a player whose contract ends: what the market pays, for as long as the market would go
    H.newDeal = (p, start) => {
      const age = Mo.ageIn(p, start, W), r = Mo.rAhead(p, start);
      const yrs = Math.min(Mo.faYears(age, r), YEARS - start + 2);
      const aav = marketAt(p, start);
      return { start, yrs, aav, sal: k => Math.round(aav * Math.pow(1.05, k - start)) };
    };
    // Default call when his deal is up. His team holds his Bird rights, so it can go over the cap to keep him: a player
    // worth close to his market price (85%) re-signs (33 and under; older players mostly move on or retire). Restricted free agents
    // are matched at a lower bar, since the team controls the offer sheet. Everyone else walks.
    H.defaultKeep = p => {
      const e = H.lastYear(p);
      if (e < 0 || e >= YEARS - 1) return false;
      const pr = prodAt(p, e + 1), mk = marketAt(p, e + 1);
      if (H.faKind(p) === "RFA") return pr >= 0.8 * mk;
      return (p.age + e + 1) <= 33 && mk > CBA.minSal((p.yos ?? 3) + e + 1, e + 1) * 1.5 && pr >= 0.85 * mk;   // teams pay a little over value to keep their own
    };
    H.kept = p => (p.id in H.keep ? H.keep[p.id] : H.defaultKeep(p));
    H.salaryAt = (p, i) => {
      const s = H.salary(p, i);
      if (s > 0) return s;
      const e = H.lastYear(p);
      if (e >= 0 && i > e && H.kept(p)) { const d = H.newDeal(p, e + 1); if (i < d.start + d.yrs) return d.sal(i); }
      return 0;
    };

    // ---------- Team strength ----------
    // Lineups. This season: the real starting five (each team's latest game) and real minutes per game, scaled to
    // 240 among the players available. Later seasons: the best player at each spot (PG, SG, SF, PF, C, by the
    // positions he plays), so two centers don't start together, then the bench by rating.
    const SLOTS = ["PG", "SG", "SF", "PF", "C"];
    const MIN_START = [34, 33, 32, 30, 28], MIN_BENCH = [24, 20, 16, 13, 10];
    const posList = p => (p.ps && p.ps.length ? p.ps : p.pos === "G" ? ["PG", "SG"] : p.pos === "B" ? ["C", "PF"] : ["SF", "PF"]);
    function bySlots(entries) {
      const open = new Set(SLOTS), five = {}, rest = [];
      for (const e of entries.slice().sort((a, b) => b.r - a.r)) {
        const slot = open.size ? posList(e.p).find(x => open.has(x)) : null;
        if (slot) { five[slot] = e; open.delete(slot); } else rest.push(e);
      }
      for (const slot of [...open]) { const e = rest.shift(); if (e) five[slot] = e; }
      return { five, rest };
    }
    // Five players onto PG..C with the least stretch: a player costs nothing at his listed position, a little at his
    // second one, and one step for every position away (so a SG/PG plays the point before a forward does)
    function fitFive(five) {
      const idx = { PG: 0, SG: 1, SF: 2, PF: 3, C: 4 };
      const cost = (e, k) => {
        const ps = posList(e.p);
        return Math.min(...ps.map((x, n) => Math.abs((idx[x] ?? 2) - k) + (n ? 0.25 : 0)));
      };
      let best = null, bestC = Infinity;
      const perm = (left, chosen) => {
        if (!left.length) { const c = chosen.reduce((a, e, k) => a + cost(e, k), 0); if (c < bestC) { bestC = c; best = chosen.slice(); } return; }
        left.forEach((e, n) => perm(left.filter((_, m) => m !== n), chosen.concat([e])));
      };
      perm(five, []);
      const out = {};
      (best || []).forEach((e, k) => { out[SLOTS[k]] = e; });
      return out;
    }
    function buildLineup(entries, i, code) {
      const live = i === 0;
      let starters, bench, mins = {};
      if (live) {
        const latest = stats.lineups && stats.lineups[code];
        const ids = new Set(entries.map(e => e.p.id));
        const real = latest && latest[1].every(id => ids.has(id)) ? latest[1] : null;
        const st = id => (stats.starts && stats.starts[id]) || [0, 0];
        const want = e => { const m = mpgNow(e.p); return m == null ? Mo.roleMin(e.r) * 0.6 : m; };
        const pool = entries.slice().sort((a, b) => want(b) - want(a));
        // The usual starting five: most starts this season (one game's lineup is often a rest night), with last game's
        // starters breaking ties (a starting job that changed hands) and never two true centers when a forward is there
        if (stats.starts && entries.some(e => st(e.p.id)[0] > 0)) {
          const last = new Set(real || []);
          const ranked = pool.slice().sort((a, b) => (st(b.p.id)[0] + (last.has(b.p.id) ? 0.5 : 0)) - (st(a.p.id)[0] + (last.has(a.p.id) ? 0.5 : 0)) || (want(b) - want(a)));
          const isC = e => /^C/.test(e.p.pos || "") && !/F/.test(e.p.pos || "");
          starters = [];
          for (const e of ranked) {
            if (starters.length === 5) break;
            if (isC(e) && starters.some(isC) && ranked.some(x => !starters.includes(x) && x !== e && !isC(x) && st(x.p.id)[0] > 0)) continue;
            starters.push(e);
          }
        } else if (real) starters = real.map(id => entries.find(e => e.p.id === id));
        else starters = SLOTS.map(sl => bySlots(pool).five[sl]).filter(Boolean);
        starters.forEach(e => { e.starts = st(e.p.id); });
        bench = pool.filter(e => !starters.includes(e));
        let tot = 0;
        for (const e of entries) { mins[e.p.id] = want(e); tot += mins[e.p.id]; }
        if (tot > 240) {
          // more minutes than a game has (a trade brought someone in): the worst players give theirs up first, the
          // way a coach would bury the end of the bench, rather than everyone (stars too) losing a slice
          let extra = tot - 240;
          for (const e of entries.slice().sort((a, b) => a.r - b.r)) { if (extra <= 0) break; const cut = Math.min(mins[e.p.id], extra); mins[e.p.id] -= cut; extra -= cut; }
          for (const id in mins) mins[id] = Math.min(38, mins[id]);
        } else {
          const k = tot > 0 ? 240 / tot : 0;
          for (const id in mins) mins[id] = Math.min(38, mins[id] * k);
        }
      } else {
        const { five, rest } = bySlots(entries);
        starters = SLOTS.map(sl => five[sl]).filter(Boolean);
        bench = rest;
        starters.slice().sort((a, b) => b.r - a.r).forEach((e, k) => { mins[e.p.id] = MIN_START[k]; });
        bench.forEach((e, k) => { mins[e.p.id] = MIN_BENCH[k] || 0; });
      }
      // starters placed PG to C by the positions they play
      const fit = starters.length === 5 ? fitFive(starters) : bySlots(starters).five;
      const order = SLOTS.map(sl => fit[sl]).filter(Boolean);
      bench = bench.slice().sort((a, b) => (mins[b.p.id] || 0) - (mins[a.p.id] || 0));
      return { starters: order, slots: SLOTS.filter(sl => fit[sl]), bench, mins, real: live && !!(stats.lineups && stats.lineups[code]) };
    }
    H.buildLineup = buildLineup;
    function strengthOf(entries, i, code) {
      const lu = buildLineup(entries, i, code);
      const list = entries.map(e => ({ id: e.p.id, pos: e.p.pos || "W", o: e.r * 0.6, d: e.r * 0.4 }));
      let raw = Mo.raw(list, lu.mins);
      // a team short of big-man minutes plays a power forward at center: up to half of those forwards' minutes count
      // toward the bigs a lineup needs, so losing a backup center doesn't read as having nobody to play the five
      const b = Mo.posMinutes(list, lu.mins), pf = sum(entries.filter(e => (e.p.pos || "W") === "W" && posList(e.p)[0] === "PF").map(e => lu.mins[e.p.id] || 0));
      const move = Math.min(pf / 2, Math.max(0, 40 - b.B));
      if (move > 0) raw += Mo.posPenalty(b) - Mo.posPenalty({ G: b.G, W: b.W - move, B: b.B + move });
      return { raw, lu };
    }
    // This season's strength with short injuries in: a player out for part of what's left counts as the full team for
    // the share he plays and the team without him for the share he misses (out-for-season players are already gone)
    function strengthNow(entries, code) {
      const full = strengthOf(entries, 0, code);
      let raw = full.raw;
      for (const e of entries) {
        const sh = outShare(e.p);
        if (!(sh > 0) || sh >= 1) continue;
        raw -= sh * (full.raw - strengthOf(entries.filter(x => x !== e), 0, code).raw);
      }
      return { raw, lu: full.lu };
    }
    H.lineup = (code, i) => cache("lu" + code + ":" + i, () => buildLineup(H.rosterAt(code, i).filter(e => i > 0 || !injured[e.p.id]), i, code));
    function netsFrom(raws) {
      const mean = sum(Object.values(raws)) / codes.length, nets = {};
      for (const c of codes) nets[c] = Mo.netOf(raws[c], mean);
      return nets;
    }

    // Season 0: this roster, minus anyone out for the season
    H.roster0 = code => Object.values(W.P).filter(p => p.t === code && !p.two && H.salary(p, 0) > 0);
    H.nets0 = () => cache("nets0", () => {
      const raws = {}, rots = {};
      for (const c of codes) {
        const entries = H.rosterAt(c, 0).filter(e => !injured[e.p.id]);
        const s = strengthNow(entries, c); raws[c] = s.raw; rots[c] = s.lu;
      }
      return { nets: netsFrom(raws), rots };
    });

    // Line maker: a team's net rating at full strength (everyone not out for the season) or with players held out,
    // its rotation rebuilt around who's left, measured against the whole league at full strength
    H.fullMean = () => cache("fullMean", () => { let t = 0; for (const c of codes) t += strengthOf(H.rosterAt(c, 0).filter(e => !injured[e.p.id]), 0, c).raw; return t / codes.length; });
    H.spreadNet = (code, out) => cache("sn" + code + "|" + (out || []).slice().sort().join(","), () => {
      const o = new Set(out || []), s = strengthOf(H.rosterAt(code, 0).filter(e => !injured[e.p.id] && !o.has(e.p.id)), 0, code);
      return { net: Mo.netOf(s.raw, H.fullMean()), lu: s.lu };
    });
    H.seasonOut = p => !!injured[p.id];
    // Line maker pieces shared by the page (nba/app.js) and the nightly line log (tools/nba_lines_log.mjs), so both
    // set the same line. A player's worth to a line is half impact (his rating over a replacement-level fill-in at -2,
    // times his share of 48 minutes) and half production (points, assists and rebounds over a role player's baseline).
    H.LM = { SCALE: 0.8, REPL: -2, HCA: 2, HCA_TEAM: { DEN: 3, UTA: 2.5 }, B2B: 1.2, THREE: 0.5, SD: 12 };
    H.lmNoGames = p => !p.line || !p.line.gp;
    H.lmDefaultOut = p => { const j = H.injuryTag(p); return !!(j && !j.season && (j.code === "O" || j.code === "D")) || H.lmNoGames(p); };
    H.lmValue = (p, r, min) => {
      const imp = Math.max(0, ((r || 0) - H.LM.REPL) * (min || 0) / 48), l = p.line && p.line.gp ? p.line : null;
      const pts = l ? l.pts : p.ppg, reb = l ? l.reb : p.rpg, ast = l ? l.ast : p.apg;
      if (pts == null) return imp;
      return 1.04 * (0.5 * imp + 0.5 * Math.max(0, pts + 1.5 * (ast || 0) + 0.7 * (reb || 0) - 15) * 0.18);
    };
    // a team's rotation at full strength, most valuable first: [{ p, min, v }]
    H.lmRotation = code => cache("lmrot" + code, () => {
      const lu = H.spreadNet(code, []).lu, mins = lu.mins, rs = {};
      H.rosterAt(code, 0).forEach(e => { rs[e.p.id] = e.r || 0; });
      return H.rosterAt(code, 0).map(e => e.p).filter(p => !H.seasonOut(p) && (mins[p.id] || 0) > 0)
        .map(p => ({ p, min: mins[p.id], v: H.lmValue(p, rs[p.id], mins[p.id]) })).sort((a, b) => b.v - a.v || b.min - a.min);
    });
    // full strength: the player model (0.7) blended with ESPN's BPI (0.36), a team-level rating built on results. Fit to
    // 61 closing lines (Nov. 24 to Dec. 6): the blend missed them by 2.3 points on average, the player model alone by 2.6,
    // BPI alone by 2.6. Without BPI loaded, the player model alone.
    H.LM.BPI = null;
    H.lmSetBpi = teams => { H.LM.BPI = teams && Object.keys(teams).length ? teams : null; };
    H.lmFull = code => { const m = H.LM.SCALE * H.spreadNet(code, []).net, b = H.LM.BPI && H.LM.BPI[code]; return b && b.bpi != null ? 0.7 * m + 0.36 * b.bpi : m; };
    // tonight's cost of absences; isOut(p) says who sits (the injury report by default). Two count in full, each one
    // past that 85%, since the fill-ins get better minutes
    // decided(p): true once you've checked or unchecked him; until then a questionable player who's in counts at a 25%
    // chance of sitting (about what the market prices in), shown apart as q
    H.LM.QSIT = 0.25;
    H.lmOutCost = x => x.v * (H.LM.BPI && H.lmNoGames(x.p) ? 0.7 : 1);
    H.lmInjuries = (code, isOut, decided) => {
      const outs = [], qs = [], rot = H.lmRotation(code); let inj = 0, q = 0;
      rot.forEach(x => {
        // a player who hasn't played all season is already missing from BPI's results, so only the player model's
        // share of full strength (0.7) loses him; counting his whole value would take him out twice
        if ((isOut || H.lmDefaultOut)(x.p)) { outs.push(x.p.id); inj -= H.lmOutCost(x); return; }
        const j = H.injuryTag(x.p);
        if (j && j.code === "Q" && !(decided && decided(x.p))) { qs.push({ p: x.p, v: H.LM.QSIT * x.v }); q -= H.LM.QSIT * x.v; }
      });
      if (outs.length > 2) inj *= (2 + 0.85 * (outs.length - 2)) / outs.length;
      return { inj: inj + q, outs, q, qs };
    };

    // ---------- Monte Carlo: the rest of this season, the play-in, the playoffs and the lottery ----------
    function bracket(rng, nets, wins) {
      const out = { seeds: {}, playin: {}, champ: null, conf: {}, order: {} };
      const win = (a, b, home) => rng() < Mo.winPct(nets[a], nets[b], home) ? a : b;
      const series = (hi, lo) => {
        let wh = 0, wl = 0; const homeHi = [1, 1, 0, 0, 1, 0, 1]; let g = 0;
        while (wh < 4 && wl < 4) { if (rng() < Mo.winPct(nets[hi], nets[lo], !!homeHi[g])) wh++; else wl++; g++; }
        return wh > wl ? hi : lo;
      };
      for (const conf of ["E", "W"]) {
        const st = codes.filter(c => W.T[c].conf === conf).map(c => [c, wins[c] + rng() * 0.01]).sort((a, b) => b[1] - a[1]).map(x => x[0]);
        out.order[conf] = st;
        const w78 = win(st[6], st[7], true), l78 = w78 === st[6] ? st[7] : st[6];
        const w910 = win(st[8], st[9], true);
        const w8 = win(l78, w910, true);
        out.seeds[conf] = [...st.slice(0, 6), w78, w8];
        out.playin[conf] = { teams: st.slice(6, 10), l78 };
        const s = out.seeds[conf];
        const ord = (a, b) => s.indexOf(a) < s.indexOf(b) ? [a, b] : [b, a];
        const r1 = [[0, 7], [3, 4], [2, 5], [1, 6]].map(([a, b]) => series(s[a], s[b]));
        const r2 = [series(...ord(r1[0], r1[1])), series(...ord(r1[2], r1[3]))];
        out.conf[conf] = series(...ord(r2[0], r2[1]));
      }
      const e = out.conf.E, w = out.conf.W;
      out.champ = wins[e] >= wins[w] ? series(e, w) : series(w, e);
      return out;
    }
    // Title and playoff odds for a set of team strengths: the rest of the season and the playoffs, N times. A fixed
    // seed, so a trade's before and after run on the same dice and the difference is the trade, not the noise.
    H.titleOdds = (nets, N) => {
      N = N || cfg.titleSims || 1500;
      const rng = Mo.rng(4242), games = W.sched.filter(g => !g.done), sd = 2.0 * Math.sqrt(frac0), out = {};
      for (const c of codes) out[c] = { title: 0, playoffs: 0, conf: 0 };
      for (let k = 0; k < N; k++) {
        const nk = {}; for (const c of codes) nk[c] = nets[c] + Mo.gauss(rng) * sd;
        const wins = {}; for (const c of codes) wins[c] = W.T[c].w;
        for (const g of games) { if (rng() < Mo.winPct(nk[g.h], nk[g.a], true)) wins[g.h]++; else wins[g.a]++; }
        const br = bracket(rng, nk, wins);
        for (const conf of ["E", "W"]) { br.seeds[conf].forEach(c => out[c].playoffs++); out[br.conf[conf]].conf++; }
        out[br.champ].title++;
      }
      for (const c of codes) { out[c].title /= N; out[c].playoffs /= N; out[c].conf /= N; }
      return out;
    };
    // What this season is worth to a team: a deal that adds wins matters by what those wins do to its title and playoff
    // odds, not by the wins themselves. One more win moves San Antonio's title odds about 7 points and Miami's about a
    // quarter of a point; for a team on the playoff line it moves its playoff odds about 7 points. A title counts $200M,
    // a playoff spot $20M, and a regular-season win $1M on top. Set so the average contender and the average team in
    // the middle land where the flat rates they replace did (Dec. 2026: $6M and $2.5M a win), so the change is where
    // the value goes, not how much. Rebuilding teams don't count this season at all.
    const TITLE_V = 200e6, PO_V = 20e6, WIN_V = 1e6;
    H.WINNOW = { TITLE_V, PO_V, WIN_V };
    H.winNow = (c, dw, dT, dP) => H.teamCtx(c).tier === "rebuild" ? 0 : WIN_V * dw + TITLE_V * (dT || 0) + PO_V * (dP || 0);
    H.oddsBase = () => cache("oddsBase", () => H.titleOdds(H.nets0().nets));
    // for quick estimates (the finder's first pass): title and playoff odds gained per win, read off where a team stands
    // now. Fit to the simulations: about 0.16 x title^0.7 a win (the better a team, the more a win buys) and about
    // 0.27 x playoffs x (1 - playoffs) (most on the line)
    H.oddsSlope = c => { const o = H.oddsBase()[c] || { title: 0, playoffs: 0 }; return { t: 0.16 * Math.pow(o.title, 0.7), p: 0.27 * o.playoffs * (1 - o.playoffs) }; };
    // the same, for any number of wins: title and playoff odds move along an S-curve (in log-odds), so they flatten
    // near the top instead of running past it. Fit to the simulations: a win moves a team's title log-odds about 0.36
    // near 30%, up to about 0.6 for long shots, and its playoff log-odds about 0.28.
    H.oddsShift = (c, dw) => {
      const o = H.oddsBase()[c] || { title: 0, playoffs: 0 }, lg = x => Math.log(x / (1 - x)), sg = x => 1 / (1 + Math.exp(-x));
      const T = clamp(o.title, 1e-4, 0.999), P = clamp(o.playoffs, 1e-4, 0.9999), kt = 0.4;
      return { dT: sg(lg(T) + kt * dw) - T, dP: sg(lg(P) + 0.28 * dw) - P };
    };
    // Full draft order for one simulated season: the lottery for the 16 lottery teams, then everyone else by record;
    // the second round worst to best
    const LOTTO_BANS = (inp.lottoBans) || { no1: ["WAS"], noTop5: ["UTA"] };
    H.lottoBans = LOTTO_BANS;
    // The lottery before 2027 (cfg.lottery "2019", for grading earlier seasons' trades in tools/nba_asof.mjs): the 14
    // teams out of the playoffs, worst first, 140, 140, 140, 125, 105, 90, 75, 60, 45, 30, 20, 15, 10 and 5 chances in
    // 1,000; four picks drawn, the rest by record
    const OLD_ODDS = [140, 140, 140, 125, 105, 90, 75, 60, 45, 30, 20, 15, 10, 5];
    const oldDraw = (worstFirst, rng) => {
      const pool = worstFirst.map((c, k) => ({ c, w: OLD_ODDS[k] || 0 })), top = [];
      for (let j = 0; j < 4; j++) { const tot = sum(pool.map(x => x.w)); let x = rng() * tot, k = 0; while (x > pool[k].w && k < pool.length - 1) { x -= pool[k].w; k++; } top.push(pool.splice(k, 1)[0].c); }
      return top.concat(pool.map(x => x.c));
    };
    H.oldLottery = cfg.lottery === "2019";
    function draftOrder(rng, wins, br) {
      const all = codes.slice().sort((a, b) => wins[a] - wins[b] || (rng() - 0.5));
      if (H.oldLottery) { const inP = new Set([...br.seeds.E, ...br.seeds.W]), out = all.filter(c => !inP.has(c)), r1 = oldDraw(out, rng); return { r1: r1.concat(all.filter(c => !r1.includes(c))), r2: all }; }
      const bottom3 = all.slice(0, 3);
      const lot = L.lotteryEntries(br.order, { E: br.playin.E.l78, W: br.playin.W.l78 }, bottom3);
      // 2027: Washington's pick was No. 1 in 2026; Utah's own pick was top five in 2025 and 2026
      const r1 = L.lotteryDraw(lot, bottom3, rng, LOTTO_BANS);
      const rest = all.filter(c => !r1.includes(c));
      return { r1: r1.concat(rest), r2: all };
    }
    H.season0 = () => cache("season0", () => {
      const { nets } = H.nets0();
      const rng = Mo.rng(2027);
      const games = W.sched.filter(g => !g.done);
      const N = cfg.sims, out = {};
      for (const c of codes) out[c] = { code: c, w: W.T[c].w, l: W.T[c].l, wins: 0, top6: 0, playin: 0, playoffs: 0, confW: 0, title: 0, slots: new Array(31).fill(0), slots2: new Array(31).fill(0), top4: 0, no1: 0, seedSum: 0 };
      const sd = 2.0 * Math.sqrt(frac0);
      for (let k = 0; k < N; k++) {
        const nk = {}; for (const c of codes) nk[c] = nets[c] + Mo.gauss(rng) * sd;
        const wins = {}; for (const c of codes) wins[c] = W.T[c].w;
        for (const g of games) { if (rng() < Mo.winPct(nk[g.h], nk[g.a], true)) wins[g.h]++; else wins[g.a]++; }
        const br = bracket(rng, nk, wins);
        for (const c of codes) out[c].wins += wins[c];
        for (const conf of ["E", "W"]) {
          br.order[conf].forEach((c, j) => { out[c].seedSum += j + 1; if (j < 6) out[c].top6++; else if (j < 10) out[c].playin++; });
          br.seeds[conf].forEach(c => out[c].playoffs++);
          out[br.conf[conf]].confW++;
        }
        out[br.champ].title++;
        const d = draftOrder(rng, wins, br);
        d.r1.forEach((c, j) => { out[c].slots[j + 1]++; if (j < 4) out[c].top4++; if (j === 0) out[c].no1++; });
        d.r2.forEach((c, j) => { out[c].slots2[j + 1]++; });
      }
      for (const c of codes) {
        const o = out[c];
        o.projW = o.wins / N; o.projL = 82 - o.projW; o.net = nets[c];
        for (const k of ["top6", "playin", "playoffs", "confW", "title", "top4", "no1"]) o[k] /= N;
        o.seed = o.seedSum / N;
        o.slots = o.slots.map(x => x / N); o.slots2 = o.slots2.map(x => x / N);
        o.avgPick = sum(o.slots.map((p, s) => p * s));
      }
      return out;
    });

    // ---------- Later seasons: who's on the roster, rookies, free agent fills, projected wins ----------
    // Rookies: ratings from the draft slot (Banner 19's curve, calibrated on recent classes), growing toward a ceiling
    function rookRating(p, i) {
      const k = i - p.arrive;
      let r = p.r0, a = p.age;
      for (let j = 0; j < k; j++) { if (a <= 25 && p.pot > r) r += (p.pot - r) * (a <= 21 ? 0.3 : a <= 23 ? 0.25 : 0.2); else r += Mo.ageStep(a + 1); a++; }
      return r;
    }
    const prospects = (board.players || []).slice().sort((a, b) => a.rank - b.rank);
    H.prospects = prospects;
    // the 2028 class, from the Big Board's early 2028 rankings (draft/nba2028.json), when it's there
    const prospects28 = ((inp.board2028 || {}).players || []).slice().sort((a, b) => a.rank - b.rank);
    H.prospectsBy = { 2027: prospects, 2028: prospects28 };
    // Where each team's pick lands in a draft: 2027 from the simulations, later drafts from the season before
    H.draftSlots = year => cache("slots" + year, () => {
      const i = year - 2027;                                  // the season that decides this draft
      let avg;
      if (i === 0) { const s0 = H.season0(); avg = Object.fromEntries(codes.map(c => [c, s0[c].avgPick])); }
      else {
        // by finish, then the lottery's expected slot for that finish (under 3-2-1 the worst record isn't the likeliest No. 1)
        const s = H.seasonProj(i), T = H.lottoTable(), fin = codes.slice().sort((a, b) => s.teams[a].projW - s.teams[b].projW);
        avg = Object.fromEntries(fin.map((c, k) => [c, sum(T[k + 1].map((p, sl) => p * sl)) + k * 1e-3]));
      }
      const order = codes.slice().sort((a, b) => avg[a] - avg[b]);   // pick 1 first (low avg pick, or fewest wins)
      return Object.fromEntries(order.map((c, j) => [c, j + 1]));
    });
    H.rookies = i => cache("rook" + i, () => {
      if (i < 1) return [];
      const year = 2026 + i, slots = H.draftSlots(year), out = [];
      // a protected pick that turns into a swap (the Clippers' 2028 first): where the picks project, the team owed it
      // trades its own first for the best pick it can swap into
      const swapped = {};
      for (const pk of W.picks) {
        if (pk.y !== year || pk.r !== 1 || !pk.prot || !pk.fb || pk.fb.kind !== "swap" || !W.T[pk.owner]) continue;
        const s = slots[pk.from]; if (!(s >= pk.prot.lo && s <= pk.prot.hi)) continue;
        const own = pk.fb.own ? fix(pk.fb.own) : pk.owner; let best = pk.from;
        for (const g of pk.fb.get || []) { const c = fix(g.from); if (slots[c] >= (g.lo || 1) && slots[c] <= (g.hi || 30) && slots[c] < slots[best]) best = c; }
        if (slots[best] < slots[own]) { swapped[best] = pk.owner; swapped[own] = pk.prot.back; }
      }
      for (const c of codes) {
        const slot = slots[c];
        const pk = W.picks.find(x => x.y === year && x.r === 1 && x.from === c);
        let owner = pk ? (pk.prot && slot >= pk.prot.lo && slot <= pk.prot.hi ? pk.prot.back : pk.owner) : c;
        const g = pk && H.groupOf(pk);
        if (g) owner = assignGroup(g, Object.fromEntries(g.picks.map(id => [id, slots[id.split("-")[2]]])))[pk.id];
        if (swapped[c]) owner = swapped[c];
        if (!owner || owner === "OUT" || !W.T[owner]) continue;
        const x = (H.prospectsBy[year] || [])[slot - 1] || null;
        const deal = CBA.rookieDeal(slot, i);
        const pos = x ? (/C|PF/.test(x.pos) ? (x.pos === "C" ? "B" : "W") : /G/.test(x.pos) ? "G" : "W") : ["G", "W", "B"][slot % 3];
        out.push({ id: "rook-" + year + "-" + slot, n: x ? x.n : year + " No. " + slot + " pick" + (owner !== c ? " (" + c + ")" : ""), rook: true, t: owner, from: c, slot, year, arrive: i,
          age: x && x.age ? Math.round(x.age) : 20, r0: L.rookieNow(slot), pot: L.rookiePot(slot), pos, prospect: x ? x.id : null, board: x ? (year === 2027 ? "nba" : "nba" + year) : null, school: x ? x.school : "",
          c: { sal: deal.sal, opt: {} }, h: 0.88, yos: 0, o: L.rookieNow(slot) * 0.6, d: L.rookieNow(slot) * 0.4 });
      }
      return out;
    });
    H.rosterAt = (code, i) => cache("ros" + code + ":" + i, () => {
      if (i === 0) return H.roster0(code).map(p => ({ p, sal: H.salary(p, 0), r: H.rating(p, 0), how: "contract" }));
      const out = [];
      for (const p of Object.values(W.P)) {
        if (p.t !== code || p.two) continue;
        const s = H.salaryAt(p, i);
        if (s > 0) out.push({ p, sal: s, r: H.rating(p, i), how: H.salary(p, i) > 0 ? "contract" : "re-signed" });
      }
      for (let j = 1; j <= i; j++) for (const rk of H.rookies(j)) if (rk.t === code) {
        const s = rk.c.sal[i] || 0;
        if (s > 0) out.push({ p: rk, sal: s, r: rookRating(rk, i), how: "rookie" });
      }
      // What a team can actually carry (Dec. 2026; before, every useful player re-signed at his market price and every
      // pick was kept, which projected Oklahoma City at $327M for 2029-30 and Charlotte with 17 players):
      // - over the second apron, it lets players it would re-sign walk, least useful first, but keeps its best three
      // - fifteen standard contracts: the least useful rookies and re-signings go first
      const out2 = out;
      const top3 = new Set(out2.slice().sort((a, b) => b.r - a.r).slice(0, 3).map(x => x.p.id));
      const pay0 = () => sum(out2.map(x => x.sal)) + H.dead(code, i);
      while (pay0() > CBA.a2(i)) {
        const k = out2.reduce((b, x, n) => (x.how === "re-signed" && !top3.has(x.p.id) && (b < 0 || x.r < out2[b].r) ? n : b), -1);
        if (k < 0) break;
        out2.splice(k, 1);
      }
      while (out2.length > 15) {
        const k = out2.reduce((b, x, n) => (x.how !== "contract" && (b < 0 || x.r < out2[b].r) ? n : b), -1);
        if (k < 0) break;
        out2.splice(k, 1);
      }
      // Open spots: a team signs what its cap position allows (cap room, then the mid-level, then minimums)
      const payroll = sum(out.map(x => x.sal)) + H.dead(code, i);
      let room = CBA.cap(i) - payroll, mle = false, spent = 0;
      for (let n = out.length; n < 13; n++) {
        let r = -2.5, sal = CBA.minSal(3, i), kind = "Replacement player";
        if (cfg.fill) {
          if (room > 0.22 * CBA.cap(i)) { r = 1.4; sal = Math.round(0.22 * CBA.cap(i)); kind = "Free agent (cap room)"; room -= sal; }
          else if (room > 0.09 * CBA.cap(i)) { r = 0.2; sal = Math.round(0.09 * CBA.cap(i)); kind = "Free agent (cap room)"; room -= sal; }
          else if (!mle && payroll + spent < CBA.a1(i)) { r = -0.6; sal = CBA.line(payroll > CBA.cap(i) ? "ntmle" : "rmle", i); kind = "Free agent (mid-level)"; mle = true; }
          else { r = -1.6; kind = "Free agent (minimum)"; }
        }
        spent += sal;
        out.push({ p: { id: "fill-" + code + "-" + i + "-" + n, n: kind, fill: true, t: code, pos: ["G", "W", "B"][n % 3], age: 28 }, sal, r, how: "fill" });
      }
      return out;
    });
    H.dead = (code, i) => sum(W.T[code].dead.map(d => d.sal[i] || 0));
    H.payroll = (code, i) => sum(H.rosterAt(code, i).map(x => x.sal)) + H.dead(code, i);
    H.seasonProj = i => cache("proj" + i, () => {
      if (i === 0) {
        const s0 = H.season0();
        return { i, teams: s0, nets: H.nets0().nets };
      }
      const raws = {}, rots = {};
      for (const c of codes) {
        const s = strengthOf(H.rosterAt(c, i), i, c); raws[c] = s.raw; rots[c] = s.lu;
      }
      const nets = netsFrom(raws);
      const rng = Mo.rng(2027 + i * 101), N = cfg.futureSims, sd = 1.6 + 0.6 * i;
      const out = {};
      for (const c of codes) {
        const opp = codes.filter(x => x !== c).map(x => nets[x]);
        out[c] = { code: c, projW: Mo.expWins(nets[c], opp), net: nets[c], playoffs: 0, playin: 0, confW: 0, title: 0, top6: 0, rot: rots[c] };
      }
      for (let k = 0; k < N; k++) {
        const nk = {}, wins = {};
        for (const c of codes) { nk[c] = nets[c] + Mo.gauss(rng) * sd; }
        for (const c of codes) wins[c] = clamp(out[c].projW + (nk[c] - nets[c]) * 2.6 + Mo.gauss(rng) * 3, 5, 77);
        const br = bracket(rng, nk, wins);
        for (const conf of ["E", "W"]) {
          br.order[conf].forEach((c, j) => { if (j < 6) out[c].top6++; else if (j < 10) out[c].playin++; });
          br.seeds[conf].forEach(c => out[c].playoffs++);
          out[br.conf[conf]].confW++;
        }
        out[br.champ].title++;
      }
      for (const c of codes) { for (const k of ["top6", "playin", "playoffs", "confW", "title"]) out[c][k] /= N; out[c].projL = 82 - out[c].projW; }
      return { i, teams: out, nets };
    });
    H.standings = i => {
      const s = H.seasonProj(i);
      return codes.map(c => Object.assign({}, s.teams[c], teamInfo[c])).sort((a, b) => b.projW - a.projW);
    };

    // ---------- Surplus: what a contract is worth against what it pays ----------
    const discAt = j => Math.pow(1 + cfg.disc, -j);
    // What a season's surplus trades for. A role player's goes at a discount (cfg.roleW): a team can sign that kind
    // of production any summer with an exception, so nobody pays full price for it in picks. Good bench players on
    // small deals go for a first or two (Dosunmu, Ellis, Coby White), not the four or five their surplus adds up to,
    // and at full price the role players Miami sent for Giannis outweighed him by $57M. Who counts: the two views of
    // his value averaged, as a share of the cap, this season or next (whichever is higher, so a player on the rise
    // isn't held to his old role). 11% of the cap or less is a role player; a fifth or more is what exceptions can't
    // buy and counts in full; eased between. Only surplus is marked down: a bad contract costs what it costs.
    const roleTier = p => cache("tier" + p.id, () => Math.max((prodAt(p, 0) + marketVal(p, 0)) / CBA.cap(0), (prodAt(p, 1) + marketVal(p, 1)) / CBA.cap(1)) / 2);
    const roleG = p => { const w = cfg.roleW ?? 0.4, lo = cfg.roleLo ?? 0.11, hi = cfg.roleHi ?? 0.20; return w + (1 - w) * clamp((roleTier(p) - lo) / (hi - lo), 0, 1); };
    const traded = (surplus, p) => surplus > 0 ? surplus * roleG(p) : surplus;
    H.roleG = roleG; H.roleTier = roleTier;
    // a first at any slot carries a guaranteed rookie deal and four years of control: even a late one goes for three or
    // four seconds when teams trade up, so the market curve floors firsts at $8M against a flat $2.5M for a second
    const MARKET_PICK = (slot, round) => round === 1 ? 110e6 * Math.exp(-(Math.max(1, slot) - 1) / 5.5) + 8e6 : 2.5e6;
    const pickCurve = s => curve[clamp(Math.round(s), 1, 60) - 1] || 0;
    const tsw = () => cfg.tradeSalW ?? cfg.salW ?? 1;
    // standard normal CDF (Abramowitz-Stegun 7.1.26, good to about 1e-7)
    const normCdf = z => { const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2), x = Math.abs(z) / Math.SQRT2;
      const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
      return z >= 0 ? (1 + y) / 2 : (1 - y) / 2; };
    H.surplus = (p, mode) => {
      mode = mode || cfg.mode;
      return cache("sur" + p.id + mode + cfg.disc + cfg.growth + cfg.salW + "/" + cfg.tradeSalW, () => {
        const sw0 = mode === "tprod" || mode === "tmarket" ? tsw() : (cfg.salW ?? 1);   // trade views count salary at the trade weight
        const rows = [];
        // Team options (and non-guaranteed seasons) are the team's call, made a year or more from now when it knows
        // more: it keeps him if he's worth the money and lets him go if he isn't. So an option season counts as the
        // upside only (what he returns over his salary in the good cases, nothing in the bad ones), not as the single
        // guess of today's projection. Until Dec. 2026 an option the projection said the team would decline counted as
        // nothing, and one it would pick up counted at the projection, which priced a young player's cheap option years
        // (Nique Clifford's at $3.4M and $6M) at zero however much room he had to grow.
        const keepTO = (q, j, kind) => kind === "TO" || kind === "NG" ? "in" : dec(q, j, kind);
        const optAt = j => { for (let k = 1; k <= j; k++) { const o = p.c.opt && p.c.opt[k]; if ((o === "TO" || o === "NG") && !(p.c.dec && p.c.dec[k])) return k; } return 0; };
        const e = CBA.lastYear(p, keepTO, 0);
        for (let j = 0; j <= Math.max(e, -1) && j < 6; j++) {
          const sal = CBA.salaryIn(p, j, keepTO);
          if (!sal) continue;
          const part = j === 0 ? frac0 : 1;
          const here = j === 0 ? 1 - H.outShare(p) : 1;                                                      // games he'll miss hurt now
          const wa = warOn() && H.vmIn(p) ? H.warAt(p, j) : null;   // on-court value: his projected impact, games and wins
          // the odds he's still playing that season (the production view already counts them): a player who retires
          // walks away from what's left on his deal, so the salary counts at the same odds. Until Dec. 2026 the salary
          // was charged in full, which cost every veteran on a long deal (Curry's seasons at 39 and 40: $37M).
          const still = wa ? wa.s : 1;
          const v = (mode === "market" ? marketVal(p, j) * still : mode === "tmarket" ? marketValT(p, j) * still : mode === "tprod" ? prodT(p, j) : prodAt(p, j)) * here;
          const opt = p.c.opt && p.c.opt[j] ? p.c.opt[j] : "";
          // a salary dollar counts at the salary weight this season and next, then 10 points more each season after:
          // money further out eats flexibility a team would otherwise have (cap room, the aprons, extensions)
          const cost = overMin(sal, j) * still * Math.min(1, sw0 + 0.1 * Math.max(0, j - 1));
          // an option season: the expected surplus over the range of where he could be by then (a normal spread around
          // the projection, wider each season out and for younger players, at least 2% of the cap a season), counting
          // only the outcomes where the team keeps him
          const k0 = optAt(j);
          let sur;
          if (k0) {
            const mu = v - cost, yrs = j, young = clamp((31 - (p.age || 27)) / 6, 0.4, 1);
            const sd = Math.max(0.45 * Math.abs(v), 0.02 * CBA.cap(j)) * Math.sqrt(yrs) * young;
            const z = mu / sd, phi = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);
            sur = traded(mu * normCdf(z) + sd * phi, p);
          } else sur = traded(v - cost, p);
          rows.push({ j, season: CBA.seasonName(j), r: wa ? wa.r : H.rating(p, j), games: wa ? wa.games : null, wins: wa ? wa.war : null, still: wa ? wa.s : null, value: v * part, sal: sal * part, over: overMin(sal, j) * still * part, cost: cost * part, surplus: sur * part, pv: sur * part * discAt(j), opt, ov: !!k0, part });
        }
        let pv = sum(rows.map(r => r.pv));
        // Restricted free agency after a first-round rookie deal: his team can match any offer, and a rookie-scale
        // extension tops out at 25% of the cap, so a player who outgrows his deal keeps returning surplus after it
        // ends. Count the seasons through his eighth at what he'd be paid (his market price, capped at 25% of the cap),
        // only where he's worth more (a team can let him walk), at 75% for the risk of an offer sheet or a holdout.
        const rk = p.c && p.c.rk;
        let rights = 0;
        if (rk && rk[1] >= 1 && rk[1] <= 30 && e >= 0 && H.faKind(p) === "RFA") {
          for (let j = e + 1; j <= Math.min(5, 7 - (p.yos || 0)); j++) {
            const v = mode === "market" ? marketVal(p, j) : mode === "tmarket" ? marketValT(p, j) : mode === "tprod" ? prodT(p, j) : prodAt(p, j);
            const pay = Math.min(0.25 * CBA.cap(j), Math.max(CBA.minSal((p.yos ?? 3) + j, j), marketAt(p, j)));
            const cost = overMin(pay, j) * Math.min(1, sw0 + 0.1 * Math.max(0, j - 1));
            rights += 0.75 * traded(Math.max(0, v - cost), p) * discAt(j);
          }
          pv += rights;
        }
        // A player still on his rookie deal is mostly his draft slot: the No. 1 pick doesn't lose most of its value the
        // night it's made because a 19-year-old's first box scores are rough. Start from what his slot has produced
        // (or, in the market view, what teams pay for it) over the part of a draftee's first eight seasons still ahead,
        // which also counts the restricted free agency and Bird rights after the rookie deal, and let his own projection
        // take over as he plays: 70% after one full season and 90% after two (his value rating already
        // leans on the box score and the Ringer, and his own value now counts his restricted free agency too).
        let prior = null;
        if (rk && rk[1] >= 1 && (p.yos ?? 9) <= 3) {
          const a = stats.avg && stats.avg[String(2027)] && stats.avg[String(2027)][p.id];
          const xp = (p.yos || 0) + (a ? a[0] * a[1] : 0) / 2000;           // seasons of evidence (about 2,000 minutes a season)
          // his own projection's weight: about a third after a partial rookie season, 70% after one full season and 90%
          // after two (until Dec. 2026 it was xp / (xp + 1), which left a third-year No. 1 pick 30% his draft slot:
          // Zaccharie Risacher at +$12M on a projection of his own that was about even)
          const w = clamp(xp * xp / (xp * xp + 0.45), 0, 0.95);
          const left = clamp((8 - (p.yos || 0) - (1 - frac0)) / 8, 0, 1);
          const slotV = (mode === "market" || mode === "tmarket" ? MARKET_PICK(rk[1], 1) : pickCurve(rk[1])) * left;
          prior = { slot: rk[1], year: rk[0], value: slotV, w, model: pv };
          pv = w * pv + (1 - w) * slotV;
        }
        return { rows, pv, prior, rights, total: sum(rows.map(r => r.surplus)), years: rows.length, salLeft: sum(rows.map(r => r.sal)), costLeft: sum(rows.map(r => r.cost)) };
      });
    };

    // ---------- Draft picks ----------
    // The 3-2-1 lottery by finish: where the team with the k-th worst record picks. 16 teams are drawn: 2 balls each for
    // the three worst, 3 each for the next seven, 2 each for the four 9-10 seeds, 1 each for the two 7-8 play-in losers;
    // the three worst can't fall below 12th. Picks 17-30 go by record.
    H.lottoTable = () => cache("lotto", () => {
      const T = []; for (let k = 0; k <= 30; k++) T.push(new Array(31).fill(0));
      for (let k = 17; k <= 30; k++) T[k][k] = 1;
      if (!L.lotteryDraw) { for (let k = 1; k <= 16; k++) T[k][k] = 1; return T; }
      if (H.oldLottery) { for (let k = 15; k <= 16; k++) T[k][k] = 1; const r = Mo.rng(321), N = 20000, ord = Array.from({ length: 14 }, (_, k) => String(k + 1)); for (let n = 0; n < N; n++) oldDraw(ord, r).forEach((c, j) => { T[+c][j + 1] += 1 / N; }); return T; }
      const lot = []; for (let k = 1; k <= 16; k++) lot.push({ code: String(k), balls: k <= 3 ? 2 : k <= 10 ? 3 : k <= 14 ? 2 : 1 });
      const r = Mo.rng(321), N = 20000;
      for (let n = 0; n < N; n++) L.lotteryDraw(lot, ["1", "2", "3"], r).forEach((c, j) => { T[+c][j + 1] += 1 / N; });
      return T;
    });
    // Where a team's pick could land: the simulations for 2027 (which play out the season, the play-in and the lottery);
    // after that, a spread of where the team could finish around its projected record (wider each year out), run
    // through the lottery table
    H.slotDist = (from, year, round) => cache("sd" + from + year + round, () => {
      if (year === 2027) {
        const s0 = H.season0()[from];
        return (round === 1 ? s0.slots : s0.slots2).map((p, s) => [s, p]).filter(x => x[0] > 0 && x[1] > 0);
      }
      const yrs = year - 2027;
      let center;
      if (yrs <= YEARS - 1) { const sp = H.seasonProj(yrs); const order = codes.slice().sort((a, b) => sp.teams[a].projW - sp.teams[b].projW); center = order.indexOf(from) + 1; }
      else center = 15.5;
      center = 15.5 + (center - 15.5) * Math.pow(0.8, Math.max(0, yrs - 1));
      const sd = 4 + 2.5 * yrs, rank = [];
      let tot = 0;
      for (let k = 1; k <= 30; k++) { const w = Math.exp(-0.5 * Math.pow((k - center) / sd, 2)); rank.push(w); tot += w; }
      if (round === 2) return rank.map((w, k) => [k + 1, w / tot]);            // second round goes by record
      const T = H.lottoTable(), slot = new Array(31).fill(0);
      rank.forEach((w, k) => { for (let sl = 1; sl <= 30; sl++) slot[sl] += (w / tot) * T[k + 1][sl]; });
      return slot.map((p, sl) => [sl, p]).filter(x => x[0] > 0 && x[1] > 0);
    });
    H.pickInfo = pk => {
      const dist = H.slotDist(pk.from, pk.y, pk.r);
      const prot = pk.prot;
      const conveys = prot ? sum(dist.filter(([s]) => s < prot.lo || s > prot.hi).map(x => x[1])) : 1;
      const avg = sum(dist.map(([s, p]) => s * p)) / Math.max(1e-9, sum(dist.map(x => x[1])));
      return { dist, conveys, avg: avg + (pk.r === 2 ? 30 : 0) };
    };
    // Groups (better-of picks) and swaps: play out where the picks land many times and count who ends up with what
    const sampler = dist => { const cum = []; let t = 0; for (const [sl, p] of dist) { t += p; cum.push([sl, t]); } return u => { u *= t; for (const [sl, c] of cum) if (u <= c) return sl; return cum.length ? cum[cum.length - 1][0] : 15; }; };
    // How strong a draft class is, as a multiple of an average class's worth at each pick, in three parts, since
    // classes differ in shape as well as level: "top" for the first n picks (the headliner, or a clear pair), "lot" for
    // the rest of the lottery, "rest" for picks 15 on and the second round. A class can be deep without stars (low top,
    // high rest) or a star and a drop-off: a Wembanyama year would be about { top: 4, lot: 1, rest: 1 }, since his No. 1
    // was worth several average No. 1s and the picks after it (Miller, Henderson) about what those slots usually are. Set by hand from where scouts stand (Dec. 2026) and kept modest, since a class's
    // reputation a year or two out is only part of how it turns out. Later drafts: average.
    // 2027: a consensus down class. ESPN: "one of the weakest high school classes I've seen in a long time ... There
    //   might not be a single All-Star in this group, and after the first few prospects, I'm not sure how many NBA
    //   starters I see"; SI: "significantly weaker than the last two classes". Weak at the top and thin after it.
    // 2028: "looking a bit stronger at the top" (ESPN, Aug. 2026), with Boumtje Boumtje the early No. 1. Two years out,
    //   so only a nudge.
    const CLASS = cfg.classes || { 2027: { n: 1, top: 0.8, lot: 0.85, rest: 0.9 }, 2028: { n: 1, top: 1.1, lot: 1, rest: 1 } };   // cfg.classes: another season's (tools/nba_asof.mjs)
    H.CLASS = CLASS;
    const classMul = (y, sl) => { const c = cfg.classAdj === false ? null : CLASS[y]; if (!c) return 1; return sl <= (c.n || 1) ? c.top : sl <= 14 ? c.lot : c.rest; };
    H.classMul = classMul;
    const slotVal = (slot, round, mode, y) => { const sl = slot + (round === 2 ? 30 : 0); return (mode === "market" ? MARKET_PICK(sl, round) : pickCurve(sl)) * classMul(y, sl); };
    // a first-round pick's worth from its odds at each slot (slots[1..30]), before protections or who holds it
    H.slotWorth = (slots, mode) => { let v = 0; for (let k = 1; k <= 30; k++) v += (slots[k] || 0) * slotVal(k, 1, mode || cfg.mode, 2027); return v; };
    const yearAdj = (yrs, mode) => mode === "market" ? Math.pow(0.93, yrs) : Math.pow(CBA.D().growth, yrs) * discAt(yrs);
    H.groupOf = pk => pk.group ? W.pickGroups.find(g => g.id === pk.group) : null;
    H.groupValues = (g, mode) => cache("gv" + g.id + mode + cfg.disc + cfg.classAdj, () => {
      const picks = g.picks.map(id => W.picks.find(x => x.id === id));
      const samp = picks.map(p => sampler(H.slotDist(p.from, p.y, p.r)));
      const rng = Mo.rng(g.id.length * 7919 + picks[0].y), N = 3000, got = {};
      for (let k = 0; k < N; k++) {
        const slots = {}; picks.forEach((p, j) => { slots[p.id] = samp[j](rng()); });
        const a = assignGroup(g, slots);
        for (const id in a) got[a[id]] = (got[a[id]] || 0) + slotVal(slots[id], picks[0].r, mode, picks[0].y) / N;
      }
      const adj = yearAdj(picks[0].y - 2027, mode);
      for (const k in got) got[k] *= adj;
      return got;
    });
    H.swapValue = (sw, mode) => cache("sw" + sw.id + (mode || cfg.mode) + cfg.disc + cfg.classAdj, () => {
      mode = mode || cfg.mode;
      const a = sampler(H.slotDist(sw.from, sw.y, sw.r)), b = sampler(H.slotDist(sw.holder, sw.y, sw.r));
      const rng = Mo.rng(sw.id.length * 31 + sw.y), N = 3000; let v = 0;
      for (let k = 0; k < N; k++) v += Math.max(0, slotVal(a(rng()), sw.r, mode, sw.y) - slotVal(b(rng()), sw.r, mode, sw.y)) / N;
      return v * yearAdj(sw.y - 2027, mode);
    });
    H.swapsOf = code => W.swaps.filter(s => s.holder === code);
    // A protected pick's fallback: how often it applies and what it's worth in each view (see the notes scan above).
    // - second: the same team's second-rounder that year
    // - roll: the pick tries again in each later year listed (with that year's protection), then ends as a second
    // - swap: the team owed the pick may trade the first it holds that year (its own, after any swap already owed on
    //   it) for this one, or for another listed pick that lands in its range, whichever is best. Worth the step up,
    //   only when there is one; played out many times, since it depends on where three or four picks land together.
    H.fallback = pk => cache("fb" + (pk ? pk.id : "") + cfg.disc + cfg.classAdj, () => {
      const fb = pk && !pk.newProt && pk.prot && pk.fb, out = { kind: fb ? fb.kind : "none", p: 0, prod: 0, market: 0 };
      if (!fb || fb.kind === "none") return out;
      const MODES = ["prod", "market"], dist = H.slotDist(pk.from, pk.y, pk.r), inR = s => s >= pk.prot.lo && s <= pk.prot.hi;
      out.p = sum(dist.filter(([s]) => inR(s)).map(x => x[1]));
      if (fb.kind === "second") {
        for (const m of MODES) out[m] = sum(dist.filter(([s]) => inR(s)).map(([s, p]) => p * slotVal(s, 2, m, pk.y))) * yearAdj(pk.y - 2027, m);
      } else if (fb.kind === "roll") {
        let left = out.p; out.steps = [];
        for (const st of fb.years) {
          const d = H.slotDist(pk.from, st.y, 1), keep = s => st.hi != null && s >= st.lo && s <= st.hi;
          const conv = sum(d.filter(([s]) => !keep(s)).map(x => x[1]));
          for (const m of MODES) out[m] += left * sum(d.filter(([s]) => !keep(s)).map(([s, p]) => p * slotVal(s, 1, m, st.y))) * yearAdj(st.y - 2027, m);
          out.steps.push({ y: st.y, p: left * conv, prot: st.hi != null ? st.hi : 0 });
          left *= 1 - conv;
        }
        const last = fb.years[fb.years.length - 1].y;
        for (const m of MODES) out[m] += left * slotVal(15, 2, m, last) * yearAdj(last - 2027, m);
      } else if (fb.kind === "picks") {
        // other teams' picks in its place (two seconds, say): what they're worth, times the odds the protection holds
        const ps = fb.ids.map(id => W.picks.find(q => q.id === id)).filter(Boolean);
        for (const m of MODES) out[m] = out.p * sum(ps.map(q => H.pickValue0(q, m)));
        out.ids = ps.map(q => q.id);
      } else if (fb.kind === "swap") {
        const own = fb.own ? fix(fb.own) : pk.owner, sThis = sampler(dist), sOwn = sampler(H.slotDist(own, pk.y, pk.r));
        const owed = W.swaps.filter(x => x.from === own && x.y === pk.y && x.r === pk.r).map(x => ({ no1: x.no1, s: sampler(H.slotDist(x.holder, x.y, x.r)) }));
        const gets = (fb.get || []).map(g => ({ lo: g.lo || 1, hi: g.hi || 30, s: sampler(H.slotDist(fix(g.from), pk.y, pk.r)) }));
        const rng = Mo.rng(pk.id.length * 131 + pk.y), N = 6000;
        let n = 0, got = 0, gave = 0;
        for (let k = 0; k < N; k++) {
          const a = sThis(rng()); if (!inR(a)) continue;
          let held = sOwn(rng());
          for (const h of owed) { const b = h.s(rng()); if (b > held && !(h.no1 && held === 1)) held = b; }
          let best = a;
          for (const g of gets) { const b = g.s(rng()); if (b >= g.lo && b <= g.hi && b < best) best = b; }
          if (best >= held) continue;
          n++; got += best; gave += held;
          for (const m of MODES) out[m] += (slotVal(best, pk.r, m, pk.y) - slotVal(held, pk.r, m, pk.y)) / N;
        }
        for (const m of MODES) out[m] *= yearAdj(pk.y - 2027, m);
        out.pSwap = n / N; out.own = own; out.slot = n ? got / n : null; out.gives = n ? gave / n : null;
      }
      return out;
    });
    // The pick's odds in a few words, for every list that shows one
    H.pickTerms = pk => {
      if (!pk || !pk.prot) return "";
      const info = H.pickInfo(pk), f = H.fallback(pk), pc = x => (x > 0 && x < 0.005 ? "<1" : x > 0.995 && x < 1 ? ">99" : Math.round(x * 100)) + "%";
      if (pk.newProt) return "conveys " + pc(info.conveys) + ", else a 2nd";
      if (f.kind === "swap") return pc(info.conveys) + " an extra pick, " + pc(f.pSwap) + " a swap up" + (f.slot ? " to about No. " + Math.round(f.slot) : "");
      if (f.kind === "second") return "conveys " + pc(info.conveys) + ", else a 2nd";
      if (f.kind === "roll") return "conveys " + pc(info.conveys) + " in " + pk.y + ", else rolls to " + f.steps.map(x => x.y).join(", ");
      if (f.kind === "picks") return "conveys " + pc(info.conveys) + ", else " + (f.ids.length === 2 ? "two 2nds" : f.ids.length + " picks");
      return "conveys " + pc(info.conveys);
    };
    // Where a pick could land, not just its average: the middle 80% of its slots (10th to 90th percentile, where it
    // conveys) as overall pick numbers, and what a pick at each end is worth. A No. 1 and a No. 14 are worlds apart, so
    // an average of 7.4 hides most of what matters. Group picks (best-of, least-of) settle by their group's terms: none.
    H.pickRange = pk => cache("prange" + (pk ? pk.id : "") + cfg.mode + cfg.disc + cfg.classAdj, () => {
      if (!pk || pk.group || pk.owner === "OUT" || (pk.fb && pk.fb.kind === "swap")) return null;
      const info = H.pickInfo(pk), keep = s => pk.prot && s >= pk.prot.lo && s <= pk.prot.hi;
      const d = (info.dist || []).filter(([s]) => !keep(s)), tot = sum(d.map(x => x[1]));
      if (!d.length || !(tot > 0)) return null;
      const at = q => { let c = 0; for (const [s, p] of d) { c += p / tot; if (c >= q) return s; } return d[d.length - 1][0]; };
      const off = pk.r === 2 ? 30 : 0, adj = yearAdj(pk.y - 2027, cfg.mode), lo = at(0.1), hi = at(0.9);
      return { lo: lo + off, mid: at(0.5) + off, hi: hi + off, vHi: slotVal(lo, pk.r, cfg.mode, pk.y) * adj, vLo: slotVal(hi, pk.r, cfg.mode, pk.y) * adj, conveys: info.conveys };
    });
    // What happens when a protected pick doesn't convey, in a sentence (for hovers)
    H.pickFallbackText = pk => {
      if (!pk || !pk.prot) return "";
      const nm = c => ((W.T[c] && W.T[c].name) || c).split(" ").pop(), f = H.fallback(pk), pc = x => Math.round(x * 100) + "%";
      const rng = pk.r === 2 ? (pk.prot.lo + 30) + "-" + (pk.prot.hi + 30) : pk.prot.lo + "-" + pk.prot.hi, back = nm(pk.prot.back), own = nm(pk.owner);
      const pkName = id => { const q = W.picks.find(x => x.id === id); return q ? nm(q.from) + "' " + q.y + " " + (q.r === 1 ? "1st" : "2nd") : id; };
      const head = "If it lands " + rng + " (" + pc(1 - H.pickInfo(pk).conveys) + " of the time), ";
      if (pk.newProt || f.kind === "second") return head + "the " + back + " keep it and the " + own + " get " + nm(pk.from) + "' " + pk.y + " 2nd instead.";
      if (f.kind === "roll") return head + "it rolls to " + f.steps.map(x => x.y + (x.prot ? " (top-" + x.prot + " protected)" : "")).join(", then ") + ".";
      if (f.kind === "picks") return head + "the " + back + " keep it and the " + own + " get " + f.ids.map(pkName).join(" and ") + " instead.";
      if (f.kind === "swap") return pk.note || head + "it turns into a swap.";
      return head + "the " + back + " keep it and the " + own + " get nothing for it.";
    };
    H.pickValue = (pk, mode) => {
      mode = mode || cfg.mode;
      if (pk && pk.newProt) return cache("pvp" + pk.id + mode + cfg.disc + cfg.classAdj, () => {
        const info = H.pickInfo(pk), yrs = pk.y - 2027;
        let fb = 0; for (const [sl, p] of info.dist) if (sl <= pk.newProt) fb += p * slotVal(sl, 2, mode, pk.y);
        return H.pickValue0(pk, mode) + fb * yearAdj(yrs, mode);
      });
      const g = H.groupOf(pk);
      if (g) {
        const got = H.groupValues(g, mode), mine = W.picks.filter(x => x.group === g.id && x.owner === pk.owner).length || 1;
        return (got[pk.owner] || 0) / mine;
      }
      const sw = W.swaps.find(x => x.from === pk.from && x.y === pk.y && x.r === pk.r);
      if (sw) return Math.max(0, H.pickValue0(pk, mode) - H.swapValue(sw, mode));
      return H.pickValue0(pk, mode) + (pk.prot ? H.fallback(pk)[mode] || 0 : 0);
    };
    H.pickValue0 = (pk, mode) => {
      mode = mode || cfg.mode;
      return cache("pv" + pk.id + mode + cfg.disc + cfg.classAdj, () => {
        const info = H.pickInfo(pk), yrs = pk.y - 2027;
        let v = 0;
        for (const [s, p] of info.dist) {
          if (pk.prot && s >= pk.prot.lo && s <= pk.prot.hi) continue;      // stays with the original team
          const slot = s + (pk.r === 2 ? 30 : 0);
          v += p * (mode === "market" ? MARKET_PICK(slot, pk.r) : pickCurve(slot)) * classMul(pk.y, slot);
        }
        const grow = Math.pow(CBA.D().growth, yrs);
        return mode === "market" ? v * Math.pow(0.93, yrs) : v * grow * discAt(yrs);
      });
    };
    // Protections added in the trade builder: "2028-1-BOS@10" is Boston's 2028 first, top-10 protected; if it lands in
    // the top 10 it stays and turns into a second-rounder. (The 3-2-1 lottery bars new top-12 to top-15 protections.)
    const virt = {};
    H.PROTECT = [3, 5, 8, 10, 11, 16, 20];
    H.pickById = id => {
      if (!id || id.indexOf("@") < 0) return W.picks.find(x => x.id === id) || null;
      if (virt[id]) return virt[id];
      const [base, n] = id.split("@"), pk = W.picks.find(x => x.id === base);
      if (!pk || pk.r !== 1 || pk.prot || !(+n >= 1)) return pk || null;
      return (virt[id] = Object.assign({}, pk, { id, baseId: base, newProt: +n, prot: { lo: 1, hi: +n, back: pk.owner } }));
    };
    H.pickName = pk => {
      const from = teamInfo[pk.from] ? teamInfo[pk.from].short : pk.from;
      let s = pk.y + " " + (pk.r === 1 ? "1st" : "2nd") + (pk.owner !== pk.from ? " (" + from + ")" : "");
      if (pk.newProt) return s + ", top-" + pk.newProt + " protected (else a 2nd)";
      if (pk.prot && pk.fb && pk.fb.kind === "swap" && pk.prot.lo === 1) return s + ", a swap if top " + pk.prot.hi;
      if (pk.prot) s += pk.r === 2 ? ", protected " + (pk.prot.lo + (pk.prot.hi <= 30 ? 30 : 0)) + "-" + (pk.prot.hi + (pk.prot.hi <= 30 ? 30 : 0)) : pk.prot.lo === 1 ? ", top-" + pk.prot.hi + " protected" : ", protected " + pk.prot.lo + "-" + pk.prot.hi;
      return s;
    };
    H.picksOf = code => W.picks.filter(pk => pk.owner === code).sort((a, b) => a.y - b.y || a.r - b.r);
    H.picksOwed = code => W.picks.filter(pk => pk.from === code && pk.owner !== code).sort((a, b) => a.y - b.y || a.r - b.r);

    // ---------- Boards ----------
    H.players = () => Object.values(W.P).filter(p => !p.two && H.salary(p, 0) > 0);
    // What a median first-round pick (the next three drafts) is worth: the yardstick for trade value
    H.medianFirst = () => cache("mf" + cfg.disc + cfg.growth + cfg.salW + cfg.mode, () => {
      const v = W.picks.filter(pk => pk.r === 1 && pk.owner !== "OUT" && pk.y >= 2027 && pk.y <= 2029).map(pk => H.pickValue(pk)).sort((a, b) => a - b);
      return v.length ? v[v.length >> 1] : 0;
    });
    // Trade value: the production and market views averaged, the same as the trade finder and grades use. Production is
    // what he should produce (impact, box score, the Ringer); market is what teams pay for his minutes and scoring
    // (fit to 317 veteran contracts). Teams trade on both, and on last season's deals the average fits real trades best.
    // Plus his Bird rights, valued for a typical trading partner (over the cap), the same piece the trade grades and the
    // finder add for the team getting him, so the list and the trade card agree. A rookie's draft-slot value already
    // counts his second deal, so his rights aren't added on top.
    // With on-court value on (cfg.value "war"), trade value uses it alone (cfg.tradeMix "court", the default since Dec
    // 2026). Averaging in the market view ("blend") lined up better with what teams paid in 2026 (Utah's three firsts for
    // Jaren Jackson Jr., no picks back for Trae Young), but that's teams paying for scoring and reputation, and some of them
    // will regret it: the hub prices a player on the wins he adds. An overpaid scorer reads as the cost he is.
    H.tradeParts = p => cache("tvp" + p.id + cfg.value + cfg.tradeMix + cfg.starPrem + cfg.disc + cfg.growth + cfg.salW + "/" + cfg.tradeSalW + cfg.vblend + cfg.posAdj + adjKey(), () => {
      const sp0 = H.surplus(p, warOn() ? "tprod" : "prod"), sm = warOn() ? (cfg.tradeMix === "court" ? sp0 : H.surplus(p, "tmarket")) : H.surplus(p, "market"), sp = warOn() && cfg.tradeMix === "market" ? sm : sp0;   // ("market": the market view alone, the trade grades' Market model)
      const contract = (sum(sp.rows.map(r => r.pv)) + sum(sm.rows.map(r => r.pv))) / 2, rfa = ((sp.rights || 0) + (sm.rights || 0)) / 2;
      const slot = sp.prior && sm.prior ? { w: (sp.prior.w + sm.prior.w) / 2, value: (sp.prior.value + sm.prior.value) / 2, pick: sp.prior.slot } : null;
      const bird = slot ? 0 : H.birdValue(p, null, true);
      const own = (sp.pv + sm.pv) / 2 + bird;
      // the five value models (nba/data/value_models.json, tools/nba_value_models.cjs): trade value is their median.
      // "now" in that file is this value at the page's default settings, so the gap between the two moves over on top
      // of whatever the settings make of this one (at the defaults it's the median exactly)
      const vm = H.models(p), shift = vm ? (vm.med - vm.now) * 1e6 : 0;
      return { contract, rfa, slot, bird, own, models: shift, total: own + shift };
    });
    H.tradeValue = p => H.tradeParts(p).total;
    // a player's five models ($M): { now, track, marginal, market, noh, med, odd } (odd: the ones far enough from the
    // median, $20M or half of it, that they'd make a different call on him); null for a player the file doesn't have
    const VMS = inp.valueModels && inp.valueModels.p ? inp.valueModels : null;
    H.valueModels = VMS;
    H.models = p => {
      const v = VMS && VMS.p[p.id]; if (!v || v[0] == null) return null;
      const names = VMS.models || ["now", "track", "marginal", "market", "noh"], o = { med: v[5] };
      names.forEach((k, i) => { o[k] = v[i]; });
      o.odd = names.filter(k => o[k] != null && Math.abs(o[k] - o.med) >= Math.max(20, 0.5 * Math.abs(o.med)));
      return o;
    };
    H.valueBoard = mode => cache("vb" + (mode || cfg.mode) + cfg.disc + cfg.growth + cfg.salW, () =>
      H.players().map(p => ({ p, s: H.surplus(p, mode), tv: H.tradeValue(p) })).sort((a, b) => b.tv - a.tv));
    // This summer's class: everyone whose deal ends after this season (options as the model expects them to go)
    // A summer's free agent class: everyone whose deal ends the season before (options as the model expects them).
    // i is the season they'd sign for: 1 = summer 2027.
    H.faClass = (i = 1) => cache("fa" + i + cfg.disc, () => {
      const out = [];
      for (const p of H.players()) {
        if (H.lastYear(p) !== i - 1) continue;
        const opt = p.c.opt && p.c.opt[i];
        const age = Mo.ageIn(p, i, W), r = Mo.rAhead(p, i), yrs = Mo.faYears(age, r);
        let prod = 0, mkt = 0;
        for (let k = 0; k < yrs; k++) { prod += prodAt(p, i + k); mkt += marketAt(p, i + k); }
        out.push({ p, kind: H.faKind(p), opt, age, r, yrs, fair: prod / yrs, market: mkt / yrs, team: p.t, keep: H.kept(p) });
      }
      return out.sort((a, b) => b.r - a.r);
    });
    // Players expected to opt in whose option season is i, but with a real chance (20-50%) of opting out instead.
    // They aren't in the free agent class (the model calls them in), so the page lists them on their own.
    H.maybeOut = (i = 1) => cache("mo" + i + cfg.disc, () => {
      const out = [];
      for (const p of H.players()) {
        const kind = p.c.opt && p.c.opt[i];
        if (kind !== "PO" && kind !== "MO") continue;
        const v = L.optionView(W, p, i);
        if (!v || v.dec || v.set || v.final !== "in" || v.pIn == null) continue;
        const pOut = 1 - v.pIn;
        if (pOut < 0.2) continue;
        out.push({ p, kind, pOut, sal: v.sal, market: v.mkt, team: p.t, age: Mo.ageIn(p, i, W) });
      }
      return out.sort((a, b) => b.pOut - a.pOut);
    });
    // What a team can do right now: cap room, exceptions left, trade exceptions, hard cap, repeater, roster spots
    H.tools = (code, i = 0) => cache("tools" + code + i, () => {
      const t = W.T[code], pay = H.payroll(code, i), status = CBA.status(pay, i);
      const out = [];
      const used = t.used[i] || {}, hard = t.hard[i];
      const head = lvl => CBA.levelAmt(lvl, i) - pay;
      const room = CBA.cap(i) - pay;
      if (room > 0) out.push({ name: "Cap room", amt: room, ok: true, why: "Under the cap" });
      const nt = CBA.line("ntmle", i) - (used.ntmle || 0);
      if (i === 0 && used.room) out.push({ name: "Room mid-level", amt: Math.max(0, CBA.line("rmle", i) - (used.rmle || 0)), ok: CBA.line("rmle", i) - (used.rmle || 0) > 0, why: "Used cap room this summer, so the room exception is its mid-level" });
      else if (i === 0 && used.ntmleOff) out.push({ name: "Taxpayer mid-level", amt: Math.max(0, CBA.line("tmle", i) - (used.tmle || 0)), ok: CBA.line("tmle", i) - (used.tmle || 0) > 0 && head("a2") > 0, why: (used.tmle ? "Used " + (t.mleNote || "") + ". " : "") + "Signing only, hard-caps at the second apron" });
      else if (status === "a2") out.push({ name: "Mid-level", amt: 0, ok: false, why: "Over the second apron: no mid-level" });
      else if (status === "a1") out.push({ name: "Taxpayer mid-level", amt: CBA.line("tmle", i), ok: true, why: "Over the first apron. Signing only, hard-caps at the second apron" });
      else out.push({ name: "Non-taxpayer mid-level", amt: Math.max(0, Math.min(nt, head("a1"))), ok: nt > 0 && head("a1") > 0, why: (used.ntmle ? "Used " + money(used.ntmle) + (t.mleNote ? " (" + t.mleNote + ")" : "") + ". " : "") + "Can sign or absorb a player in a trade; hard-caps at the first apron" });
      const baeLast = (t.used[i - 1] || {}).bae;
      const baeLeft = baeLast ? 0 : Math.max(0, CBA.line("bae", i) - (used.bae || 0));
      if (!used.room && status !== "a1" && status !== "a2") out.push({ name: "Bi-annual exception", amt: baeLeft, ok: baeLeft > 0 && head("a1") > 0, why: baeLast ? "Used last season (every other year)" : (used.bae ? "Used " + money(used.bae) + (used.baeOn ? " (" + used.baeOn + ")" : "") + ". " : "") + "Two years max; hard-caps at the first apron" });
      for (const x of t.tpes) {
        const u = L.tpeUsable(W, t, x, status);
        out.push({ name: "Trade exception: " + x.from, amt: x.amt, ok: u.ok, tpe: true, exp: x.exp, why: u.ok ? "Absorb a player making up to " + money(x.amt + CBA.D().match.plus) + " with nothing back. Expires " + L.fmtDate(x.exp) : u.why });
      }
      const rep = L.repeater(W, code, i, j => H.payroll(code, j));
      const n = H.rosterAt(code, i).filter(e => !e.p.fill).length;
      return { tools: out, pay, status, hard, hardWhy: t.hardWhy[i] || "", rep, taxBill: CBA.taxBill(pay, i, rep), roster: n, two: Object.values(W.P).filter(p => p.t === code && p.two).length,
        toTax: CBA.tax(i) - pay, toA1: CBA.a1(i) - pay, toA2: CBA.a2(i) - pay };
    });
    // The repeater clock: tax paid (history, then each later season's projected payroll unless the user says otherwise),
    // whether a bill that season would be at repeater rates, and how long a run of standard-rate tax seasons the team has
    H.repeaterClock = (code, assume) => {
      const t = W.T[code], A = assume || {}, rows = [];
      const paid = j => j < 0 ? !!t.taxHist[j] : A[j] != null ? A[j] : j >= YEARS ? false : H.payroll(code, j) > CBA.tax(j);
      const repAt = (j, pf) => { let n = 0; for (let k = j - 4; k < j; k++) if (pf(k)) n++; return n; };
      for (let j = -5; j < YEARS; j++) {
        const pay = j >= 0 ? H.payroll(code, j) : null, n = j >= -1 ? repAt(j, paid) : null, rep = n != null && n >= 3;
        rows.push({ j, paid: paid(j), hist: j < 0, forced: A[j] != null, pay, over: j >= 0 ? pay - CBA.tax(j) : null, n, rep,
          bill: j >= 0 && pay > CBA.tax(j) ? CBA.taxBill(pay, j, rep) : 0, billStd: j >= 0 && pay > CBA.tax(j) ? CBA.taxBill(pay, j, false) : 0 });
      }
      // The runway: the first season from now a tax bill would be at standard rates, then pay every season after it
      let start = null;
      for (let j = 0; j < YEARS + 4 && start == null; j++) if (repAt(j, paid) < 3) start = j;
      let run = 0;
      if (start != null) {
        const pf = k => k >= start ? true : paid(k);
        for (let j = start; j < start + 6; j++) { if (repAt(j, pf) >= 3) break; run++; }
      }
      return { rows, start, run, nowRep: rows.find(r => r.j === 0).rep, n0: rows.find(r => r.j === 0).n };
    };
    // Every traded pick in the league, with its protection
    H.allPicks = () => W.picks.filter(pk => pk.owner !== pk.from).slice().sort((a, b) => a.y - b.y || a.r - b.r || a.from.localeCompare(b.from));
    // Next summer's spending power: cap room after the deals already on the books and rookies, or the exception
    // Next summer's spending power: room before cap holds (if the team renounces everyone) and after them
    // (Banner 19's holds: free agents it still has Bird rights to, and its own first-round picks)
    H.capOutlook = i => cache("cap" + i, () => codes.map(c => {
      const committed = sum(Object.values(W.P).filter(p => p.t === c && !p.two).map(p => H.salary(p, i)))
        + sum(H.rookies(i).filter(r => r.t === c).map(r => r.c.sal[i] || 0)) + H.dead(c, i);
      const n = Object.values(W.P).filter(p => p.t === c && !p.two && H.salary(p, i) > 0).length + H.rookies(i).filter(r => r.t === c).length;
      let holds = 0, holdList = [];
      try {
        const b = L.books(W, c, i);
        holdList = b.holds.filter(h => h.kind !== "Draft pick");
        holds = sum(holdList.map(h => h.amt));
      } catch (e) { /* books unavailable for this season */ }
      const room = CBA.cap(i) - committed, roomHolds = CBA.cap(i) - committed - holds;
      const tool = room > CBA.line("rmle", i) ? "Cap room" : committed < CBA.a1(i) ? "Non-taxpayer mid-level" : committed < CBA.a2(i) ? "Taxpayer mid-level" : "Minimums only";
      return { code: c, committed, room, roomHolds, holds, holdList, n, tool, status: CBA.status(committed, i) };
    }).sort((a, b) => b.room - a.room));
    // Who can sign an extension right now, and for how much
    H.extensions = code => Object.values(W.P).filter(p => p.t === code && !p.two && H.salary(p, 0) > 0).map(p => {
      const e = CBA.extEligible(p, 0);
      if (!e.ok) return null;
      const lim = CBA.extLimit(p, 0);
      return { p, kind: e.kind, why: e.why, first: lim.first, years: lim.maxYears, start: lim.start, market: marketAt(p, lim.start), prod: prodAt(p, lim.start) };
    }).filter(Boolean);
    // What deals pay against what they buy: every veteran contract on the books, grouped by kind
    H.premium = () => cache("prem", () => {
      const rows = [];
      for (const p of H.players()) {
        const c = p.c || {}, sal = H.salary(p, 0);
        if (c.rk && c.rk[1] > 0) continue;                                   // rookie scale: set by the league
        if (sal <= CBA.minSal(10, 0) * 1.02) continue;                          // minimums
        const prod = prodAt(p, 0), yrs = H.lastYear(p) + 1, age = p.age;
        rows.push({ p, sal, prod, ratio: sal / prod, yrs, age, max: sal >= CBA.cap(0) * 0.245 });
      }
      const med = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
      const group = (label, f) => { const g = rows.filter(f); return { label, n: g.length, ratio: med(g.map(x => x.ratio)) }; };
      return {
        rows,
        groups: [
          group("Max deals", r => r.max),
          group("Four or more years left", r => !r.max && r.yrs >= 4),
          group("Two or three years left", r => !r.max && r.yrs >= 2 && r.yrs <= 3),
          group("Final season", r => !r.max && r.yrs === 1),
          group("Age 30 and up", r => !r.max && r.age >= 30),
          group("Age 25 and under", r => !r.max && r.age <= 25),
          group("$30M and up (not max)", r => !r.max && r.sal >= 30e6),
          group("$10M to $20M", r => r.sal >= 10e6 && r.sal < 20e6),
        ],
      };
    });

    // ---------- Trades ----------
    // tr: { teams: [codes], moves: [{ kind: "p" | "k", id, from, to }] }
    // soft: a roster overage or a not-yet-tradable player is a footnote (waive someone, or wait until a date), not a failure
    // Pick swaps made in a trade: "s" moves with id "2029-1-BOS", sent by Boston, give the team receiving it the right
    // to take Boston's 2029 first in place of its own if Boston's lands higher. Both teams have to own their own pick
    // that year, with no swap, protection or condition on either, and neither pick can move in the same trade.
    H.swapOf = (m, moves) => {
      const [y, r, from] = String(m.id).split("-"), Y = +y, R = +r, holder = m.to;
      const own = c => W.picks.find(x => x.id === `${Y}-${R}-${c}`);
      const a = own(from), b = own(holder);
      let why = "";
      const nm = c => "The " + (teamInfo[c] ? teamInfo[c].short : c);
      if (!a || a.owner !== from) why = `${nm(from)} don't own their ${Y} ${R === 1 ? "1st" : "2nd"}`;
      else if (!b || b.owner !== holder) why = `${nm(holder)} don't own their ${Y} ${R === 1 ? "1st" : "2nd"}, so there's nothing to swap`;
      else if (a.frozen || b.frozen) why = `A frozen ${Y} first can't be swapped`;
      else if (a.prot || b.prot || a.group || b.group || a.locked || b.locked || W.swaps.some(x => x.y === Y && x.r === R && (x.from === from || x.from === holder || x.holder === from || x.holder === holder))) why = `The ${Y} picks already carry a swap or condition`;
      else if ((moves || []).some(x => x.kind === "k" && (x.id.split("@")[0] === a.id || x.id.split("@")[0] === b.id))) why = `Can't swap a ${Y} pick that's moving in the same trade`;
      return { y: Y, r: R, from, holder, ok: !why, why, id: `vs-${Y}-${R}-${from}-${holder}`, name: `Swap of ${Y} ${R === 1 ? "1sts" : "2nds"} with ${teamInfo[from] ? teamInfo[from].short : from}` };
    };
    H.checkTrade = tr => {
      const res = L.checkTradeMulti(W, { teams: tr.teams, moves: tr.moves.filter(m => m.kind !== "s").map(m => m.kind === "k" && m.id.indexOf("@") > 0 ? Object.assign({}, m, { id: m.id.split("@")[0] }) : m), soft: tr.strict ? false : true });
      for (const m of tr.moves) if (m.kind === "s") {
        const sw = H.swapOf(m, tr.moves);
        if (!sw.ok && res.teams[m.from]) { res.teams[m.from].ok = false; res.teams[m.from].msgs.push(sw.why + "."); res.ok = false; }
      }
      return res;
    };
    H.matchMax = (out, post) => CBA.matchMax(out, 0, post);
    H.matchRule = (out, post) => CBA.matchRule(out, 0, post);
    H.assetValue = (m, mode) => m.kind === "c" ? (m.amt || 0) : m.kind === "p" ? H.surplus(W.P[m.id], mode).pv : m.kind === "s" ? H.swapValue(H.swapOf(m), mode) : H.pickValue(H.pickById(m.id), mode);
    // What a change in luxury tax is worth to a team. Tax a deal adds counts in full this season, and later seasons
    // count less (more can change). Tax a deal saves counts only up to what getting under some other way would cost:
    // a team can shed salary in another deal at roughly 40 cents a dollar (what absorbing teams charge, by the salary
    // weight), 60 this season with fewer chances left, so a team $20 million over next season isn't really facing its
    // whole bill. Later seasons count less again, since the team may not be over then after all.
    const TAX_W = [1, 0.6, 0.45, 0.35, 0.25], SAVE_U = [1, 0.85, 0.7, 0.6, 0.5];
    // How much a team cares about tax: its owner's appetite (each front office's own trait, celtics/data.json: pays,
    // dodges or never pays) and where it stands. A contender going for it spends what it takes, so its tax counts a
    // fraction; a team out of it has no reason to pay. Dec. 2026: every team counted every tax dollar in full, which
    // graded a contender adding a long-term piece (Boston for Christian Braun) as a C on the bill alone. An owner who dodges the tax still minds it while contending (Boston dumped its way under at the 2026 deadline), so 70%. Applies to tax
    // added and saved and to crossing the lines (cfg.taxAppetite false: everyone in full, as before).
    const TAX_APP = { pay: { contend: 0.25, middle: 0.4, rebuild: 0.6 }, dodge: { contend: 0.7, middle: 0.85, rebuild: 1 }, never: { contend: 0.7, middle: 1, rebuild: 1 } };
    H.taxW = c => {
      if (cfg.taxAppetite === false) return 1;
      const fo = (W.T[c] && W.T[c].fo) || {}, row = TAX_APP[fo.tax] || TAX_APP.dodge;
      return row[H.teamCtx(c).tier] ?? 1;
    };
    // dump: the deal is itself the salary dump (it takes back under a quarter of what it sends). Then the tax it saves
    // counts in full: the cap below (what shedding the salary some other way would cost) is for a deal that happens to
    // save tax, and for a dump that other way is this deal (Boston's 2026 deadline dumps were capped to a sliver).
    // The payroll a season's tax is figured on: this season's and next season's rosters as projected, and from two
    // seasons out only salary already committed (signed contracts and dead money). The projection fills later rosters
    // with re-signings and free agents at market prices, and a team projected past the second apron there pays the top
    // rates on every dollar a deal adds (Dec. 2026: Charlotte, projected at $294M for 2029-30, was charged $163M of tax
    // for Naz Reid's option year in the LaMelo Ball trade).
    H.taxBase = (c, j) => j <= 1 ? H.payroll(c, j) : sum(Object.values(W.P).filter(p => p.t === c && !p.two).map(p => H.salary(p, j))) + H.dead(c, j);
    H.taxValue = (c, d, dump) => {                   // d: payroll change by season
      const rep = H.tools(c, 0).rep, rows = [];
      let v = 0;
      for (let j = 0; j < YEARS; j++) {
        const dj = d[j] || 0;
        if (!dj) { rows.push({ j, bill: 0, counted: 0 }); continue; }
        const pb = H.taxBase(c, j), pa = pb + dj, line = CBA.tax(j);
        const bill = CBA.taxBill(pb, j, rep) - CBA.taxBill(pa, j, rep);       // positive: saved
        let counted;
        if (bill > 0) { const shed = Math.max(0, pb - line) - Math.max(0, pa - line); counted = (dump && j === 0 ? bill : Math.min(bill, (j === 0 ? 0.6 : 0.4) * shed)) * SAVE_U[j]; }
        else counted = bill * TAX_W[j];
        rows.push({ j, bill, counted }); v += counted;
      }
      const w = H.taxW(c);
      return { v: v * w, rows: rows.map(r => Object.assign(r, { counted: r.counted * w })), w };
    };
    // Crossing a line costs more than the money over it, and getting back under is worth as much (Dec. 2026: Boston's
    // Feb. 2026 deal of Anfernee Simons for Nikola Vucevic got it under the first apron and, with smaller moves, under
    // the tax, for that reason). This season only; the bill itself is in H.taxValue.
    // - The tax line: a taxpayer gives up its share of the payout (half the league's tax split among the teams under
    //   the line, projected from every payroll; $4.9M each for 2025-26, $13.8M as projected before that deadline), and
    //   paying this season can make next season a repeater year, whose extra rates on next season's projected bill
    //   count at the weight later seasons get.
    // - The aprons: what's lost in flexibility. The first apron takes away aggregating salary into more than goes out,
    //   using older trade exceptions and the full mid-level; the second, aggregation altogether, cash in trades, and in
    //   time a frozen first. No market price for these, so a judgment: $4M and $12M.
    const APRON_V = { a1: 4e6, a2: 12e6 };
    H.taxPayout = () => cache("taxpayout", () => {
      let tot = 0, under = 0;
      for (const c of codes) { const b = CBA.taxBill(H.payroll(c, 0), 0, H.tools(c, 0).rep); if (b > 0) tot += b; else under++; }
      return under ? 0.5 * tot / under : 0;
    });
    H.lineEffect = (c, d) => {                       // d: payroll change by season
      const pb = H.payroll(c, 0), pa = pb + ((d && d[0]) || 0), notes = [];
      let v = 0;
      const cross = line => pb <= line && pa > line ? 1 : pb > line && pa <= line ? -1 : 0;
      const x = cross(CBA.tax(0));
      if (x) {
        const share = H.taxPayout();
        // next season a repeater year or not, by whether this one is a tax year
        const p1 = H.payroll(c, 1) + ((d && d[1]) || 0);
        const repIf = over => L.repeater(W, c, 1, j => j === 0 ? (over ? CBA.tax(0) + 1 : 0) : H.payroll(c, j));
        const repCost = repIf(true) && !repIf(false) && p1 > CBA.tax(1) ? (CBA.taxBill(p1, 1, true) - CBA.taxBill(p1, 1, false)) * TAX_W[1] : 0;
        const cost = share + repCost;
        v -= x * cost;
        notes.push({ k: x > 0 ? "intotax" : "undertax", v: -x * cost, share, repCost });
      }
      for (const lvl of ["a1", "a2"]) {
        const y = cross(CBA.levelAmt(lvl, 0));
        if (y) { v -= y * APRON_V[lvl]; notes.push({ k: (y > 0 ? "over" : "under") + lvl, v: -y * APRON_V[lvl] }); }
      }
      const w = H.taxW(c);
      return { v: v * w, notes: notes.map(x => Object.assign(x, { v: x.v * w })), w };
    };
    // A first-round pick that changes hands takes its rookie-scale salary with it. The season after its draft the pick
    // is a player on the projected payroll of whoever holds it today (H.rookies), so a team sending it out sheds that
    // salary and the team getting it adds it. Without this a traded lottery pick stayed on the sender's future
    // payroll and tax bill, and never reached the receiver's.
    H.pickSalary = (m, j) => {
      if (m.kind !== "k" || j < 1) return 0;
      const pk = H.pickById(m.id); if (!pk || pk.r !== 1) return 0;
      const i = pk.y - 2026; if (i < 1 || i > j || i >= YEARS) return 0;
      const rk = H.rookies(i).find(x => x.from === pk.from);
      return rk && rk.t === m.from ? rk.c.sal[j] || 0 : 0;
    };
    // (quick: the finder's shortlist; title and playoff odds from each team's per-win rate instead of a simulation)
    H.tradeSummary = (tr, o) => {
      const out = {};
      for (const c of tr.teams) out[c] = { prod: 0, market: 0, salIn: 0, salOut: 0, inn: [], out: [] };
      for (const m of tr.moves) {
        const vp = H.assetValue(m, "prod"), vm = H.assetValue(m, "market");
        const sal = m.kind === "p" ? H.salary(W.P[m.id], 0) : 0;
        out[m.to].prod += vp; out[m.to].market += vm; out[m.to].salIn += sal; out[m.to].inn.push(m);
        out[m.from].prod -= vp; out[m.from].market -= vm; out[m.from].salOut += sal; out[m.from].out.push(m);
      }
      // This season's wins, before and after. Both sides are built the same way (the same rosters, the same depth-chart
      // logic): the standings' own lineups use real minutes, and mixing the two put a gap into every trade
      const moved = {};
      for (const m of tr.moves) if (m.kind === "p") moved[m.id] = m.to;
      const rawsFor = (mv, only) => { const raws = {}; for (const c of only || codes) {
        const entries = Object.values(W.P).filter(p => !p.two && H.salary(p, 0) > 0 && !injured[p.id] && (mv[p.id] || p.t) === c).map(p => ({ p, r: H.rating(p, 0), sal: H.salary(p, 0) }));
        raws[c] = strengthNow(entries, c).raw; } return raws; };
      const base = cache("tradeBase", () => rawsFor({}));
      const raws = Object.assign({}, base);
      const aft = rawsFor(moved, tr.teams); for (const c of tr.teams) raws[c] = aft[c];
      const nets = netsFrom(base), after = netsFrom(raws);
      // title and playoff odds before and after, the rest of the season and the playoffs played out on the same dice
      const N_ODDS = cfg.tradeOddsSims || 800;
      const quick = !!(o && o.quick), oddsB = quick ? null : cache("tradeOdds" + N_ODDS, () => H.titleOdds(nets, N_ODDS)), oddsA = quick ? null : H.titleOdds(after, N_ODDS);
      for (const c of tr.teams) {
        const opp = n => codes.filter(x => x !== c).map(x => n[x]);
        const wLeft = 82 - W.T[c].w - W.T[c].l;
        out[c].winsBefore = W.T[c].w + Mo.expWins(nets[c], opp(nets), wLeft);
        out[c].winsAfter = W.T[c].w + Mo.expWins(after[c], opp(after), wLeft);
        if (quick) { const b = H.oddsBase()[c], sh = H.oddsShift(c, out[c].winsAfter - out[c].winsBefore); Object.assign(out[c], { titleBefore: b.title, titleAfter: b.title + sh.dT, poBefore: b.playoffs, poAfter: b.playoffs + sh.dP }); }
        else {
          // 800 simulated seasons swing a team's title odds a point or two on their own, which a small deal can't
          // outweigh (Dec. 2026: Boston's 2026 dump of Chris Boucher, 94 minutes all season, "cost" 4 points of title
          // odds). The change is read off the S-curve for the wins the deal adds or takes away (H.oddsShift), handing
          // over to the simulations as the change grows: half at 1.5 wins, all of it at 3.
          const dw = out[c].winsAfter - out[c].winsBefore, sh = H.oddsShift(c, dw), k = clamp(Math.abs(dw) / 3, 0, 1);
          const tB = oddsB[c].title, pB = oddsB[c].playoffs;
          Object.assign(out[c], { titleBefore: tB, titleAfter: tB + k * (oddsA[c].title - tB) + (1 - k) * sh.dT, poBefore: pB, poAfter: pB + k * (oddsA[c].playoffs - pB) + (1 - k) * sh.dP });
        }
        // luxury tax: this season's bill before and after (the tax is figured on salaries at season's end), and next
        // season's at half weight since a team has a summer to adjust
        const rep = H.tools(c, 0).rep;
        const payJ = j => { let pay = H.payroll(c, j); for (const m of tr.moves) { if (m.kind === "p") { const q = W.P[m.id], sj = H.salary(q, j) + (j === 0 && m.to === c ? H.kicker(q) : 0); if (m.to === c) pay += sj; if (m.from === c) pay -= sj; } else if (m.kind === "k") { const sj = H.pickSalary(m, j); if (m.to === c) pay += sj; if (m.from === c) pay -= sj; } } return pay; };
        // every season the contracts run: salary change and tax, later seasons counting less (more can change)
        const dPay = [], dTax = [];
        for (let j = 0; j < YEARS; j++) {
          const pb = H.payroll(c, j), pa = payJ(j), tb = H.taxBase(c, j);
          dPay.push(pa - pb); dTax.push(CBA.taxBill(tb, j, rep) - CBA.taxBill(tb + pa - pb, j, rep));
        }
        const dump = out[c].salOut > 0 && out[c].salIn <= 0.25 * out[c].salOut;
        const tv = H.taxValue(c, dPay, dump), taxSave = tv.v, taxRows = tv.rows;
        const le = H.lineEffect(c, dPay);
        Object.assign(out[c], { taxBefore: CBA.taxBill(H.payroll(c, 0), 0, rep), taxAfter: CBA.taxBill(payJ(0), 0, rep), taxSave, taxRows, dPay, dTax, line: le.v, lines: le.notes });
      }
      return out;
    };
    // Better-of groups: hand each pick to whoever gets it where the picks are projected to land today. That needs the
    // full season simulation, so it waits until something first asks who owns one of these picks (most pages never
    // do, and the front page shouldn't stall on it); the owner and locked fields work the same either way.
    let built = false, grouped = false;
    const assignGroups = () => {
      if (grouped) return;
      grouped = true;
      for (const g of W.pickGroups) {
        const slots = {};
        for (const id of g.picks) { const p = W.picks.find(x => x.id === id); slots[id] = H.pickInfo(Object.assign({}, p, { prot: null })).avg; }
        const a = assignGroup(g, slots);
        // a tangle's pick can move when its own team still holds it, or when a team the terms hand picks to does
        for (const id of g.picks) { const p = W.picks.find(x => x.id === id); p.owner = a[id]; p.locked = g.fn ? !(a[id] === p.from || g.to.includes(a[id])) : a[id] !== g.to[0]; }
      }
      if (!built) memo.clear();                             // projections made mid-build may predate the rest of it
    };
    for (const g of W.pickGroups) for (const id of g.picks) {
      const p = W.picks.find(x => x.id === id);
      if (!p) continue;
      for (const f of ["owner", "locked"]) {
        let v = p[f];
        Object.defineProperty(p, f, { enumerable: true, configurable: true, get() { assignGroups(); return v; }, set(x) { assignGroups(); v = x; } });
      }
    }
    // Things the cap rules here don't block but a real trade would run into
    const deadline = L.dates(0).deadlineEnd;
    H.deadline = deadline;
    H.tradeWarnings = tr => {
      const out = [];
      if (asOf > deadline && asOf < L.dates(0).finals) out.push("It's past this season's trade deadline (" + L.fmtDate(deadline) + " in Banner 19's calendar): no trades until after the season.");
      return out;
    };
    // Trade finder: packages from every other team that make the salaries work for a target player, balanced
    // with draft picks when one side gives up more value. Only legal deals come back.
    H.findTrades = (pid, mode) => {
      mode = mode || cfg.mode;
      const p = W.P[pid];
      if (!p) return [];
      const A = p.t, S = H.salary(p, 0), kickA = H.kicker(p), vT = H.surplus(p, mode).pv;
      const payA = H.payroll(A, 0), out = [];
      for (const B of codes) {
        if (B === A) continue;
        const payB = H.payroll(B, 0);
        const pool = Object.values(W.P).filter(q => q.t === B && !q.two && H.salary(q, 0) > 0).sort((a, b) => H.salary(b, 0) - H.salary(a, 0)).slice(0, 13);
        const combos = [];
        const n = pool.length;
        for (let a = 0; a < n; a++) {
          combos.push([pool[a]]);
          for (let b = a + 1; b < n; b++) {
            combos.push([pool[a], pool[b]]);
            for (let c = b + 1; c < n; c++) combos.push([pool[a], pool[b], pool[c]]);
          }
        }
        const cands = [];
        for (const combo of combos) {
          const T = sum(combo.map(q => H.salary(q, 0))), kickB = sum(combo.map(q => H.kicker(q)));
          const postB = payB - T + S + kickA, postA = payA - S + T + kickB;
          const okB = postB <= CBA.cap(0) || S + kickA <= CBA.matchMax(T, 0, CBA.status(postB, 0));
          const okA = postA <= CBA.cap(0) || T + kickB <= CBA.matchMax(S, 0, CBA.status(postA, 0));
          if (!okA || !okB) continue;
          const v = sum(combo.map(q => H.surplus(q, mode).pv));
          cands.push({ combo, v, gap: v - vT });          // gap > 0: A gets more than it gives
        }
        cands.sort((a, b) => Math.abs(a.gap) - Math.abs(b.gap));
        let found = 0;
        for (const c of cands.slice(0, 40)) {
          if (found >= 2) break;
          const moves = [{ kind: "p", id: p.id, from: A, to: B }].concat(c.combo.map(q => ({ kind: "p", id: q.id, from: B, to: A })));
          let gap = c.gap;
          // the side getting less adds draft picks (smallest that close the gap first) until it's close to even
          const payer = gap < 0 ? B : A, sign = gap < 0 ? 1 : -1;
          const picks = H.picksOf(payer).filter(pk => !pk.locked).map(pk => ({ pk, v: H.pickValue(pk, mode) })).filter(x => x.v > 0).sort((x, y) => x.v - y.v);
          let added = 0;
          while (Math.abs(gap) > 4e6 && added < 3) {
            const need = Math.abs(gap);
            const x = picks.find(y => y.v >= need * 0.8 && y.v <= need * 1.25) || picks.filter(y => y.v < need).pop();
            if (!x) break;
            picks.splice(picks.indexOf(x), 1);
            moves.push({ kind: "k", id: x.pk.id, from: payer, to: payer === A ? B : A });
            gap += sign * x.v; added++;
          }
          if (Math.abs(gap) > Math.max(12e6, Math.abs(vT) * 0.2)) continue;
          const chk = H.checkTrade({ teams: [A, B], moves });
          if (!chk.ok) continue;
          out.push({ team: B, moves, gap, legal: true });
          found++;
        }
      }
      return out.sort((a, b) => Math.abs(a.gap) - Math.abs(b.gap)).slice(0, 15);
    };
    // ---------- Deal finder: team-aware ----------
    // Every team weighs a deal by where it is. Contenders also count the wins it adds this season; rebuilders count
    // picks and young players for more and veterans for less. That's what lets both sides come out ahead (on one
    // value scale a trade is zero-sum). Value is the average of the production and market views, as in trade grades.
    H.teamCtx = c => cache("ctx" + c, () => {
      const st = H.standings(0).find(r => r.code === c), po = st ? st.playoffs : 0.5;
      const tier = po >= 0.65 ? "contend" : po <= 0.3 ? "rebuild" : "middle";
      return { tier, po, winW: tier === "contend" ? 6e6 : tier === "middle" ? 2.5e6 : 0,
        youth: tier === "rebuild" ? 1.3 : tier === "middle" ? 1.1 : 0.95, vet: tier === "rebuild" ? 0.55 : tier === "middle" ? 0.9 : 1.05 };
    });
    const isYoung = p => p.age <= 24 || !!(p.c && p.c.rk && (p.yos ?? 9) <= 3);
    const isVet = p => p.age >= 29;
    const blendV = p => H.tradeValue(p);
    const pickBlend = pk => cache("pb" + pk.id + cfg.disc, () => (H.pickValue(pk, "prod") + H.pickValue(pk, "market")) / 2);
    const contrib = p => Math.max(0, H.rating(p, 0) + 2) * H.mpgAt(p, 0) / 48 * (p.h ?? 0.85) * (1 - H.outShare(p));
    // Positional fit: a team's rotation skills (minutes-weighted percentiles, nine heaviest-minute players) show what it
    // lacks; a player strong where it's weak is worth more to it (up to 25%), one whose strengths it already has a bit less
    const FIT_CATS = ["shoot", "finish", "create", "pass", "secure", "rimd", "reb", "steal"];
    H.FIT_NAME = { shoot: "shooting", finish: "finishing", create: "shot creation", pass: "playmaking", secure: "ball security", rimd: "rim protection", reb: "rebounding", steal: "perimeter defense" };
    // (without = a player on the team: its needs as if he were gone, so his own team weighs his fit the way others do)
    H.teamNeeds = (c, without) => cache("needs" + c + (without || ""), () => {
      const rows = Object.values(W.P).filter(p => p.t === c && p.id !== without && p.adv && p.adv.mc > 0).sort((a, b) => b.adv.mc - a.adv.mc).slice(0, 9);
      const avg = {}, need = {};
      if (!rows.length) return { avg, need, top: [] };
      for (const k of FIT_CATS) {
        let sw = 0, sv = 0; for (const p of rows) if (p.adv.r[k] != null) { sw += p.adv.mc; sv += p.adv.mc * p.adv.r[k]; }
        avg[k] = sw ? sv / sw : 50; need[k] = clamp((55 - avg[k]) / 25, -1, 1);
      }
      return { avg, need, top: FIT_CATS.filter(k => need[k] >= 0.2).sort((a, b) => need[b] - need[a]).slice(0, 3) };
    });
    H.fit = (p, c) => {
      if (!p || !p.adv || !H.adv) return { score: 0, fills: [] };
      const n = H.teamNeeds(c, p.t === c ? p.id : null).need; let num = 0, den = 0; const fills = [];
      for (const k of FIT_CATS) { const nd = Math.max(0, n[k] || 0), sk = Math.max(0, ((p.adv.r[k] ?? 50) - 50) / 50); num += nd * sk; den += nd; if (nd >= 0.2 && (p.adv.r[k] ?? 0) >= 70) fills.push(k); }
      return { score: den > 0 ? clamp(num / Math.max(0.6, den), 0, 1) : 0, fills };
    };
    // How much a team's timeline favors a player of this age: a rebuilding team wants players who'll still be good when
    // it is, so a 23-year-old counts for 20% more and a 31-year-old 25% less; a contender leans slightly the other way.
    // (Until Dec. 2026: 30% more and 45% less, which counted a 30-year-old's play at well under half a 24-year-old's:
    // Dejounte Murray at -$25M to Phoenix against -$17M for Jalen Green, who's owed more.)
    const tilt = m => 1 + (cfg.lean ?? 1) * (m - 1);
    H.ageMul = (p, c, tier) => tilt(ageMul0(p, c, tier));
    // A rebuilding team's own star: the face of the franchise isn't valued like a veteran it's waiting out. When a
    // rebuilding team weighs its best player, and he's among the league's top 30 by rating, it leans the way a team in
    // the middle does: his age counts a little, this season counts in full, and an expiring star isn't halved. Other
    // rebuilding teams still see a 38-year-old as a poor fit. (Dec. 2026: Golden State, at 24% to make the playoffs,
    // valued Stephen Curry like a veteran to dump.)
    H.franchise = (p, c, anyTier) => cache("fr" + p.id + c + (anyTier ? "*" : ""), () => {
      if (!p || p.t !== c || (!anyTier && H.teamCtx(c).tier !== "rebuild")) return false;
      const mine = Object.values(W.P).filter(q => q.t === c && !q.two && H.salary(q, 0) > 0);
      if (mine.some(q => H.rating(q, 0) > H.rating(p, 0))) return false;
      return H.players().filter(q => H.rating(q, 0) > H.rating(p, 0)).length < 30;
    });
    const ageMul0 = (p, c, tier) => {
      const t = tier || H.teamCtx(c).tier, a = p.age + (p.c && p.c.rk && (p.yos ?? 9) <= 3 ? -1 : 0);
      if (t === "rebuild") return a <= 24 ? 1.2 : a === 25 ? 1.1 : a === 26 ? 1.05 : a === 27 ? 1 : a === 28 ? 0.9 : a === 29 ? 0.85 : a === 30 ? 0.8 : a === 31 ? 0.75 : 0.7;
      if (t === "middle") return a <= 24 ? 1.1 : a <= 28 ? 1 : a === 29 ? 0.95 : 0.9;
      return a <= 24 ? 0.95 : a >= 30 ? 1.05 : 1;
    };
    // What a salary dollar costs team c in season j. The base is the salary weight (calibrated on real trades), rising 10
    // points a season after next. A team with room under the tax line takes on money more easily (that's how the Nets
    // took Julius Randle and Terance Mann); a rebuilding team cares less about this season's money, since the season is
    // gone either way. Tax is counted on its own in the grade, so a taxpaying team isn't charged twice.
    H.salWeight = (c, j) => {
      const room = CBA.tax(j) - H.payroll(c, Math.min(j, YEARS - 1));
      let w = tsw() + 0.1 * Math.max(0, j - 1) - (room >= 20e6 ? 0.15 : room >= 0 ? 0.05 : 0);
      if (j === 0 && H.teamCtx(c).tier === "rebuild") w -= 0.1;
      return clamp(w, 0.15, 1);
    };
    // A player's worth to team c: each season's production (both views averaged) scaled by the team's age lean and fit,
    // minus his salary at the team's weight, discounted. A rebuilding team counts this season's play at 40%: it's out of
    // it, so what matters is next year on. Players on rookie deals blend in their draft slot as in surplus.
    // (o.from: count seasons from that index on, as if it were the summer before it, so the 2027 expansion draft reads
    // 2027-28 as the season at hand; o.tier: value him as a team in that tier would, for "what if they're contending")
    const TIER_PO = { contend: 0.85, middle: 0.5, rebuild: 0.1 };
    H.teamPV = (p, c, o) => cache("tpv" + p.id + c + cfg.disc + cfg.growth + cfg.salW + "/" + cfg.tradeSalW + "|" + cfg.lean + cfg.value + cfg.tradeMix + cfg.starPrem + (o ? "|" + (o.from || 0) + (o.tier || "") + (o.priorYos ?? "") : ""), () => {
      // (with on-court value on: the trade views, the star premium included, as in H.tradeParts)
      const from = (o && o.from) || 0, base = H.teamCtx(c), tierO = o && o.tier && o.tier !== base.tier ? o.tier : null;
      const ctx0 = tierO ? Object.assign({}, base, { tier: tierO, po: TIER_PO[tierO] }) : base;
      const star = tierO ? tierO === "rebuild" && H.franchise(p, c, true) : H.franchise(p, c), ctx = star ? Object.assign({}, ctx0, { tier: "middle" }) : ctx0;
      const sp0 = H.surplus(p, warOn() ? "tprod" : "prod"), sm = warOn() ? (cfg.tradeMix === "court" ? sp0 : H.surplus(p, "tmarket")) : H.surplus(p, "market"), sp = warOn() && cfg.tradeMix === "market" ? sm : sp0;   // ("market": the market view alone, the trade grades' Market model)
      let mul = H.ageMul(p, c, ctx.tier) * (0.95 + 0.3 * H.fit(p, c).score);
      // a rebuilding team would lose an expiring veteran for nothing this summer, so it counts him for less
      if (ctx.tier === "rebuild" && H.lastYear(p) <= from && H.faKind(p) !== "RFA") mul = Math.min(mul, tilt(0.5));
      let pv = 0;
      sp.rows.forEach((r, k) => {
        if (r.j < from) return;
        const m = sm.rows[k] || r, sw = r.j === from && ctx.tier === "rebuild" ? tilt(0.4) : 1;
        let v = (r.value + m.value) / 2;
        // the playoffs, by team: a contender counts them for more of a season than the league-wide share, a lottery
        // team for almost nothing, so a veteran who rests in the regular season is worth more to the first (this
        // season; later seasons drift back to the league-wide share, since nobody knows where a team will be)
        const w = H.warAt(p, r.j);
        if (w.av > 0) {
          const phi = PLAYOFF_SHARE + (clamp(PLAYOFF_SHARE * ctx.po / 0.65, 0, 0.45) - PLAYOFF_SHARE) * Math.pow(0.5, r.j - from);
          if (Math.abs(phi - PLAYOFF_SHARE) > 1e-6) v *= H.playoffK(p, r.j, w, phi) / H.playoffK(p, r.j, w, PLAYOFF_SHARE);
        }
        pv += traded(sw * mul * v - H.salWeight(c, r.j) * (r.over ?? r.sal), p) * discAt(r.j);
      });
      // (o.priorYos: blend the draft slot in only through that many seasons of NBA evidence; past it, his play decides)
      if (sp.prior && sm.prior && !(o && o.priorYos != null && (p.yos ?? 0) > o.priorYos)) {
        const w = sp.prior.w, slotV = (sp.prior.value + sm.prior.value) / 2;
        pv = w * pv + (1 - w) * slotV * mul;
      }
      else pv += H.birdValue(p, c) * mul;                 // (a rookie's draft-slot value already counts his second deal)
      // the five value models' median, the same shift as in H.tradeParts, read through this team's multiplier
      if (!from) { const vm = H.models(p); if (vm) pv += (vm.med - vm.now) * 1e6 * mul; }
      return pv;
    });
    // Bird rights: when his deal ends, the team holding him can re-sign him over the cap. A season he re-signs for is
    // worth what a season under contract is: the two views of his value averaged, minus his new salary (what the
    // market would pay him) at the salary weight for that season. Three seasons of the new deal, discounted, times
    // the chance he re-signs (60% for an unrestricted free agent, 85% restricted). A team with cap room could sign a
    // player like him anyway, so it counts only the part above his price plus a third of the rest.
    // Until Dec. 2026 this was half the gap between production and price plus 15% of production. That predated the
    // salary weight: a star's contract season counted his salary at half and his re-signed season counted it in
    // full, so a star near the end of his deal was priced like a rental (Giannis at $50M against the $120M of players
    // and picks Miami sent for him; $77M this way).
    // (overCap = true: the typical trading partner, a team over the cap, whatever its real payroll)
    H.birdValue = (p, c, overCap) => cache("bird" + p.id + (overCap ? "*" : c || p.t) + cfg.disc + cfg.salW + "/" + cfg.tradeSalW, () => {
      c = c || p.t;
      const e = H.lastYear(p);
      if (e < 0 || e >= YEARS - 1) return 0;
      const keep = H.faKind(p) === "RFA" ? 0.85 : 0.6;
      let v = 0;
      for (let j = e + 1; j <= Math.min(e + 3, YEARS - 1); j++) {
        const pr = prodAt(p, j), mk = marketAt(p, j);
        if (pr <= CBA.minSal((p.yos ?? 3) + j, j) * 1.5) continue;
        const over = overCap || H.payroll(c, j) > CBA.cap(j);
        const val = warOn() ? (cfg.tradeMix === "court" ? prodT(p, j) : cfg.tradeMix === "market" ? marketValT(p, j) : (prodT(p, j) + marketValT(p, j)) / 2) : (pr + marketVal(p, j)) / 2, w = Math.min(1, tsw() + 0.1 * Math.max(0, j - 1));
        const gap = Math.max(0, val - mk), full = Math.max(0, val - w * overMin(mk, j));
        // (the odds he's still playing: the right to re-sign a 38-year-old isn't worth three seasons of him. In full
        // through 35, nothing from 39. It had Kawhi Leonard's rights at $11M for his seasons at 38, 39 and 40.)
        const plays = clamp((39 - ((p.age || 27) + j)) / 4, 0, 1);
        v += traded(over ? full : gap + (full - gap) / 3, p) * plays * discAt(j);
      }
      return v * keep;
    });
    // One number hides how much a player's worth depends on who's buying: an expensive near-star swings by tens of
    // millions between a contender with room and a rebuilding team, a cheap role player barely moves. The other 29
    // teams' own valuations (H.teamPV), best first, with the middle team of each kind.
    H.valueRange = p => cache("vrange" + p.id + cfg.disc + cfg.growth + cfg.salW + "/" + cfg.tradeSalW + "|" + cfg.lean, () => {
      const rows = codes.filter(c => c !== p.t).map(c => ({ c, v: H.teamPV(p, c), tier: H.teamCtx(c).tier })).sort((a, b) => b.v - a.v);
      const med = t => { const l = rows.filter(r => r.tier === t).map(r => r.v).sort((x, y) => x - y); return l.length ? l[l.length >> 1] : null; };
      return { rows, hi: rows[0], lo: rows[rows.length - 1], top: rows.slice(0, 3), contend: med("contend"), middle: med("middle"), rebuild: med("rebuild") };
    });
    H.dealValue = (c, m) => {                      // what one piece is worth to team c
      const ctx = H.teamCtx(c);
      if (m.kind === "c") return m.amt || 0;
      if (m.kind === "k") return pickBlend(H.pickById(m.id)) * tilt(ctx.youth);
      // a team gives up a swap reluctantly (it loses control of its own pick), so it costs the giver 30% more than it's worth to the taker
      if (m.kind === "s") { const sw = H.swapOf(m); return (H.swapValue(sw, "prod") + H.swapValue(sw, "market")) / 2 * tilt(ctx.youth) * (c === m.from ? 1.3 : 1); }
      return H.teamPV(W.P[m.id], c);
    };
    // The trade card's grade for one team: the deal's value by its own situation, the wins it adds (worth more to a
    // contender), and the luxury tax it saves or adds
    // A team's expected rotation before and after a trade: the same depth-chart logic the wins use (tradeSummary),
    // minutes a game for everyone playing 8 or more
    // Trade targets: players worth more somewhere else than where they are. For each standard-contract player outside the
    // contenders (plus anyone a contender or taxpayer would gladly shed), his value to his own team, the team he's worth
    // most to, and why he's on the list: a veteran on a team out of the race, an expiring contract, or salary whose
    // removal gets his team under a tax or apron line. Sorted by the value a move creates (best fit minus his own team).
    H.tradeTargets = () => cache("targets" + cfg.disc + cfg.salW + "/" + cfg.tradeSalW + cfg.starPrem + cfg.value, () => {
      // buyers: the contenders (a young player's market takes in the middle of the league too)
      const contenders = codes.filter(c => H.teamCtx(c).tier === "contend"), middle = codes.filter(c => H.teamCtx(c).tier !== "rebuild");
      const LINES = [["a2", "2nd apron"], ["a1", "1st apron"], ["tax", "tax"]];
      const out = [];
      for (const p of Object.values(W.P)) {
        const sal = H.salary(p, 0);
        if (!W.T[p.t] || p.two || !(sal > 0) || (p.injury && p.injury.season) || H.mpgAt(p, 0) < 8) continue;
        const ctx = H.teamCtx(p.t), age = p.age, expiring = H.lastYear(p) <= 0 && H.faKind(p) !== "RFA";
        const pay = H.payroll(p.t, 0), line = LINES.find(([k]) => pay > CBA[k](0) && pay - sal <= CBA[k](0));
        const vet = age >= 28 && ctx.tier === "rebuild", own = H.teamPV(p, p.t);
        // salary relief: a team that isn't contending, or a contender's bench money, that shedding gets under a line
        const dump = !!line && own < 0 && (ctx.tier !== "contend" || H.mpgAt(p, 0) < 22);
        if (!vet && !(expiring && ctx.tier !== "contend") && !dump) continue;
        // the best fit: the contender he's worth most to, money and all (what its rotation lacks and its timeline are in
        // that value, and so is its room under the tax). Until Dec. 2026 it was picked on fit and age alone, which could
        // name a team that valued him far below others (Curry to Toronto at -$45M when Atlanta was at -$28M).
        // (and the runner-up: a team with room under the tax next season can top the list for a lot of players, and it
        // can only make one or two of those deals)
        // and this season: what he does for its title and playoff odds, priced as the grades price it (the finder's quick
        // estimate of the wins he adds), so an older star counts for the run he'd help make, not only his contract.
        // His own team counts what it would lose this season the same way.
        // (the wins come from the trade card's depth-chart estimate, so he takes someone's minutes rather than adding his
        // whole contribution; it runs for the four teams that look best on a quick read)
        const nowFor = (c, exact) => {
          let dw;
          if (c === p.t) dw = winsFor(c, [{ kind: "p", id: p.id, from: "", to: c }]);
          else if (exact) {
            // a real deal sends salary back: at least 80% of his, from players outside the buyer's top three, those who add
            // the least per dollar first, so the wins are net of the minutes that leave
            const top3 = new Set(Object.values(W.P).filter(q => q.t === c && !q.two).sort((a, b) => H.rating(b, 0) - H.rating(a, 0)).slice(0, 3).map(q => q.id));
            const outs = Object.values(W.P).filter(q => q.t === c && !q.two && H.salary(q, 0) > 0 && !top3.has(q.id)).sort((a, b) => contrib(a) / H.salary(a, 0) - contrib(b) / H.salary(b, 0));
            const back = []; let sb = 0; for (const q of outs) { if (sb >= 0.8 * sal) break; back.push(q); sb += H.salary(q, 0); }
            const moves = [{ kind: "p", id: p.id, from: p.t, to: c }].concat(back.map(q => ({ kind: "p", id: q.id, from: c, to: p.t })));
            const sm = H.tradeSummary({ teams: [c, p.t], moves }, { quick: true }); dw = sm[c].winsAfter - sm[c].winsBefore;
          }
          else dw = 0.5 * winsFor(c, [{ kind: "p", id: p.id, from: p.t, to: c }]);
          const sh = H.oddsShift(c, dw); return { dw, dT: sh.dT, wn: H.winNow(c, dw, sh.dT, sh.dP) };
        };
        const ownNow = nowFor(p.t);
        const pool = (age <= 25 ? middle : contenders).filter(c => c !== p.t).map(c => ({ c, con: H.teamPV(p, c) })).map(x => Object.assign(x, { q: x.con + nowFor(x.c).wn })).sort((a, b) => b.q - a.q).slice(0, 4);
        let best = null, bv = -Infinity, next = null, nv = -Infinity, bestNow = null;
        for (const x of pool) { const now = nowFor(x.c, true), v = x.con + now.wn; if (v > bv + 1e-6) { next = best; nv = bv; bv = v; best = x.c; bestNow = now; } else if (v > nv + 1e-6) { next = x.c; nv = v; } }
        if (!best) continue;
        const why = [];
        if (vet) why.push("vet");
        if (expiring) why.push("expiring");
        if (dump) why.push("dump");
        out.push({ id: p.id, t: p.t, tier: ctx.tier, age, sal, thru: H.lastYear(p), own: own + ownNow.wn, ownCon: own, best, bestV: bv, gain: bv - own - ownNow.wn, why, next, nextV: next ? nv : null,
          now: bestNow ? { wn: bestNow.wn, dw: bestNow.dw, dT: bestNow.dT } : null,
          line: line ? line[1] : null, under: line ? CBA[line[0]](0) - (pay - sal) : null, fills: H.fit(p, best).fills,
          tradeOk: p.tradeOk && p.tradeOk > asOf ? p.tradeOk : null, aggOk: p.aggOk || null, r: H.rating(p, 0), mpg: H.mpgAt(p, 0) });
      }
      return out.sort((a, b) => b.bestV - a.bestV);
    });
    // The buyer's view: for one team, the players around the league worth more to it than to their own team (what it
    // lacks, its timeline, its room under the tax), best first by what they're worth to it. Each team's core stays off
    // the list the way it does in the trade finder (its top three by rating and by what they add, and anyone 27 or under
    // paid a quarter of the cap): a young core never, a contender's not at all. And a player has to be worth $2M and 10%
    // more there than where he is, so a star a buyer would like slightly more on paper doesn't make it.
    H.buyerTargets = c => cache("buy" + c + cfg.disc + cfg.salW + "/" + cfg.tradeSalW + cfg.starPrem + cfg.value, () => {
      const pay = H.payroll(c, 0), out = [], cores = {};
      // the line the buyer is under now: what "fits the budget" means for it (taking a player without sending money back)
      const next = [["tax", "tax"], ["a1", "1st apron"], ["a2", "2nd apron"]].find(([k]) => pay <= CBA[k](0)) || null;
      const coreOf = t => cores[t] || (cores[t] = (() => {
        const r = Object.values(W.P).filter(q => q.t === t && !q.two && H.salary(q, 0) > 0);
        return new Set(r.slice().sort((a, b) => H.rating(b, 0) - H.rating(a, 0)).slice(0, 3).concat(r.slice().sort((a, b) => contrib(b) - contrib(a)).slice(0, 3),
          r.filter(q => q.age <= 27 && Math.max(H.salary(q, 0), H.salary(q, 1)) >= 0.25 * CBA.cap(0))).map(q => q.id));
      })());
      for (const p of Object.values(W.P)) {
        const sal = H.salary(p, 0);
        if (p.t === c || !W.T[p.t] || p.two || !(sal > 0) || (p.injury && p.injury.season) || H.mpgAt(p, 0) < 8) continue;
        if (coreOf(p.t).has(p.id) && (p.age <= 27 || H.teamCtx(p.t).tier === "contend")) continue;
        const mine = H.teamPV(p, c), own = H.teamPV(p, p.t);
        if (mine - own < Math.max(2e6, 0.1 * Math.abs(own))) continue;
        const fit = H.fit(p, c);
        out.push({ id: p.id, t: p.t, tier: H.teamCtx(p.t).tier, age: p.age, sal, thru: H.lastYear(p), own, best: c, bestV: mine, gain: mine - own, why: [],
          fills: fit.fills, fitScore: fit.score, fitsLine: next ? pay + sal <= CBA[next[0]](0) : false, line: next ? next[1] : null,
          tradeOk: p.tradeOk && p.tradeOk > asOf ? p.tradeOk : null, aggOk: p.aggOk || null, r: H.rating(p, 0), mpg: H.mpgAt(p, 0) });
      }
      return out.sort((a, b) => b.bestV - a.bestV);
    });
    // where a team stands: its tier, what its rotation lacks, payroll and the room under each line this season
    // Likely sellers at the deadline (Dec. 2026), for the strip on Trade Targets: teams out of the race, rebuilding, or
    // paying tax for a team that isn't winning, with players other teams want. A score out of 100: missing the playoffs
    // (up to 45), the team's tier (rebuilding 20, in the middle 8), dollars over the tax for a team unlikely to go far (up
    // to 15) and what it has to sell (up to 20, below). A
    // contender shows only as shedding salary, when one of its players' salary would get it under a line.
    H.sellers = () => cache("sellers" + cfg.disc + cfg.salW + "/" + cfg.tradeSalW + cfg.starPrem + cfg.value, () => {
      const T = H.tradeTargets();
      return codes.map(c => {
        const ctx = H.teamCtx(c), po = ctx.po ?? 0.5, pay = H.payroll(c, 0), over = pay - CBA.tax(0);
        const chips = T.filter(x => x.t === c && x.bestV > 0).sort((a, b) => b.bestV - a.bestV);
        const dumps = T.filter(x => x.t === c && x.why.includes("dump"));
        const kind = ctx.tier === "contend" ? (dumps.length ? "shed" : null) : (po < 0.5 || ctx.tier === "rebuild") ? "sell" : chips.length ? "maybe" : null;
        // (what it has to sell: its three best chips' worth to a contender, $1M = a quarter point, so a team with real
        // players to move ranks above one out of the race with nothing anyone wants)
        const worth = chips.slice(0, 3).reduce((t, x) => t + x.bestV, 0);
        const score = (1 - po) * 45 + (ctx.tier === "rebuild" ? 20 : ctx.tier === "middle" ? 8 : 0) + (over > 0 ? Math.min(15, over / 1e6 * 0.8) * (1 - po) : 0) + Math.min(20, worth / 1e6 * 0.25);
        return { t: c, kind, score: Math.round(score), po, tier: ctx.tier, pay, over, worth, chips: chips.map(x => x.id), dumps: dumps.map(x => x.id) };
      }).filter(x => x.kind && (x.chips.length || x.dumps.length)).sort((a, b) => b.score - a.score);
    });
    H.buyerInfo = c => ({ next: ([["tax", "tax"], ["a1", "1st apron"], ["a2", "2nd apron"]].find(([k]) => H.payroll(c, 0) <= CBA[k](0)) || [null, null])[1], tier: H.teamCtx(c).tier, po: H.teamCtx(c).po, needs: H.teamNeeds(c).top, pay: H.payroll(c, 0),
      lines: { cap: CBA.cap(0), tax: CBA.tax(0), a1: CBA.a1(0), a2: CBA.a2(0) } });
    H.tradeRotation = (tr, c) => {
      const moved = {};
      for (const m of tr.moves) if (m.kind === "p") moved[m.id] = m.to;
      const ent = mv => Object.values(W.P).filter(p => !p.two && H.salary(p, 0) > 0 && !injured[p.id] && (mv[p.id] || p.t) === c).map(p => ({ p, r: H.rating(p, 0), sal: H.salary(p, 0) }));
      const top = lu => Object.entries(lu.mins || {}).filter(([, m]) => m >= 8).sort((a, b) => b[1] - a[1]).map(([id, m]) => ({ id, n: W.P[id] ? W.P[id].n : id, min: Math.round(m) }));
      return { before: top(strengthNow(ent({}), c).lu), after: top(strengthNow(ent(moved), c).lu) };
    };
    H.tradeGrade = (c, tr, sum) => {
      const ctx = H.teamCtx(c);
      let value = 0, ag = 0;
      for (const m of tr.moves) { if (m.to === c) { const v = H.dealValue(c, m); value += v; ag += Math.abs(v); } if (m.from === c) { const v = H.dealValue(c, m); value -= v; ag += Math.abs(v); } }
      const s = sum[c], dw = s.winsAfter - s.winsBefore, dT = (s.titleAfter ?? 0) - (s.titleBefore ?? 0), dP = (s.poAfter ?? 0) - (s.poBefore ?? 0);
      const wins = H.winNow(c, dw, dT, dP), tax = s.taxSave || 0, line = s.line || 0;
      return { total: value + wins + tax + line, value, wins, dw, dT, dP, titleBefore: s.titleBefore, titleAfter: s.titleAfter, poBefore: s.poBefore, poAfter: s.poAfter, tax, line, lines: s.lines || [], tier: ctx.tier, gross: ag + Math.abs(wins) + Math.abs(tax) + Math.abs(line) };
    };
    // The letter grade. Two readings, and the deal gets whichever is further from even:
    // - absolute: dollars won, bands set against Kevin Pelton's grades of the 2025-26 deadline deals (at half these widths
    //   the hub ran almost two letter steps from his grades on average, at these widths about 1.3; he rarely goes below C).
    //   The losing side steps down faster than the winning side steps up (Dec. 2026): the old cuts ran to -$200M
    //   before an F, so giving away $100M, about ten median firsts, still read as a C. Now that's a D, and F starts at
    //   -$130M.
    // - relative: the edge as a share of everything changing hands (players, picks, wins and tax, both ways), with a
    //   $15M floor, so a small deal that's clearly lopsided (a first for a second) reads as the win it is
    const LETTERS = ["F", "D", "C", "C+", "B-", "B", "B+", "A-", "A", "A+"];
    // B is 5; each positive cut cleared steps up toward A+, each negative cut passed steps down toward F
    const bandIdx = (x, up, down) => { let i = 5; if (x >= 0) { for (const k of up) if (x >= k) i++; } else { for (const k of down) if (x < -k) i--; } return i; };
    H.gradeLetter = (total, gross) => {
      // (B is within $5M of even: Dec. 2026, at $16M a team that came out $5M behind graded the same B as one $0.2M ahead)
      const abs = bandIdx(total / 1e6, [5, 40, 70, 120], [5, 35, 60, 90, 130]);
      const r = total / Math.max(gross || 0, 15e6);
      const rel = bandIdx(r, [0.15, 0.3, 0.45, 0.65], [0.15, 0.3, 0.45, 0.65, 0.85]);
      // the relative reading tops out at A and bottoms out at C: a small deal can be a clear win, but not a disaster
      const relC = Math.max(2, Math.min(8, rel));
      return LETTERS[Math.abs(relC - 5) > Math.abs(abs - 5) ? relC : abs];
    };
    const winsFor = (c, moves) => {               // quick estimate of this season's wins added (full sim for the shortlist)
      let d = 0;
      for (const m of moves) if (m.kind === "p") { const q = W.P[m.id]; if (m.to === c) d += contrib(q); if (m.from === c) d -= contrib(q); }
      return d * 2.7 * Math.max(0, 82 - W.T[c].w - W.T[c].l) / 82;
    };
    H.dealUtility = (c, moves, dv) => {
      dv = dv || H.dealValue;
      let u = 0, ag = 0;
      for (const m of moves) { if (m.to === c) { const v = dv(c, m); u += v; ag += Math.abs(v); } if (m.from === c) { const v = dv(c, m); u -= v; ag += Math.abs(v); } }
      const dw = winsFor(c, moves);
      // luxury tax saved (a dump) or added, every season the contracts run, valued as on the trade card
      const d = [];
      for (let j = 0; j < YEARS; j++) { d.push(0); for (const m of moves) { if (m.kind === "p") { const q = W.P[m.id], sj = H.salary(q, j) + (j === 0 && m.to === c ? H.kicker(q) : 0); if (m.to === c) d[j] += sj; if (m.from === c) d[j] -= sj; } else if (m.kind === "k") { const sj = H.pickSalary(m, j); if (m.to === c) d[j] += sj; if (m.from === c) d[j] -= sj; } } }
      const tax = H.taxValue(c, d).v, le = H.lineEffect(c, d);
      const sh = H.oddsShift(c, dw), wn = H.winNow(c, dw, sh.dT, sh.dP);
      return { u: u + wn + tax + le.v, dw, wn, value: u, tax, line: le.v, lines: le.notes, ag, gross: ag + Math.abs(wn) + Math.abs(tax) + Math.abs(le.v) };
    };
    // opts: { team, mode: "win" | "buy" | "sell", player (optional: a player on team who must go out) }
    H.findDeals = (opts, async) => {
      const A = opts.team, mode = opts.mode || "win", forced = mode !== "get" && opts.player && W.P[opts.player] && W.P[opts.player].t === A ? W.P[opts.player] : null;
      // get: team A wants one player from another team. Every way it could put the deal together (salary matching with
      // different players, a trade exception, cap room, picks as the sweetener), the cheapest for A first, one per
      // outgoing headliner, each one his team would take
      let target = mode === "get" && opts.player && W.P[opts.player] && W.P[opts.player].t !== A ? W.P[opts.player] : null;
      // give: A sells one of its players; every team that could buy him, the same kinds and tiers, best for A first
      let give = mode === "give" && opts.player && W.P[opts.player] && W.P[opts.player].t === A ? W.P[opts.player] : null;
      if (!W.T[A] || (mode === "get" && !target) || (mode === "give" && !give)) return async ? Promise.resolve([]) : [];
      let one = target || give;
      // goal: a team and what it wants (win now, get younger, veterans for picks, get under the tax). The players most
      // worth getting or moving for that goal, each run through the same search, all in one list.
      const goal = mode === "goal" ? ({ win: 1, young: 1, picks: 1, tax: 1 }[opts.goal] ? opts.goal : "win") : null;
      // the buyer's limits, getting a player: its payroll this season after the deal at most a line (under: "tax", "a1"
      // or "a2"), none of its first-round picks or swaps (noFirsts), none of its young players (keepYoung)
      const lim = goal === "tax" ? CBA.tax(0) : (one || goal) && { tax: 1, a1: 1, a2: 1 }[opts.under] ? CBA.levelAmt(opts.under, 0) : Infinity;
      const noFirsts = !!((target || goal) && opts.noFirsts), keepYoung = !!((target || goal) && opts.keepYoung);
      // closest: for a player nobody can meet the price on (a contender's star), the best offer each team could make
      // and still come out ahead itself. His team says no to all of them; the list shows how far short the league is.
      const closest = !!(opts.closest && forced);
      const ctxA = H.teamCtx(A), payA = H.payroll(A, 0);
      const dvMemo = new Map(), dv = (c, m) => { if (m.kind === "c") return m.amt || 0; const k = c + m.id; let v = dvMemo.get(k); if (v === undefined) { v = H.dealValue(c, m); dvMemo.set(k, v); } return v; };
      const util = (c, moves) => H.dealUtility(c, moves, dv), poolMemo = {};
      // players who can't be traded yet count if they can be within six weeks (summer signings on Dec. 15): those deals
      // come back marked with the date they work from
      const soon = (() => { const d = new Date(asOf + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + 45); return d.toISOString().slice(0, 10); })();
      const roster = c => Object.values(W.P).filter(q => q.t === c && !q.two && H.salary(q, 0) > 0 && !(q.tradeOk && soon < q.tradeOk) && !(q.noTrade && soon < q.noTrade));
      // a team's core: its three best players by rating (an injured star is still core) and its three biggest contributors now
      // (plus young players a team just paid like cornerstones: 27 or under on 25% of the cap or more)
      const core = c => { const r = roster(c); return new Set(r.slice().sort((a, b) => H.rating(b, 0) - H.rating(a, 0)).slice(0, 3).concat(r.slice().sort((a, b) => contrib(b) - contrib(a)).slice(0, 3), r.filter(q => q.age <= 27 && Math.max(H.salary(q, 0), H.salary(q, 1)) >= 0.25 * CBA.cap(0))).map(q => q.id)); };
      // (getting a player, the buyer's seconds through 2032 too: a role player is usually bought with a few of them)
      const picks = c => H.picksOf(c).filter(pk => !pk.locked && !pk.frozen && (pk.r === 1 || target && c === A ? pk.y <= 2032 : pk.y <= 2028));
      const salOK = (outA, inA, B) => {           // quick salary check for both sides (the full rules run on the shortlist)
        const S = sum(outA.map(q => H.salary(q, 0))), T = sum(inA.map(q => H.salary(q, 0)));
        const kA = sum(outA.map(q => H.kicker(q))), kB = sum(inA.map(q => H.kicker(q)));
        const payB = H.payroll(B, 0), postB = payB - T + S + kA, postA = payA - S + T + kB;
        const okB = !outA.length && !inA.length ? false : (postB <= CBA.cap(0) || S + kA <= (T > 0 ? CBA.matchMax(T, 0, CBA.status(postB, 0)) : 0) || S === 0);
        const okA = postA <= CBA.cap(0) || T + kB <= (S > 0 ? CBA.matchMax(S, 0, CBA.status(postA, 0)) : 0) || T === 0
          || (S === 0 && (W.T[A].tpes || []).some(x => x.amt >= T + kB));   // (a trade exception takes salary back with nothing out)
        const okB2 = okB || (T === 0 && (W.T[B].tpes || []).some(x => x.amt >= S + kA));   // (and the other team's, the same way)
        return okA && okB2;
      };
      const combos = (pool, max) => {
        const out = [], n = pool.length;
        for (let a = 0; a < n; a++) { out.push([pool[a]]); if (max < 2) continue;
          for (let b = a + 1; b < n; b++) { out.push([pool[a], pool[b]]); if (max < 3) continue;
            for (let c = b + 1; c < n; c++) out.push([pool[a], pool[b], pool[c]]); } }
        return out;
      };
      const mv = (list, from, to) => list.map(q => ({ kind: "p", id: q.id, from, to }));
      const nRoster = {}; for (const c of codes) nRoster[c] = roster(c).length;
      const rosterOK = moves => {
        const d = {};
        for (const m of moves) if (m.kind === "p") { d[m.from] = (d[m.from] || 0) - 1; d[m.to] = (d[m.to] || 0) + 1; }
        // (getting a player, the buyer can drop to 12: it signs a minimum player to fill the spot)
        return Object.keys(d).every(c => nRoster[c] + d[c] <= 15 && nRoster[c] + d[c] >= (one && c === A ? 12 : 13));
      };
      // Stepien rule: never leave a team without a first-round pick in back-to-back future drafts
      const stepMemo = {};
      const stepienOK = (c, moves) => {
        const ks = moves.filter(m => m.kind === "k");
        const key = c + ks.map(m => m.id + m.from + m.to).sort().join();
        if (key in stepMemo) return stepMemo[key];
        return (stepMemo[key] = stepienOK0(c, ks));
      };
      const stepienOK0 = (c, ks) => {
        // like the trade check: a team that sends a first can't be left with back-to-back years missing one, in any way its picks could convey
        if (!ks.some(m => m.from === c && W.picks.find(x => x.id === m.id).r === 1)) return true;
        return L.stepienAll(W, c, ks.filter(m => m.from === c).map(m => m.id), ks.filter(m => m.to === c).map(m => m.id)).ok;
      };
      // Win-win deals are ranked by what the side that gains less gains, which put end-of-bench swaps on top: two
      // minimum players for two others clears both floors easily. A deal that moves a real rotation player or a first
      // counts in full; one that only shuffles the bench counts half, with the steps between by its biggest piece.
      const dealWeight = moves => {
        let head = 0, firsts = 0;
        for (const m of moves) { if (m.kind === "p") head = Math.max(head, contrib(W.P[m.id])); else if (m.kind === "k" && (H.pickById(m.id) || {}).r === 1) firsts++; }
        return 0.5 + 0.5 * Math.min(1, (head + 0.5 * firsts) / 1.5);
      };
      const cands = [];
      const coreA = core(A);
      // the most team A will give up beyond what it gets, by its own goals: buying, up to $15M. Getting a player it asked
      // for, no limit: it wants him, his team has to come out ahead, and the list shows what that costs, cheapest
      // first, each deal with its overpay on it
      const floorOf = () => mode === "buy" ? -15e6 : target ? -Infinity : 1e6;
      const dbg = H._dealDbg = { combos: 0, sal: 0, floors: 0 };
      const headOf = c => { if (target) { const o = c.moves.filter(m => m.kind === "p" && m.from === A).map(m => W.P[m.id]).sort((x, y) => H.tradeValue(y) - H.tradeValue(x))[0]; return o ? o.id : "picks"; } const best = (dir) => c.moves.filter(m => m.kind === "p" && m[dir] === A).map(m => W.P[m.id]).sort((x, y) => H.tradeValue(y) - H.tradeValue(x))[0]; const h = best("to") || best("from"); return c.team + ":" + (h ? h.id : ""); };
      // ---------- getting one player: every kind of construction, from deals his team jumps at to long shots ----------
      // Kinds: picks (the least salary that works, picks for the value), players (players carry it), a swap (a
      // first-round swap closes the gap) and a bad contract (A takes back one of his team's deals it would rather
      // shed, the way the Pelicans took Terance Mann's from the Nets for Trey Murphy in Dec. 2026). Each package
      // is tried alone and with A's picks added a step at a time (best seconds first, then its cheapest first, or a
      // swap), so the same players show up at several prices. How readily his team says yes is its gain on the deal
      // over what he's worth to it: an easy yes, a likely yes, a coin flip or a long shot.
      // (his worth to the team that would part with him or pay for him: its gain over that is how readily it says yes)
      const scaleOf = B => Math.max(5e6, Math.abs(H.teamPV(one, target ? target.t : B)));
      const accTier = acc => acc >= 0.6 ? 0 : acc >= 0.2 ? 1 : acc >= -0.1 ? 2 : 3;
      const getCands = [];
      const isBad = (q, c) => H.teamPV(q, c) < -1.5e6 && H.salary(q, 1) > 0;
      const perTeamGet = B => {
        if (B === A || (target && B !== target.t)) return;
        // the buyer pays (players and picks); the seller sends him, maybe with a bad contract it sheds or salary it
        // throws in. Getting a player, A is the buyer; selling one, the other team is.
        const buyer = target ? A : B, seller = target ? B : A;
        const coreBuy = core(buyer), coreSell = core(seller), rBuy = roster(buyer), rSell = roster(seller);
        if (!rSell.includes(one)) return;                      // can't be traded within six weeks
        const poolBuy = rBuy.filter(q => !coreBuy.has(q.id) && !(buyer === A && keepYoung && isYoung(q))).sort((a, b) => H.salary(b, 0) - H.salary(a, 0)).slice(0, target ? 13 : 9);
        const others = rSell.filter(q => q !== one && !coreSell.has(q.id) && !(seller === A && keepYoung && isYoung(q)));
        // the seller's contracts it would rather be rid of: worth less than nothing to it, with money past this season
        const bad = others.filter(q => isBad(q, seller)).sort((a, b) => H.teamPV(a, seller) - H.teamPV(b, seller)).slice(0, target ? 3 : 2);
        // salary the seller would throw in: contracts worth about nothing to it either way, never its young players
        const filler = others.filter(q => !bad.includes(q) && !isYoung(q) && Math.abs(H.teamPV(q, seller)) < 3e6).sort((a, b) => H.salary(b, 0) - H.salary(a, 0)).slice(0, target ? 3 : 2);
        const sellSets = [[one]].concat(bad.map(q => [one, q]), filler.map(q => [one, q]));
        const buySets = [[]].concat(combos(poolBuy, 3));
        // long shots: one of the buyer's own young core (27 or under) for a player worth more in a trade, alone or with
        // one of its bigger salaries. Teams rarely move those players, but they do (New Orleans sent Trey Murphy for
        // Michael Porter Jr., Dec. 2026); these deals say so and sit with the rest of their kind.
        const coreOut = target && buyer === A && !keepYoung ? rBuy.filter(q => coreBuy.has(q.id) && q.age <= 27 && H.tradeValue(q) < H.tradeValue(one)).sort((a, b) => H.tradeValue(b) - H.tradeValue(a)).slice(0, 3) : [];
        for (const q of coreOut) { buySets.push([q]); for (const x of poolBuy.slice(0, 4)) buySets.push([q, x]); }
        // the buyer's pick steps: its best seconds by what they're worth to the seller, then its cheapest firsts, or a swap
        const nf = noFirsts && buyer === A;
        const pk = picks(buyer).filter(x => x.r === 2 || !nf).map(x => ({ m: { kind: "k", id: x.id, from: buyer, to: seller }, r: x.r })).map(x => Object.assign(x, { v: dv(seller, x.m) })).filter(x => x.v > 0.5e6);
        const seconds = pk.filter(x => x.r === 2).sort((a, b) => b.v - a.v).slice(0, 3).map(x => x.m), firsts = pk.filter(x => x.r === 1).sort((a, b) => a.v - b.v).slice(0, 2).map(x => x.m);
        const swaps = nf ? [] : [2027, 2028, 2029, 2030, 2031, 2032].map(y => ({ kind: "s", id: `${y}-1-${buyer}`, from: buyer, to: seller })).filter(m => H.swapOf(m).ok).map(m => ({ m, v: dv(seller, m) })).filter(x => x.v > 1e6).sort((a, b) => a.v - b.v).slice(0, 1).map(x => x.m);
        const stepList = [[]];
        for (let k = 1; k <= seconds.length; k++) stepList.push(seconds.slice(0, k));
        if (firsts[0]) for (let k = 0; k <= Math.min(2, seconds.length); k++) stepList.push([firsts[0]].concat(seconds.slice(0, k)));
        if (firsts.length > 1) stepList.push(firsts.slice(0, 2));
        for (const sw of swaps) for (let k = 0; k <= Math.min(2, seconds.length); k++) stepList.push([sw].concat(seconds.slice(0, k)));
        const scale = scaleOf(B), seen = new Set();
        for (const bs of buySets) for (const ss of sellSets) {
          const outA = target ? bs : ss, inA = target ? ss : bs;
          dbg.combos++;
          if (outA.length + inA.length > 5 || !salOK(outA, inA, B)) continue;
          if (lim < Infinity && H.payroll(A, 0) - sum(outA.map(q => H.salary(q, 0))) + sum(inA.map(q => H.salary(q, 0) + H.kicker(q))) > lim) continue;
          const base = mv(outA, A, B).concat(mv(inA, B, A));
          if (!rosterOK(base)) continue;
          if (inA.some(q => (q.noBack || []).some(x => x.team === A)) || outA.some(q => (q.noBack || []).some(x => x.team === B))) continue;
          // a team trying to win now doesn't buy a player out for the season
          if (give && H.teamCtx(B).tier !== "rebuild" && give.injury && give.injury.season) continue;
          dbg.sal++;
          // a bad contract A takes back, or one it sheds
          const takes = inA.some(q => isBad(q, B)), sheds = outA.some(q => q !== one && isBad(q, A));
          for (const st of stepList) {
            const moves = base.concat(st);
            if (st.length && !stepienOK(buyer, moves)) continue;
            const key = moves.map(m => m.id).sort().join();
            if (seen.has(key)) continue; seen.add(key);
            const uA = util(A, moves), uB = util(B, moves), acc = uB.u / scale;
            if (acc < -0.4) continue;
            if (goal === "win" && uA.dw <= 0.15) continue;      // win now: only deals that add to this season
            // what kind of deal: a bad contract taken back or shed, a swap, or picks or players by which carries more of the payment
            const pv = sum(moves.filter(m => m.to === seller && m.kind === "p").map(m => Math.max(0, dv(seller, m)))), kv = sum(moves.filter(m => m.to === seller && m.kind !== "p").map(m => dv(seller, m)));
            const kind = outA.some(q => coreOut.includes(q)) ? "core" : takes ? "bad" : sheds ? "dump" : st.some(m => m.kind === "s") ? "swap" : kv > pv ? "picks" : "players";
            getCands.push({ team: B, moves, uA, uB, acc, tier: accTier(acc), kind, pkg: B + ":" + outA.map(q => q.id).sort().join() + "|" + inA.map(q => q.id).sort().join(), score: uA.u, seed: one.id, dir: target ? "get" : "give", scale });
          }
        }
      };
      const finishGet = () => {
        // a shortlist: in each acceptability tier and kind, the cheapest few for A, each a different player package
        const cell = {};
        getCands.sort((x, y) => y.uA.u - x.uA.u);
        const short = [];
        for (const c of getCands) {
          const k = c.tier + c.kind, l = cell[k] || (cell[k] = []);
          // (selling, a different buying team each time)
          const sells = c.dir === "give";
          if (l.length >= (goal ? 6 : sells ? 4 : 3) || l.some(o => o.pkg === c.pkg || (sells && !goal && o.team === c.team) || (goal && o.seed === c.seed && o.team === c.team))) continue;
          l.push(c); short.push(c);
        }
        // the full season simulation on the shortlist (as on the trade card), then the tiers again
        const out = [];
        for (const c of short) {
          const sm = H.tradeSummary({ teams: [A, c.team], moves: c.moves }, { quick: true });
          const re = (team, u) => { const x = sm[team], dw = x.winsAfter - x.winsBefore, wn = H.winNow(team, dw, (x.titleAfter ?? 0) - (x.titleBefore ?? 0), (x.poAfter ?? 0) - (x.poBefore ?? 0)); return Object.assign({}, u, { dw, wn, u: u.value + wn + u.tax + (u.line || 0), gross: (u.ag || 0) + Math.abs(wn) + Math.abs(u.tax) + Math.abs(u.line || 0) }); };
          const uA = re(A, c.uA), uB = re(c.team, c.uB), acc = uB.u / c.scale;
          if (acc < -0.4) continue;
          if (goal === "win" && uA.dw <= 0.05) continue;          // win now: a deal that adds to this season
          const chk = H.checkTrade({ teams: [A, c.team], moves: c.moves });
          if (!chk.ok || [A, c.team].some(x => chk.teams[x].waive > 0)) continue;
          if (lim < Infinity && chk.teams[A].P2 > lim) continue;
          const solA = chk.teams[A].sol || {}, how = (solA.subs || []).some(x => x.tpe) ? "tpe" : solA.room ? "room" : "match";
          const after = [A, c.team].map(x => chk.teams[x].after).filter(Boolean).sort().pop() || null;
          out.push(Object.assign({}, c, { uA, uB, acc, tier: accTier(acc), how, after, tierA: ctxA.tier, tierB: H.teamCtx(c.team).tier, score: uA.u }));
        }
        // most acceptable first; in a tier, two of each kind at most, cheapest for A first, each package once
        out.sort((x, y) => (x.tier - y.tier) || (y.uA.u - x.uA.u));
        const fin = [], n = {}, pk = new Set(), tm = new Set();
        for (const c of out) {
          // (a goal: two of each kind in a tier, each built on a different player)
          const k = c.tier + c.kind, tk = goal ? c.tier + c.seed : c.tier + c.kind + c.team;
          if ((n[k] || 0) >= 2 || pk.has(c.tier + c.pkg) || ((give || goal) && tm.has(tk))) continue;
          if (goal && fin.length >= 20) break;
          tm.add(tk);
          n[k] = (n[k] || 0) + 1; pk.add(c.tier + c.pkg); fin.push(c);
        }
        return fin;
      };
      let seeds = null;
      const goalSeeds = () => {
        const rA = roster(A), cands = [];
        if (goal === "win" || goal === "young") {
          // others' players worth most to A: for now, rotation players by the wins they'd add and their worth to A; for
          // later, young players by their worth to A. Never another team's core, and only ones tradable soon.
          const pool = Object.values(W.P).filter(q => q.t !== A && W.T[q.t] && !q.two && H.salary(q, 0) > 0 && !(q.injury && q.injury.season) && (goal === "young" ? isYoung(q) : H.mpgAt(q, 0) >= 18 && contrib(q) > 0) && !core(q.t).has(q.id) && roster(q.t).includes(q));
          const sc = q => goal === "win" ? H.teamPV(q, A) + 5e6 * contrib(q) : H.teamPV(q, A);
          pool.sort((a, b) => sc(b) - sc(a)).slice(0, 16).forEach(q => cands.push({ p: q, dir: "get" }));
        } else if (goal === "picks") {
          rA.filter(q => q.age >= 27 && H.mpgAt(q, 0) >= 10 && H.tradeValue(q) > 0).sort((a, b) => H.tradeValue(b) - H.tradeValue(a)).slice(0, 4).forEach(q => cands.push({ p: q, dir: "give" }));
        } else if (goal === "tax" && H.payroll(A, 0) > CBA.tax(0)) {
          // the contracts it gives up least for: worth to it per dollar, lowest first, big enough to matter
          const over = H.payroll(A, 0) - CBA.tax(0);
          rA.filter(q => H.salary(q, 0) >= Math.min(over, 3e6)).sort((a, b) => H.teamPV(a, A) / H.salary(a, 0) - H.teamPV(b, A) / H.salary(b, 0)).slice(0, 5).forEach(q => cands.push({ p: q, dir: "give" }));
        }
        return cands;
      };
      const perTeam = B => {
        if (goal) {
          if (!seeds) seeds = goalSeeds();
          for (const x of seeds) {
            if (x.dir === "get" && B !== x.p.t) continue;
            target = x.dir === "get" ? x.p : null; give = x.dir === "give" ? x.p : null; one = x.p;
            perTeamGet(B);
          }
          target = give = one = null;
          return;
        }
        if (one) return perTeamGet(B);
        if (B === A) return;
        const ctxB = H.teamCtx(B), coreB = core(B), rB = roster(B), rA = roster(A);
        if (mode === "sell" && ctxB.tier === "rebuild") return;      // sellers sell to teams trying to win
        if (mode === "buy" && ctxB.tier === "contend") return;       // buyers buy from teams that aren't
        if (target && !rB.includes(target)) return;              // can't be traded within six weeks
        // what A puts on the table
        let outSets;
        // (all of A's players outside its core, cheap ones included: a team over the apron can only match salary one for one)
        if (target) outSets = [[]].concat(combos(rA.filter(q => !coreA.has(q.id) && !(keepYoung && isYoung(q))).sort((a, b) => H.salary(b, 0) - H.salary(a, 0)).slice(0, 13), 3));
        else if (forced) outSets = [[forced]].concat(rA.filter(q => q.id !== forced.id && !coreA.has(q.id) && !(isYoung(q) && ctxA.tier !== "contend")).sort((a, b) => H.salary(a, 0) - H.salary(b, 0)).slice(0, 6).map(q => [forced, q]));
        else if (mode === "sell") outSets = rA.filter(q => q.age >= 27 && H.rating(q, 0) >= 0 && H.mpgAt(q, 0) >= 15).map(q => [q]);
        else outSets = combos(rA.filter(q => !coreA.has(q.id)).sort((a, b) => H.salary(b, 0) - H.salary(a, 0)).slice(0, 9), 2);
        // what B could send
        let inPool;
        if (target) inPool = null;
        else if (mode === "buy") inPool = rB.filter(q => H.rating(q, 0) >= 0.8 && H.mpgAt(q, 0) >= 18 && !isYoung(q)).sort((a, b) => contrib(b) - contrib(a)).slice(0, 5);
        else if (mode === "sell") {
          const nc = rB.filter(q => !coreB.has(q.id));
          const filler = nc.slice().sort((a, b) => H.salary(b, 0) - H.salary(a, 0)).slice(0, 6), young = nc.filter(q => isYoung(q) && !filler.includes(q)).sort((a, b) => blendV(b) - blendV(a)).slice(0, 4);
          inPool = filler.concat(young);
        }
        else {
          // the biggest salaries (where most deals start) plus the players worth most to A, whatever they're paid: a
          // team near a hard cap can't take back a big salary. A team's young core (top three, 27 or under) isn't on
          // the table in a deal it's meant to like; its veteran stars can be.
          const pool = rB.filter(q => H.mpgAt(q, 0) >= 10 && !(coreB.has(q.id) && q.age <= 27)), big = pool.slice().sort((a, b) => H.salary(b, 0) - H.salary(a, 0)).slice(0, 7);
          inPool = big.concat(pool.filter(q => !big.includes(q)).sort((a, b) => H.teamPV(b, A) - H.teamPV(a, A)).slice(0, 6));
        }
        // (getting a player: him alone, or him with one of his team's spare salaries, which can make the money work)
        const inSets = target ? [[target]].concat(rB.filter(q => q !== target && !coreB.has(q.id)).sort((a, b) => H.salary(b, 0) - H.salary(a, 0)).slice(0, 4).map(q => [target, q]))
          : mode === "sell" ? combos(inPool, 3) : combos(inPool, 2);
        const best = [];
        for (const outA of outSets) for (const inA of inSets) {
          dbg.combos++;
          if (!salOK(outA, inA, B)) continue;
          if (lim < Infinity && H.payroll(A, 0) - sum(outA.map(q => H.salary(q, 0))) + sum(inA.map(q => H.salary(q, 0) + H.kicker(q))) > lim) continue;
          if (outA.length + inA.length > 5) continue;
          dbg.sal++;
          let moves = mv(outA, A, B).concat(mv(inA, B, A));
          if (!rosterOK(moves)) continue;
          // a team trying to win now doesn't trade for a player who's out for the season (a rebuilding team might, as salary)
          if ((ctxA.tier !== "rebuild" && inA.some(q => q !== target && q.injury && q.injury.season)) || (ctxB.tier !== "rebuild" && outA.some(q => q.injury && q.injury.season))) continue;
          if (inA.some(q => (q.noBack || []).some(x => x.team === A)) || outA.some(q => (q.noBack || []).some(x => x.team === B))) continue;
          let uA = util(A, moves), uB = util(B, moves);
          // sweeteners: the side short of what it needs adds picks (and, buying, a young player) until it's there
          const sweeten = (payer, other, need, max = 3) => {
            // picks, plus first-round swaps (often the cheapest way to close a small gap)
            const pk0 = poolMemo[payer + other] || (poolMemo[payer + other] = picks(payer).map(pk => ({ m: { kind: "k", id: pk.id, from: payer, to: other } }))
              .concat([2027, 2028, 2029, 2030, 2031, 2032].map(y => ({ m: { kind: "s", id: `${y}-1-${payer}`, from: payer, to: other } })).filter(x => H.swapOf(x.m).ok))
              .map(x => Object.assign(x, { v: dv(other, x.m) })).filter(x => x.v > 1e6));
            const hasSwap = moves.some(m => m.kind === "s");       // one swap a deal at most: they're a garnish, not the meal
            const pool = pk0.filter(x => !moves.some(m => m.id === x.m.id) && !(x.m.kind === "s" && (hasSwap || !H.swapOf(x.m, moves).ok))
              && !(noFirsts && payer === A && (x.m.kind === "s" || (H.pickById(x.m.id) || {}).r === 1)))
              .concat(mode === "buy" && payer === A ? rA.filter(q => isYoung(q) && !coreA.has(q.id) && !outA.includes(q)).map(q => ({ m: { kind: "p", id: q.id, from: A, to: other } })).map(x => Object.assign(x, { v: dv(other, x.m) })).filter(x => x.v > 1e6) : [])
              .sort((x, y) => x.v - y.v);
            let added = 0;
            // picks first; a swap only when picks alone can't close the gap (the second pass), and never more than one.
            // Getting a player, seconds before firsts: the buyer tries to close the gap with seconds alone, then opens up its firsts
            const r2 = y => y.m.kind === "k" && (H.pickById(y.m.id) || {}).r === 2;
            for (const phase of target && payer === A ? ["2nd", "pick", "swap"] : ["pick", "swap"]) while (need() > 0 && added < max && pool.length) {
              const swaps = phase === "swap";
              // the smallest piece that covers the gap, else the biggest one: checked lazily, since the rules are the slow part
              const gap = need(), ok = y => { const t = moves.concat([y.m]); return rosterOK(t) && stepienOK(payer, t); };
              let x = null;
              const live = phase === "2nd" ? pool.filter(r2) : !swaps || moves.some(m => m.kind === "s") ? pool.filter(y => y.m.kind !== "s") : pool.filter(y => y.m.kind === "s");
              for (const y of live) if (y.v >= gap && ok(y)) { x = y; break; }
              if (!x) for (let k = live.length - 1; k >= 0; k--) if (live[k].v < gap && ok(live[k])) { x = live[k]; break; }
              if (!x) break;
              pool.splice(pool.indexOf(x), 1); moves = moves.concat([x.m]); added++;
              uA = util(A, moves); uB = util(B, moves);
            }
          };
          // the other team's floor. Win-win and the goal searches want it clearly ahead ($1M). Going after or shopping one
          // player, it can come out up to $3M behind: real trades land near even (the four graded this season all had
          // one side $1-11M behind on this model), and $1M either way is inside the model's error, so a $1M floor kept
          // deals like the Murphy-for-Porter trade (Brooklyn at -$1.1M) off the list.
          const floorB = target || give ? -3e6 : 1e6, floorA = floorOf();
          if (uB.u < floorB) sweeten(A, B, () => floorB - uB.u);
          if (closest) {
            // the other team adds up to five picks, then takes back what would leave it behind on the deal
            const base = moves.length;
            if (uA.u < floorA) sweeten(B, A, () => floorA - uA.u, 5);
            while (uB.u < floorB && moves.length > base) { moves = moves.slice(0, -1); uA = util(A, moves); uB = util(B, moves); }
          }
          else if (target) { /* A pays what it takes: nothing more to add */ }
          else if (mode === "sell" || mode === "win") {
            if (uA.u < floorA) sweeten(B, A, () => floorA - uA.u);
            // a seller asks for more while the buyer still comes out ahead
            if (mode === "sell" && uA.u >= floorA && uB.u >= floorB) {
              // a seller asks for picks while the buyer still comes out ahead: biggest that fits first, up to three
              const extra = picks(B).filter(pk => !moves.some(m => m.kind === "k" && m.id === pk.id)).map(pk => ({ kind: "k", id: pk.id, from: B, to: A })).sort((x, y) => dv(A, y) - dv(A, x));
              let n = 0;
              for (const m of extra) {
                if (n >= 3) break;
                const t = moves.concat([m]);
                if (!stepienOK(B, t)) continue;
                const ub = util(B, t);
                if (ub.u >= 3e6) { moves = t; uB = ub; uA = util(A, moves); n++; }
              }
            }
          }
          if ((!closest && uA.u < floorA) || uB.u < floorB) continue;
          // a contender doesn't get worse this season in a deal it calls a win; a buyer's seller can, a seller's buyer can't
          if (mode === "win" && ((!closest && ctxA.tier === "contend" && uA.dw < -0.3) || (ctxB.tier === "contend" && uB.dw < -0.3))) continue;
          if (mode === "sell" && uB.dw < 0) continue;
          dbg.floors++;
          if (mode === "buy" && uA.dw < 0.5) continue;
          const score = target ? uA.u : closest ? uA.u : mode === "buy" ? uA.dw * 10e6 + uA.u : mode === "sell" ? uA.value : Math.min(uA.u, uB.u) * dealWeight(moves);
          best.push({ team: B, moves, uA, uB, score });
        }
        best.sort((x, y) => y.score - x.score);
        let kept = 0;
        const perHead = {};
        for (const c of best) {
          if (kept >= (closest ? 1 : target ? 40 : 5)) break;      // five a team, two a headliner: some fall out later on the full rules
          if (!closest && (perHead[headOf(c)] || 0) >= 2) continue;
          if (cands.some(o => o.team === B && o.moves.filter(m => m.kind === "p").map(m => m.id).sort().join() === c.moves.filter(m => m.kind === "p").map(m => m.id).sort().join())) continue;
          perHead[headOf(c)] = (perHead[headOf(c)] || 0) + 1;
          cands.push(c); kept++;
        }
      };
      const finish = () => {
      if (one || goal) return finishGet();
      cands.sort((x, y) => y.score - x.score);
      // the quick wins estimate finds candidates; the shortlist gets the full season simulation (the trade card's), and
      // the floors and the contender rule apply again on those wins
      const fl = { A: floorOf(), B: 1e6 };
      const rescored = [];
      for (const c of cands.slice(0, 48)) {
        const sm = H.tradeSummary({ teams: [A, c.team], moves: c.moves }, { quick: true });
        const re = (team, u) => { const x = sm[team], dw = x.winsAfter - x.winsBefore, wn = H.winNow(team, dw, (x.titleAfter ?? 0) - (x.titleBefore ?? 0), (x.poAfter ?? 0) - (x.poBefore ?? 0)); return Object.assign({}, u, { dw, wn, u: u.value + wn + u.tax + (u.line || 0), gross: (u.ag || 0) + Math.abs(wn) + Math.abs(u.tax) + Math.abs(u.line || 0) }); };
        const uA = re(A, c.uA), uB = re(c.team, c.uB), tierB = H.teamCtx(c.team).tier;
        if ((!closest && uA.u < fl.A) || uB.u < fl.B) continue;
        if (mode === "win" && ((!closest && ctxA.tier === "contend" && uA.dw < -0.3) || (tierB === "contend" && uB.dw < -0.3))) continue;
        if (mode === "sell" && uB.dw < 0) continue;
        if (mode === "buy" && uA.dw < 0.5) continue;
        rescored.push(Object.assign({}, c, { uA, uB, score: target ? uA.u : closest ? uA.u : mode === "buy" ? uA.dw * 10e6 + uA.u : mode === "sell" ? uA.value : Math.min(uA.u, uB.u) * dealWeight(c.moves) }, closest ? { short: Math.max(0, fl.A - uA.u) } : {}));
      }
      rescored.sort((x, y) => y.score - x.score);
      const out = [];
      // One deal per headliner, and three per partner at most: a third of the list used to be the same trade again
      // with a different minimum contract attached (Boston's top three were all Ty Jerome from Memphis). The
      // headliner is the best player the team gets, or the best one it sends when it only gets picks back.
      const heads = new Set(), perPartner = {};
      for (const c of rescored) {
        if (out.length >= (closest ? 6 : target ? 8 : 12)) break;
        const hk = headOf(c);
        if (!closest && (heads.has(hk) || (!target && (perPartner[c.team] || 0) >= 3))) continue;
        // the full rules; the only thing allowed to bend is a date (Dec. 15, the two-month aggregation wait)
        const chk = H.checkTrade({ teams: [A, c.team], moves: c.moves });
        const waive = [A, c.team].some(x => chk.teams[x].waive > 0);
        if (lim < Infinity && chk.teams[A].P2 > lim) continue;
        if (!chk.ok || waive) { (dbg.fails = dbg.fails || []).push([A, c.team].map(x => chk.teams[x].msgs.join("; ")).join(" || ")); continue; }
        const after = [A, c.team].map(x => chk.teams[x].after).filter(Boolean).sort().pop() || null;
        heads.add(hk); perPartner[c.team] = (perPartner[c.team] || 0) + 1;
        // how A makes the money work: a trade exception, cap room, or matching salaries
        const solA = chk.teams[A].sol || {}, how = (solA.subs || []).some(x => x.tpe) ? "tpe" : solA.room ? "room" : "match";
        out.push(Object.assign({ tierA: ctxA.tier, tierB: H.teamCtx(c.team).tier, after, how }, c));
      }
      return out;
      };
      // async: work through the league a few teams at a time so the page stays responsive (resolves to the same list)
      if (async) return new Promise(res => {
        let i = 0;
        const step = () => { const t = Date.now(); while (i < codes.length && Date.now() - t < 35) perTeam(codes[i++]); if (i < codes.length) setTimeout(step, 0); else setTimeout(() => res(finish()), 0); };
        step();
      });
      for (const B of codes) perTeam(B);
      return finish();
    };
    // Which of a team's first-round picks it could trade on their own, and why the rest can't go
    H.firstsStatus = c => {
      const ok = [], blocked = [];
      for (const pk of H.picksOf(c).filter(x => x.r === 1)) {
        if (pk.frozen) { blocked.push({ pk, why: "frozen (second apron)" }); continue; }
        const st = L.stepienAll(W, c, [pk.id], []);
        if (!st.ok) blocked.push({ pk, why: st.why.replace(" (Stepien rule)", "") }); else ok.push(pk);
      }
      return { ok, blocked };
    };
    // How many firsts a team could trade in one deal (the deadline page): its tradable firsts, added one at a time while
    // the Stepien check still passes with all of them gone, latest year first or earliest first, whichever goes further
    H.firstsAtOnce = c => cache("f1x" + c, () => {
      const ok = H.firstsStatus(c).ok, run = list => { const out = []; for (const pk of list) if (L.stepienAll(W, c, out.concat(pk).map(x => x.id), []).ok) out.push(pk); return out; };
      const a = run(ok.slice().sort((x, y) => y.y - x.y)), b = run(ok.slice().sort((x, y) => x.y - y.y));
      return b.length > a.length ? b : a;
    });
    // For the badge: "Out for the season", "Out, back about Dec. 15", "Day-to-day"
    H.injuryTag = p => {
      const j = p && p.injury; if (!j) return null;
      const share = outShare(p);
      const label = j.season ? "Out for season" : /^out$/i.test(j.st) ? "Out" : j.st || "Injured";
      // the game designation: ESPN's feed only says Out or Day-To-Day, so the latest note decides (it's usually newer:
      // "questionable to play Sunday", "won't play"); a long absence stays Out whatever the note says
      const n = String(j.note || "").toLowerCase(), far = !j.guess && j.back && j.back > asOf && (Date.parse(j.back) - Date.parse(asOf)) / 864e5 > 4;
      // a one-game ruling from an earlier day is spent: he's a question mark until the report says otherwise
      const code = j.season || far ? "O" : j.one && j.date && j.date < asOf ? "Q" : /\bprobable\b/.test(n) ? "P" : /\bdoubtful\b/.test(n) ? "D" : /\bquestionable\b|game-time decision/.test(n) ? "Q" : /^out$/i.test(j.st) || /won'?t play|will (miss|not play|sit)|\bout\b/.test(n) ? "O" : "Q";
      return { label, code, season: j.season, share, dtd: !/^out$/i.test(j.st) && !j.season, note: j.note, date: j.date, back: j.season ? null : j.back, guess: !!j.guess };
    };
    H.findPlayer = id => W.P[id] || null;
    H.teamPlayers = code => Object.values(W.P).filter(p => p.t === code);
    H.darkoThrough = (inp.darko && inp.darko.through) || null;
    // Lineups (tools/nba_lineups.py): pbpstats keys players by NBA id and teams by its own abbreviations (BKN, PHX),
    // so players join through the ratings' NBA ids, then by name, and each team goes to the hub code most of its
    // players are on
    H.lu = inp.lineups && inp.lineups.teams ? inp.lineups : null;
    if (H.lu) {
      const byNba = {}, byKey = {};
      if (H.adv) for (const r of H.adv.players) if (r.nba && r.id) byNba[String(r.nba)] = r.id;
      for (const p of Object.values(W.P)) { const k = NC.nameKeys(p.id)[0]; byKey[k] = byKey[k] ? "?" : p.id; }
      H.luIds = {};
      for (const [nid, nm] of Object.entries(H.lu.names || {})) {
        const k = byNba[nid] || keysOf(nm).map(x => byKey[x]).find(x => x && x !== "?");
        if (k) H.luIds[nid] = k;
      }
      H.luTeams = {};
      for (const [ab, t] of Object.entries(H.lu.teams)) {
        const votes = {};
        for (const nid of Object.keys(t.onoff || {})) { const p = W.P[H.luIds[nid]]; if (p) votes[p.t] = (votes[p.t] || 0) + (t.onoff[nid][0] || 0); }
        const code = Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0];
        if (code) { t.code = code; H.luTeams[code] = t; }
      }
      // Ratings vs. results: this season's minutes times each player's impact rating, added up the way a lineup's
      // ratings add to its net rating, against what the team has actually done (every lineup's points per 100)
      H.teamCheck = code => cache("tc" + code, () => {
        const t = H.luTeams[code], av = (stats.avg && stats.avg[String(2027)]) || {};
        if (!t || !t.tot || !t.tot[1]) return null;
        const teamMin = t.tot[0], rows = [];
        let implied = 0;
        for (const p of Object.values(W.P)) {
          if (p.t !== code) continue;
          const a = av[p.id]; if (!a || !a[0]) continue;
          const share = a[0] * a[1] / teamMin, r = H.rating(p, 0);
          implied += r * share; rows.push({ p, share, r, add: r * share });
        }
        const actual = (t.tot[3] / t.tot[1] - t.tot[4] / t.tot[2]) * 100;
        return { implied, actual, gap: actual - implied, poss: t.tot[1], games: Math.round(teamMin / 48), rows: rows.sort((a, b) => b.share - a.share) };
      });
      // on/off on each player: his current team's numbers (a traded player keeps his biggest sample)
      for (const t of Object.values(H.luTeams)) for (const [nid, v] of Object.entries(t.onoff)) {
        const p = W.P[H.luIds[nid]];
        if (p && (!p.oo || p.oo[1] < v[1])) p.oo = v;
      }
    }
    // Second-rounders that turn on whether a first conveys somewhere else. Whoever's likelier to get it holds it, worked
    // out the first time anything asks who owns it (it takes the season projections, which a page may not need), and
    // the note gives the odds.
    H.assignGroup = assignGroup;
    const condShare = (gid, id, team, N) => {
      const g = W.pickGroups.find(x => x.id === gid); if (!g) return null;
      const samp = g.picks.map(i => { const q = W.picks.find(x => x.id === i); return sampler(H.slotDist(q.from, q.y, q.r)); });
      const rng = Mo.rng(gid.length * 97), hits = [];
      let n = 0; for (let k = 0; k < N; k++) { const slots = {}; g.picks.forEach((i, j) => { slots[i] = samp[j](rng()); }); if (assignGroup(g, slots)[id] === team) n++; }
      return n / N;
    };
    const COND2 = [
      { id: "2029-2-DEN", when: /If Denver has conveyed a first potential 1st round pick to Oklahoma City by 2029/, yes: "CHO", no: "OKC",
        why: "Charlotte gets it if Denver's first owed to Oklahoma City (its 2027 first, top-5 protected, rolling to 2028) has conveyed by 2029; Oklahoma City if not",
        p: () => { const c = H.pickInfo(W.picks.find(x => x.id === "2027-1-DEN")).conveys; return 1 - (1 - c) * (1 - c); } },
      { id: "2029-2-MIN", when: /If Minnesota conveys a 1st round pick to Utah in 2029/, yes: "CHO", no: "UTA",
        why: "Charlotte gets it if Minnesota's 2029 first goes to Utah; Utah gets it if not (Minnesota's first goes to Utah only if it's one of Utah's best two of its own, Cleveland's and Minnesota's, and lands 6-30)",
        p: () => { const pk0 = W.picks.find(x => x.id === "2029-1-MIN"); return pk0 && pk0.group ? condShare(pk0.group, "2029-1-MIN", "UTA", 2000) ?? 0.5 : 0.5; } },
    ];
    for (const c of COND2) {
      const p = W.picks.find(x => x.id === c.id);
      if (!p || !c.when.test(p.terms || "")) continue;          // the terms changed: leave the plain reading
      let own = null, busy = false;
      p.note = c.why; p.locked = true; p.cond = c;
      Object.defineProperty(p, "owner", { configurable: true, enumerable: true,
        get() {
          if (own) return own;
          if (busy) return c.yes;
          busy = true;
          const q = c.p(); own = q >= 0.5 ? c.yes : c.no;
          p.note = c.why + " (" + Math.round(100 * Math.max(q, 1 - q)) + "% the " + ((W.T[own] && W.T[own].name) || own).split(" ").pop() + ", as things project now)";
          busy = false; return own;
        },
        set(v) { own = v; } });
    }
    built = true;
    return H;
  }

  // 2027: the owner of each team's pick from the current draft order. 2028-33: the ledger of picks owed.
  function setPicks(W, board, codes) {
    W.picks = []; W.pickGroups = []; W.swaps = [];
    const favRows = {};
    for (let y = 2027; y <= 2033; y++) for (const c of codes) for (const r of [1, 2]) W.picks.push({ id: `${y}-${r}-${c}`, y, r, from: c, owner: c });
    const pk = id => W.picks.find(p => p.id === id);
    for (const row of ((board.order || {}).picks || [])) {
      const [, round, owner, from] = row;
      const p = pk(`2027-${round}-${fix(from)}`);
      if (p && W.T[fix(owner)]) p.owner = fix(owner);
    }
    // 2027 firsts with protections or conditions (the Big Board's rule list, from RealGM)
    for (const x of (((board.rules || {}).first) || [])) {
      if (x.type === "to") {
        const p = pk(`2027-1-${fix(x.orig)}`); if (!p) continue;
        p.owner = fix(x.to);
        if (x.keep) p.prot = { lo: x.keep[0], hi: x.keep[1], back: p.from };
        if (x.keep && x.fb && x.fb.kind) p.fb = x.fb;
        if (x.note && x.note !== "Unprotected") p.note = x.note;
      } else if (x.type === "split") {
        const p = pk(`2027-1-${fix(x.orig)}`); if (!p) continue;
        const [a, b] = x.ranges;
        p.owner = fix(b[2]); p.prot = { lo: a[0], hi: a[1], back: fix(a[2]) }; p.note = x.note; p.locked = true; p.fb = { kind: "none" };
      } else if (x.type === "swap") {
        const p = pk(`2027-1-${fix(x.with)}`); if (p) { p.note = x.note; p.locked = true; p.terms = "swap2027:" + fix(x.holder); }
      } else if (x.type === "favorable") {
        const ids = x.picks.map(o => `2027-1-${fix(o)}`).filter(pk);
        for (const id of ids) { const p = pk(id); p.note = x.note; p.group = "g2027-" + ids.join("-"); }
        W.pickGroups.push({ id: "g2027-" + ids.join("-"), picks: ids, to: x.to.map(fix), bar: Object.fromEntries(Object.entries(x.bar || {}).map(([k, v]) => [fix(k), v])), lastKeep: x.lastKeep || null, fallback: x.fallback ? fix(x.fallback) : null, alt: {}, note: x.note });
      } else if (x.type === "okc") {
        for (const o of ["OKC", "DEN", "LAC", "TOR"]) { const p = pk(`2027-1-${o}`); if (p) { p.note = x.note; p.locked = true; p.terms = "okc2027"; } }
      }
    }
    for (const row of ((board.future || {}).owed || [])) {
      const [from0, y, r, to0, kind, rnote, back0, fb0] = row;   // rnote: RealGM's terms for tangled picks; back0: who keeps a protected pick; fb0: what the pick turns into there
      const p = pk(`${y}-${r}-${fix(from0)}`);
      if (!p) continue;
      if (rnote) p.terms = rnote;
      const tos = String(to0).split("/").map(fix);
      if (kind === "forfeit") { p.owner = "OUT"; p.note = "Forfeited by the league"; continue; }
      if (kind === "swap") {
        p.note = (p.note ? p.note + "; " : "") + (rnote && rnote.length > 60 ? rnote : tos.join(" or ") + " can swap" + (rnote ? " (" + rnote.charAt(0).toLowerCase() + rnote.slice(1) + ")" : ""));
        if (W.T[tos[0]]) { p.swapBy = tos[0]; W.swaps.push({ id: `swap-${y}-${r}-${p.from}-${tos[0]}`, y, r, from: p.from, holder: tos[0], no1: /no\.? ?1\b/i.test(rnote || ""), note: tos.length > 1 ? "Swap rights shared with " + tos.slice(1).join(", ") : "" }); }
        continue;
      }
      if (kind === "fav" && W.T[tos[0]]) {
        // the first team takes the most favorable pick of the group; each other pick goes to its own second team
        const key = `${y}-${r}-${tos[0]}`;
        (favRows[key] = favRows[key] || { y, r, best: tos[0], picks: [] }).picks.push({ id: p.id, alt: tos[1] && W.T[tos[1]] ? tos[1] : null, tos, rnote });
        p.owner = tos[0];
        continue;
      }
      const to = tos[0];
      if (to === "?" || !W.T[to]) { p.note = rnote || "Conditional"; p.locked = true; continue; }
      p.owner = to;
      if (tos.length > 1 || kind === "fav" || kind === "cond") { p.note = rnote || (kind === "fav" ? "Goes to " + tos.join(" or ") + " (more/less favorable)" : "Goes to " + tos.join(" or ") + " depending on where picks land"); p.locked = true; }
      const m = /^(\d+)-(\d+)$/.exec(kind || "");
      if (m) {
        const lo = +m[1] - (r === 2 ? 30 : 0), hi = +m[2] - (r === 2 ? 30 : 0);
        const back = back0 && W.T[fix(back0)] ? fix(back0) : p.from;
        p.prot = { lo: Math.max(1, lo), hi: Math.min(30, hi), back };
        if (fb0 && fb0.kind) { p.fb = fb0; if (fb0.kind === "swap" && rnote) p.note = rnote; }   // the row's note already says who gets what
        p.note = p.note || ((r === 1 ? (+m[1] === 1 ? "Top-" + m[2] + " protected" : "Protected " + m[1] + "-" + m[2]) : "Protected " + m[1] + "-" + m[2]) + (back !== p.from ? " (" + back + " gets it there)" : "") + (rnote ? ". " + rnote : ""));
      }
    }
    for (const g of Object.values(favRows)) {
      const id = `g${g.y}-${g.r}-${g.best}`, alt = {};
      for (const x of g.picks) { alt[x.id] = x.alt; pk(x.id).group = id; }
      const froms = g.picks.map(x => x.id.split("-")[2]);
      const others = [...new Set(g.picks.map(x => x.alt || x.id.split("-")[2]))];
      const rn = g.picks.map(x => x.rnote).find(Boolean);
      const nm = c => (W.T[c] && W.T[c].name ? W.T[c].name.split(" ").pop() : c);
      const note = rn ? rn : g.picks.length > 1 ? (nm(g.best) + " get the best of the " + froms.map(nm).join(", ") + " picks; " + (g.picks.length > 2 ? "the others go to " : "the other goes to ") + others.map(nm).join(" or ")) : "Goes to " + g.picks[0].tos.map(nm).join(" or ") + " (more/less favorable)";
      for (const x of g.picks) pk(x.id).note = note;
      W.pickGroups.push({ id, picks: g.picks.map(x => x.id), to: [g.best], bar: {}, lastKeep: null, fallback: null, alt, note });
    }
  }
  // ---------- Tangled firsts ----------
  // Some firsts change hands by a chain of conditions across three to seven teams ("Portland gets the most and least
  // favorable of three, Washington the middle one"). The ledger can only say "goes to A or B", and these were valued
  // as if the first team named got every pick outright: Brooklyn was credited four 2028 firsts when the terms leave
  // it two, and the Knicks and Suns none when each ends up with one. Each tangle below is its terms written out as a
  // rule: given where every pick lands, who holds which. The values, the picks lists and the future rosters all play
  // it out from there, the same way the better-of groups work. A rule only applies while RealGM's wording for the
  // pick still matches (when), so a new trade drops the pick back to the plain reading until its rule is rewritten.
  // s: team code -> slot (lower is better). Returns original team -> who holds that pick.
  const byBest = (s, list) => list.slice().sort((a, b) => s[a] - s[b]);
  const TANGLES = [
    { y: 2028, picks: ["UTA", "CLE", "LAL", "ATL"], to: ["UTA"], note: "Utah gets the best of its own, Cleveland's and the Lakers' firsts; the Lakers, Atlanta and Cleveland get one each from what's left", on: "CLE", when: /Utah will receive the most favorable of its 2028 1st round pick, Cleveland's 2028 1st round pick and the L\.A\. Lakers' 2028 1st round pick/,
      // Utah takes the best of its own, Cleveland's and the Lakers'; the Lakers the worse of their own and the better
      // of the other two; Atlanta the better of its own and what's left; Cleveland the last one
      fn: s => { const r = {}, top = byBest(s, ["UTA", "CLE", "LAL"])[0], uc = byBest(s, ["UTA", "CLE"]);
        r[top] = "UTA"; if (top === "LAL") r[uc[0]] = "LAL"; else r.LAL = "LAL";
        const [a, b] = byBest(s, ["ATL", uc[1]]); r[a] = "ATL"; r[b] = "CLE"; return r; } },
    { y: 2028, picks: ["BRK", "PHI", "PHO", "NYK", "WAS", "POR", "MIL"], to: ["BRK", "POR"], note: "Brooklyn gets the best two of its own, Philadelphia's (if it lands 9-30), Phoenix's and New York's firsts; New York, Phoenix, Washington, Portland and Milwaukee get one each from the rest", on: "NYK", when: /Brooklyn will receive the most \/ two most favorable of these/, on2: "MIL", when2: /Portland will receive the more favorable of its 2028 1st round pick and Milwaukee's 2028 1st round pick; Washington will receive/,
      // Brooklyn holds its own first and Philadelphia's (if it lands 9-30) and can swap into Phoenix's and New York's:
      // it takes the best two of the four (the best one of three if Philadelphia keeps its pick). New York ends up
      // with the worst of the Brooklyn, Phoenix and New York picks (the middle one when only three are in play and
      // its own isn't the worst). Washington takes the better of its own and the pick left over, Phoenix the other.
      // Portland takes the better of its own and Milwaukee's; Washington can then trade up into the other, and
      // Milwaukee gets whichever of those two Washington doesn't take.
      fn: (s, keep) => { const r = {}, T = ["BRK", "PHO", "NYK"]; let X;
        if (s.PHI > keep.PHI) {
          const four = byBest(s, T.concat("PHI")), odd = four[2] === "PHI" && four.indexOf("NYK") <= 1, bk = odd ? [four[0], four[2]] : [four[0], four[1]];
          for (const c of bk) r[c] = "BRK";
          const rest = byBest(s, T.filter(c => !bk.includes(c))), ny = rest[rest.length - 1]; r[ny] = "NYK";
          X = four.find(c => !bk.includes(c) && c !== ny);
        } else { r.PHI = "PHI"; const t = byBest(s, T); r[t[0]] = "BRK"; if (t[2] === "NYK") { r.NYK = "NYK"; X = t[1]; } else { r[t[1]] = "NYK"; X = t[2]; } }
        const [w1, w2] = byBest(s, ["WAS", X]); r[w2] = "PHO";
        const [p1, y] = byBest(s, ["POR", "MIL"]); r[p1] = "POR";
        const [a, b] = byBest(s, [w1, y]); r[a] = "WAS"; r[b] = "MIL"; return r; } },
    { y: 2029, picks: ["POR", "BOS", "MIL"], to: ["POR"], note: "Portland gets the best and the worst of its own, Boston's and Milwaukee's firsts; Washington gets the middle one", on: "BOS", when: /Portland will receive the most and least favorable of its 2029 1st round pick, Boston's 2029 1st round pick and Milwaukee's 2029 1st round pick/,
      fn: s => { const o = byBest(s, ["POR", "BOS", "MIL"]); return { [o[0]]: "POR", [o[1]]: "WAS", [o[2]]: "POR" }; } },
    { y: 2029, picks: ["UTA", "CLE", "MIN", "CHO"], to: ["UTA"], note: "Utah gets the best two of its own, Cleveland's and Minnesota's (if it lands 6-30) firsts and Charlotte the other; if Minnesota's lands 1-5, Charlotte can swap into it", keep: { MIN: 5 }, on: "CLE", when: /Utah will receive the most \/ two most favorable of its 2029 1st round pick, Cleveland's 2029 1st round pick and Minnesota's 2029 1st round pick/,
      // Minnesota's pick is in at 6-30: Utah the best two of three, Charlotte the last. At 1-5 it stays out, Utah
      // gets the better of the other two, and Charlotte can swap the worse first it holds for Minnesota's
      fn: (s, keep) => { const r = { CHO: "CHO" };
        if (s.MIN > keep.MIN) { const o = byBest(s, ["UTA", "CLE", "MIN"]); r[o[0]] = "UTA"; r[o[1]] = "UTA"; r[o[2]] = "CHO"; return r; }
        const o = byBest(s, ["UTA", "CLE"]); r[o[0]] = "UTA"; r[o[1]] = "CHO"; r.MIN = "MIN";
        const w = byBest(s, ["CHO", o[1]])[1]; if (s.MIN < s[w]) { r.MIN = "CHO"; r[w] = "MIN"; } return r; } },
    { y: 2029, picks: ["HOU", "DAL", "PHO"], to: ["HOU"], note: "Houston gets the best two of its own, Dallas' and Phoenix's firsts; Brooklyn gets the other", on: "DAL", when: /Houston will receive the two most favorable of its 2029 1st round pick, Dallas' 2029 1st round pick and Phoenix's 2029 1st round pick and Brooklyn will receive the least favorable/,
      fn: s => { const o = byBest(s, ["HOU", "DAL", "PHO"]); return { [o[0]]: "HOU", [o[1]]: "HOU", [o[2]]: "BRK" }; } },
    { y: 2030, picks: ["SAS", "DAL", "MIN", "CHO"], to: ["SAS"], note: "San Antonio gets the best of its own, Dallas' and Minnesota's firsts; Charlotte can then swap its own for the one Minnesota holds", on: "DAL", when: /San Antonio will receive the most \/ more favorable of its 2030 1st round pick, Dallas' 2030 1st round pick and Minnesota's 2030 1st round pick protected for selection 1/, dropSwaps: [["MIN", "CHO"]],
      // San Antonio takes the best of the three (Minnesota's only if it isn't No. 1); Minnesota the worse of its own
      // and the better of the other two; Dallas the worse of its own and San Antonio's. Charlotte can then swap its
      // own first for the one Minnesota holds
      fn: s => { const r = { CHO: "CHO" }, pool = s.MIN >= 2 ? ["SAS", "DAL", "MIN"] : ["SAS", "DAL"], top = byBest(s, pool)[0], sd = byBest(s, ["SAS", "DAL"]);
        r[top] = "SAS"; r[sd[1]] = "DAL"; let m = "MIN"; if (top === "MIN") { r[sd[0]] = "MIN"; m = sd[0]; } else r.MIN = "MIN";
        if (s.CHO > s[m]) { r[m] = "CHO"; r.CHO = "MIN"; } return r; } },
    { y: 2030, picks: ["WAS", "PHO", "MEM"], to: ["WAS"], note: "Washington gets the better of its own and Phoenix's firsts; Memphis can swap its own for the other, and Phoenix gets the one left", on: "PHO", when: /Washington will receive the more favorable of its 2030 1st round pick and Phoenix's 2030 1st round pick; Memphis will receive the more favorable of/,
      fn: s => { const [a, rest] = byBest(s, ["WAS", "PHO"]), [x, y] = byBest(s, ["MEM", rest]); return { [a]: "WAS", [x]: "MEM", [y]: "PHO" }; } },
    // Second-rounders (r: 2; slots are 1-30 within the round, so 56-60 is 26-30)
    // 2028: Utah gets the worst of four: Detroit's (only at 31-55; at 56-60 it goes to Philadelphia), the worse of
    // Charlotte's and the Clippers', Miami's (conveyable if Dallas' 2027 first goes to Charlotte, which it does unless
    // it lands top two) and New York's. Charlotte holds the rest.
    { y: 2028, r: 2, picks: ["DET", "CHO", "LAC", "MIA", "NYK"], to: ["CHO"], note: "Utah gets the worst of Detroit's (at 31-55; Philadelphia gets it at 56-60), the worse of Charlotte's and the Clippers', Miami's and New York's 2nds; Charlotte gets the rest", on: "LAC", when: /Utah will receive the least \/ less favorable of \(i\) Detroit's 2028 2nd round pick/,
      fn: s => { const r = {}, pool = [];
        if (s.DET >= 26) r.DET = "PHI"; else pool.push("DET");
        const [b, w] = byBest(s, ["CHO", "LAC"]); r[b] = "CHO"; pool.push(w, "MIA", "NYK");
        const o = byBest(s, pool), last = o[o.length - 1]; for (const c of pool) r[c] = c === last ? "UTA" : "CHO"; return r; } },
    // 2031: Oklahoma City gets the better of Atlanta's and Houston's 2nds, Houston the other; at 56-60 Houston's goes to
    // Boston and Oklahoma City takes Atlanta's
    { y: 2031, r: 2, picks: ["ATL", "HOU"], to: ["OKC"], dropProt: true, note: "Oklahoma City gets the better of Atlanta's and Houston's 2nds and Houston the other; if Houston's lands 56-60 it goes to Boston and Oklahoma City gets Atlanta's", on: "ATL", when: /Oklahoma City will receive the more favorable of Atlanta's 2031 2nd round pick and Houston's 2031 2nd round pick protected for selections 56-60/,
      fn: s => { if (s.HOU >= 26) return { HOU: "BOS", ATL: "OKC" }; const [a, b] = byBest(s, ["ATL", "HOU"]); return { [a]: "OKC", [b]: "HOU" }; } },
    // 2027, from the draft board's rule list: Oklahoma City swaps the worse of its pick and Denver's (if that conveys)
    // for the Clippers' if that's better, then the Clippers swap what they hold for Toronto's if that's better
    { y: 2027, picks: ["OKC", "DEN", "LAC", "TOR"], to: ["OKC"], on: "LAC", when: /^okc2027$/,
      fn: (s, keep) => { const den = s.DEN > (keep.DEN || 0), r = { OKC: "OKC", DEN: den ? "OKC" : "DEN", LAC: "LAC", TOR: "TOR" };
        const held = den ? byBest(s, ["OKC", "DEN"]) : ["OKC"], w = held[held.length - 1]; let lac = "LAC";
        if (s.LAC < s[w]) { r.LAC = "OKC"; r[w] = "LAC"; lac = w; }
        if (s.TOR < s[lac]) { r.TOR = "LAC"; r[lac] = "TOR"; } return r; } },
  ];
  function tangles(W) {
    const pk = id => W.picks.find(p => p.id === id);
    const list = TANGLES.slice();
    // a plain 2027 swap from the rule list: the holder takes the better of the two picks
    for (const p of W.picks) { const m = /^swap2027:([A-Z]{3})$/.exec(p.terms || ""); if (m && W.T[m[1]]) { const h = m[1], o = p.from; list.push({ y: 2027, picks: [h, o], to: [h], on: o, when: /^swap2027:/, fn: s => { const [a, b] = byBest(s, [h, o]); return { [a]: h, [b]: o }; } }); } }
    W.tangled = [];
    for (const t of list) {
      const rd = t.r || 1, ids = t.picks.map(c => `${t.y}-${rd}-${c}`), ps = ids.map(pk);
      if (ps.some(p => !p || p.owner === "OUT")) continue;
      const says = (c, re) => { const p = pk(`${t.y}-${rd}-${c}`); return !!p && re.test(p.terms || ""); };
      if (!says(t.on, t.when) || (t.when2 && !says(t.on2, t.when2))) continue;
      const id = `t${t.y}${rd === 2 ? "r2" : ""}-${t.picks.join("-")}`, keep = Object.assign({}, t.keep);
      if (t.dropProt) for (const p of ps) { delete p.prot; delete p.fb; }
      for (const p of ps) if (p.prot && p.prot.lo === 1) keep[p.from] = p.prot.hi;      // top-N protections the rule reads
      W.pickGroups = W.pickGroups.filter(g => !g.picks.some(x => ids.includes(x)));     // the plain better-of reading it replaces
      for (const [a, b] of t.dropSwaps || []) { W.swaps = W.swaps.filter(x => !(x.y === t.y && x.r === 1 && x.from === a && x.holder === b)); const p = pk(`${t.y}-1-${a}`); if (p) delete p.swapBy; }
      for (const p of ps) { p.group = id; p.tangle = true; if (t.note) p.note = t.note; }
      W.pickGroups.push({ id, picks: ids, to: t.to, fn: s => t.fn(s, keep), alt: {}, bar: {}, lastKeep: null, fallback: null, note: ps.map(p => p.note).find(Boolean) || "" });
      W.tangled.push(id);
    }
  }
  // Picks traded since the ledger's source (RealGM) last caught up: each graded deal in nba/data/deals.json moves its
  // picks, but only where the source still has the sender holding them, so a source that has caught up wins. A pick in a
  // group or tangle (Brooklyn's share of Houston's 2029 three, say) moves the sender's share: every pick the group hands
  // the sender now goes to the team that got it.
  function dealPicks(W, deals) {
    const list = ((deals && deals.deals) || []).filter(d => !d.asof);   // earlier seasons' deals: the ledger has them
    const nm = c => (W.T[c] && W.T[c].name) || c, mon = d => new Date(d + "T12:00:00Z").toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
    for (const d of list.slice().sort((a, b) => (a.date < b.date ? -1 : 1))) for (const m of d.moves || []) {
      if (m.kind !== "k") continue;
      const p = W.picks.find(x => x.id === m.id); if (!p) continue;
      const from = fix(m.from), to = fix(m.to);
      if (p.group) {
        const g = W.pickGroups.find(x => x.id === p.group); if (!g) continue;
        const hands = g.fn ? g.fn(Object.fromEntries(g.picks.map((id, k) => [id.split("-")[2], k + 1]))) : null;   // who the rule hands picks to
        const gets = g.to.includes(from) || (hands && Object.values(hands).includes(from)) || Object.values(g.alt || {}).includes(from) || g.fallback === from;
        if (!gets || (g.remap && g.remap[from])) continue;
        g.remap = Object.assign({}, g.remap, { [from]: to });
        const add = "the " + nm(from).split(" ").pop() + "' share went to the " + nm(to).split(" ").pop() + " (" + mon(d.date) + ")";
        for (const id of g.picks) { const q = W.picks.find(x => x.id === id); if (q) q.note = (q.note ? q.note + "; " : "") + add; }
        g.note = (g.note ? g.note + "; " : "") + add;
      } else if (p.owner === from) p.owner = to;
    }
  }
  // Who gets each pick in a group, given where every pick in it lands (slots: pick id -> slot)
  function assignGroup(g, slots) {
    const out = assignGroup0(g, slots);
    if (g.remap) for (const id of Object.keys(out)) if (g.remap[out[id]]) out[id] = g.remap[out[id]];
    return out;
  }
  function assignGroup0(g, slots) {
    if (g.fn) {                                    // a tangle: its own rule, by team code
      const s = {}; for (const id of g.picks) s[id.split("-")[2]] = slots[id];
      const r = g.fn(s), out = {};
      for (const id of g.picks) out[id] = r[id.split("-")[2]] || id.split("-")[2];
      return out;
    }
    const res = {};
    let pool = g.picks.slice(), rec = g.to.slice();
    for (const [from, [lo, hi]] of Object.entries(g.bar || {})) {
      const id = g.picks.find(x => x.split("-")[2] === from);
      if (id && slots[id] >= lo && slots[id] <= hi) { res[id] = from; pool = pool.filter(x => x !== id); rec = rec.filter(x => x !== from); }
    }
    pool.sort((a, b) => slots[a] - slots[b]);
    pool.forEach((id, k) => {
      let o = rec[k] || g.alt[id] || id.split("-")[2];
      if (k === pool.length - 1 && pool.length > 1 && g.lastKeep && slots[id] >= g.lastKeep[0] && slots[id] <= g.lastKeep[1] && g.fallback) o = g.fallback;
      res[id] = o;
    });
    return res;
  }

  const NBAHub = { build, YEARS, DEFAULTS, fix };
  if (typeof module !== "undefined") module.exports = NBAHub; else root.NBAHub = NBAHub;
})(typeof window !== "undefined" ? window : globalThis);

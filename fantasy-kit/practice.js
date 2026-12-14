/* Pools practice mode: any pool page with ?practice=1 plays last season's real games, with five bot friends and a
   clock you move forward yourself. Nothing reaches the database or anyone's account: this file stands in for the
   pool's database calls (FK.cloud.rpc) and its clock (Date), and keeps your picks in this browser only.

   Loaded on every pool page before pools.js; without ?practice it does nothing.

   The games: fantasy-kit/data/practice/*.json (tools/practice_data.py), last season as the database holds a season,
   so a practice board is what mm_board would hand over at that moment: games played before it are final, a team
   later in a bracket shows once it's through, and the bots' picks show when a real pool would show them.
   The bots pick with the same rules the page uses (fantasy-kit/pools-core.js), so every entry is a legal one.

   localStorage "ds-practice:<kind>": { t: the practice clock (ms), me: { slot: { team, pts } } } */
(function () {
  "use strict";
  var Q = new URLSearchParams(location.search);
  if (!Q.has("practice")) return;

  // the page's game, from its address (fantasy-kit/pools.js SLUG)
  var KIND = { bowls: "bowls", "cfp-bracket": "cfpo", "nfl-bracket": "nflpo", "nfl-survivor": "nfl", "march-madness": "bracket", "march-madness-survivor": "survivor", "five-teams": "five", squares: "squares", props: "props", oscars: "oscars" };
  var slug = location.pathname.split("/").filter(Boolean)[1] || "", kind = KIND[slug];
  // each game: its data, where practice starts (a few days before the first pick locks), and how long a game runs
  var SET = {
    bowls: { file: "cfb-2025", start: "2025-12-10T15:00:00Z", hours: 3.5, name: "Bowl season 2025-26" },
    cfpo: { file: "cfb-2025", start: "2025-12-10T15:00:00Z", hours: 3.5, name: "The 2025-26 College Football Playoff" },
    nflpo: { file: "nfl-2025", start: "2026-01-07T15:00:00Z", hours: 3.5, name: "The 2025-26 NFL playoffs" },
    nfl: { file: "nfl-2025", start: "2025-09-02T15:00:00Z", hours: 3.5, name: "The 2025 NFL season" },
    bracket: { file: "mm-2026", start: "2026-03-16T15:00:00Z", hours: 2.25, name: "March Madness 2026" },
    survivor: { file: "mm-2026", start: "2026-03-16T15:00:00Z", hours: 2.25, name: "March Madness 2026" },
    five: { file: "mm-2026", start: "2026-03-16T15:00:00Z", hours: 2.25, name: "March Madness 2026" },
    squares: { file: "nfl-2025", start: "2026-01-27T15:00:00Z", hours: 3.5, name: "Super Bowl LX" },
    props: { file: "nfl-2025", start: "2026-01-27T15:00:00Z", hours: 3.5, name: "Super Bowl LX" },
    oscars: { file: "oscars-2026", start: "2026-03-08T15:00:00Z", hours: 3.75, name: "The 98th Oscars" },
  };
  var PICK = [["bowls", "Bowls"], ["cfp-bracket", "CFP bracket"], ["nfl-bracket", "NFL bracket"], ["nfl-survivor", "NFL survivor"], ["march-madness", "March Madness"], ["march-madness-survivor", "Survivor"], ["five-teams", "5 teams"], ["squares", "Squares"], ["props", "Prop sheet"], ["oscars", "Oscars"]];
  var BOTS = [["b1", "Mike"], ["b2", "Nick"], ["b3", "Sam"], ["b4", "Jess"], ["b5", "Pat"]];
  // last season's College Football Playoff seeds (the committee's twelve, by ESPN id)
  var CFP_SEEDS_2025 = ["84", "194", "61", "2641", "2483", "145", "245", "201", "333", "2390", "2655", "256"];
  /* Super Bowl LX's prop sheet answers (the sheet is mm_props_default, by choice number), from the box score and the
     sportsbooks' novelty results: the coin came up heads and the Patriots won the toss; Seattle kicked a field goal
     first and led 9-0 at the half; the 4th quarter scored 30; the longest touchdown was a 45-yard interception return;
     7 sacks; New England tried (and missed) a two-point conversion; no safety, no overtime, no missed kicks; each team
     had 25 penalty yards (a push, so nobody scores it: -1); Kenneth Walker III, a running back, was MVP; the anthem ran
     1:57; the Gatorade was yellow-green. Winner, total and margin grade themselves from the final. */
  var SB_ANSWERS = { toss: 0, tosswin: 0, first: 1, firstteam: 1, half: 1, qtr: 3, longtd: 1, sacks: 0, two: 0, safety: 1, ot: 1, fgmiss: 1, pen: -1, mvp: 1, anthem: 1, gatorade: 1 };
  var PROPS = [["toss", "Coin toss: heads or tails?", ["Heads", "Tails"]], ["tosswin", "Who wins the coin toss?", ["{AFC}", "{NFC}"]],
    ["first", "First score of the game", ["Touchdown", "Field goal", "Safety"]], ["firstteam", "First team to score", ["{AFC}", "{NFC}"]],
    ["half", "Who leads at halftime?", ["{AFC}", "{NFC}", "Tied"]], ["qtr", "Highest-scoring quarter (both teams)", ["1st", "2nd", "3rd", "4th"]],
    ["longtd", "Longest touchdown: over or under {line} yards?", ["Over", "Under"], { line: 45.5 }], ["sacks", "Total sacks: over or under {line}?", ["Over", "Under"], { line: 4.5 }],
    ["two", "Will anyone try a two-point conversion?", ["Yes", "No"]], ["safety", "Will there be a safety?", ["Yes", "No"]], ["ot", "Will it go to overtime?", ["Yes", "No"]],
    ["fgmiss", "Will a field goal or extra point be missed?", ["Yes", "No"]], ["pen", "More penalty yards", ["{AFC}", "{NFC}"]],
    ["mvp", "Super Bowl MVP plays", ["Quarterback", "Running back", "Receiver or tight end", "Defense or special teams"]],
    ["anthem", "National anthem: over or under {line}?", ["Over", "Under"], { line: 120, lineText: "2:00" }],
    ["gatorade", "Color of the Gatorade shower", ["Orange", "Yellow, green or lime", "Blue", "Purple", "Clear or water", "Red or anything else"]],
    ["total", "Total points: over or under {line}?", ["Over", "Under"], { line: 47.5, auto: "total" }], ["margin", "Winning margin", ["1 to 3", "4 to 7", "8 to 14", "15 or more"], { auto: "margin" }],
    ["winner", "Who wins the Super Bowl?", ["{AFC}", "{NFC}"], { auto: "winner", pts: 2 }]].map(function (x) { return Object.assign({ id: x[0], q: x[1], opts: x[2], pts: 1 }, x[3] || {}); });
  var KEY = "ds-practice:" + kind;
  var RealDate = Date, realNow = RealDate.now;

  function load() { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { return null; } }
  function save(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* private mode: practice lasts the visit */ } }
  var state = (kind && load()) || { t: kind ? RealDate.parse(SET[kind].start) : realNow(), me: {} };
  if (!state.me) state.me = {};

  // ---------- the practice clock: last season's moment, running at normal speed from when the page loaded ----------
  var off = kind ? state.t - realNow() : 0;
  function FakeDate() {
    var a = Array.prototype.slice.call(arguments);
    return a.length ? new (Function.prototype.bind.apply(RealDate, [null].concat(a)))() : new RealDate(realNow() + off);
  }
  FakeDate.prototype = RealDate.prototype;
  FakeDate.now = function () { return realNow() + off; };
  FakeDate.parse = RealDate.parse; FakeDate.UTC = RealDate.UTC;
  if (kind) window.Date = FakeDate;
  var now = function () { return realNow() + off; };
  var go = function (t) { state.t = t; save(state); location.reload(); };

  // the pool's code: practice pools are all PRACTICE
  if (kind && Q.get("p") !== "PRACTICE") { Q.set("p", "PRACTICE"); Q.delete("join"); history.replaceState(null, "", location.pathname + "?" + Q.toString() + location.hash); }

  // ---------- last season's games ----------
  var data = null;
  function games() {
    if (data) return Promise.resolve(data);
    return RealFetch("/fantasy-kit/data/practice/" + SET[kind].file + ".json", { cache: "no-cache" }).then(function (r) { return r.json(); }).then(function (j) { data = j; return j; });
  }
  var ms = function (t) { return typeof t === "number" ? t : RealDate.parse(t); };
  var endOf = function (t) { return ms(t) + SET[kind].hours * 36e5; };
  // the Oscars: the categories announced one by one through the show, in about the order a show runs, Best Picture last
  function awards(d) {
    var SHOW = ["supactress", "animated", "costume", "makeup", "animshort", "supactor", "liveshort", "docshort", "prod", "casting", "doc", "intl", "vfx", "sound", "editing", "cine", "score", "song", "origscreen", "adaptscreen", "dir", "actress", "actor", "pic"];
    var rank = function (c) { var i = SHOW.indexOf(c.id); return i < 0 ? 20 : i; };
    var order = d.cats.filter(function (c) { return c.noms.length; }).sort(function (x, y) { return rank(x) - rank(y); });
    var t0 = ms(d.start), step = d.runtime * 60000 / order.length, at = {};
    order.forEach(function (c, i) { at[c.id] = t0 + Math.round((i + 1) * step) - 60000; });
    return at;
  }
  // a deterministic coin for a bot and a pick: the same every visit, so the bots don't change their minds
  function coin(bot, slot) {
    var h = 2166136261, s = bot + "|" + slot;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    // mix the bits well, so names that differ only at the end still land far apart
    h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  // a team is known once every earlier-round game it played is over (a bye, or a real bracket's first round, from the start)
  function knownAt(list, rnd, t) {
    var pending = {};
    list.forEach(function (g) { if (g.round < rnd && endOf(g.kickoff || g.tip) > t) { if (g.a) pending[g.a] = 1; if (g.b) pending[g.b] = 1; } });
    return function (team) { return team && !pending[team] ? team : null; };
  }
  function state_(g, t) {
    var k = g.kickoff || g.tip, fin = endOf(k) <= t;
    return { fin: fin, status: fin ? "STATUS_FINAL" : ms(k) <= t ? "STATUS_IN_PROGRESS" : "STATUS_SCHEDULED" };
  }
  // po_games rows (bowls, the CFP, the NFL playoffs) as the board has them at a moment
  function poGames(list, t) {
    return list.map(function (g) {
      var s = state_(g, t), kn = knownAt(list, g.round, t), a = kn(g.a), b = kn(g.b);
      return { id: g.id, round: g.round, label: g.label, conf: g.conf, kickoff: g.kickoff, a: a, b: b, an: a ? g.an : null, bn: b ? g.bn : null,
        ap: s.fin ? g.ap : null, bp: s.fin ? g.bp : null, w: s.fin ? g.w : null, final: s.fin, status: s.status, line: g.line, lines: s.fin ? g.lines : null };
    });
  }
  function mmGames(list, t) {
    return list.map(function (g) {
      var s = state_(g, t), kn = knownAt(list, g.round, t), a = kn(g.a), b = kn(g.b);
      return { id: g.id, round: g.round, region: g.region, day: g.day, tip: g.tip, a: a, b: b, as: a ? g.as : null, bs: b ? g.bs : null,
        ap: s.fin ? g.ap : null, bp: s.fin ? g.bp : null, w: s.fin ? g.w : null, status: s.status, final: s.fin };
    });
  }
  function pkGames(list, t) {
    return list.map(function (g) {
      var s = state_(g, t);
      return { id: g.id, week: g.week, kickoff: g.kickoff, away: g.away, home: g.home, ap: s.fin ? g.ap : null, hp: s.fin ? g.hp : null, final: s.fin, status: s.status, line: g.line };
    });
  }

  // the squares numbers: a shuffle of 0-9 for each side, the same every visit
  function shuffle(seed) {
    var one = function (k) { return [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].sort(function (x, y) { return coin(seed + k, String(x)) - coin(seed + k, String(y)); }); };
    return { r: one("r"), c: one("c") };
  }
  // ---------- the bots' picks ----------
  var P = function () { return window.FK && window.FK.pools; };
  // a bot leans to the better seed (lower number) about two times in three, with its own lean
  function lean(bot, slot, a, b, seed) {
    var sa = seed(a), sb = seed(b), fav = sa != null && sb != null && sa !== sb ? (sa < sb ? a : b) : null, x = coin(bot, slot);
    if (!fav) return x < 0.5 ? a : b;
    return x < 0.66 ? fav : fav === a ? b : a;
  }
  // the whole bracket a bot fills in before the lock (CFP, NFL), slot by slot so later rounds follow its earlier picks
  function botCfp(bot, field) {
    var p = {}, br, seed = function (t) { var f = field.filter(function (x) { return x.team === t; })[0]; return f ? f.seed : null; };
    ["r", "q", "s", "c"].forEach(function () {
      br = P().cfpBracket(field, p);
      br.r1.concat(br.qf, br.sf, [br.ch]).forEach(function (g) { if (g.a && g.b && !p[g.slot]) p[g.slot] = lean(bot, g.slot, g.a, g.b, seed); });
    });
    return p;
  }
  function botNfl(bot, field) {
    var p = {}, seed = function (t) { var f = field.filter(function (x) { return x.team === t; })[0]; return f ? f.seed : null; };
    for (var pass = 0; pass < 5; pass++) {
      var br = P().bracket(field, p);
      ["AFC", "NFC"].forEach(function (cf) { var c = br.confs[cf]; c.wc.concat(c.dv, [c.cf]).forEach(function (g) { if (g.a && g.b && !p[g.slot]) p[g.slot] = lean(bot, g.slot, g.a, g.b, seed); }); });
      if (br.sb.a && br.sb.b && !p.sb) p.sb = lean(bot, "sb", br.sb.a, br.sb.b, seed);
    }
    return p;
  }
  function botMM(bot, board) {
    var F = P().mmField(board);
    return P().mmFill(F, {}, function (a, b) {
      var sa = F.seedOf[a], sb = F.seedOf[b];
      if (sa == null || sb == null) return 0.5;
      var p = 1 / (1 + Math.exp(-(sb - sa) * 0.17)), x = coin(bot, a + "|" + b);
      return x < p ? 0.9 : 0.1;
    });
  }
  // the 5-team game: a bot builds around one or two top-four seeds and fills in with middle seeds until the seeds add
  // up to 25 or more
  function botFive(bot, board) {
    var seeds = {};
    board.games.forEach(function (g) { if (g.round <= 1) { if (g.a && g.as != null) seeds[g.a] = g.as; if (g.b && g.bs != null) seeds[g.b] = g.bs; } });
    var by = function (lo, hi, k) { return Object.keys(seeds).filter(function (t) { return seeds[t] >= lo && seeds[t] <= hi; }).sort(function (a, b) { return coin(bot, k + a) - coin(bot, k + b); }); };
    for (var tries = 0; tries < 20; tries++) {
      var top = by(1, 4, "top" + tries), mid = by(5, 12, "mid" + tries), n = coin(bot, "n" + tries) < 0.5 ? 1 : 2;
      var pick = top.slice(0, n).concat(mid.slice(0, 5 - n));
      if (pick.length === 5 && P().fiveCheck(board, pick).ok) return pick;
    }
    var all = by(1, 16, "any");
    for (var i = 0; i + 5 <= all.length; i++) { var x = all.slice(i, i + 5); if (P().fiveCheck(board, x).ok) return x; }
    return [];
  }
  // NFL: last season had no lines saved, so the bots size up a game by each team's point margin a game over the season
  // (hindsight, but only about who's better), plus a field goal for being at home
  var margin = null;
  function nflEdge(team, opp, home) {
    if (!margin) {
      var tot = {}, n = {};
      data.reg.forEach(function (g) { if (g.hp == null) return; [[g.home, g.hp - g.ap], [g.away, g.ap - g.hp]].forEach(function (x) { tot[x[0]] = (tot[x[0]] || 0) + x[1]; n[x[0]] = (n[x[0]] || 0) + 1; }); });
      margin = {}; Object.keys(tot).forEach(function (k) { margin[k] = tot[k] / n[k]; });
    }
    return (margin[team] || 0) - (margin[opp] || 0) + (home ? 3 : -3);
  }
  // survivor (March Madness days, NFL weeks): period by period while the bot is alive, the pick it made a minute
  // before that period's first game (from the board as it stood then), then whether it won
  function botSurvivor(bot, t, nfl) {
    var picks = {}, list = nfl ? data.reg : data.games, gen = nfl ? pkGames : mmGames;
    var periods = nfl ? P().nflWeeks(list).map(function (w) { return { n: w.week, first: w.first }; }) : P().days(list).map(function (d) { return { n: d.n, first: d.first }; });
    for (var i = 0; i < periods.length; i++) {
      var pd = periods[i], before = pd.first - 60000, slot = (nfl ? "w" : "d") + pd.n;
      // a bot is in by the day before (its pick shows as a dot until kickoff)
      if (pd.first - 864e5 > t) break;
      var then = { games: gen(list, before), picks: Object.keys(picks).map(function (s) { return { user: bot, slot: s, team: picks[s] }; }) };
      var opts = (nfl ? P().nflChoices(then, pd.n, bot, before) : P().choices(then, pd.n, bot, before)).filter(function (o) { return !o.why; });
      if (!opts.length) break;
      // the safer picks first (NFL: the better team by season margin; March Madness: the bigger seed gap)
      var safe = function (o) { return nfl ? nflEdge(o.team, o.opp, o.home) : (o.oppSeed || 0) - (o.seed || 0); };
      opts.sort(function (x, y) { return (safe(y) - safe(x)) || (coin(bot, slot + x.team) - coin(bot, slot + y.team)); });
      // each bot has its own nerve: the careful ones stay near the top of the list, the bold ones save their best teams
      var reach = { b1: 2, b2: 4, b3: 6, b4: 3, b5: 5 }[bot] || 3;
      var o = opts[Math.floor(coin(bot, slot) * Math.min(reach, opts.length))];
      picks[slot] = o.team;
      var g = gen(list, t).filter(function (x) { return x.id === o.game.id; })[0];
      if (!g || !g.final) break;
      var won = nfl ? (o.team === g.home ? g.hp > g.ap : g.ap > g.hp) : g.w === o.team;
      if (!won) break;
    }
    return picks;
  }

  // ---------- the board, as mm_board would hand it over at the practice clock ----------
  function members() { return [{ id: "me", name: "You", me: true, owner: true, paid: false }].concat(BOTS.map(function (b) { return { id: b[0], name: b[1], me: false, owner: false, paid: false }; })); }
  function minePicks() { return Object.keys(state.me).map(function (s) { var k = state.me[s]; return { user: "me", slot: s, team: k.team, pts: k.pts == null ? null : k.pts }; }); }
  function board() {
    return games().then(function (d) {
      var t = now(), pool = { id: "PRACTICE", name: "Practice: " + SET[kind].name, kind: kind, season: d.season, owner: true, extra: { closed: true }, startWeek: 1 };
      var b = { ok: true, now: new RealDate(t).toISOString(), pool: pool, members: members(), picks: minePicks(), log: [], practice: true };
      if (kind === "bowls" || kind === "cfpo") {
        // bowls play every bowl and playoff game; the playoff bracket only the playoff's eleven
        var all = kind === "cfpo" ? d.games.filter(function (g) { return g.round >= 1; }) : d.games;
        b.games = poGames(all, t);
        var title = all.filter(function (g) { return g.round === 4; })[0], first = all.filter(function (g) { return g.round === 1; }).map(function (g) { return ms(g.kickoff); });
        b.lock = kind === "bowls" ? (title && title.kickoff) : new RealDate(Math.min.apply(null, first)).toISOString();
        if (kind === "bowls") {
          // a bot's sheet: a side for every game and its own order of confidence numbers, each shown once that game kicks off
          BOTS.forEach(function (bot) {
            var order = all.map(function (g) { return g.id; }).sort(function (x, y) { return coin(bot[0], "n" + x) - coin(bot[0], "n" + y); });
            all.forEach(function (g) {
              if (ms(g.kickoff) > t) return;
              var a = g.a, bb = g.b;
              b.picks.push({ user: bot[0], slot: "g" + g.id, team: coin(bot[0], "g" + g.id) < 0.5 ? a : bb, pts: order.indexOf(g.id) + 1 });
            });
            if (ms(b.lock) <= t) b.picks.push({ user: bot[0], slot: "tb", team: String(38 + Math.floor(coin(bot[0], "tb") * 30)), pts: null });
          });
        } else if (ms(b.lock) <= t) {
          var field = CFP_SEEDS_2025.map(function (id, i) { return { team: id, seed: i + 1 }; });
          BOTS.forEach(function (bot) {
            var p = botCfp(bot[0], field);
            Object.keys(p).forEach(function (s) { b.picks.push({ user: bot[0], slot: s, team: p[s], pts: null }); });
            b.picks.push({ user: bot[0], slot: "tb", team: String(38 + Math.floor(coin(bot[0], "tb") * 30)), pts: null });
          });
        }
      } else if (kind === "nflpo") {
        b.games = poGames(d.post, t);
        b.field = d.field;
        b.lock = new RealDate(Math.min.apply(null, d.post.filter(function (g) { return g.round === 1; }).map(function (g) { return ms(g.kickoff); }))).toISOString();
        if (ms(b.lock) <= t) BOTS.forEach(function (bot) {
          var p = botNfl(bot[0], d.field);
          Object.keys(p).forEach(function (s) { b.picks.push({ user: bot[0], slot: s, team: p[s], pts: null }); });
          b.picks.push({ user: bot[0], slot: "tb", team: String(38 + Math.floor(coin(bot[0], "tb") * 30)), pts: null });
        });
      } else if (kind === "squares" || kind === "props") {
        // the NFL playoffs as the pool has them; the board is about the Super Bowl
        b.games = poGames(d.post, t); b.field = d.field;
        var sb = d.post.filter(function (g) { return g.round === 4; })[0], kick = ms(sb.kickoff);
        b.lock = sb.kickoff;
        if (kind === "squares") {
          // the bots take their ten squares each from the start; the numbers draw themselves half an hour before kickoff if you
          // haven't drawn them (the owner's button), and then the board is locked
          if (!state.nums && t >= kick - 18e5) { state.nums = shuffle("auto"); save(state); }
          pool.extra = { cap: 10, pay: [20, 20, 20, 40], price: null };
          if (state.nums) { pool.extra.nums = state.nums; pool.extra.drawn = new RealDate(Math.min(t, kick - 18e5)).toISOString(); }
          var taken = {}; Object.keys(state.me).forEach(function (sl) { if (/^s\d+$/.test(sl)) taken[sl] = 1; });
          var cells = []; for (var i = 0; i < 100; i++) cells.push("s" + i);
          BOTS.forEach(function (bot) {
            var mineB = cells.filter(function (c) { return !taken[c]; }).sort(function (x, y) { return coin(bot[0], x) - coin(bot[0], y); }).slice(0, 10);
            mineB.forEach(function (c) { taken[c] = 1; b.picks.push({ user: bot[0], slot: c, team: "x", pts: null }); });
          });
        } else {
          pool.extra = { props: PROPS, answers: endOf(sb.kickoff) <= t ? SB_ANSWERS : {} };
          if (kick <= t) BOTS.forEach(function (bot) {
            PROPS.forEach(function (q) { b.picks.push({ user: bot[0], slot: "p:" + q.id, team: String(Math.floor(coin(bot[0], q.id) * q.opts.length)), pts: null }); });
            b.picks.push({ user: bot[0], slot: "tb", team: String(35 + Math.floor(coin(bot[0], "tb") * 25)), pts: null });
          });
        }
      } else if (kind === "oscars") {
        // the ballot comes from the page's own fetch (the practice ballot stands in for it); everyone's picks show at the start
        b.games = []; b.lock = d.start;
        if (ms(d.start) <= t) BOTS.forEach(function (bot) {
          d.cats.forEach(function (c) {
            if (!c.noms.length) return;
            // the bots lean to who won (four times in ten, about as often as a good guesser), else any nominee
            var x = coin(bot[0], c.id), win = String(c.win || "").split("|")[0];
            var pick = x < 0.4 && win ? win : c.noms[Math.floor(coin(bot[0], c.id + "n") * c.noms.length)].id;
            b.picks.push({ user: bot[0], slot: "p:" + c.id, team: pick, pts: null });
          });
          b.picks.push({ user: bot[0], slot: "tb", team: String(195 + Math.floor(coin(bot[0], "tb") * 45)), pts: null });
        });
      } else if (kind === "nfl") {
        b.games = pkGames(d.reg, t);
        BOTS.forEach(function (bot) {
          var p = botSurvivor(bot[0], t, true);
          Object.keys(p).forEach(function (s) {
            var wk = +s.slice(1), g = b.games.filter(function (x) { return x.week === wk && (x.home === p[s] || x.away === p[s]); })[0];
            // a pick shows at its game's kickoff; until then the pool shows that it's in, not who
            if (g) b.picks.push({ user: bot[0], slot: s, team: ms(g.kickoff) <= t ? p[s] : null });
          });
        });
      } else {
        b.games = mmGames(d.games, t);
        b.projected = false;
        b.fiveLock = new RealDate(Math.min.apply(null, d.games.filter(function (g) { return g.round === 1; }).map(function (g) { return ms(g.tip); }))).toISOString();
        var locked = ms(b.fiveLock) <= t;
        BOTS.forEach(function (bot) {
          if (kind === "bracket" && locked) {
            var p = botMM(bot[0], Object.assign({}, b, { games: mmGames(d.games, ms(b.fiveLock) - 60000) }));
            Object.keys(p).forEach(function (s) { b.picks.push({ user: bot[0], slot: s, team: p[s] }); });
            b.picks.push({ user: bot[0], slot: "tb", team: String(125 + Math.floor(coin(bot[0], "tb") * 30)) });
          } else if (kind === "five" && locked) {
            botFive(bot[0], Object.assign({}, b, { games: mmGames(d.games, ms(b.fiveLock) - 60000) })).forEach(function (tm, i) { b.picks.push({ user: bot[0], slot: "f" + (i + 1), team: tm }); });
          } else if (kind === "five") {
            // before the lock a real pool shows that a friend has picked, not who
            for (var f = 1; f <= 5; f++) b.picks.push({ user: bot[0], slot: "f" + f, team: null });
          } else if (kind === "survivor") {
            var sp = botSurvivor(bot[0], t, false), ds = P().days(b.games);
            Object.keys(sp).forEach(function (s) {
              var day = ds[+s.slice(1) - 1], g = day && day.games.filter(function (x) { return x.a === sp[s] || x.b === sp[s]; })[0];
              if (g) b.picks.push({ user: bot[0], slot: s, team: ms(g.tip) <= t ? sp[s] : null });
            });
          }
        });
      }
      return b;
    });
  }

  // ---------- your picks: kept here, with the locks a real pool has ----------
  var err = function (m) { return { error: m }; };
  // a pick: a team, a confidence number (bowls), or both; neither takes it away
  function put(slot, team, pts) {
    var t = team == null ? "" : String(team);
    if (!t && pts == null) delete state.me[slot]; else state.me[slot] = { team: t, pts: pts == null ? null : +pts };
  }
  function saveCall(fn, a) {
    return board().then(function (b) {
      var t = now();
      if (fn === "mm_save_bowls") {
        // as mm_save_bowls: games that started keep their picks; the rest are replaced by what's sent, each number once
        var gm = {}, n = b.games.length, seen = [];
        b.games.forEach(function (g) { gm[g.id] = g; });
        Object.keys(state.me).forEach(function (s) { var g = gm[s.slice(1)]; if (s[0] === "g" && g && ms(g.kickoff) <= t && state.me[s].pts != null) seen.push(state.me[s].pts); });
        var sent = (a.p_picks || []).filter(function (k) { var g = gm[k.game]; return g && ms(g.kickoff) > t; });
        for (var i = 0; i < sent.length; i++) {
          var k = sent[i], g = gm[k.game], tm = k.team || "", v = k.pts == null || k.pts === "" ? null : +k.pts;
          if (tm && tm !== g.a && tm !== g.b) return err("That team isn't in the " + g.label + ".");
          if (v != null) { if (v < 1 || v > n) return err("Numbers run from 1 to " + n + "."); if (seen.indexOf(v) >= 0) return err("You used " + v + " twice. Each number goes on one game."); seen.push(v); }
        }
        Object.keys(state.me).forEach(function (s) { var g = gm[s.slice(1)]; if (s[0] === "g" && g && ms(g.kickoff) > t) delete state.me[s]; });
        sent.forEach(function (k) { put("g" + k.game, k.team || "", k.pts == null || k.pts === "" ? null : k.pts); });
        if (!(b.lock && ms(b.lock) <= t)) put("tb", a.p_tb == null ? "" : String(a.p_tb));
        save(state); return { ok: true, saved: Object.keys(state.me).filter(function (s) { return s[0] === "g" && state.me[s].team; }).length };
      }
      if (fn === "mm_squares_claim") {
        // as mm_squares_claim: open squares only, ten at most, nothing once the numbers are drawn
        if (state.nums) return err("The numbers are drawn, so the board is locked.");
        var sq = "s" + a.p_sq, held = b.picks.filter(function (k) { return k.slot === sq; })[0];
        if (a.p_on === false) { if (held && held.user !== "me") return err("That square isn't yours."); delete state.me[sq]; save(state); return { ok: true }; }
        if (a.p_name) return err("Practice has no room for extra names.");
        if (held && held.user !== "me") return err("Someone already has that square.");
        if (Object.keys(state.me).filter(function (k) { return /^s\d+$/.test(k); }).length >= 10 && !held) return err("That's your 10 squares, the most anyone can have here.");
        put(sq, "x"); save(state); return { ok: true };
      }
      if (fn === "mm_squares_draw") {
        if (state.nums) return err("The numbers are already drawn.");
        state.nums = shuffle("you" + t); save(state); return { ok: true };
      }
      if (fn === "mm_save_props") {
        // props and the Oscars: your whole sheet replaced, until the lock (kickoff, or the show's start)
        if (b.lock && ms(b.lock) <= t) return err(kind === "oscars" ? "Ballots locked when the show started." : "The sheet locked at kickoff.");
        Object.keys(state.me).forEach(function (k) { if (k.indexOf("p:") === 0 || k === "tb") delete state.me[k]; });
        var pk = a.p_picks || {}, n3 = 0;
        Object.keys(pk).forEach(function (k) { put("p:" + k, String(pk[k])); n3++; });
        if (a.p_tb != null) put("tb", String(a.p_tb));
        save(state); return { ok: true, saved: n3 };
      }
      if (fn === "mm_save_cfpo" || fn === "mm_save_nflpo" || fn === "mm_save_bracket") {
        var lk = fn === "mm_save_bracket" ? b.fiveLock : b.lock;
        if (lk && ms(lk) <= t) return err("Brackets locked at the first game.");
        Object.keys(state.me).forEach(function (s) { delete state.me[s]; });
        var p = a.p_picks || {};
        Object.keys(p).forEach(function (s) { put(s, p[s]); });
        if (a.p_tb != null) put("tb", String(a.p_tb));
        save(state); return { ok: true, saved: Object.keys(p).length };
      }
      if (fn === "mm_pick_five") {
        if (b.fiveLock && ms(b.fiveLock) <= t) return err("The 5-team game locked at the first round's first tip.");
        var c = P().fiveCheck(b, a.p_teams || []);
        if (!c.ok) return err(c.why);
        Object.keys(state.me).forEach(function (s) { delete state.me[s]; });
        (a.p_teams || []).forEach(function (tm, i) { put("f" + (i + 1), tm); });
        save(state); return { ok: true, seeds: c.seeds };
      }
      if (fn === "mm_pick" || fn === "mm_pick_nfl") {
        var nfl = fn === "mm_pick_nfl", n2 = nfl ? a.p_week : a.p_day, s2 = (nfl ? "w" : "d") + n2;
        var old = state.me[s2] && state.me[s2].team;
        var opts = nfl ? P().nflChoices(b, n2, "me", t) : P().choices(b, n2, "me", t);
        if (old && opts.some(function (o) { return o.team === old && o.why && /Tipped|Kicked/.test(o.why); })) return err("That pick's game has started.");
        if (a.p_team) {
          var o = opts.filter(function (x) { return x.team === a.p_team; })[0];
          if (!o) return err("That team doesn't play then.");
          if (o.why) return err(o.why + ".");
        }
        put(s2, a.p_team || "");
        save(state); return { ok: true };
      }
      return { ok: true };
    });
  }

  // ---------- standing in for the database ----------
  var RealFetch = window.fetch.bind(window);
  // the playoff bracket's seeds come from the college hub's current season: in practice, last season's committee seeds
  window.fetch = function (u, o) {
    var url = String(u && u.url || u);
    if (kind === "cfpo" && /\/cfb\/data\/extras\.json/.test(url)) return Promise.resolve(new Response(JSON.stringify({ season_sim: { official: { seeds: CFP_SEEDS_2025, auto: [] } } }), { headers: { "content-type": "application/json" } }));
    // the Oscars ballot: last year's, each winner showing only once it's announced, and the show's length at the end
    if (kind === "oscars" && /\/fantasy\/pools\/oscars-2026\.json/.test(url)) return games().then(function (d) {
      var at = awards(d), t = now(), bal = JSON.parse(JSON.stringify(d));
      bal.cats.forEach(function (c) { if (!(at[c.id] <= t)) c.win = null; });
      if (t < ms(d.start) + d.runtime * 60000) bal.runtime = null;
      return new Response(JSON.stringify(bal), { headers: { "content-type": "application/json" } });
    });
    // the college hub is this season's: keep its team names and colors, not this season's records, rankings or games
    if ((kind === "bowls" || kind === "cfpo") && /\/cfb\/data\/hub\.json/.test(url)) return RealFetch(u, o).then(function (r) { return r.json(); }).then(function (h) {
      var keep = ["id", "name", "short", "nick", "abbr", "conference", "logo", "color"];
      var teams = (h.teams || []).map(function (t) { var x = {}; keep.forEach(function (k) { if (t[k] != null) x[k] = t[k]; }); return x; });
      return new Response(JSON.stringify({ season: data ? data.season : null, teams: teams, games: [] }), { headers: { "content-type": "application/json" } });
    });
    // NFL survivor's Plan ahead and Win chances read the NFL hub's season: in practice, last season as of the practice clock
    if (kind === "nfl" && /\/nfl\/data\/games\.json/.test(url)) return games().then(function (d) {
      var t = now(), rows = pkGames(d.reg, t).map(function (g) { return ["REG", g.week, String(g.kickoff).slice(0, 10), g.away, g.home, g.final ? g.ap : null, g.final ? g.hp : null, g.line == null ? null : -Number(g.line), 0, 0, ""]; });
      return new Response(JSON.stringify({ season: d.season, games: rows }), { headers: { "content-type": "application/json" } });
    });
    return RealFetch(u, o);
  };
  function rpc(fn, a) {
    a = a || {};
    if (!kind) return Promise.resolve(err("Practice isn't ready for this game yet."));
    if (fn === "mm_board" || fn === "mm_board_as") return board();
    if (fn === "mm_as") return saveCall(a.p_fn, a.p_args || {});
    if (/^mm_(save_|pick)/.test(fn)) return saveCall(fn, a);
    if (fn === "mm_remind_get") return Promise.resolve({ remind: false, recap: false });
    if (fn === "mm_pools_mine" || fn === "pk_groups_mine" || fn === "wn_mine" || fn === "mm_invites_mine") return Promise.resolve([]);
    if (fn === "mm_squares_claim" || fn === "mm_squares_draw") return saveCall(fn, a);
    if (/^mm_(pool_spawn|pool_delete|pool_transfer|pool_leave|member_remove|remind_set|recap_set|squares)/.test(fn)) return Promise.resolve(err("That's for a real pool: practice keeps nothing."));
    return Promise.resolve({ ok: true });
  }

  function install() {
    var C = window.FK && window.FK.cloud;
    if (!C) return;
    C.user = function () { return { id: "me", email: "you@practice" }; };
    C.rpc = rpc;
    C.fromLink = function () { return Promise.resolve(null); };
    C.nflPost = function () { return Promise.resolve(null); };
  }
  // a page practice can't play yet stays as it is, with the bar offering the games it can
  if (kind) install();

  // ---------- the bar: the practice clock and the buttons that move it ----------
  var ET = { timeZone: "America/New_York" };
  function when(t) { return new RealDate(t).toLocaleString("en-US", Object.assign({ month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }, ET)).replace(":00 ", " "); }
  function moments(d) {
    if (kind === "oscars") { var at = awards(d), ts = Object.keys(at).map(function (k) { return at[k]; }).sort(function (x, y) { return x - y; }); return { kicks: [ms(d.start)], ends: ts.map(function (x) { return x + 60000; }) }; }
    var list = kind === "nfl" ? d.reg : kind === "nflpo" || kind === "squares" || kind === "props" ? d.post : kind === "cfpo" ? d.games.filter(function (g) { return g.round >= 1; }) : d.games, ks = list.map(function (g) { return ms(g.kickoff || g.tip); }).sort(function (x, y) { return x - y; });
    return { kicks: ks, ends: ks.map(function (k) { return k + SET[kind].hours * 36e5; }) };
  }
  function bar() {
    var css = document.createElement("style");
    css.textContent = ".px-bar{position:fixed;left:0;right:0;bottom:0;z-index:9000;background:#101826;color:#fff;font:600 13px/1.3 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:8px 12px calc(8px + env(safe-area-inset-bottom));box-shadow:0 -6px 18px rgba(0,0,0,.25)}" +
      ".px-bar .px-in{max-width:1100px;margin:0 auto;display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px}" +
      ".px-bar .px-t{flex:1 1 260px;min-width:0}.px-bar .px-t b{color:#F6C445;font-size:11px;letter-spacing:.08em;text-transform:uppercase;margin-right:6px}" +
      ".px-bar .px-top{display:flex;align-items:center;gap:8px}.px-bar .px-top span{flex:1;min-width:0}.px-bar .px-x{padding:4px 9px;font-size:12px;border-color:rgba(255,255,255,.25)}" +
      ".px-bar .px-t span{font-weight:700;font-size:14px}.px-bar .px-t small{display:block;color:rgba(255,255,255,.7);font-weight:500;font-size:12px}" +
      ".px-bar .px-b{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;max-width:100%}" +
      ".px-bar button,.px-bar a{appearance:none;border:1px solid rgba(255,255,255,.35);background:transparent;color:#fff;border-radius:999px;padding:7px 11px;font:700 13px/1 inherit;font-family:inherit;cursor:pointer;text-decoration:none;white-space:nowrap;flex:none}" +
      ".px-bar .px-t small a.px-l{display:inline-block;margin:6px 6px 0 0;padding:5px 10px;font-size:12px}.px-bar .px-go{background:#F6C445;border-color:#F6C445;color:#101826}.px-bar button:disabled{opacity:.45;cursor:default}" +
      // a practice pool has no one to invite and nothing to set (and last year's ballot has no pundits' favorites saved)
      // the page's floating Save sits just above this bar, not under it (--px-h: the bar's height, kept by sizeVar below)
      "body{padding-bottom:calc(var(--px-h,104px) + 8px)}.pl-float{bottom:calc(var(--px-h,104px) + 10px)!important;z-index:9001!important}" + (kind === "oscars" ? "[data-oscfav]{display:none!important}" : "") + ".pl-share .pl-code,.pl-share [data-invite],.pl-inv,.pl-tabs [data-tab=settings],[data-plpush]{display:none!important}";
    document.head.appendChild(css);
    var el = document.createElement("div");
    var sizeVar = function () { document.documentElement.style.setProperty("--px-h", el.offsetHeight + "px"); };
    if (window.ResizeObserver) new ResizeObserver(sizeVar).observe(el); else window.addEventListener("resize", sizeVar);
    el.className = "px-bar"; el.setAttribute("role", "region"); el.setAttribute("aria-label", "Practice");
    el.innerHTML = '<div class="px-in"><div class="px-t"><div class="px-top"><b>Practice</b><span data-px-now></span>' +
      (kind ? '<button type="button" class="px-x" data-px="reset">Restart</button>' : "") + '<a class="px-x" href="' + location.pathname + '">Exit</a></div><small>' +
      (kind ? "Last season's games against five bots. Nothing is saved to your account." : "Pick a game to practice: " + PICK.map(function (x) { return '<a class="px-l" href="/pools/' + x[0] + '/?practice=1">' + x[1] + "</a>"; }).join(" ")) + "</small></div>" +
      (kind ? '<div class="px-b"><button type="button" class="px-go" data-px="next">' + (kind === "nfl" ? "Finish the week" : kind === "oscars" ? "Next award" : "Next game") + '</button><button type="button" data-px="day">Next game day</button><button type="button" data-px="end">To the end</button></div>' : "") + "</div>";
    document.body.appendChild(el);
    var tick = function () { var x = el.querySelector("[data-px-now]"); if (x && kind) x.textContent = when(now()) + " ET"; };
    tick(); setInterval(tick, 30000);
    if (!kind) return;
    games().then(function (d) {
      var m = moments(d), t = now(), nextEnd = m.ends.filter(function (e) { return e > t; })[0];
      if (!nextEnd) { el.querySelector('[data-px="next"]').disabled = true; el.querySelector('[data-px="end"]').disabled = true; el.querySelector("[data-px-now]").textContent += " · It's all over"; }
    });
    el.addEventListener("click", function (e) {
      var b = e.target.closest("[data-px]"); if (!b) return;
      var what = b.dataset.px;
      if (what === "reset") { if (!window.confirm || window.confirm("Start this practice pool over? Your picks go.")) { try { localStorage.removeItem(KEY); } catch (x) { /* fine */ } location.reload(); } return; }
      games().then(function (d) {
        var m = moments(d), t = now();
        if (what === "next") {
          // NFL survivor goes a week at a time: to just after the last game of the week that's on now (or next)
          if (kind === "nfl") {
            var g0 = d.reg.filter(function (g) { return endOf(g.kickoff) > t; }).sort(function (x, y) { return ms(x.kickoff) - ms(y.kickoff); })[0];
            if (g0) go(Math.max.apply(null, d.reg.filter(function (g) { return g.week === g0.week; }).map(function (g) { return endOf(g.kickoff); })) + 60000);
            return;
          }
          var e2 = m.ends.filter(function (x) { return x > t; })[0]; if (e2) go(e2 + 60000);
        }
        else if (what === "day") {
          // the next date with a game, at 10 AM Eastern (or an hour before its first game, if that's earlier)
          var day = function (x) { return new RealDate(x).toLocaleDateString("en-CA", ET); }, today = day(t);
          var k = m.kicks.filter(function (x) { return day(x) > today; })[0];
          if (k) go(Math.min(RealDate.parse(day(k) + "T15:00:00Z"), k - 36e5));
        }
        else if (what === "end") go(m.ends[m.ends.length - 1] + 36e5);
      });
    });
  }
  if (document.body) bar(); else document.addEventListener("DOMContentLoaded", bar);
  window.FK = window.FK || {};
  window.FK.practice = { kind: kind, now: now, board: board, state: function () { return state; } };
})();

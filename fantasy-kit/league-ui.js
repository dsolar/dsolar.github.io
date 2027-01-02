/* Fantasy Kit: a whole league site on top of FK.league, built from the FK.ui modules.
   Load after ui.js and league.js.

   FK.ui.leagueApp(opts) renders every page of a league into opts.el and the shell into opts.top:
     League   Overview, Standings, Scoreboard, Transactions, Draft results, Settings
     My Team  Roster and lineup, Schedule, Trades (offers, the trade window, review votes)
     Matchup  the head-to-head for any week
     Players  Free agents, All players, Watchlist, Waiver claims
     Commish  whatever opts.commishTools() returns
   opts: { top, el, sport, players, league(), save(L), me(), now(), frac(w) (how much of week w has played),
           brand, right(), switcher, commishTools(), draftHref, notice() (html above every page) } */
(function (root) {
  "use strict";
  const FK = root.FK, S = FK.sports, G = FK.league, U = FK.ui, F = FK.draft;
  const { esc, $, $$, money, ord, teamAv, pname, teamName, posChips } = U;

  function leagueApp(opts) {
    const { sport } = opts;
    const L = () => opts.league();
    // before the draft (opts.pre: { overview, commish, queue, when }): the hub runs on a stand-in league with no rosters
    // or schedule. League, Players, Draft and Commissioner only, nothing to add or trade, and the star is the draft queue
    const pre = () => (opts.pre ? opts.pre() : null);
    let dead = false;
    let ctx = G.context(L(), opts.players, sport, opts.hooks);
    const refresh = () => (ctx = G.context(L(), opts.players, sport, opts.hooks));
    const save = () => { opts.save(L()); refresh(); };
    const me = () => opts.me();
    const now = () => (opts.now ? opts.now() : Date.now());
    const T = (id) => L().teams[id];
    const isMe = (id) => me() != null && id === me();
    const sc = () => G.scoring(L(), ctx);
    const pts = () => sc().type === "points";
    const fmtS = (x) => (x == null ? "-" : pts() ? (Math.abs(x) < 0.05 ? 0 : x).toFixed(1) : String(Math.round(x) || 0));
    const ui = { moving: null, week: null, pf: { q: "", pos: sport.groups && (sport.scorings[L().scoring] || {}).type !== "points" ? "g:" + Object.keys(sport.groups)[0] : "" }, psort: { k: "rank", dir: 1 }, pshow: "avail", txf: "", sbWeek: null };
    const stories = U.store("fk-stories");
    const storyTone = () => stories.get("tone", "straight");
    const curWeek = () => Math.min(L().week, G.totalWeeks(L()));
    const weekLabel = (w) => FK.experience.weekLabel(sport, w, G.weekStart(L(), w), L().settings.slate);
    const over = () => L().week > G.totalWeeks(L());
    // real scores: nothing is live until the week's first game kicks off (a football Wednesday is still "Projected")
    // Has any of this week's games started? The league's kickoff times if it has them, else the live feed's teams, else
    // for football the week's first game (Thursday night; the week opens Tuesday), so a Wednesday never reads "Live".
    const anyKicked = (w) => {
      const k = L().kick;
      if (k && k.week === w && k.teams) return Object.values(k.teams).some((t) => t <= now());
      const lv = liveWeek(w);
      if (lv && lv.teams && Object.keys(lv.teams).length) return Object.values(lv.teams).some((t) => t.played || t.live);
      if (L().sport === "nhl") { const rw = G.realWeek(L(), ctx, w); return !!(rw && Object.values(rw.lines || {}).some((x) => (x.sk && x.sk[0] > 0) || (x.goalie && x.goalie[0] > 0))); }
      return !S.football(L().sport) || now() >= G.weekStart(L(), w) + (L().sport === "cfb" ? 36 : 60) * 36e5;
    };
    const noKicks = (w) => !!(L().settings.real && w === L().week && !anyKicked(w));
    const frac = (w) => { if (w < L().week) return 1; if (noKicks(w)) return 0; const f = opts.frac ? opts.frac(w) : 0; return f < 0.01 ? 0 : f; };
    const standings = () => G.standings(L());
    const gl = () => G.isGuillotine(L());
    // moves are open while the season runs and your team is alive; trades also stop at the deadline
    const canMove = () => !pre() && me() != null && !over() && G.isAlive(L(), me());
    // a dynasty keeps trading through the offseason, until next season starts
    const canTrade = () => !pre() && me() != null && L().settings.trades !== false && (G.offseason(L()) || (canMove() && !(L().settings.deadline && L().week > L().settings.deadline)));
    const bb = () => !!L().settings.bestBall;
    const roto = () => G.isRoto(L());
    // total points: no weekly games, the season's points add up; flat: either format with no schedule
    const tot = () => !!(G.isTotal && G.isTotal(L()));
    const flat = () => roto() || tot();
    const recOf = (id) => {
      const r = standings().find((x) => x.team === id);
      if (!r) return "";
      if (gl()) return r.alive ? (over() ? "Champion" : "Alive") : `Out week ${r.out}`;
      if (roto()) return `${ord(r.rank)}, ${fmtPts(r.pts)} pts`;
      if (tot()) return `${ord(r.rank)}, ${fmtS(r.pf)} pts`;
      return `${r.w}-${r.l}${r.t ? "-" + r.t : ""}`;
    };
    // the chopping block for a week, computed once per render (the chop odds take a few hundred simulations)
    let blockCache = {};
    const blockOf = (w) => { const k = w + ":" + frac(w).toFixed(3); return (blockCache[k] = blockCache[k] || G.block(L(), ctx, w, frac(w))); };
    const blockRow = (w, id) => blockOf(w).find((r) => r.team === id);
    const runAt = () => G.waiverRunAt(L());
    const whenRun = () => new Date(runAt()).toLocaleString("en-US", { weekday: "long", hour: "numeric", minute: "2-digit" });
    // the next waiver run: this week's if it hasn't happened, otherwise next week's
    const claimsRun = () => {
      if (L().settings.waiverAt == null) {
        const next = L().claims.filter((c) => c.team === me() && c.status === "open").map((c) => G.clearAt(L(), c.add)).filter((x) => x > now()).sort((a, b) => a - b)[0];
        return next ? `Each claim runs when its player clears waivers. Next: ${G.waiverWhen(next)}.` : "Each claim runs when its player clears waivers, at 3 AM Eastern.";
      }
      const at = now() < runAt() ? runAt() : G.waiverRunAt(L(), L().week + 1);
      return `Claims run ${new Date(at).toLocaleString("en-US", { weekday: "long", hour: "numeric", minute: "2-digit" })}.`;
    };
    const LOCK = `<svg class="lk-i" viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><rect x="3" y="7" width="10" height="7.5" rx="1.6" fill="currentColor"/><path d="M5.2 7V5.2a2.8 2.8 0 0 1 5.6 0V7" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>`;
    /* ---------- the heist's results ---------- */
    // a player's heist mark: stolen (1.5x for his new team) or jinxed (half)
    const heistTag = (p) => poolTag(p) + gradTag(p) + elTag(p);
    // a taxi prospect who graduated: promote him, or he's promoted for you
    const gradTag = (p) => { const g = p && L().grad && L().grad[p.id]; return g ? ` <span class="tag gold" title="He's not a prospect anymore. Promote him from the taxi squad, or he's promoted after week ${g.week + 2}">Graduated: promote by week ${g.week + 2}</span>` : ""; };
    // a conference-only league: a rostered player traded to the other half keeps his spot but doesn't score
    const poolTag = (p) => (p && S.outOfPool && S.outOfPool(L(), p) ? ` <span class="tag loss" title="Traded out of this ${esc(S.POOL_NAMES[S.poolRuleOf(L())] || "")} league: he doesn't score">Out of ${esc(S.poolRuleOf(L()))}</span>` : "");
    const elTag = (p) => { const m = p && L().pmult && L().pmult[p.id], et = p && L().etags && L().etags[p.id]; return !m || m === 1 ? ""
      : et === "stolen" ? ` <span class="tag loss" title="Stolen in the white elephant draft: scores ${Math.round(m * 100)}% all season">Stolen ${Math.round(m * 100)}%</span>`
      : et === "golden" ? ` <span class="tag gold" title="A make-up pick after a steal: scores ${Math.round(m * 100)}% all season">Golden ${Math.round(m * 100)}%</span>` : m > 1 && L().settings.cap ? ` <span class="tag win" title="Nobody else picked him: he scores ${m}x">Unique ${m}x</span>` : m > 1 ? ` <span class="tag win" title="Stolen in the heist: scores ${m}x">${m}x</span>` : ` <span class="tag loss" title="Jinxed in the heist: scores ${m === 0.5 ? "half" : m + "x"}">Jinxed</span>`; };
    // One matchup's heist, both sides: what each team shielded, and every strike with how it landed
    function heistCard(t, opts2 = {}) {
      const H = L().heist; if (!H) return "";
      const pair = H.pairs.find((x) => x.includes(t)); if (!pair) return "";
      const nm = (pid) => esc((ctx.byId[pid] || {}).n || "a player");
      const line = (e, i) => `<li class="${e.ok ? "ok" : "no"}" style="--i:${i}"><span class="hz-k ${e.type}">${e.type === "steal" ? "Steal" : "Jinx"}</span><span><b>${esc(T(e.by).abbr)}</b> ${e.type === "steal" ? "went for" : "jinxed"} <b>${nm(e.pid)}</b></span><b class="hz-r">${e.ok ? (e.type === "steal" ? "Stolen" : "Halved") : "Blocked"}</b></li>`;
      const evs = H.events.filter((e) => pair.includes(e.by));
      const side = (x) => `<div class="hz-sd"><div class="hz-t">${teamAv(T(x), "sm")}<b>${esc(T(x).name)}</b></div><p class="ps">Shielded ${(H.shields[x] || []).map(nm).join(", ") || "no one"}.</p><ul class="hz-ev">${evs.filter((e) => e.by === x).map(line).join("") || `<li class="none"><span class="ps">No strikes.</span></li>`}</ul></div>`;
      const lost = isMe(t) && L().rosters[t].length < G.maxRoster(L()) && !over() ? `<div class="alert"><span>A steal left a spot open in your lineup. Pick up a free agent for it before his game starts: he scores normal points.</span><a class="btn sm go" href="#players/fa">Free agents</a></div>` : "";
      const order = isMe(pair[1]) ? [pair[1], pair[0]] : pair;   // your side first
      const note = `Stolen players score ${F_HEIST().steal}x for their new team; jinxed ones score half.`;
      return `<div class="card hz-card${opts2.reveal ? " reveal" : ""}${opts2.stack ? " stack" : ""}">${opts2.reveal ? `<p class="ps" style="margin:0 0 4px">${note}</p>` : `<div class="mod-h"><h2>The heist</h2><span class="ps">${note}</span></div>`}${lost}<div class="hz-sds">${side(order[0])}${side(order[1])}</div></div>`;
    }
    const F_HEIST = () => Object.assign({}, FK.draft.HEIST, (L().draft && L().draft.season && L().draft.season.heist) || {});
    // the first time you open the league after its heist: the results, revealed one by one
    function heistReveal() {
      const H = L().heist, mid = me(); if (!H || mid == null || U.dialogOpen()) return;
      const key = "fk-heist-seen:" + (L().created || "") + ":" + (L().name || "");
      try { if (localStorage.getItem(key)) return; localStorage.setItem(key, "1"); } catch (e) { return; }
      U.dialog(`<h3 class="disp">The heist</h3>${heistCard(mid, { reveal: true })}<div class="acts"><button class="btn go" data-close>On to the week</button></div>`, null, { wide: true });
    }
    // the roster's views (baseball): last season's stats, projections when the pool has them, ranks, keeper costs,
    // and this week while the season's on
    function rosterViews() {
      const lines = (sport.data && sport.data.lines) || {}, yr = (sport.data && sport.data.season) || L().season || "Season";
      const base = [["stats", `${yr} stats`]].concat(lines.pbat || lines.psk ? [["proj", sport.key === "nhl" ? "Workload projection" : `${Number(yr) ? Number(yr) + 1 : "Season"} proj`]] : [], sport.data && sport.data.prev ? [["prev", `${sport.data.prev} stats`]] : [], [["ranks", "Ranks"]], L().settings.keepers || L().settings.dynasty ? [["keep", "Keepers"]] : []);
      // in season a points league opens on this week's points; a categories league on the season's stats
      const recent = recentOn() ? [["recent", "Recent"]] : [];
      return over() ? base : pts() ? [["week", "This week"]].concat(recent, base) : base.slice(0, 1).concat(recent, base.slice(1), [["week", "This week"]]);
    }
    /* Recent form: a player's real box scores over the last 1, 2 or 4 weeks of the league, added up and read like his
       season line (per game where the season line is per game; rates worked out again from their parts). The data is
       weekly, so the windows are whole weeks: this week counts once it's at least three days old. */
    const RECENT = [[1, "Last week"], [2, "Last 2 weeks"], [4, "Last 4 weeks"]];
    const recentOn = () => !!(L().settings.real && ctx.hooks && ctx.hooks.real && ctx.hooks.real.weeks) && !over() && !G.offseason(L()) && L().week > 1;
    const recentSpan = () => (RECENT.some((x) => x[0] === ui.rspan) ? ui.rspan : 2);
    function recentWeeks(n) {
      const cur = Math.min(L().week, G.totalWeeks(L())), first = frac(cur) >= 3 / 7 ? cur : cur - 1, out = [];
      for (let w = first; w >= 1 && out.length < n; w--) out.push(w);
      return out;
    }
    let recentCache = null;
    function recentOf(p, span) {
      const n = span || recentSpan(), ws = recentWeeks(n), key = `${n}:${ws.join(",")}:${L().week}`;
      recentCache = recentCache || {};
      const C = recentCache[n] && recentCache[n].key === key && recentCache[n].R === ctx.hooks.real ? recentCache[n] : (recentCache[n] = { key, R: ctx.hooks.real, m: {} });
      if (C.m[p.id]) return C.m[p.id];
      const R = ctx.hooks.real, sc = G.scoring(L(), ctx), lines = sport.data.lines || {}, acc = {};
      const RATE = /^(avg|obp|ops|slg|era|whip|gaa|svp)$/;
      let pts = 0, any = false;
      for (const w of ws) {
        const rw = G.realWeek(L(), ctx, w), line = rw && rw.lines && rw.lines[p.id];
        if (!line) continue;
        any = true;
        if (sc.type === "points") pts += G.realPts(R, sc, line, p) || 0;
        for (const [key, def] of Object.entries(lines)) {
          const cols = R.lines ? R.lines[key] : R.cols, vals = R.lines ? line[key] : line;
          if (!cols || !vals || (!R.lines && key !== R.line && !def.cols.every((c) => cols.includes(c)))) continue;
          const a = acc[key] || (acc[key] = def.cols.map(() => 0));
          def.cols.forEach((c, i) => { const j = cols.indexOf(c); if (j >= 0 && !RATE.test(c)) a[i] += vals[j] || 0; });
        }
      }
      const out = Object.assign({}, p, { l: {}, fpts: null, fpg: null, recent: any });
      for (const [key, a] of Object.entries(acc)) {
        const cols = lines[key].cols, at = (c) => { const i = cols.indexOf(c); return i >= 0 ? a[i] : null; }, set = (c, v) => { const i = cols.indexOf(c); if (i >= 0) a[i] = v; };
        // baseball and hockey rates, from their parts
        if (key === "bat" || key === "pbat") { const ab = at("ab"), h = at("h"), bb = at("bb") || 0, hbp = at("hbp") || 0, sf = at("sf") || 0, tb = at("tb"); const obp = ab + bb + hbp + sf > 0 ? (h + bb + hbp) / (ab + bb + hbp + sf) : 0; set("avg", ab ? h / ab : 0); set("obp", obp); set("ops", ab ? obp + tb / ab : 0); }
        if (key === "pit" || key === "ppit") { const outs = at("outs"), ip = outs != null && outs > 0 ? outs / 3 : at("ip") || 0; if (outs != null && outs > 0) set("ip", Math.floor(ip) + (outs % 3) / 10); set("era", ip ? (at("er") * 9) / ip : 0); set("whip", ip ? ((at("bb") || 0) + (at("h") || 0)) / ip : 0); }
        if (key === "goalie") { const mn = at("min"), sa = at("sa"); set("gaa", mn ? (at("ga") * 60) / mn : 0); set("svp", sa ? at("saves") / sa : 0); }
        // a per-game season line reads per game here too
        if (/per game/i.test(lines[key].label || "") || /^p?pg$/.test(key)) { const g = at("gp") || at("g") || 0; out.l[key] = a.map((v, i) => (/^(gp|g|eg)$/.test(cols[i]) ? v : g ? v / g : 0)); }
        else out.l[key] = a;
      }
      if (sc.type === "points") {
        const gk = sport.gamesCol || "g", gl = Object.keys(out.l).find((k) => lines[k].cols.includes(gk) || lines[k].cols.includes("gp"));
        const g = gl ? out.l[gl][lines[gl].cols.indexOf(lines[gl].cols.includes(gk) ? gk : "gp")] : 0;
        out.fpts = any ? pts : null; out.fpg = g ? pts / g : null;
      }
      return (C.m[p.id] = out);
    }
    // where a player went in this league's draft: { r: round, n: overall pick }
    let draftIdx = null;
    function draftedAt(pid) {
      const D = L().draft;
      if (!D || !Array.isArray(D.board)) return null;
      if (!draftIdx || draftIdx.D !== D) { draftIdx = { D, m: {} }; const n = D.teams ? D.teams.length : L().teams.length; D.board.forEach((x, k) => { if (x && x.pid != null) draftIdx.m[x.pid] = { r: Math.floor(k / n) + 1, n: k + 1 }; }); }
      return draftIdx.m[pid] || null;
    }
    // how a player came to a team: the last move that brought him there, or the draft
    const md = (t) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    function acquiredOf(pid, tid) {
      const x = L().tx.slice().reverse().find((y) => y.team === tid && (y.adds || []).includes(pid));
      if (x && x.type === "trade") return { how: "Trade", detail: `${x.other != null && L().teams[x.other] ? `with ${esc(T(x.other).abbr || T(x.other).name)}, ` : ""}${md(x.at)}` };
      if (x && x.type === "waiver") return { how: "Waivers", detail: `${x.faab != null && L().settings.waivers === "faab" ? `$${x.faab}, ` : ""}${md(x.at)}` };
      if (x && (x.type === "add" || x.type === "fa")) return { how: "Free agent", detail: md(x.at) };
      const D = L().draft, i = D && Array.isArray(D.board) ? D.board.findIndex((y) => y && y.pid === pid && y.team === tid) : -1;
      if (i >= 0) { const n = D.teams.length, r = Math.floor(i / n) + 1; return { how: D.board[i].keeper ? "Kept" : "Drafted", detail: `Round ${r} (${i + 1} overall)` }; }
      return x ? { how: "Added", detail: md(x.at) } : null;
    }
    // a league that drafted by auction prices players in dollars; a snake league has no use for them
    const auctionLg = () => !!(L().draft && L().draft.type === "auction") || !!L().settings.cap;
    const act = (fn, okMsg) => { const r = fn(); if (r && r.ok === false) { U.toast(r.why, true); return false; } save(); if (okMsg) U.toast(okMsg); if (U.dialogOpen()) setTimeout(render, 0); else render(); return true; };
    // review windows and offer lifetimes read in plain time
    const fmtHours = (h) => (h < 1 ? `${Math.max(1, Math.round(h * 60))} minutes` : h < 48 ? `${Math.round(h)} hour${Math.round(h) === 1 ? "" : "s"}` : `${Math.round(h / 24)} days`);
    const watch = () => { if (pre()) return pre().queue(); const w = L().watch; return (w[me()] = w[me()] || []); };

    /* ---------- routing ---------- */
    const TABS = () => pre() ? [["league", "League"], ["team", "My Team"], ["players", "Players"], ["draft", "Draft"]].concat(opts.commishTools ? [["commish", "Commissioner"]] : []) : [["league", "League"], ["team", "My Team"], ["matchup", gl() ? "The block" : roto() ? "Categories" : tot() ? "This week" : allplay1() ? "Board" : "Matchup"], ["players", "Players"], ["draft", "Draft"]].concat(opts.commishTools ? [["commish", "Commissioner"]] : []);
    // the sports with Yahoo's daily % rostered (the Trends page, tools/ownership_pull.py)
    const OWN_SPORTS = new Set(["mlb", "nfl", "nba", "nhl"]);
    function subsOf(tab) {
      // before the draft: what Yahoo shows then, standings at 0-0, every roster's empty spots, the player pool
      if (pre()) return tab === "league" ? [["overview", "Overview"], ["standings", gl() ? "Survivors" : "Standings"], ["managers", "Managers"], ["rules", "Rules"]].concat(opts.chat ? [["chat", "Chat", opts.chat.unread()]] : [])
        : tab === "team" ? [["roster", "Roster"]].concat(flat() ? [] : [["schedule", gl() ? "History" : "Schedule"]])
        : tab === "players" ? [["all", "All players"], ["watch", "Your queue"]].concat(OWN_SPORTS.has(sport.key) ? [["trends", "Trends"]].concat(hasNews() || sport.key === "mlb" ? [["news", "News"]] : []) : hasNews() ? [["news", "News"]] : []) : [];
      if (tab === "league") return [["overview", "Overview"]].concat([["standings", gl() ? "Survivors" : "Standings"]], pictureOn() ? [["picture", "Playoff picture"]] : [], [["scoreboard", gl() ? "Weekly results" : flat() ? "By week" : "Scoreboard"]].concat(recapOn() && lastDone() >= 1 ? [["recap", "Recap"]] : []).concat(pickOn() ? [["picks", "Pick'em"]] : []).concat(betOn() ? [["bets", "Side bets"]] : []).concat(!pts() && !gl() && sc().type === "cats" ? [["teamstats", "Team stats"]] : []).concat([["rosters", "Rosters"], ["transactions", "Transactions"], ["managers", "Managers"]]).concat(opts.dues ? [["dues", "Dues"]] : []).concat([["history", "History"], ["rules", "Rules"]]).concat(opts.chat ? [["chat", "Chat", opts.chat.unread()]] : []));
      if (tab === "commish") return [["home", "Overview"], ["season", "Season"], ["managers", "Managers"], ["rules", "Rules"], ["rosters", "Rosters & trades"]];
      if (tab === "team") return [["roster", "Roster"]].concat(flat() ? [] : [["schedule", gl() ? "History" : "Schedule"]]).concat(L().settings.trades === false ? [] : [["trades", "Trades", pendingTrades()]]);
      if (tab === "players") return [["fa", "Free agents"]].concat(L().settings.rental && !over() ? [["market", "Rental market"]] : []).concat([["all", "All players"], ["watch", "Watch list"]]).concat(L().settings.trades !== false && me() != null && !gl() ? [["finder", "Trade finder"]] : []).concat([ ["claims", "Waiver claims", L().claims.filter((c) => c.team === me() && c.status === "open").length]]).concat(hasNews() ? [["news", "News"]] : [], [["trends", "Trends"], ["tx", "Transactions"]]);
      return [];
    }
    const pendingTrades = () => L().trades.filter((t) => (t.status === "pending" && t.to === me()) || (t.status === "review" && G.voters(L(), t).includes(me()) && !(t.votes || {})[me()])).length;
    function route() {
      const r = U.route("league");
      // pages that moved: transactions went under Players, settings became Rules
      if (r.tab === "league" && r.sub === "tx") { r.tab = "players"; history.replaceState(null, "", location.pathname + location.search + "#players/tx"); }
      if (r.tab === "league" && r.sub === "settings") { r.sub = "rules"; history.replaceState(null, "", location.pathname + location.search + "#league/rules"); }
      if (!TABS().some((t) => t[0] === r.tab)) r.tab = "league";
      const subs = subsOf(r.tab);
      if (subs.length && !subs.some((s) => s[0] === r.sub)) { r.arg = r.tab === "team" && /^\d+$/.test(r.sub) ? r.sub : r.arg; r.sub = subs[0][0]; }
      return r;
    }
    const teamHref = (id) => `#team/roster/${id}`;
    const matchHref = (w, i) => `#matchup/${w}/${i}`;

    // pick your opponent: who chose this matchup
    const pickedBy = (w, m) => { const p = L().picked && L().picked[w]; return p ? (p.includes(m.a) ? m.a : p.includes(m.b) ? m.b : null) : null; };
    /* ---------- view models ---------- */
    // Each team's winning percentage going into week w (categories or games, the way the league counts them)
    function pctBefore(w) {
      const rec = {}, cats = L().settings.tally === "cats";
      for (let k = 1; k < Math.min(w, L().settings.weeks + 1); k++) for (const g of L().results[k] || []) {
        for (const [t, me, op] of [[g.a, g.sa, g.sb], [g.b, g.sb, g.sa]]) { const r = (rec[t] = rec[t] || { w: 0, l: 0 }); if (cats) { r.w += me; r.l += op; } else if (me > op) r.w++; else if (me < op) r.l++; }
      }
      return (t) => { const r = rec[t]; return r && r.w + r.l ? r.w / (r.w + r.l) : 0; };
    }
    // The week's headline game: in the regular season the two best records meeting (from week 2), in the playoffs the
    // championship. Returns the game's index in G.matchups, or -1.
    function featuredGame(w, ms) {
      if (gl() || flat()) return -1;
      if (w > L().settings.weeks) return ms.findIndex((m) => (m.kind === "title" && (G.roundOf(L(), w) || {}).name === "Final") || m.kind === "chase");
      if (w < 2) return -1;
      // two good teams, not one great team carrying a bad one: the weaker side's record decides it. Late in the
      // season a game between teams on the playoff bubble gets a lift
      const pct = pctBefore(w), po = L().settings.playoffTeams || 0, late = po && w > L().settings.weeks - 4;
      const order = L().teams.map((t) => t.id).sort((a, b) => pct(b) - pct(a)), bubble = (t) => (late && Math.abs(order.indexOf(t) + 0.5 - po) <= 2.5 ? 0.06 : 0);
      let best = -1, bv = -1;
      ms.forEach((m, i) => { const v = Math.min(pct(m.a), pct(m.b)) + 0.15 * Math.max(pct(m.a), pct(m.b)) + bubble(m.a) + bubble(m.b); if (v > bv) { bv = v; best = i; } });
      return best;
    }
    function gamesVM(w) {
      const ms = G.matchups(L(), ctx, w, frac(w)), fi = featuredGame(w, ms);
      return ms.map((m, idx) => ({ feat: idx === fi, ...(idx === fi && w <= L().settings.weeks ? { featLabel: "Matchup of the week" } : {}),
        href: matchHref(w, m.i), me: isMe(m.a) || isMe(m.b), status: m.final ? "final" : m.live ? "live" : "proj",
        label: m.final ? "Final" : m.live ? "Live" : pts() ? `${weekLabel(w)}, projected` : `${weekLabel(w)}`, sub: w > L().settings.weeks ? kindName(m.kind, w) : pickedBy(w, m) ? `${T(pickedBy(w, m)).abbr}'s pick` : "",
        a: { team: T(m.a), score: m.final || m.live ? m.sa : pts() ? m.pa : null, rec: recOf(m.a) }, b: { team: T(m.b), score: m.final || m.live ? m.sb : pts() ? m.pb : null, rec: recOf(m.b) }, m,
        wp: m.final ? null : m.winProb,
      })).map((g) => (g.featLabel ? Object.assign(g, { sub: g.featLabel }) : g)).sort((x, y) => (y.me ? 2 : 0) + (y.feat ? 1 : 0) - (x.me ? 2 : 0) - (x.feat ? 1 : 0));   // your game first, then the headline game
    }
    function versusVM(w, m) {
      if (isMe(m.b)) m = flip(m);
      const live = !m.final;
      const pj = live && m.proj ? m.proj : null;
      // before anyone has played, the projection is the score worth reading, not two zeros
      const pre = live && !m.live && pts() && !(m.sa || m.sb) && m.pa != null;
      // the same for categories: before the week's first game the cells show each side's projected line, not zeros
      const catPre = live && !m.live && !pts() && !!pj && !(m.frac > 0) && !(m.sa || m.sb);
      // counting stats are whole numbers (runs, hits, strikeouts); rates keep their own format. The first pitching
      // category starts a new group, so hitting and pitching read apart
      const cats = !pts() && m.cats ? sc().cats.map((c, i, all) => { const [x, y, d] = m.cats[c.k]; const f = c.fmt || ((v) => String(Math.round(v))); const q = pj && pj.probs[c.k], px = pj && pj.cats[c.k]; if (catPre && px) return { label: c.label, fa: f(px[0]), fb: f(px[1]), d: q == null ? 0 : q > 0.5 ? 1 : q < 0.5 ? -1 : 0, p: q, pa: f(px[0]), pb: f(px[1]), grp: i > 0 && (c.line || "") !== (all[i - 1].line || "") }; return { label: c.label, fa: f(x), fb: f(y), d, p: q, pa: px ? f(px[0]) : null, pb: px ? f(px[1]) : null, grp: i > 0 && (c.line || "") !== (all[i - 1].line || "") }; }) : null;
      // a category week projects to a record: "Projected 6-3"
      const rec = (x, y, t) => `${x}-${y}${t ? `-${t}` : ""}`;
      if (pre) return { a: { team: T(m.a), rec: recOf(m.a), score: m.pa, projText: "Projected" }, b: { team: T(m.b), rec: recOf(m.b), score: m.pb, projText: "Projected" }, wp: m.winProb, status: "No games yet", live: false, cats: null, fmt: fmtS };
      return { a: { team: T(m.a), rec: recOf(m.a), score: m.sa, proj: live && pts() ? m.pa : null, projText: pj ? `Projected ${rec(pj.sa, pj.sb, pj.ties)}` : null }, b: { team: T(m.b), rec: recOf(m.b), score: m.sb, proj: live && pts() ? m.pb : null, projText: pj ? `Projected ${rec(pj.sb, pj.sa, pj.ties)}` : null },
        wp: live ? m.winProb : null, status: m.final ? "Final" : m.live ? `Live, ${Math.round((m.frac || 0) * 100)}% played` : catPre ? "No games yet: projected lines" : "Projected", live: m.live, cats, fmt: fmtS };
    }
    // the same game with the sides swapped, so your team reads first
    function flip(m) {
      const cats = m.cats ? Object.fromEntries(Object.entries(m.cats).map(([k, [x, y, d]]) => [k, [y, x, -d]])) : m.cats;
      const proj = m.proj ? { cats: Object.fromEntries(Object.entries(m.proj.cats).map(([k, [x, y, d]]) => [k, [y, x, -d]])), sa: m.proj.sb, sb: m.proj.sa, ties: m.proj.ties, probs: Object.fromEntries(Object.entries(m.proj.probs).map(([k, q]) => [k, 1 - q])) } : m.proj;
      return Object.assign({}, m, { proj, a: m.b, b: m.a, sa: m.sb, sb: m.sa, pa: m.pb, pb: m.pa, ta: m.tb, tb: m.ta, w: m.w === "a" ? "b" : m.w === "b" ? "a" : m.w, winProb: m.winProb == null ? null : 1 - m.winProb, cats, outlook: m.outlook ? [m.outlook[1], m.outlook[0]] : m.outlook });
    }
    // with the live feed: "Playing now", "2 games left", or nothing to say
    function liveLeft(p, w) {
      const R = (opts.hooks || {}).real, lv = R && R.live, rw = G.realWeek(L(), ctx, w), t = lv && lv.teams && lv.teams[p.t];
      if (!t || !rw || rw.start !== lv.start) return "";
      return t.live ? "Playing now" : t.left ? `${t.left} game${t.left === 1 ? "" : "s"} left` : t.played ? "Done this week" : "No games this week";
    }
    /* ---------- gameday: each pro team's games this week, from the live feed ---------- */
    // a one-day league (basketball's day slates): its night's games, inside the live feed's week
    const dayL = () => { const sl = L().settings.slate; return sl && Array.isArray(sl.list) ? sl : null; };
    const liveWeek = (w) => {
      const R = (opts.hooks || {}).real, lv = R && R.live, d = dayL();
      if (d) return lv && lv.games && d.list.some(g => (lv.games[g.away] || []).some(x => String(x.id) === String(g.id))) ? lv : null;
      const rw = G.realWeek(L(), ctx, w); return lv && rw && rw.start === lv.start ? lv : null;
    };
    const gamesOf = (p, w) => {
      const lv = liveWeek(w); if (!(lv && lv.games && p && p.t)) return null;
      const gs = lv.games[p.t] || [], d = dayL();
      if (!d) return gs;
      const ids = new Set(d.list.map((g) => g.id));
      return gs.filter((g) => ids.has(g.id));
    };
    // the game that matters now: one being played, else the next, else the last
    const gameNow = (gs) => FK.gameday.current(gs, now());
    const kick = (at) => new Date(at).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" }).replace(":00", "");
    // "Sun 1 PM vs NYJ", "Q3 4:21, 17-10", "Final, W 24-17", plus "2 of 4 played" for the daily sports
    // the schedule's known for this week (a real season): what "Start active players" goes by
    const hasGames = (tid, w) => L().rosters[tid].some((x) => ctx.byId[x] && Array.isArray(gamesOf(ctx.byId[x], w)));
    // football: this week's opponent and how that defense has done against his position (league.matchupOf)
    const muOf = (p, w) => (G.matchupOf && p && w ? G.matchupOf(L(), ctx, p, w) : null);
    function muWords(p, m) {
      const k = m.n - m.rank + 1, pos = (p.pos || [])[0] || "";
      return `${k === 1 ? "the most" : m.rank === 1 ? "the fewest" : k <= m.n / 2 ? `the ${ord(k)}-most` : `the ${ord(m.rank)}-fewest`} points to ${pos}s`;
    }
    const muShort = (p, m) => { const k = m.n - m.rank + 1, pos = (p.pos || [])[0] || ""; return k === 1 ? `Most to ${pos}s` : m.rank === 1 ? `Fewest to ${pos}s` : k <= m.n / 2 ? `${ord(k)}-most to ${pos}s` : `${ord(m.rank)}-fewest to ${pos}s`; };
    const muTip = (p, m) => `${m.def} has given up ${muWords(p, m)} this season, ${fmtS(m.avg)} a game`;
    function muTag(p, m) {
      // a player who's out won't play the matchup, so no tag
      if (!m || !m.ease || (p.inj && /^(out|o|ir|il|susp|pup|nfi)/i.test(String(p.inj)))) return "";
      return ` <span class="tag ${m.ease === "easy" ? "win" : "loss"} mu" title="${esc(muTip(p, m))}">${m.ease === "easy" ? "Easy" : "Tough"}<span class="mu-w"> matchup</span></span>`;
    }
    function gameChip(p, w) {
      const gs = gamesOf(p, w);
      if (!gs) { const m = muOf(p, w); return m ? (m.bye ? `<span class="gm none">Bye week</span>` : `<span class="gm" title="${m.rank ? esc(muTip(p, m)) : ""}">${m.home ? "vs" : "@"} ${esc(m.def)}</span>${muTag(p, m)}`) : ""; }
      if (!gs.length) return `<span class="gm none">No game this week</span>`;
      const g = gameNow(gs), done = gs.filter((x) => x.state === "post").length;
      const of = gs.length > 1 ? `<span class="gm-of">${done} of ${gs.length} played</span>` : "";
      const lv = liveWeek(w), R = (opts.hooks || {}).real;
      // after the game: the weekly file stands in when it's the only game he's played this week, and a player the
      // file has no line for, once his team's game is in it, didn't play
      const rw = done ? G.realWeek(L(), ctx, w) : null, gpAt = R && R.cols ? R.cols.indexOf(R.cols.includes("gp") ? "gp" : "g") : -1;
      const wkLine = rw && rw.lines ? rw.lines[p.id] : null, gpOf = (ln) => (Array.isArray(ln) && gpAt >= 0 ? ln[gpAt] || 0 : null);
      const teamIn = () => !!(rw && rw.lines) && opts.players.some((x) => x.t === p.t && x.id !== p.id && (gpOf(rw.lines[x.id]) || 0) >= done);
      const box = (game) => {
        let line = FK.gameday.line(sport.key, p, game, lv) || (R && R.games && R.games[game.id] && R.games[game.id].lines || {})[p.id];
        if (!line && game.state === "post" && wkLine && done === 1 && gpOf(wkLine) === 1) line = wkLine;
        const stats = FK.gameday.stats(sport.key, p, line, R);
        const dnp = !line && game.state === "post" && !wkLine && teamIn();
        return stats.length ? `<dl class="game-stats" aria-label="Game box score for ${esc(p.n)}">${stats.map(([k,v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>` : `<span class="ps game-missing">${game.state === "pre" ? "Stats appear after the game starts" : dnp ? "Didn't play" : "Awaiting game stats"}</span>`;
      };
      const others = gs.filter(x => x.id !== g.id);
      return oneGame(g) + (g.state === "pre" ? muTag(p, muOf(p, w)) : "") + of + box(g) + (others.length ? `<details class="game-history"><summary>Other games this week</summary>${others.map(x => `<div class="game-history-row">${oneGame(x)}${box(x)}</div>`).join("")}</details>` : "");
    }
    // baseball: is he in the day's lineup, and where (or the probable starter). The day is the roster page's day in a
    // daily league, else today; the feed covers today and tomorrow (opts.hooks.lineups, fk-live ?lineups=1)
    function lineupChip(p, w) {
      const feed = (opts.hooks || {}).lineups;
      if (sport.key !== "mlb" || !feed || !FK.gameday.lineupStatus) return "";
      const d = rosterDay(w), date = d != null ? FK.gameday.day(G.weekStart(L(), w) + d * 864e5 + 12 * 36e5) : FK.gameday.day(now());
      const st = FK.gameday.lineupStatus(feed, p, date);
      if (!st || st.kind === "nogame" || st.kind === "ppd") return st && st.kind === "ppd" ? `<span class="ln out">Postponed</span> ` : "";
      const cls = { batting: "in", sp: "in", out: "out", pending: "wait" }[st.kind] || "";
      const tip = st.kind === "pending" ? ` title="Lineups come out a few hours before first pitch"` : "";
      return `<span class="ln ${cls}"${tip}>${esc(st.text)}</span> `;
    }
    // one game as a chip: kickoff, live clock and score, or the final
    function oneGame(g) {
      const vs = `${g.home ? "vs" : "@"} ${esc(g.opp)}`;
      // ESPN's "4:21 3rd" reads better as "Q3 4:21"
      const clock = String(g.detail || "Live").replace(/^(\d+:\d+)\s+(\d)(st|nd|rd|th)$/, (x, c, q) => (S.football(sport) ? `Q${q} ${c}` : `${q}${{ 1: "st", 2: "nd", 3: "rd" }[q] || "th"} ${c}`));
      if (g.state === "in") return `<span class="gm live"><i aria-hidden="true"></i>${esc(clock)}${g.us != null ? `, ${g.us}-${g.them}` : ""} ${vs}</span>`;
      if (g.state === "post") return `<span class="gm done">Final, ${g.us > g.them ? "W" : g.us < g.them ? "L" : "T"} ${g.us}-${g.them} ${vs}</span>`;
      return `<span class="gm">${esc(kick(g.at))} ${vs}</span>`;
    }
    // how far a football game has gone, 0 to 1, from ESPN's clock ("4:21 3rd", "Halftime", "End of 2nd")
    function progress(g) {
      if (!g || g.state === "pre") return 0;
      if (g.state === "post") return 1;
      const d = String(g.detail || ""), q = /(\d)(st|nd|rd|th)/.exec(d), clock = /(\d+):(\d+)/.exec(d);
      if (/half/i.test(d)) return 0.5;
      if (!q) return 0.5;
      const left = clock ? (+clock[1] * 60 + +clock[2]) / 900 : /end/i.test(d) ? 0 : 1;
      return Math.min(1, (Math.min(4, +q[1]) - left) / 4);
    }
    // a football player's projection for the week: Sleeper's, scored the league's way, less the share of his game already played
    function weekProj(p, w) {
      const lv = liveWeek(w), line = lv && lv.proj && lv.proj[p.id], R = (opts.hooks || {}).real;
      if (!line || !R || !R.cols) return null;
      return G.realPts({ line: R.line, cols: R.cols }, sc(), line, p);
    }
    // what a scoring change from the live feed was, in a few words: "rushing TD, 12 rush yd"
    const PLAY = { nfl: [["pass_td", "TD pass", "TD passes"], ["rush_td", "rushing TD", "rushing TDs"], ["rec_td", "receiving TD", "receiving TDs"], ["def_td", "defensive TD", "defensive TDs"], ["fgm", "field goal", "field goals"], ["xpm", "extra point", "extra points"], ["def_int", "interception", "interceptions"], ["def_sack", "sack", "sacks"], ["pass_int", "interception thrown", "interceptions thrown"], ["fum_lost", "fumble lost", "fumbles lost"], ["rec", "catch", "catches"], ["pass_yd", "pass yd"], ["rush_yd", "rush yd"], ["rec_yd", "rec yd"]],
      nba: [["pts", "PTS"], ["reb", "REB"], ["ast", "AST"], ["stl", "STL"], ["blk", "BLK"], ["tpm", "3PM"], ["tov", "TO"]],
      mlb: [["hr", "HR"], ["r", "R"], ["rbi", "RBI"], ["sb", "SB"], ["h", "H"], ["w", "W"], ["sv", "SV"], ["k", "K"], ["er", "ER"]] };
    function playText(d) {
      const R = (opts.hooks || {}).real; if (!R) return "";
      const bits = [];
      const cols = R.cols ? { _: R.cols } : R.lines || {};
      for (const [key, one, many] of PLAY[sport.key] || []) for (const [ln, cs] of Object.entries(cols)) {
        const row = Array.isArray(d) ? d : d[ln]; const i = cs.indexOf(key); if (!row || i < 0) continue;
        const v = Math.round(row[i] * 10) / 10; if (!v) continue;
        bits.push(many === undefined ? `${v > 0 ? "" : ""}${v} ${one}` : Math.abs(v) === 1 ? `${v < 0 ? "lost " : ""}${one}` : `${v} ${many}`);
      }
      return bits.slice(0, 3).join(", ");
    }
    // A category player's week in a few words: the first three counting categories, like "62 PTS, 21 REB, 9 AST".
    function weekLine(p, w) {
      if (frac(w) <= 0) return "Yet to play";
      const line = G.playerWeek(L(), ctx, p, w, frac(w));
      // a real week: no games yet means no games yet, not a zero
      if (G.realWeek(L(), ctx, w)) { const ln = line[sc().cats[0].line || "pg"], gi = ln && (sport.cols[sc().cats[0].line || "pg"] || {}).gp; if (ln && gi != null && !ln[gi]) return w < L().week ? "Didn't play" : liveLeft(p, w) || "No games"; }
      // counting categories this player's line has (a hitter's for a hitter, a pitcher's for a pitcher), the big three first
      const pref = ["pts", "reb", "ast", "r", "hr", "rbi", "k", "w", "sv"];
      const cats = sc().cats.filter((c) => c.col && line[c.line || "pg"]).sort((a, b) => (pref.indexOf(a.col) + 99) % 99 - (pref.indexOf(b.col) + 99) % 99).slice(0, 3);
      return cats.map((c) => { const ln = line[c.line || "pg"]; const ix = sport.cols[c.line || "pg"] && sport.cols[c.line || "pg"][c.col]; const v = ln && ix != null ? ln[ix] : 0; return `<span class="wl"><b>${Math.round(v)}</b> ${esc(c.label)}</span>`; }).join("");
    }
    const findGame = (w, teamId) => G.matchups(L(), ctx, w, frac(w)).find((m) => m.a === teamId || m.b === teamId);
    // in a rental league a player in a trade carries his deal: show what's left of it (tradeCard prints `price` under
    // the name)
    const playerVM = (id) => { const p = ctx.byId[id]; return p && L().settings.rental ? Object.assign({}, p, { price: dealText(p) || "All season" }) : p; };
    // a dynasty's draft pick, shaped like a player for trade cards and the trade window
    const pickVM = (key) => { const [r, t] = key.split(":").map(Number); return { pick: true, id: key, n: `Round ${r} pick, ${G.pickYear(key) > 1 ? "two seasons out" : "next season"}`, sub: (G.pickOwner(L(), key) === t ? `${T(t).name}'s own` : `From ${T(t).name}`) + (G.pickProspect(L(), ctx, key) ? `. Projects to ${G.pickProspect(L(), ctx, key).n}, ${G.pickProspect(L(), ctx, key).pos}` : ""), $: Math.round(G.pickValue(L(), ctx, key)) }; };

    /* ---------- pages: League ---------- */
    // pick your opponent: the order, who's picked whom, and who's on the clock
    function pyoCard() {
      const P = L().pyo; if (!P || P.done || over()) return "";
      const turn = G.pyoTurn(L()), mid = me(), pairs = P.pairs, by = Object.fromEntries(pairs.map(([a, b]) => [a, b]));
      const paired = new Set(pairs.flat());
      const rows = P.order.map((t) => by[t] != null ? `<li><span class="pyo-n">${teamAv(T(t), "sm")}</span><span class="grow"><b>${esc(T(t).name)}</b><small>picked ${esc(T(by[t]).name)}</small></span></li>`
        : paired.has(t) ? "" : `<li${t === turn ? ' class="on"' : ""}><span class="pyo-n">${teamAv(T(t), "sm")}</span><span class="grow"><b>${esc(T(t).name)}</b><small>${t === turn ? "On the clock" : "Waiting"}</small></span>${t === turn && t === mid ? `<button type="button" class="btn sm go" data-pyo>Pick</button>` : ""}</li>`).join("");
      return `<div class="card"><div class="mod-h"><h2>Week ${P.week}: pick your opponent</h2></div><div class="bd" style="padding-bottom:0"><p class="ps" style="margin:0">Worst record picks first, 12 hours a turn.</p></div><ul class="seatl pyo-l">${rows}</ul></div>`;
    }
    /* ---------- Deal or No Deal ---------- */
    const fmtD = (x) => (Math.round((x || 0) * 10) / 10).toFixed(1);
    const dueTxt = (t) => new Date(t).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
    // on a matchup: who took a deal, and what the lineup has really done
    function dealLine(m) {
      const out = [];
      for (const [id, x] of [[m.a, m.ta], [m.b, m.tb]]) if (x && x.deal) out.push(`<b>${esc(T(id).name)}</b> took the banker's deal: ${fmtD(x.deal.offer)}, whatever the lineup does (it has ${fmtD(x.deal.actual)}${m.final ? "" : " so far"}).`);
      return out.length ? `<p class="ps deal-l" style="margin:8px 12px 12px">${out.join(" ")}</p>` : "";
    }
    // your offer this week, or the deal you took, and how last week's went
    function dealCard() {
      if (!L().settings.deal || !pts()) return "";
      const mid = me(); if (mid == null) return "";
      const w = L().week, d = G.dealOffer(L(), mid), due = G.dealDue(L(), w), left = G.dealsLeft(L(), mid), cap = L().settings.deal.max;
      const prev = L().deals && L().deals[w - 1] && L().deals[w - 1][mid];
      const lastLine = prev && prev.taken && prev.actual != null ? `<p class="ps" style="margin:8px 0 0">Week ${w - 1}: you took ${fmtD(prev.offer)}. No deal would have scored ${fmtD(prev.actual)}. ${prev.offer >= prev.actual ? "<b>Good deal.</b>" : "<b>The banker won that one.</b>"}</p>` : "";
      const leftTxt = cap ? `${left === Infinity ? "" : left} deal${left === 1 ? "" : "s"} left this season` : "No limit on deals";
      let body;
      if (w > L().settings.weeks || over()) body = lastLine ? lastLine.replace('style="margin:8px 0 0"', 'style="margin:0"') : "";
      else if (d && d.taken) body = `<p style="margin:0"><b>Deal.</b> You score <b>${fmtD(d.offer)}</b> in ${weekLabel(w).replace(/Week/, "week")}, whatever your lineup does.</p><p class="ps" style="margin:4px 0 0">${leftTxt}.</p>${lastLine}`;
      else if (d && now() < due) body = `<div class="row" style="gap:12px;align-items:baseline"><span class="deal-o num">${fmtD(d.offer)}</span><span class="ps">guaranteed points for ${weekLabel(w).replace(/Week/, "week")}. Your lineup projects ${fmtD(d.base)}.</span></div>
        <p class="ps" style="margin:6px 0 0">The banker updates his offer daily. It ends ${esc(dueTxt(due))}, at the week's first game. ${leftTxt}.</p>
        <div class="row" style="gap:8px;margin-top:10px"><button type="button" class="btn sm go" data-deal="take">Deal</button>${d.passed ? `<span class="ps">You said no deal. You can still change your mind.</span>` : `<button type="button" class="btn sm" data-deal="pass">No deal</button>`}</div>${lastLine}`;
      else if (left <= 0) body = `<p class="ps" style="margin:0">You've used your ${cap === 1 ? "deal" : `${cap} deals`} this season. You play every week out.</p>${lastLine}`;
      else body = `<p class="ps" style="margin:0">${now() >= due ? `${weekLabel(w)}'s offers ended at the first game.` : "The banker's offer comes in the morning."}</p>${lastLine}`;
      return body ? `<div class="card deal-c"><div class="mod-h"><h2>Deal or No Deal</h2></div><div class="bd">${body}</div></div>` : "";
    }
    function dealGo(kind) {
      const mid = me(), d = G.dealOffer(L(), mid);
      if (!d) return;
      if (kind === "pass") { act(() => G.dealPass(L(), mid, now()), "No deal. Good luck."); return; }
      U.confirm(`Take ${fmtD(d.offer)}?`, `That's your score for ${weekLabel(L().week).replace(/Week/, "week")}, whatever your lineup does. ${L().settings.deal.max ? `It uses one of your ${L().settings.deal.max} deals.` : ""} You can't take it back.`, "Deal", () => act(() => G.dealTake(L(), mid, now()), `Deal: ${fmtD(d.offer)} for ${weekLabel(L().week).replace(/Week/, "week")}.`));
    }
    // the ladder: every rung, this week's challenges, and your challenge buttons
    function ladderCard() {
      const LD = L().ladder; if (!LD || over() || L().week > L().settings.weeks + 1) return "";
      const mid = me(), open = !LD.done && now() < LD.due, mine = open && mid != null ? G.ladderTargets(L(), mid) : [];
      const vs = {}; for (const [c, d, auto] of LD.ch || []) { vs[c] = { foe: d, up: true, auto }; vs[d] = { foe: c, up: false, auto }; }
      const st = Object.fromEntries(standings().map((r) => [r.team, r]));
      const rec = (id) => { const r = st[id] || {}; return `${r.w || 0}-${r.l || 0}${r.t ? "-" + r.t : ""}`; };
      const moved = (LD.moves && LD.moves[LD.week - 1]) || [];
      const arrow = (id) => (moved.some(([a]) => a === id) ? ` <span class="win" title="Climbed last week">&#9650;</span>` : moved.some(([, b]) => b === id) ? ` <span class="loss" title="Dropped last week">&#9660;</span>` : "");
      // seeding weeks: no matches, the running total orders the ladder
      const nSeed = G.ladderSeed ? G.ladderSeed(L()) : 0, seedNow = nSeed && LD.week <= nSeed, cats = !pts();
      const tot = (id) => { const x = (LD.seedPts || {})[id] || 0; return cats ? `${Math.round(x * 10) / 10} roto pts` : `${x.toFixed(1)} pts`; };
      const rows = LD.order.map((id, i) => {
        const v = vs[id], note = seedNow ? (LD.week > 1 ? `${tot(id)} so far` : "Seeding week") : v ? (v.up ? `Challenges ${esc(T(v.foe).name)}` : `Defends against ${esc(T(v.foe).name)}`) + (v.auto ? " (paired)" : "") : open ? "No match yet" : "Sits out";
        return `<li${isMe(id) ? ' class="on"' : ""}><span class="lad-n num">${i + 1}</span>${teamAv(T(id), "sm")}<span class="grow"><b>${esc(T(id).name)}</b>${arrow(id)}<small>${rec(id)}, ${note}</small></span>${mine.includes(id) ? `<button type="button" class="btn sm go" data-ladder="${id}">Challenge</button>` : ""}</li>`;
      }).join("");
      const when = seedNow ? `Seeding week ${LD.week} of ${nSeed}: no challenges yet. Everyone plays everyone on ${cats ? "category ranks (roto points)" : "points"}, and after week ${nSeed} the ladder is set by the total. Challenges start in week ${nSeed + 1}.`
        : open ? `Challenges for week ${LD.week} close ${esc(new Date(LD.due).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" }))}. Challenge a team up to ${LD.reach} rung${LD.reach > 1 ? "s" : ""} above you; beat them and you swap places. Anyone without a match by then is paired automatically.` : `Week ${LD.week}'s matches are set. A challenger who wins swaps places with the team he beat.`;
      return `<div class="card lad-c"><div class="mod-h"><h2>The ladder</h2>${mid != null && open && mine.length ? `<span class="tag info">Your challenge</span>` : ""}</div><div class="bd" style="padding-bottom:0"><p class="ps" style="margin:0">${when}</p></div><ul class="seatl lad-l">${rows}</ul></div>`;
    }
    function ladderGo(id) {
      const LD = L().ladder, mid = me();
      if (!LD || mid == null) return;
      U.confirm(`Challenge ${T(id).name}?`, `Week ${LD.week}: beat them and you take their rung. Lose and nothing changes. You can't take it back.`, "Challenge", () => act(() => G.ladderChallenge(L(), mid, id, now()), `You play ${T(id).name} in week ${LD.week}.`));
    }
    // Kingslayer: who wears the crown and what beating him pays
    function crownCard() {
      const c = L().crown; if (!c || over() || !L().settings.crown) return "";
      if (c.king == null) return `<div class="card crown-c"><div class="mod-h"><h2>${CROWN} Kingslayer</h2></div><div class="bd"><p class="ps" style="margin:0">The crown goes to week 1's top scorer. Then whoever beats the king takes the crown and the bounty, which grows $${L().settings.crown.step} every week he holds it.</p></div></div>`;
      const weeks = Math.max(0, L().week - c.since), foe = (() => { const g = (L().schedule[L().week - 1] || []).find((x) => x.includes(c.king)); return g ? (g[0] === c.king ? g[1] : g[0]) : null; })();
      return `<div class="card crown-c"><div class="mod-h"><h2>${CROWN} The crown</h2><span class="ps">$${c.pot} bounty</span></div><div class="bd"><div class="row" style="gap:10px">${teamAv(T(c.king), "md")}<div style="min-width:0"><b>${esc(T(c.king).name)}</b><div class="ps">${weeks ? `King for ${weeks} week${weeks === 1 ? "" : "s"}` : "New king"}${c.reigns.length ? `, ${c.reigns.length} change${c.reigns.length === 1 ? "" : "s"} of the crown` : ""}</div></div></div>
        ${foe != null && L().week <= L().settings.weeks ? `<p class="ps" style="margin:10px 0 0">${isMe(foe) ? `<b>You play the king this week.</b> Win and the crown and $${c.pot} are yours.` : isMe(c.king) ? `You defend the crown against <b>${esc(T(foe).name)}</b>.` : `${esc(T(foe).name)} gets the shot this week.`}</p>` : ""}</div></div>`;
    }
    function pyoDialog() {
      const P = L().pyo, mid = me();
      if (!P || P.done || G.pyoTurn(L()) !== mid) { U.toast("It isn't your turn to pick", true); return; }
      const opts = G.pyoOptions(L(), mid), last = G.pyoLast(L(), mid, P.week);
      const st = Object.fromEntries(standings().map((r) => [r.team, r]));
      const line = (id) => { const r = st[id] || {}; return `${r.w || 0}-${r.l || 0}${r.t ? "-" + r.t : ""}${pts() && r.pf != null ? `, ${fmtS(r.pf)} points` : ""}${G.kingOf(L()) === id ? ", wears the crown" : ""}`; };
      const Dl = U.dialog(`<h3 class="disp">Pick your week ${P.week} opponent</h3><p class="ps" style="margin:0 0 8px">${last != null && !opts.includes(last) ? `Not ${esc(T(last).name)}: you play them this week. ` : ""}Pick someone you can beat, or someone you want to beat.</p>
        <ul class="seatl">${opts.map((id) => `<li>${teamAv(T(id), "sm")}<span class="grow"><b>${esc(T(id).name)}</b><small>${esc(line(id))}</small></span><button type="button" class="btn sm go" data-pyopick="${id}">Pick</button></li>`).join("")}</ul>`, null, { wide: true });
      Dl.onclick = (e) => { const b = e.target.closest("[data-pyopick]"); if (!b) return; const id = +b.dataset.pyopick; Dl.close(); act(() => { const r = G.pyoPick(L(), ctx, mid, id, now()); if (r.ok) G.runPyo(L(), ctx, now()); return r; }, `You play ${T(id).name} in week ${P.week}.`); };
    }
    // your watchlist at a glance: who's free, who's on waivers, who got taken
    function watchCard() {
      if (me() == null || over()) return "";
      const ids = (L().watch[me()] || []).filter((id) => ctx.byId[id]).slice(0, 6);
      if (!ids.length) return "";
      return `<div class="card"><div class="mod-h"><h2>Your watchlist</h2><a href="#players/watch">All ${(L().watch[me()] || []).length}</a></div><ul class="feed">${ids.map((id) => { const p = ctx.byId[id], own = ctx.own[id];
        const tag = own != null ? (own === me() ? `<span class="tag win">Yours</span>` : `<span class="ps">${esc(T(own).abbr)}</span>`) : G.onWaivers(L(), id, now()) ? `<button class="btn xs" data-add="${esc(id)}">Claim</button>` : `<button class="btn xs go" data-add="${esc(id)}">Add</button>`;
        return `<li style="grid-template-columns:minmax(0,1fr) auto;align-items:center;padding:8px 16px"><span data-player="${esc(id)}" style="cursor:pointer;min-width:0">${pname(sport, p, esc(p.prank || ""))}</span>${tag}</li>`; }).join("")}</ul></div>`;
    }
    function nextActions() {
      if (me() == null || !canMove()) return "";
      const mid = me(), w = curWeek(), lu = G.lineupFor(L(), ctx, mid, w), items = [];
      const out = !bb() ? lu.filter((id) => id && ctx.byId[id] && G.plays(ctx.byId[id]) === 0).length : 0;
      const empty = !bb() ? L().settings.lineup.length - lu.filter(Boolean).length : 0;
      const offers = L().trades.filter((t) => t.status === "pending" && t.to === mid).length;
      const claims = L().claims.filter((c) => c.team === mid && c.status === "open").length;
      if (empty || out) items.push(["#team/roster", "Review your lineup", `${empty ? `${empty} empty spot${empty === 1 ? "" : "s"}. ` : ""}${out ? `${out} starter${out === 1 ? " is" : "s are"} flagged out. Game locks still apply.` : ""}`]);
      if (offers) items.push(["#team/trades", `${offers} trade offer${offers === 1 ? "" : "s"} waiting`, "Review what you give, what you get, and your roster fit."]);
      if (claims) items.push(["#players/claims", `${claims} waiver claim${claims === 1 ? "" : "s"} pending`, claimsRun()]);
      return items.length ? `<nav class="next-actions" aria-label="Your next actions">${items.map(([href, label, sub]) => `<a class="next-action" href="${href}"><b>${esc(label)}</b><small>${esc(sub)}</small></a>`).join("")}</nav>` : "";
    }
    function categoryPlan(game, w) {
      const E = FK.experience, mid = me();
      if (!E || !game || mid == null || (game.a !== mid && game.b !== mid) || w !== L().week || !canMove() || pts()) return "";
      const focus = E.targets(game, mid, sc()); if (!focus.length) return "";
      const lu = G.lineupFor(L(), ctx, mid, w), held = G.held(L(), mid);
      const drops = L().rosters[mid].filter((id) => !held.includes(id) && ctx.byId[id] && !G.isLocked(L(), ctx.byId[id], w, now())).sort((a, b) => (lu.includes(a) - lu.includes(b)) || (ctx.byId[a].vor || 0) - (ctx.byId[b].vor || 0));
      const candidates = L().openWaivers > now() ? [] : ctx.free.filter((p) => G.plays(p) > 0 && E.reliableSample(S, sport, p) && !G.needsClaim(L(), p.id, now()) && !G.isLocked(L(), p, w, now()) && G.gamesLeft(L(), ctx, p, w, frac(w)) > 0 && (G.canRoster(L(), ctx, mid, p.id, [], true).ok || drops.some((id) => G.canRoster(L(), ctx, mid, p.id, [id], true).ok)));
      const used = new Set();
      const rows = focus.map(({ category: c, probability: q }) => {
        const p = candidates.filter((p) => !used.has(p.id) && (p.zc && p.zc[c.k] || 0) > 0).sort((a, b) => b.zc[c.k] - a.zc[c.k])[0];
        if (p) used.add(p.id);
        return `<li><b>${esc(c.label)} · ${Math.round(q * 100)}% to win</b>${p ? `<small>Best free agent for it: <button type="button" data-player="${esc(p.id)}">${esc(p.n)}</button>${liveLeft(p, w) ? `, ${esc(liveLeft(p, w))}` : ""}</small><a class="small" href="#players/fa">More free agents &rarr;</a>` : `<small>No free agent who can still play this week stands out here. Check your starters' games left.</small>`}</li>`;
      }).join("");
      return `<section class="card"><div class="mod-h"><h2>Your category plan</h2><a href="#players/fa">Free agents</a></div><div class="category-plan"><p>Categories you can still swing this week, and the free agent who helps most in each. Check who you'd drop first.</p><ul>${rows}</ul></div></section>`;
    }
    function leaguePulse(game) {
      if (over()) return "";
      const w = curWeek(), mid = me(), focus = FK.experience ? FK.experience.targets(game, mid, sc()) : [];
      const q = game && mid != null && game.winProb != null ? (game.a === mid ? game.winProb : 1 - game.winProb) : null;
      const rc = recapOn() && lastDone() > 0 ? recapOf(lastDone()) : null;
      const leader = standings()[0];
      const head = focus[0] ? `${focus[0].category.label} could decide your week` : game ? `${T(game.a === mid ? game.b : game.a).name} is on the other side` : "The week is taking shape";
      return `<section class="league-pulse"><span class="pulse-k">${esc(L().name)} · ${weekLabel(w)}</span><h2>${esc(head)}</h2>
        ${rc ? `<p>${recapLede(rc)}</p><div class="row" style="gap:12px;flex-wrap:wrap"><a href="#league/recap/${rc.week}">Read week ${rc.week}'s story &rarr;</a><button type="button" class="btn xs" data-copyrecap="${rc.week}">Copy recap for the group chat</button><button type="button" class="btn xs" data-weekimg="${rc.week}">Share as a picture</button></div>` : `<p>Your matchup, lineup decisions, and the moves that shape the week.</p>`}
        <div class="pulse-grid">${q != null ? `<div><span class="pulse-k">Your matchup</span><b>${Math.round(q * 100)}% to win</b><small>Model estimate, updated with the matchup</small></div>` : ""}${focus[0] ? `<div><span class="pulse-k">Closest category</span><b>${esc(focus[0].category.label)}</b><small>${Math.round(focus[0].probability * 100)}% chance to win it</small></div>` : ""}${leader ? `<div><span class="pulse-k">Team to catch</span><b>${esc(T(leader.team).name)}</b><small>${esc(recOf(leader.team))}</small></div>` : ""}</div></section>`;
    }
    function overview() {
      if (pre()) return pre().overview();
      if (allplay1()) return weekBoardPage();
      if (gl()) return guillotineOverview();
      if (roto()) return rotoOverview();
      if (tot()) return totalOverview();
      const w = curWeek(), mid = me();
      const games = gamesVM(w);
      const mine = mid != null && !over() ? findGame(w, mid) : null;
      const st = standings().map((r) => Object.assign({}, r, { team: T(r.team), me: isMe(r.team), href: teamHref(r.team), cut: !L().divs && r.rank === L().settings.playoffTeams && r.rank < L().teams.length, zone: zones()[r.team], badge: poTag(r.team, true) + seedTag(r) + zoneTag(zones()[r.team]) }));
      const recent = L().tx.slice().reverse().filter((x) => x.type !== "draft").slice(0, 7);
      const offers = L().trades.filter((t) => t.status === "pending" && t.to === mid);
      const champ = over() ? championOf() : null;
      // kickers and defenses are always there on waivers; the list is for players worth a look
      const hot = ctx.free.filter((p) => (L().openWaivers > now() || !G.onWaivers(L(), p.id, now())) && !(sport.late && S.isLate(sport, p))).map((p) => ({ p, h: G.hot(L(), p) })).sort((a, b) => (b.p.vor + b.h * 0.6) - (a.p.vor + a.h * 0.6)).slice(0, 5);
      const pw = G.power(L(), ctx).slice(0, 6);
      const myRow = mid != null ? st.find((r) => r.team.id === mid) : null;
      // your team, claims and offers: top of the page on a phone, the sidebar on a wide screen
      // right after the draft, before week 1 is under way: point at the results and grades
      const twists = `${dealCard()}${pyoCard()}${ladderCard()}${crownCard()}${oneWeekLg() ? seriesCard() : ""}`;
      const fresh = L().week === 1 && now() < L().start + 2 * 864e5 && L().draft ? `<div class="card"><div class="mod-h"><h2>The draft is done</h2><a href="#draft">Results and grades</a></div><div class="bd"><p class="ps" style="margin:0">Every pick, each team's grade and the steals of the draft.</p></div></div>` : "";
      const myCards = `${fresh}${twists}${L().heist && mid != null && !over() ? heistCard(mid, { stack: true }) : ""}
          ${myRow ? `<div class="card"><div class="mod-h">${teamAv(myRow.team, "md")}<div style="min-width:0"><b class="ell" style="display:block">${esc(myRow.team.name)}</b><span class="ps">${ord(myRow.rank)} place, ${myRow.w}-${myRow.l}${myRow.t ? "-" + myRow.t : ""}</span></div></div>
            <div class="bd"><div class="stat-row"><div><small>FAAB</small><b>$${T(mid).faab}</b></div><div><small>Waiver priority</small><b>${ord(T(mid).priority + 1)}</b></div><div><small>Streak</small><b>${esc(myRow.streak || "-")}</b></div></div>
            ${over() ? "" : `<div class="row" style="margin-top:12px;flex-wrap:wrap"><a class="btn sm" href="#team/roster">Set lineup</a>${canTrade() ? `<button class="btn sm" data-trade>Propose a trade</button>` : ""}<a class="btn sm" href="#players/fa">Free agents</a></div>`}</div></div>` : ""}
          ${mid != null && L().claims.some((c) => c.team === mid && c.status === "open") ? `<div class="card"><div class="mod-h"><h2>Your waiver claims</h2><a href="#players/claims">All claims</a></div><div class="bd" style="padding-bottom:0"><span class="ps">${esc(claimsRun())}</span></div>${claimList(L().claims.filter((c) => c.team === mid && c.status === "open"))}</div>` : ""}
          ${watchCard()}
          ${offers.length ? `<div class="card"><div class="mod-h"><h2>Trade offers for you</h2><span class="badge">${offers.length}</span><a href="#team/trades">Review</a></div>${U.feed(offers.map((t) => ({ team: T(t.from), when: U.ago(t.at, now()), lines: t.get.map((id) => U.txLine(sport, "drop", playerVM(id), "you send")).concat(t.give.map((id) => U.txLine(sport, "add", playerVM(id), "you get"))) })))}</div>` : ""}`;
      const total = G.totalWeeks(L());
      // your matchup: first thing on a phone, under anything you need to do; in the main column on a desktop
      const myMatchCard = mine ? `<div class="card"><div class="mod-h"><h2>Your matchup</h2><span class="ps">${weekLabel(w)}${w > L().settings.weeks ? `, ${esc(kindName(mine.kind, w).toLowerCase())}` : ""}</span><a href="${matchHref(w, mine.i)}">Full matchup</a></div>${U.versus(versusVM(w, mine))}</div>` : "";
      return `<div class="wrap page">
        <div class="head sr"><h1 class="disp">${over() ? (L().settings.halves && L().settings.halves.half !== 2 ? "First half over" : "Season over") : w > L().settings.weeks ? `Playoffs, ${weekLabel(w).replace(/Week/, "week")}` : `${weekLabel(w)}`}</h1><span class="ps">${esc(L().season || "")}${L().season ? " season, " : ""}${over() ? `${total} weeks played` : `${Math.max(0, total - w)} week${total - w === 1 ? "" : "s"} after this one`}${myRow ? `. You're ${ord(myRow.rank)} at ${myRow.w}-${myRow.l}${myRow.t ? "-" + myRow.t : ""}` : ""}.</span></div>
        ${noteCard()}
        ${nextActions()}
        ${mine ? `<div class="m-only stack">${myMatchCard}</div>` : ""}
        ${leaguePulse(mine)}
        ${champ != null && oneWeekLg() ? finishCard() : champ != null ? champHero(champ) : ""}
        ${!games.length || over() ? "" : `<div class="stack" style="gap:8px"><div class="row"><h2 style="margin:0;font-size:15px">${over() ? "Final week" : mine ? `Around the league, ${weekLabel(w).replace(/Week/, "week")}` : `${weekLabel(w)} scoreboard`}</h2><a href="#league/scoreboard" class="small" style="margin-left:auto">All scores</a></div>${U.scoreboard(mine ? games.filter((g) => !g.me) : games, fmtS)}</div>`}
        <div class="cols"><div class="stack">
          ${myCards.trim() ? `<div class="m-only stack">${myCards}</div>` : ""}
          ${mine ? `<div class="hide-m">${myMatchCard}</div>` : ""}
          ${categoryPlan(mine, w)}
          ${lastWeekCard({ lede: over() })}
          <div class="card"><div class="mod-h"><h2>Standings</h2><a href="#league/standings">Full standings</a></div>${U.standingsTable(st, { compact: true, pfLabel: pts() ? "PF" : "Cats", fmt: fmtS })}</div>
          <div class="card feed2 ov-recent"><div class="mod-h"><h2>Recent activity</h2><a href="#players/tx">All transactions</a></div>${U.feed(recent.slice(0, 6).map(txVM), "No moves yet. Pick up a free agent to get things going.")}</div>
        </div><aside class="stack">
          ${myCards.trim() ? `<div class="d-only stack">${myCards}</div>` : ""}
          ${opts.pyramid ? opts.pyramid() : ""}
          ${chatCard()}
          ${newsCard()}
          <div class="ov-block">${blockCard(3)}</div>
          <div class="card ov-power"><div class="mod-h"><h2>Power rankings</h2><a href="#league/standings">More</a></div><ol class="feed">${pw.map((r) => `<li style="grid-template-columns:24px auto minmax(0,1fr) auto;align-items:center;padding:8px 16px"><b class="ps num">${r.rank}</b>${teamAv(T(r.team), "sm")}<span class="ell"><b>${esc(T(r.team).name)}</b></span>${moveTag(r.move)}</li>`).join("")}</ol></div>
          ${over() ? "" : `<div class="card ov-hot"><div class="mod-h"><h2>Hot on waivers</h2><a href="#players/fa">Free agents</a></div><ul class="feed">${hot.map(({ p, h }) => `<li style="grid-template-columns:minmax(0,1fr) auto;align-items:center;padding:8px 16px"><span data-player="${esc(p.id)}" style="cursor:pointer;min-width:0">${pname(sport, p, h > 1.15 ? `<span class="win">hot</span>` : "")}</span>${mid != null ? `<button class="btn icon add" data-add="${esc(p.id)}" aria-label="Add ${esc(p.n)}">+</button>` : ""}</li>`).join("") || `<li class="empty">Nobody stands out.</li>`}</ul></div>`}
        </aside></div></div>`;
    }
    // The week that just ended: every result, with the high score called out.
    // opts.lede false: the page already tells the week's story above (the overview's week card), so only the results
    function lastWeekCard(opts = {}) {
      if (flat() || (over() && oneWeekLg())) return "";
      const w = Math.min(L().week, G.totalWeeks(L()) + 1) - 1;
      if (w < 1 || !L().results[w] || gl()) return "";
      const games = gamesVM(w);
      const all = games.flatMap((g) => [[g.a.team, g.a.score], [g.b.team, g.b.score]]);
      const hi = pts() ? all.slice().sort((x, y) => y[1] - x[1])[0] : null;
      const mine = games.find((g) => g.me);
      let line = "";
      if (mine) { const m = isMe(mine.m.b) ? flip(mine.m) : mine.m; line = m.w === "t" ? `You tied ${esc(T(m.b).name)}` : `You ${m.w === "a" ? "beat" : "lost to"} ${esc(T(m.b).name)}, ${fmtS(m.sa)} to ${fmtS(m.sb)}`; }
      const rc = recapOn() ? recapOf(w) : null, lede = rc && opts.lede !== false ? recapLede(rc) : "";
      return `<div class="card"><div class="mod-h"><h2>${weekLabel(w)} results</h2><span class="ps">${line}${hi ? `${line ? ". " : ""}High score: ${esc(hi[0].abbr)} ${fmtS(hi[1])}` : ""}</span><a href="${rc ? `#league/recap/${w}">Read the recap` : `#league/scoreboard/${w}">Scoreboard`}</a></div>${lede ? `<div class="bd rc-mini" style="padding-bottom:0"><p class="ps" style="margin:0">${lede}</p></div>` : ""}<div class="bd sbtwo">${U.scoreboard(games.map((g) => Object.assign({}, g, { wp: null })), fmtS, { list: true })}</div></div>`;
    }
    /* ---------- the weekly recap: a finished week told as a story, with copy for the group chat ---------- */
    const recapOn = () => !gl() && !flat() && !oneWeekLg() && !allplay1() && Object.keys(L().results || {}).length > 0;
    const lastDone = () => Math.min(L().week, G.totalWeeks(L()) + 1) - 1;
    const rcCache = {};
    const recapOf = (w) => { const k = `${w}:${L().week}:${L().version || 0}:${(L().tx || []).length}`; return rcCache[w] && rcCache[w].k === k ? rcCache[w].rc : (rcCache[w] = { k, rc: G.recap(L(), ctx, w) }).rc; };
    const nm = (id) => esc(T(id).name);
    const pn = (pid) => { const p = ctx.byId[pid]; return p ? esc(p.n) : "a player"; };
    const byText = (m) => (pts() ? fmtS(m) : `${fmtS(m)} categor${Math.round(m) === 1 ? "y" : "ies"}`);
    const winLose = (g) => (g.w === "b" ? [g.b, g.a, g.sb, g.sa] : [g.a, g.b, g.sa, g.sb]);
    // the one-paragraph story of the week
    function recapLede(rc) {
      const bits = [];
      const banter = storyTone() === "banter";
      if (rc.high) bits.push(banter ? `${nm(rc.high.team)} brought the fireworks: ${fmtS(rc.high.score)}, the week's high score.` : `${nm(rc.high.team)} put up the high score, ${fmtS(rc.high.score)}.`);
      if (rc.blowout && rc.blowout.margin > 0) { const [a, b] = winLose(rc.blowout); bits.push(banter ? `${nm(a)} left ${nm(b)} looking for the reset button, winning by ${byText(rc.blowout.margin)}.` : `The biggest win: ${nm(a)} over ${nm(b)} by ${byText(rc.blowout.margin)}.`); }
      if (rc.close && rc.close !== rc.blowout) { const [a, b] = winLose(rc.close); bits.push(rc.close.w === "a" || rc.close.w === "b" ? `${nm(a)} edged ${nm(b)} by ${byText(rc.close.margin)}.` : `${nm(rc.close.a)} and ${nm(rc.close.b)} tied.`); }
      const cost = rc.calls.find((c) => c.cost && c.miss);
      if (cost) bits.push(`${nm(cost.team)} had the points to win on the bench.`);
      return bits.join(" ");
    }
    function recapText(rc) {
      const lines = [`${L().name}, week ${rc.week} recap`];
      if (storyTone() === "banter") lines.push(recapLede(rc).replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'"), "");
      for (const g of rc.games) { const [a, b, x, y] = winLose(g); lines.push(g.w === "a" || g.w === "b" ? `${T(a).name} ${fmtS(x)}, ${T(b).name} ${fmtS(y)}` : `${T(g.a).name} ${fmtS(g.sa)}, ${T(g.b).name} ${fmtS(g.sb)} (tie)`); }
      lines.push("");
      if (rc.high) lines.push(`High score: ${T(rc.high.team).name}, ${fmtS(rc.high.score)}. Low: ${T(rc.low.team).name}, ${fmtS(rc.low.score)}.`);
      if (rc.top[0] && ctx.byId[rc.top[0].pid]) lines.push(`Player of the week: ${ctx.byId[rc.top[0].pid].n} (${T(rc.top[0].team).abbr}), ${fmtS(rc.top[0].pts)}.`);
      const bad = rc.calls.find((c) => c.gap > 0 && c.miss && c.over);
      if (bad) lines.push(`Benched: ${T(bad.team).name} left ${fmtS(bad.gap)} on the bench. ${ctx.byId[bad.miss.pid].n} scored ${fmtS(bad.miss.pts)} while ${ctx.byId[bad.over.pid].n} started and scored ${fmtS(bad.over.pts)}.${bad.cost ? " It cost them the game." : ""}`);
      if (rc.perfect.length) lines.push(`Perfect lineup: ${rc.perfect.map((t) => T(t).name).join(", ")}.`);
      if (rc.climb) lines.push(`Biggest climb: ${T(rc.climb.team).name}, ${ord(rc.climb.from)} to ${ord(rc.climb.to)}.`);
      for (const k of rc.streaks.slice(0, 2)) lines.push(`${T(k.team).name}: ${k.n} straight ${k.kind === "W" ? "wins" : "losses"}.`);
      lines.push("", location.href.replace(/#.*$/, "") + `#league/recap/${rc.week}`);
      return lines.join("\n");
    }
    /* A category week's highs and lows across the whole league: the best and worst team in every category, and
       which of them are the best or worst any team has put up all season. */
    function catHighs(w) {
      const res = L().results[w];
      if (!Array.isArray(res) || !res.some((g) => g.cats)) return "";
      const vals = (wk) => { const out = {}; for (const g of L().results[wk] || []) if (g.cats) for (const [k, [x, y]] of Object.entries(g.cats)) { (out[k] = out[k] || []).push([g.a, x], [g.b, y]); } return out; };
      const now = vals(w), past = {};
      for (let k = 1; k <= w; k++) for (const [c, list] of Object.entries(vals(k))) (past[c] = past[c] || []).push(...list.map((v) => v[1]));
      const cats = sc().cats.filter((c) => now[c.k]);
      const f = (c, v) => (c.fmt ? c.fmt(v) : String(Math.round(v)));
      const rows = cats.map((c, i) => {
        const list = now[c.k].slice().sort((a, b) => (c.low ? a[1] - b[1] : b[1] - a[1]));
        const best = list[0], worst = list[list.length - 1], all = past[c.k], better = (a, b) => (c.low ? a < b : a > b);
        const sHigh = all.every((v) => !better(v, best[1])), sLow = all.every((v) => !better(worst[1], v));
        // on a phone each side reads as the team's short name, the number and a mark for a season record
        const who = (x, flag) => `<span class="row" style="gap:7px;min-width:0">${teamAv(T(x[0]), "sm")}<span class="ell"><span class="hl-n">${esc(T(x[0]).name)}</span><span class="hl-a">${esc(T(x[0]).abbr || T(x[0]).name)}</span></span><b class="num">${f(c, x[1])}</b>${flag}</span>`;
        return `<tr${i > 0 && (c.line || "") !== (cats[i - 1].line || "") ? ` class="gs"` : ""}><th scope="row">${esc(c.label)}</th><td>${who(best, sHigh && w > 1 ? `<span class="tag win" title="The best any team has done all season"><span class="hl-n">Season best</span><span class="hl-a">Best</span></span>` : "")}</td><td>${who(worst, sLow && w > 1 ? `<span class="tag loss" title="The worst any team has done all season"><span class="hl-n">Season worst</span><span class="hl-a">Worst</span></span>` : "")}</td></tr>`;
      }).join("");
      return `<div class="card"><div class="mod-h"><h2>Highs and lows</h2><span class="ps">The best and worst in every category, league-wide</span></div><div class="table-wrap"><table class="t hl-t"><thead><tr><th>Cat</th><th>Best</th><th>Worst</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
    }
    /* ---------- the week as a picture for the group chat (1080 x 1350, drawn on a canvas) ----------
       The league's band across the top, every result, the week's standouts and the standings after it, like the draft's
       recap images. Nothing from another site is drawn (crests are the teams' own), so the picture always saves. */
    const cssVar = (name, fb) => { try { return getComputedStyle(opts.el).getPropertyValue(name).trim() || getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb; } catch (e) { return fb; } };
    const teamHex = (t) => cssVar(`--t${(t.color || 0) % 12}`, "#2563EB");
    const crestOf = (t) => new Promise((res) => {
      const img = new Image();
      img.onload = () => res(img); img.onerror = () => res(null);
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(U.logoSvg(t).replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" ').replace(/var\(--c\)/g, teamHex(t)));
    });
    async function weekImage(rc) {
      const W = 1080, H = 1350, c = document.createElement("canvas");
      c.width = W; c.height = H;
      const g = c.getContext("2d"), w = rc.week, brand = cssVar("--brand", "#F5B83D");
      const br = U.leagueBrand(L().name, L().settings.brand), lhex = br.hex || cssVar(`--t${br.color}`, "#2563EB");
      const COND = '"Barlow Condensed","Arial Narrow",sans-serif', BODY = '"Barlow",system-ui,sans-serif';
      try { if (document.fonts && document.fonts.load) await Promise.all([document.fonts.load(`900 40px ${COND}`), document.fonts.load(`800 40px ${COND}`), document.fonts.load(`600 20px ${BODY}`)]); } catch (e) { /* the fallback fonts draw fine */ }
      const fit = (txt, max, weight, size, fam) => { let z = size; g.font = `${weight} ${z}px ${fam}`; while (z > 12 && g.measureText(txt).width > max) { z -= 1; g.font = `${weight} ${z}px ${fam}`; } return z; };
      const right = (txt, x, y) => g.fillText(txt, x - g.measureText(txt).width, y);
      const crests = {};
      for (const t of L().teams) crests[t.id] = await crestOf(t);
      const crest = (id, x, y, size) => { const im = crests[id]; if (im) g.drawImage(im, x, y, size, size); };
      const name = (id) => T(id).name;
      const sc = (x) => (pts() ? fmtS(x) : String(Math.round(x)));
      // the dark field; the league's band across the top with its stripes
      g.fillStyle = "#070b12"; g.fillRect(0, 0, W, H);
      const band = g.createLinearGradient(0, 0, W, 300); band.addColorStop(0, lhex); band.addColorStop(1, "#0b1220");
      g.fillStyle = band; g.fillRect(0, 0, W, 300);
      g.save(); g.globalAlpha = 0.07; g.strokeStyle = "#fff"; g.lineWidth = 3;
      for (let x = -400; x < W + 400; x += 28) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 180, 300); g.stroke(); }
      g.restore();
      // a playoff week is named for its round; the final is the championship
      const rd = w > L().settings.weeks ? G.roundOf(L(), w) : null;
      const head = `${rd ? (rd.name === "Final" ? "Championship" : rd.name) : weekLabel(w)} recap`.toUpperCase();
      g.fillStyle = brand; g.font = `800 28px ${COND}`; g.fillText(head, 60, 96);
      g.fillStyle = "#fff"; fit(L().name.toUpperCase(), 960, 900, 96, COND); g.fillText(L().name.toUpperCase(), 56, 190);
      const md = (t) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
      let sub = L().season ? `${L().season} season` : "";
      try { const a = G.weekStart(L(), w), b = G.weekStart(L(), w + 1) - 864e5; if (a && b > a) sub += `${sub ? ", " : ""}${md(a)} to ${md(b)}`; } catch (e) { /* no dates */ }
      g.fillStyle = "rgba(255,255,255,.8)"; g.font = `600 30px ${BODY}`; g.fillText(sub, 60, 248);
      // the week's standouts, up to four: the champion first in a final
      const facts = [];
      const title = rd && rd.name === "Final" ? rc.games.find((m) => (m.kind === "title" || !m.kind) && (m.w === "a" || m.w === "b")) : null;
      if (title) { const [a, b, x, y] = winLose(title); facts.push(["CHAMPION", name(a), `beat ${name(b)}, ${sc(x)} to ${sc(y)}`, "#F5B83D"]); }
      if (rc.high && pts()) facts.push(["HIGH SCORE", name(rc.high.team), `${fmtS(rc.high.score)} points`, "#F5B83D"]);
      if (rc.blowout && rc.blowout.margin > 0 && rc.blowout !== title) { const [a, b] = winLose(rc.blowout); facts.push(["BIGGEST WIN", name(a), `over ${name(b)} by ${byText(rc.blowout.margin)}`, "#3DD68C"]); }
      if (rc.top && rc.top[0] && ctx.byId[rc.top[0].pid]) facts.push(["PLAYER OF THE WEEK", ctx.byId[rc.top[0].pid].n, `${fmtS(rc.top[0].pts)} for ${name(rc.top[0].team)}`, "#7CC4FF"]);
      if (rc.close && rc.close !== rc.blowout && rc.close !== title) { const x = rc.close; if (x.w === "a" || x.w === "b") { const [a, b] = winLose(x); facts.push(["CLOSEST", name(a), `edged ${name(b)} by ${byText(x.margin)}`, "#C9A7FF"]); } else facts.push(["CLOSEST", `${name(x.a)} and ${name(x.b)}`, "tied", "#C9A7FF"]); }
      if (rc.climb) facts.push(["BIGGEST CLIMB", name(rc.climb.team), `${ord(rc.climb.from)} to ${ord(rc.climb.to)}`, "#5BD1D7"]);
      const hot = (rc.streaks || []).find((x) => x.kind === "W");
      if (hot) facts.push(["ON A ROLL", name(hot.team), `${hot.n} straight wins`, "#FF9F6B"]);
      // the layout: results, standouts and standings, sized to fit (a big league keeps two standouts) and centered
      // under the band
      const games = rc.games, n = Math.max(1, games.length);
      const rows = G.standings(L(), Math.min(w, L().settings.weeks)), per = Math.max(1, Math.ceil(rows.length / 2));
      const LAB = 40, fh = 112, avail = H - 300 - 100, STAND = 36 + LAB;
      let F4 = facts.slice(0, 4), facH = 0, rowH = 96, sh = 40;
      const size = () => {
        const frows = Math.ceil(F4.length / 2); facH = frows ? 24 + frows * (fh + 14) - 14 : 0;
        rowH = Math.max(52, Math.min(96, Math.floor((avail - LAB - facH - STAND - per * 40) / n)));
        sh = Math.min(40, Math.floor((avail - LAB - n * rowH - facH - STAND) / per));
        return sh >= 30;
      };
      if (!size() && F4.length > 2) { F4 = F4.slice(0, 2); size(); }
      sh = Math.max(26, sh);
      const resH = LAB + n * rowH, used = resH + facH + STAND + per * sh, y0 = 330 + Math.max(0, Math.floor((avail - used) / 2));
      // every result: the winner bright, the loser dim, the scores in the middle
      g.fillStyle = brand; g.font = `800 22px ${COND}`; g.fillText("RESULTS", 60, y0 + 24);
      games.forEach((m, i) => {
        const y = y0 + LAB + i * rowH, mid = y + rowH / 2, cs = Math.round(rowH * 0.56), tie = m.w !== "a" && m.w !== "b";
        g.fillStyle = "rgba(255,255,255,.045)"; g.beginPath(); g.roundRect(60, y + 4, 960, rowH - 8, 14); g.fill();
        const hi = (won) => (tie || won ? "#fff" : "rgba(255,255,255,.5)");
        crest(m.a, 76, mid - cs / 2, cs); crest(m.b, 1004 - cs, mid - cs / 2, cs);
        const nz = Math.round(rowH * 0.36), nmax = 300;
        g.fillStyle = hi(m.w === "a"); fit(name(m.a), nmax, 800, nz, COND); g.fillText(name(m.a), 76 + cs + 16, mid + nz * 0.36);
        g.fillStyle = hi(m.w === "b"); fit(name(m.b), nmax, 800, nz, COND); right(name(m.b), 1004 - cs - 16, mid + nz * 0.36);
        const sz = Math.round(rowH * 0.44);
        g.font = `900 ${sz}px ${COND}`;
        g.fillStyle = hi(m.w === "a"); right(sc(m.sa), 522, mid + sz * 0.36);
        g.fillStyle = hi(m.w === "b"); g.fillText(sc(m.sb), 558, mid + sz * 0.36);
        g.fillStyle = "rgba(255,255,255,.35)"; g.fillRect(534, mid - 2, 12, 4);
      });
      const fy = y0 + resH + 24;
      F4.forEach(([lab, big, small, col], i) => {
        const x = 60 + (i % 2) * 490, y = fy + Math.floor(i / 2) * (fh + 14), wide = F4.length === 1 ? 960 : 470;
        g.fillStyle = "rgba(255,255,255,.055)"; g.beginPath(); g.roundRect(x, y, wide, fh, 16); g.fill();
        g.fillStyle = col; g.font = `800 20px ${COND}`; g.fillText(lab, x + 22, y + 34);
        g.fillStyle = "#fff"; fit(big.toUpperCase(), wide - 44, 900, 38, COND); g.fillText(big.toUpperCase(), x + 22, y + 74);
        g.fillStyle = "rgba(255,255,255,.7)"; fit(small, wide - 44, 600, 22, BODY); g.fillText(small, x + 22, y + 100);
      });
      // the standings after the week, in two columns
      const sy = fy + facH + STAND - 24;
      g.fillStyle = brand; g.font = `800 22px ${COND}`; g.fillText(rd ? "REGULAR SEASON STANDINGS" : `STANDINGS AFTER ${weekLabel(w).toUpperCase()}`, 60, sy - 16);
      rows.forEach((r, i) => {
        const col = i < per ? 0 : 1, x = 60 + col * 490, y = sy + (i % per) * sh, mid = y + sh / 2, fz = Math.round(sh * 0.56), cz = Math.round(sh * 0.72);
        g.fillStyle = "rgba(255,255,255,.5)"; g.font = `800 ${fz}px ${COND}`; right(String(r.rank), x + 30, mid + fz * 0.36);
        crest(r.team, x + 40, mid - cz / 2, cz);
        const rec = `${r.w}-${r.l}${r.t ? "-" + r.t : ""}`;
        g.font = `800 ${fz}px ${COND}`; const rw = g.measureText(rec).width;
        g.fillStyle = "#fff"; fit(name(r.team), 470 - 40 - cz - 12 - rw - 16, 700, fz, BODY); g.fillText(name(r.team), x + 40 + cz + 12, mid + fz * 0.36);
        g.fillStyle = "rgba(255,255,255,.85)"; g.font = `800 ${fz}px ${COND}`; right(rec, x + 470, mid + fz * 0.36);
      });
      // the footer
      g.fillStyle = "rgba(255,255,255,.45)"; g.font = `700 22px ${COND}`;
      const foot = "DRAFT LAB · DAVIDSOLAR.DEV"; g.fillText(foot, W - 60 - g.measureText(foot).width, H - 38);
      return c;
    }
    async function weekImageDialog(w) {
      const rc = recapOf(w); if (!rc) return;
      const slug = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      const file = `${slug(L().name)}-week-${w}.png`;
      const D = U.dialog(`<h3>${esc(weekLabel(w))} as a picture</h3><p class="ps" style="margin:0 0 10px">Every result, the week's standouts and the standings, sized for a group chat.</p><div class="wi-prev"><p class="ps">Drawing it…</p></div><div class="acts wi-acts"></div>`);
      const box = D && D.querySelector ? D : document;
      let url;
      try { url = (await weekImage(rc)).toDataURL("image/png"); } catch (e) { box.querySelector(".wi-prev").innerHTML = `<p class="ps">Couldn't draw it on this device. Copy the recap as text instead.</p>`; return; }
      box.querySelector(".wi-prev").innerHTML = `<img src="${url}" alt="${esc(L().name)}, ${esc(weekLabel(w))} recap: results, standouts and standings">`;
      const acts = box.querySelector(".wi-acts");
      acts.innerHTML = `<a class="btn" href="${url}" download="${esc(file)}">Save image</a>`;
      // a phone shares it straight to the group chat
      try {
        const f = new File([await (await fetch(url)).blob()], file, { type: "image/png" });
        if (navigator.canShare && navigator.canShare({ files: [f] })) {
          acts.insertAdjacentHTML("beforeend", `<button type="button" class="btn go" data-wishare>Share</button>`);
          acts.querySelector("[data-wishare]").onclick = () => navigator.share({ files: [f], title: `${L().name}, ${weekLabel(w)} recap` }).catch(() => {});
        }
      } catch (e) { /* no sharing here: saving still works */ }
    }
    function recapPage(arg) {
      const last = lastDone();
      if (!recapOn() || last < 1) return `<div class="wrap page"><div class="head"><h1 class="disp">Recap</h1></div><div class="card"><div class="bd"><p class="ps" style="margin:0">The recap is written when the first week is final.</p></div></div></div>`;
      const w = Math.max(1, Math.min(last, +arg || last));
      const rc = recapOf(w);
      if (!rc) return `<div class="wrap page"><div class="head"><h1 class="disp">${weekLabel(w)} recap</h1></div></div>`;
      const weeks = Array.from({ length: last }, (_, i) => i + 1);
      const row = (team, main, sub, right) => `<li style="grid-template-columns:auto minmax(0,1fr) auto;align-items:center;padding:10px 16px">${teamAv(T(team), "sm")}<span style="min-width:0"><b style="display:block">${main}</b>${sub ? `<span class="ps">${sub}</span>` : ""}</span>${right || ""}</li>`;
      const gameCard = (g, title) => g ? `<a class="card" href="${matchHref(w, g.i)}" style="text-decoration:none;color:inherit"><div class="mod-h"><h2>${title}</h2><span class="ps">${g.w === "a" || g.w === "b" ? `By ${byText(g.margin)}` : "A tie"}</span></div>${U.versus(Object.assign(versusVM(w, G.matchups(L(), ctx, w, 1)[g.i]), { cats: null }))}</a>` : "";
      const bench = rc.calls.filter((c) => c.gap > 0.05 && c.miss && c.over).slice(0, 3);
      const callsCard = rc.pts && rc.calls.length ? `<div class="card"><div class="mod-h"><h2>Lineup calls</h2><span class="ps">Points left on the bench</span></div><ul class="feed">
          ${bench.map((c) => row(c.team, `${nm(c.team)} left ${fmtS(c.gap)} on the bench`, `<span data-player="${esc(c.miss.pid)}" style="cursor:pointer">${pn(c.miss.pid)}</span> scored ${fmtS(c.miss.pts)} on the bench; <span data-player="${esc(c.over.pid)}" style="cursor:pointer">${pn(c.over.pid)}</span> started and scored ${fmtS(c.over.pts)}.${c.cost ? ` <b class="loss">That lost the game to ${nm(c.opp)}.</b>` : ""}`, `<span class="tag loss">-${fmtS(c.gap)}</span>`)).join("")}
          ${rc.perfect.length ? `<li style="padding:10px 16px;display:block"><b>Perfect lineup${rc.perfect.length > 1 ? "s" : ""}:</b> ${rc.perfect.map(nm).join(", ")}. Nobody on the bench would have scored more.</li>` : ""}
          ${!bench.length && !rc.perfect.length ? `<li class="empty">No bench calls this week.</li>` : ""}</ul></div>` : "";
      const topCard = rc.top.length ? `<div class="card"><div class="mod-h"><h2>Top performers</h2></div><ol class="feed">${rc.top.map((x, i) => { const p = ctx.byId[x.pid]; return `<li style="grid-template-columns:20px minmax(0,1fr) auto;align-items:center;padding:8px 16px"><b class="ps num">${i + 1}</b><span data-player="${esc(x.pid)}" style="cursor:pointer;min-width:0">${pname(sport, p, esc(T(x.team).abbr))}</span><b class="num">${fmtS(x.pts)}</b></li>`; }).join("")}</ol></div>` : "";
      const st = [];
      if (rc.climb) st.push(row(rc.climb.team, `${nm(rc.climb.team)} climbed ${rc.climb.by} spot${rc.climb.by === 1 ? "" : "s"}`, `${ord(rc.climb.from)} to ${ord(rc.climb.to)}`, `<span class="tag win">+${rc.climb.by}</span>`));
      if (rc.fall) st.push(row(rc.fall.team, `${nm(rc.fall.team)} fell ${-rc.fall.by} spot${rc.fall.by === -1 ? "" : "s"}`, `${ord(rc.fall.from)} to ${ord(rc.fall.to)}`, `<span class="tag loss">${rc.fall.by}</span>`));
      for (const k of rc.streaks.slice(0, 3)) st.push(row(k.team, `${nm(k.team)}: ${k.n} straight ${k.kind === "W" ? "wins" : "losses"}`, "", ""));
      if (rc.high && rc.low) st.push(row(rc.low.team, `${nm(rc.low.team)} had the low score`, fmtS(rc.low.score), ""));
      const stCard = st.length ? `<div class="card"><div class="mod-h"><h2>Around the league</h2><a href="#league/standings">Standings</a></div><ul class="feed">${st.join("")}</ul></div>` : "";
      const pw = w === last && !over() ? G.power(L(), ctx).slice(0, 5) : [];
      const pwCard = pw.length ? `<div class="card"><div class="mod-h"><h2>Power rankings</h2><a href="#league/standings">More</a></div><ol class="feed">${pw.map((r) => `<li style="grid-template-columns:24px auto minmax(0,1fr) auto;align-items:center;padding:8px 16px"><b class="ps num">${r.rank}</b>${teamAv(T(r.team), "sm")}<span class="ell"><b>${nm(r.team)}</b> <span class="ps">${recOf(r.team)}</span></span>${moveTag(r.move)}</li>`).join("")}</ol></div>` : "";
      const wb = badgesNow().list.filter((x) => x.week === w && !["record", "first", "champ", "runner"].includes(x.id)).sort((a, b) => BD_ORDER.indexOf(a.id) - BD_ORDER.indexOf(b.id));
      const bdCard = wb.length ? `<div class="card"><div class="mod-h"><h2>Badges this week</h2></div><ul class="feed">${wb.map((x) => row(x.team, `<span aria-hidden="true">${BD_ICON[x.id] || "★"}</span> ${esc(bdName(x.id))}`, `${nm(x.team)}${x.text ? `, ${esc(x.text)}` : ""}`, "")).join("")}</ul></div>` : "";
      const lede = recapLede(rc);
      const hl = !pts() ? catHighs(w) : "";
      // a playoff week leads with its biggest game: the championship in the last round
      const title = rc.playoff ? rc.games.find((g) => g.kind === "title") : null;
      // every result: under the headline game, or in the sidebar when nothing else fills it (a playoff week)
      const everyCard = `<div class="card"><div class="mod-h"><h2>Every result</h2><a href="#league/scoreboard/${w}">Scoreboard</a></div><div class="bd sbtwo">${U.scoreboard(gamesVM(w).map((g) => Object.assign({}, g, { wp: null })), fmtS, { list: true })}</div></div>`;
      return `<div class="wrap page rcp">
        <div class="head"><h1 class="disp">${weekLabel(w)} recap</h1><span class="ps">${rc.playoff ? esc(kindName(rc.games[0] && rc.games[0].kind, w)) + ". " : ""}${rc.games.length} game${rc.games.length === 1 ? "" : "s"}</span></div>
        <div class="row" style="gap:12px;flex-wrap:wrap"><span class="ps">Story tone on this device</span><div class="seg" role="group" aria-label="Recap tone">${[["straight", "Straight"], ["banter", "Banter"]].map(([k, label]) => `<button type="button" data-story-tone="${k}" aria-pressed="${storyTone() === k}">${label}</button>`).join("")}</div></div>
        ${weeks.length > 1 ? `<div class="chips" role="group" aria-label="Week">${weeks.map((x) => `<button type="button" data-rcweek="${x}" aria-pressed="${x === w}">${weekChip(x)}</button>`).join("")}</div>` : ""}
        <div class="card rc-lede"><div class="bd"><p>${lede || "Every result from the week."}</p><div class="row" style="flex-wrap:wrap"><button class="btn sm" data-copyrecap="${w}">Copy for the group chat</button>${typeof navigator.share === "function" ? `<button class="btn sm ghost" data-sharerecap="${w}">Share</button>` : ""}<button class="btn sm ghost" data-weekimg="${w}">Share as a picture</button></div></div></div>
        <div class="cols"><div class="stack">
          ${title ? gameCard(title, esc(kindName("title", w))) : gameCard(rc.close, "Game of the week")}${hl}
          ${topCard || stCard || pwCard ? everyCard : ""}
          ${callsCard}
        </div><aside class="stack">${topCard || stCard || pwCard ? `${topCard}${bdCard}${stCard}${pwCard}` : everyCard + bdCard}</aside></div></div>`;
    }
    const moveTag = (m) => (m > 0 ? `<span class="tag win">+${m}</span>` : m < 0 ? `<span class="tag loss">${m}</span>` : `<span class="ps">-</span>`);
    const championOf = () => G.finish(L()).champion;
    /* ---------- a one-week league's finish: the winner, the score, the MVP and what decided it ---------- */
    const oneWeekLg = () => L().settings.weeks === 1 && !!(L().draft && L().draft.season && L().draft.season.oneWeek);
    // one week, everyone vs everyone: one leaderboard, ranked on points (live points, or the projection before kickoff)
    const allplay1 = () => oneWeekLg() && L().settings.tally === "allplay";
    function weekRows() {
      const seen = new Set(), rows = [];
      for (const g of G.matchups(L(), ctx, 1, frac(1))) for (const [t, sc, pj] of [[g.a, g.sa, g.pa], [g.b, g.sb, g.pb]]) if (!seen.has(t)) { seen.add(t); rows.push({ t, sc: sc || 0, pj: pj != null ? pj : sc || 0 }); }
      const started = over() || frac(1) > 0 || rows.some((r) => r.sc > 0);
      // final: the standings' order, ties going to the best single player's score
      if (over()) { const at = Object.fromEntries(G.standings(L()).map((r, i) => [r.team, i])); rows.sort((a, b) => at[a.t] - at[b.t]); }
      else rows.sort((a, b) => (started ? b.sc - a.sc || b.pj - a.pj : b.pj - a.pj) || a.t - b.t);
      // during the week: each team's starters whose games haven't kicked off
      const k = L().kick && L().kick.week === 1 ? L().kick.teams : null;
      if (k && !over()) for (const r of rows) r.left = G.lineupFor(L(), ctx, r.t, 1).filter((id) => { const p = id && ctx.byId[id]; return p && !(k[p.t] != null && now() >= k[p.t]); }).length;
      return { rows, started, toPlay: !!k && !over() };
    }
    const slateName = () => { const st = L().settings; return st.slate ? `${st.slate.label}, ${st.slate.games} game${st.slate.games === 1 ? "" : "s"}` : st.showdown ? `${st.showdown.label} showdown` : ""; };
    function leaderboardCard() {
      const { rows, started, toPlay } = weekRows(), live = !over() && frac(1) > 0;
      const status = over() ? "Final" : live ? "Live" : `Projected until the first ${dayL() && !S.football(sport) ? "tip" : "kickoff"}`;
      return `<div class="card"><div class="mod-h"><h2>Leaderboard</h2><span class="ps">${esc(status)}</span></div><div class="table-wrap"><table class="t wklb"><thead><tr><th class="num">#</th><th>Team</th><th class="r">Points</th>${over() ? "" : `${toPlay ? `<th class="r" title="Starters whose games haven't kicked off">To play</th>` : ""}<th class="r" title="Points so far plus what the players still to play should score">Projected</th>`}</tr></thead><tbody>
        ${rows.map((r, i) => `<tr class="${isMe(r.t) ? "me" : ""}"><td class="num"><b>${i + 1}</b></td><td class="nm"><a href="${teamHref(r.t)}" style="color:inherit;text-decoration:none">${teamName(T(r.t), { you: isMe(r.t), badge: over() && i === 0 ? ` <span class="tag gold">Winner</span>` : "" })}</a></td><td class="r num"><b>${started ? fmtS(r.sc) : "-"}</b></td>${over() ? "" : `${toPlay ? `<td class="r num">${r.left}</td>` : ""}<td class="r num ps">${fmtS(r.pj)}</td>`}</tr>`).join("")}</tbody></table></div>${over() ? `<div class="bd ps" style="padding-top:8px">A tie on points goes to the team with the best single player's score.</div>` : ""}</div>`;
    }
    // a one-week game run back week after week: who's won the most, finished top three, scored the most
    function seriesCard() {
      const sr = opts.series && opts.series(); if (!sr || !sr.weeks || sr.weeks.length < 2) return "";
      const done = sr.weeks.filter((w) => w.done && w.scores && Object.keys(w.scores).length), last = sr.weeks[sr.weeks.length - 1];
      const names = (last.teams || []).map((n, i) => (L().teams[i] ? L().teams[i].name : n));
      const row = names.map((n, i) => ({ i, n, wins: 0, top3: 0, pts: 0, played: 0 }));
      for (const w of done) {
        const order = Object.entries(w.scores).map(([t, v]) => [+t, +v]).sort((a, b) => b[1] - a[1]);
        order.forEach(([t, v], k) => { const r = row[t]; if (!r) return; r.played++; r.pts += v; if (k === 0) r.wins++; if (k < 3) r.top3++; });
      }
      row.sort((a, b) => b.wins - a.wins || b.top3 - a.top3 || b.pts - a.pts);
      return `<div class="card"><div class="mod-h"><h2>The series</h2><span class="ps">${done.length} week${done.length === 1 ? "" : "s"} played</span></div><div class="table-wrap"><table class="t dense"><thead><tr><th>Team</th><th class="r">Wins</th><th class="r">Top 3</th><th class="r">Points</th></tr></thead><tbody>
        ${row.map((r) => `<tr${isMe(r.i) ? ' class="me"' : ""}><td class="nm">${L().teams[r.i] ? teamName(T(r.i), { you: isMe(r.i) }) : esc(r.n)}</td><td class="r num"><b>${r.wins}</b></td><td class="r num">${r.top3}</td><td class="r num">${fmtS(r.pts)}</td></tr>`).join("")}</tbody></table></div>
        <div class="bd sr-wks">${sr.weeks.map((w) => `<a class="btn xs ghost" href="/fantasy/league/?id=${esc(w.id)}">Game ${w.n}${w.label ? `: ${esc(w.label)}` : ""}</a>`).join("")}</div></div>`;
    }
    function weekBoardPage() {
      const mid = me(), { rows, started } = weekRows(), at = rows.findIndex((r) => r.t === mid);
      return `<div class="wrap page"><div class="head"><h1 class="disp">${over() ? "Final" : dayL() ? S.football(sport) ? "Your slate" : "Tonight" : "This week"}</h1><span class="ps">${esc(slateName() || L().season || "")}${mid != null && at >= 0 ? `. You're ${started || over() ? "" : "projected "}${ord(at + 1)} of ${rows.length}` : ""}.</span></div>
        ${over() ? finishCard() : ""}<div class="cols2"><div class="stack">${leaderboardCard()}</div><div class="stack">${seriesCard()}${chatCard()}</div></div>${gamedayStatus(1)}${teamGameBoxes(1, rows.map(r => r.t))}</div>`;
    }
    function finishData() {
      if (allplay1()) {
        const { rows } = weekRows(); if (!rows.length || !over()) return null;
        let mvp = null;
        for (const g of L().results[1] || []) for (const [t, tx] of [[g.a, g.ta], [g.b, g.tb]]) for (const [pid, v] of Object.entries((tx && tx.players) || {})) if (!mvp || v > mvp.v) mvp = { pid, v, t };
        return { allplay: true, rows, champ: rows[0].t, mvp, moments: [] };
      }
      const res = (L().results[1] || []).filter((g) => g && g.ta);
      if (!res.length) return null;
      const champ = championOf(), mid = me();
      const g = res.find((x) => mid != null && (x.a === mid || x.b === mid)) || res.find((x) => x.a === champ || x.b === champ) || res[0];
      const pts = (t) => (t === g.a ? g.ta : g.tb) || { players: {} }, sc = (t) => (t === g.a ? g.sa : g.sb);
      const win = g.sa === g.sb ? null : g.sa > g.sb ? g.a : g.b, lose = win == null ? null : win === g.a ? g.b : g.a;
      // the best score of the game, and what the heist and the captains did to it
      let mvp = null;
      for (const t of [g.a, g.b]) for (const [pid, v] of Object.entries(pts(t).players || {})) if (!mvp || v > mvp.v) mvp = { pid, v, t };
      const moments = [];
      const H = L().heist, mult = L().pmult || {};
      if (H) for (const e of H.events.filter((x) => x.ok && [g.a, g.b].includes(x.by))) {
        if (e.type === "steal") {
          const v = (pts(e.by).players || {})[e.pid] || 0, raw = v / (mult[e.pid] || 1);
          // would the other side have won with him, at normal points, instead?
          const flip = win === e.by && sc(e.by) - v < sc(e.on) + raw;
          moments.push({ k: "steal", text: `${T(e.by).name} stole ${(ctx.byId[e.pid] || {}).n}: ${fmtS(v)} points at ${F_HEIST().steal}x${flip ? ". The steal decided it" : ""}`, big: flip });
        } else {
          const v = (pts(e.on).players || {})[e.pid] || 0;
          const flip = win === e.by && sc(e.by) < sc(e.on) + v;
          moments.push({ k: "jinx", text: `${T(e.by).name}'s jinx on ${(ctx.byId[e.pid] || {}).n} cost ${T(e.on).name} ${fmtS(v)} points${flip ? ". The jinx decided it" : ""}`, big: flip });
        }
      }
      if (L().settings.mult) for (const t of [g.a, g.b]) {
        const lu = G.lineupFor(L(), ctx, t, 1), i = L().settings.lineup.findIndex((sl) => (L().settings.mult[sl] || 1) > 1), pid = i >= 0 ? lu[i] : null;
        if (pid) moments.push({ k: "cpt", text: `${T(t).name}'s captain ${(ctx.byId[pid] || {}).n}: ${fmtS((pts(t).players || {})[pid] || 0)} points` });
      }
      return { g, champ, win, lose, mvp, moments: moments.sort((a, b) => (b.big ? 1 : 0) - (a.big ? 1 : 0)).slice(0, 4), many: L().teams.length > 2 };
    }
    const rematchBtn = () => (opts.rematch ? `<button class="btn sm go" data-rematch>Run it back</button>` : "");
    function finishCard() {
      const f = finishData(); if (!f) return "";
      if (f.allplay) {
        const [a, b] = f.rows, cs = T(a.t), mine = isMe(a.t), mp = f.mvp && ctx.byId[f.mvp.pid], at = f.rows.findIndex((r) => isMe(r.t));
        return `<div class="card fin${mine ? " me" : ""}">
          <div class="fin-h">${teamAv(cs, "xl")}<div><small>${esc(L().name || "")}, final</small><b class="disp">${esc(cs.name)} wins the ${dayL() ? S.football(sport) ? "slate" : "night" : "week"}</b><span>${fmtS(a.sc)} points${b ? `, ${fmtS(a.sc - b.sc)} ahead of ${esc(T(b.t).name)}` : ""}.${at > 2 ? ` You finished ${ord(at + 1)} of ${f.rows.length}.` : ""}</span></div></div>
          <ol class="fin-pod">${f.rows.slice(0, 3).map((r, i) => `<li${isMe(r.t) ? ' class="me"' : ""}><small>${ord(i + 1)}</small>${teamAv(T(r.t), "sm")}<b class="ell">${esc(T(r.t).name)}</b><span class="num">${fmtS(r.sc)}</span></li>`).join("")}</ol>
          ${mp ? `<div class="fin-mvp"><small>MVP</small><span data-player="${esc(mp.id)}" style="cursor:pointer">${pname(sport, mp, `${fmtS(f.mvp.v)} points for ${esc(T(f.mvp.t).name)}`)}</span></div>` : ""}
          <div class="fin-a">${rematchBtn()}<button class="btn sm" data-copyfinal>Copy the result</button><a class="btn sm" href="/fantasy/leagues/?w=1">Start another</a></div></div>`;
      }
      const { g, champ, win, lose, mvp } = f, cs = T(champ), mine = isMe(champ);
      const score = win == null ? `${fmtS(g.sa)} to ${fmtS(g.sb)}, a tie` : `${fmtS(Math.max(g.sa, g.sb))} to ${fmtS(Math.min(g.sa, g.sb))}`;
      const head = f.many ? `${esc(cs.name)} wins the ${dayL() ? S.football(sport) ? "slate" : "night" : "week"}` : win == null ? "A dead heat" : `${esc(T(win).name)} beat ${esc(T(lose).name)}`;
      const sub = f.many ? `Champion on the best record, then points. ${g.a === champ || g.b === champ ? `Won ${score}.` : ""}` : win == null ? `${score}. ${esc(cs.name)} takes it on the tiebreak.` : `${score}, by ${fmtS(Math.abs(g.sa - g.sb))}.`;
      const mp = mvp && ctx.byId[mvp.pid];
      return `<div class="card fin${mine ? " me" : ""}">
        <div class="fin-h">${teamAv(cs, "xl")}<div><small>${esc(L().name || "")}, final</small><b class="disp">${head}</b><span>${sub}</span></div></div>
        ${mp ? `<div class="fin-mvp"><small>MVP</small><span data-player="${esc(mp.id)}" style="cursor:pointer">${pname(sport, mp, `${fmtS(mvp.v)} points for ${esc(T(mvp.t).name)}`)}</span></div>` : ""}
        ${f.moments.length ? `<ul class="fin-m">${f.moments.map((m) => `<li class="${m.k}${m.big ? " big" : ""}">${esc(m.text)}</li>`).join("")}</ul>` : ""}
        <div class="fin-a">${rematchBtn()}<button class="btn sm" data-copyfinal>Copy the result</button><a class="btn sm" href="/fantasy/leagues/?${sport.key === "nfl" ? "w=1" : `s=${esc(sport.key)}`}">Start another</a></div></div>`;
    }
    // the result as a few lines for the group chat
    function finishText() {
      const f = finishData(); if (!f) return "";
      if (f.allplay) { const mp = f.mvp && ctx.byId[f.mvp.pid]; return [`${L().name}, final:`].concat(f.rows.map((r, i) => `${i + 1}. ${T(r.t).name} ${fmtS(r.sc)}`), mp ? `MVP: ${mp.n}, ${fmtS(f.mvp.v)}` : "").filter(Boolean).join("\n"); }
      const { g, win, lose, mvp } = f, mp = mvp && ctx.byId[mvp.pid];
      return [`${L().name}: ${win == null ? `a tie, ${fmtS(g.sa)} to ${fmtS(g.sb)}` : `${T(win).name} ${fmtS(Math.max(g.sa, g.sb))}, ${T(lose).name} ${fmtS(Math.min(g.sa, g.sb))}`}`, mp ? `MVP: ${mp.n}, ${fmtS(mvp.v)}` : ""].concat(f.moments.map((m) => m.text)).filter(Boolean).join("\n");
    }
    const byes = () => { const n = L().settings.playoffTeams || 0; return n >= 2 ? 2 ** Math.ceil(Math.log2(n)) - n : 0; };
    function finishTag(id) {
      if (!over()) return "";
      const f = G.finish(L());
      return id === f.champion ? ` <span class="tag gold">Champion</span>` : id === f.runnerUp ? ` <span class="tag">Runner-up</span>` : id === f.third ? ` <span class="tag">Third</span>`
        : id === f.consolation ? ` <span class="tag info">Consolation</span>` : "";
    }
    // with divisions the playoff line isn't a line, so each team in line for the playoffs is tagged with its seed
    const CROWN = `<svg class="crown-i" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2 12.5h12l1-8-4 3-3-5-3 5-4-3z" fill="currentColor"/></svg>`;
    const crownTag = (id) => (G.kingOf(L()) === id && !over() ? ` <span class="tag gold crown-t" title="Wears the crown: beat them to take it and the $${L().crown.pot} bounty">${CROWN}King</span>` : "");
    // promotion and relegation (pyramid.js): the drop zone, the promotion places and the playoff spot
    const PZ = { down: ["loss", "Relegation"], up: ["win", "Promotion"], playoff: ["gold", "Playoff"] };
    const zones = () => (L().settings.pyramid && window.FK.pyramid ? window.FK.pyramid.zones(L()) : {});
    const zoneTag = (z) => (z ? ` <span class="tag ${PZ[z][0]}" title="${esc(PZ[z][1] === "Playoff" ? "Plays the other tier's team for a place after the regular season" : PZ[z][1] === "Relegation" ? "In the drop zone: goes down if the season ended today" : "Goes up if the season ended today")}">${PZ[z][1]}</span>` : "");
    // playoff odds (G.playoffOdds), worked out once per change to the results, rosters or rules: they take a moment
    let poMemo = { key: null, val: null };
    // badges (G.badges), worked out once per change to the results or moves
    let bdMemo = { key: null, val: null };
    const BD_ICON = { top: "💯", perfect: "🎯", nail: "😅", blowout: "💥", badbeat: "💔", heist: "🦹", gem: "💎", fire: "🔥", bounce: "🔄", record: "📈", first: "🥇", champ: "🏆", runner: "🥈" };
    const BD_ORDER = ["champ", "runner", "first", "record", "fire", "perfect", "top", "gem", "blowout", "nail", "heist", "bounce", "badbeat"];
    const badgesNow = () => {
      if (pre()) return { list: [], byTeam: {} };
      const key = JSON.stringify([L().week, Object.keys(L().results || {}).length, (L().tx || []).length, L().version || 0]);
      if (bdMemo.key !== key) { let v = { list: [], byTeam: {} }; try { v = G.badges(L(), ctx) || v; } catch (e) { /* none */ } bdMemo = { key, val: v }; }
      return bdMemo.val;
    };
    const bdName = (id) => (G.BADGES[id] || {}).name || id;
    // a team's badges as chips: one per kind, with how many and the weeks (newest first in the tooltip)
    function badgeChips(id, max) {
      const xs = badgesNow().byTeam[id] || [];
      if (!xs.length) return "";
      const kinds = BD_ORDER.filter((k) => xs.some((x) => x.id === k));
      const chip = (k) => { const ys = xs.filter((x) => x.id === k).sort((a, b) => b.week - a.week), n = ys.length;
        const tip = `${bdName(k)}: ${(G.BADGES[k] || {}).about || ""}. ${ys.map((y) => `${weekLabel(y.week)}${y.text ? `, ${y.text}` : ""}`).join("; ")}`;
        return `<span class="bdg" title="${esc(tip)}" tabindex="0" aria-label="${esc(tip)}"><i aria-hidden="true">${BD_ICON[k] || "★"}</i>${esc(bdName(k))}${n > 1 ? `<b>${n}</b>` : ""}</span>`; };
      const shown = max ? kinds.slice(0, max) : kinds;
      return `<div class="bdgs">${shown.map(chip).join("")}${max && kinds.length > max ? `<span class="bdg more">+${kinds.length - max}</span>` : ""}</div>`;
    }
    // The playoff odds simulate the rest of the season, the slowest part of the front page on a phone. This device keeps
    // its last answer for the league (same week, results and moves), and the front page draws without them the first
    // time, then adds the Clinched and Out tags a moment later; Standings, which shows the odds, works them out at once.
    const poKeyOf = () => JSON.stringify([L().week, Object.keys(L().results || {}).length, JSON.stringify(L().results || {}).length, (L().tx || []).length, L().settings.playoffTeams, L().settings.weeks, L().divs ? 1 : 0, L().teams.map((t) => t.name).join("|")]);
    const poStore = `fk-po:${location.pathname}${location.search}`;
    let poWait = null;
    const poRun = (key) => { let v = null; try { v = G.playoffOdds(L(), ctx); } catch (e) { v = null; } poMemo = { key, val: v }; try { localStorage.setItem(poStore, JSON.stringify(poMemo)); } catch (e) { /* private mode, or full */ } return v; };
    const poOdds = (later) => {
      if (pre() || over()) return null;
      const key = poKeyOf();
      if (poMemo.key !== key) { try { const s = JSON.parse(localStorage.getItem(poStore) || "null"); if (s && s.key === key) poMemo = s; } catch (e) { /* nothing saved */ } }
      if (poMemo.key === key) return poMemo.val;
      if (!later) return poRun(key);
      // after the page has painted (the next frame, then the next task)
      if (!poWait) poWait = (window.requestAnimationFrame || ((f) => setTimeout(f, 16)))(() => setTimeout(() => {
        poWait = null;
        if (poMemo.key === poKeyOf()) return;
        const v = poRun(poKeyOf());
        // only a page that shows a tag needs drawing again
        if (v && (Object.values(v.clinched || {}).some(Boolean) || Object.values(v.out || {}).some(Boolean))) render();
      }, 0));
      return null;
    };
    const poTag = (id, later) => { const o = poOdds(later); return !o ? "" : o.clinched[id] ? ` <span class="tag win" title="Clinched a playoff spot">Clinched</span>` : o.out[id] ? ` <span class="tag" title="Can't make the playoffs">Out</span>` : ""; };
    const poPct = (x, certain) => (certain ? `${Math.round(x * 100)}%` : x >= 0.995 ? "&gt;99%" : x < 0.005 ? "&lt;1%" : `${Math.round(x * 100)}%`);
    const poCol = () => { const o = poOdds(); return o ? [{ k: "po", label: "Playoffs", cls: "r num", html: (r) => { const id = r.team && r.team.id != null ? r.team.id : r.team; return `<b>${poPct(o.odds[id], o.clinched[id] || o.out[id])}</b>`; } }] : null; };
    const seedTag = (r) => (L().divs && r.seed && !over() ? ` <span class="tag${r.divLeader ? " gold" : " info"}" title="${r.divLeader ? "Leads the division" : "Wild card"}">Seed ${r.seed}</span>` : "") + crownTag(r.team);
    // a player's projection for the week: with the live feed, what he has plus what his team's games left should add
    // Football: Sleeper's projection for the week, less the share of his game already played. Basketball and baseball:
    // his rate per game times the games his team has left (from the live feed's schedule), nothing more if he's out.
    function projFor(p, sofar, w) {
      const so = typeof sofar === "number" ? sofar : 0;
      const wp = S.football(sport) ? weekProj(p, w) : null;
      if (wp != null) { const g = gameNow(gamesOf(p, w) || []); return so + wp * (1 - progress(g)); }
      const wk = G.WEEK[sport.key] || { weeks: 20 };
      if (S.football(sport) || !liveWeek(w) || w !== curWeek()) return w === curWeek() && frac(w) > 0 ? so + (p.v / wk.weeks) * Math.max(0, 1 - frac(w)) : p.v / wk.weeks;
      const per = (p.v || 0) / (sc().games || { nba: 82, mlb: 162 }[sport.key] || 82);
      return so + per * G.gamesLeft(L(), ctx, p, w, frac(w)) * G.plays(p);
    }
    // games each lineup still has to play this week, from the live feed
    function outlookLine(m) {
      if (!m.outlook || m.final) return "";
      const n = (x) => Math.round(x.left * 2) / 2, unit = S.football(sport) ? "player" : "game";
      const say = (t, o) => `<b>${esc(T(t).name)}</b> ${n(o) ? `${fmtS(n(o))} ${unit}${n(o) === 1 ? "" : "s"} left` : "done"}`;
      return `<div class="medline"><span>Still to play:</span><span>${say(m.a, m.outlook[0])}</span><span>${say(m.b, m.outlook[1])}</span>${(L().settings.real && (opts.hooks || {}).real && opts.hooks.real.live) ? `<span class="ps">Live box scores, updated ${esc(new Date(opts.hooks.real.live.updated).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }))}</span>` : ""}</div>`;
    }
    // median scoring: where both teams stand against the league's median score this week
    /* The playoff picture (G.playoffPicture): if the season ended today, each team's odds with a win and with a loss
       this week, its bye chances, and a rooting guide. Worked out once per change, like the odds on the standings. */
    function pictureOn() {
      const s = L().settings;
      return !pre() && !over() && !!s.playoffTeams && s.playoffTeams < L().teams.length && !gl() && !roto() && !tot() && !L().split && !s.split && !L().ladder && !s.halves && !(L().imported && L().imported.standings);
    }
    let ppMemo = { key: null, val: null };
    const picture = () => {
      if (!pictureOn()) return null;
      const key = JSON.stringify([L().week, Object.keys(L().results || {}).length, (L().tx || []).length, L().settings.playoffTeams, L().settings.weeks, L().divs ? 1 : 0]);
      if (ppMemo.key !== key) { let v = null; try { v = G.playoffPicture(L(), ctx); } catch (e) { v = null; } ppMemo = { key, val: v }; }
      return ppMemo.val;
    };
    // a simulated share is never a sure thing: 100% of the runs reads ">99%" unless it's certain
    const ppPct = (x, sure) => (x == null ? "-" : sure ? `${Math.round(x * 100)}%` : x >= 0.995 ? "&gt;99%" : x < 0.005 ? "&lt;1%" : `${Math.round(x * 100)}%`);
    const ppWin = (x) => (x.winIn ? "In" : ppPct(x.ifWin)), ppLose = (x) => (x.loseOut ? "Out" : ppPct(x.ifLose));
    const ppName = (id) => `<a href="${teamHref(id)}">${esc(T(id).name)}</a>`;
    // a team's week in a sentence: what a win and a loss do (for a team already in, what they do to its bye)
    function ppStakes(P, id) {
      const x = P.team[id];
      if (!x || x.ifWin == null) return "";
      if (x.forBye) return `Bye: ${ppPct(x.bye)} now, ${ppPct(x.byeWin)} with a win, ${ppPct(x.byeLose)} with a loss`;
      if (P.clinched[id] || P.out[id] || Math.abs(x.ifWin - x.ifLose) < 0.02) return "";
      return `${ppPct(x.odds)} now, ${x.winIn ? "in" : ppPct(x.ifWin)} with a win, ${x.loseOut ? "out" : ppPct(x.ifLose)} with a loss`;
    }
    function ppRoot(P, id, n) {
      const x = P.team[id], rs = (x && x.root || []).slice(0, n || 4);
      if (!rs.length) return "";
      return `<ul class="pp-root">${rs.map((r) => `<li>Root for <b>${ppName(r.team)}</b> over ${ppName(r.over)}<span class="pp-sw">+${Math.round(r.swing * 100)}</span></li>`).join("")}</ul>`;
    }
    function picturePage() {
      const P = picture();
      if (!P) return `<div class="wrap page"><div class="head"><h1 class="disp">Playoff picture</h1></div><p class="empty">${pre() ? "The playoff picture starts after the draft." : over() ? "The regular season is over. The bracket is on the standings page." : "This league's format doesn't have a playoff race to show."}</p></div>`;
      const s = L().settings, N = s.playoffTeams, st = standings(), chase = s.playoffFinal === "chase";
      const seedOf = (r) => (L().divs ? r.seed : r.rank), rec = (r) => `${r.w}-${r.l}${r.t ? "-" + r.t : ""}`;
      const field = st.filter((r) => seedOf(r) && seedOf(r) <= N).sort((a, b) => seedOf(a) - seedOf(b)), E = field.map((r) => r.team);
      const P2 = 2 ** Math.ceil(Math.log2(Math.max(2, N))), slots = [];
      for (let i = 0; i < P2 / 2; i++) slots.push(E[P2 - 1 - i] == null ? { bye: E[i] } : { a: E[i], b: E[P2 - 1 - i] });
      const byRow = Object.fromEntries(st.map((r) => [r.team, r])), sd = (id) => seedOf(byRow[id]);
      const cut = field[field.length - 1], gb = (r) => (cut ? ((cut.w - r.w) + (r.l - cut.l)) / 2 : 0);
      const bubble = st.filter((r) => !E.includes(r.team) && !P.out[r.team]).slice(0, 3);
      const today = `<div class="card"><div class="mod-h"><h2>If the season ended today</h2></div><div class="bd"><ol class="pp-br">${chase
          ? field.map((r) => `<li><span class="pp-sd">${seedOf(r)}</span>${ppName(r.team)}<small>${rec(r)}</small></li>`).join("")
          : slots.map((x) => x.bye != null ? `<li><span class="pp-sd">${sd(x.bye)}</span>${ppName(x.bye)}<small>${rec(byRow[x.bye])}</small><span class="tag gold">Bye</span></li>`
            : `<li><span class="pp-sd">${sd(x.a)}</span>${ppName(x.a)}<small>${rec(byRow[x.a])}</small><span class="pp-vs">vs</span><span class="pp-sd">${sd(x.b)}</span>${ppName(x.b)}<small>${rec(byRow[x.b])}</small></li>`).join("")}</ol>
        ${bubble.length ? `<h3 class="pp-h3">On the bubble</h3><ul class="pp-bub">${bubble.map((r) => `<li>${ppName(r.team)}<small>${rec(r)}${gb(r) > 0 ? `, ${gb(r) % 1 ? gb(r) : gb(r).toFixed(0)} back` : ", tied for the last spot"}</small><b>${ppPct(P.team[r.team].odds)}</b></li>`).join("")}</ul>` : ""}</div></div>`;
      // your week, first
      const mid = me(), mx = mid != null ? P.team[mid] : null;
      const mine = !mx ? "" : `<div class="card pp-me"><div class="mod-h"><h2>Your week</h2>${mx.opp != null ? `<span class="ps">vs ${esc(T(mx.opp).name)}</span>` : ""}</div><div class="bd">
        <div class="pp-big"><div><b>${P.clinched[mid] ? "In" : P.out[mid] ? "Out" : ppPct(mx.odds)}</b><small>${P.clinched[mid] ? "Clinched" : P.out[mid] ? "Eliminated" : "to make the playoffs"}</small></div>
          ${mx.ifWin != null && !P.clinched[mid] && !P.out[mid] ? `<div><b class="up">${ppWin(mx)}</b><small>with a win</small></div><div><b class="dn">${ppLose(mx)}</b><small>with a loss</small></div>` : ""}
          ${P.nBye && !P.out[mid] ? `<div><b>${ppPct(mx.bye)}</b><small>for a bye${mx.forBye ? `: ${ppPct(mx.byeWin)} win, ${ppPct(mx.byeLose)} loss` : ""}</small></div>` : ""}</div>
        ${mx.line && !P.clinched[mid] && !P.out[mid] ? `<p class="pp-line">${esc(mx.line)}.</p>` : ""}
        ${mx.root.length ? `<h3 class="pp-h3">Root for${mx.forBye ? " (for the bye)" : ""}</h3>${ppRoot(P, mid)}` : !P.clinched[mid] && !P.out[mid] ? `<p class="ps">No other game this week moves your odds much. It's up to you.</p>` : ""}</div></div>`;
      const cols = `<th class="r">Now</th><th class="r">Win</th><th class="r">Loss</th>${P.nBye ? `<th class="r pp-hs">Bye</th>` : ""}<th class="pp-hs">Outlook</th>`;
      const rows = st.map((r) => { const x = P.team[r.team], sure = P.clinched[r.team] || P.out[r.team];
        return `<tr class="${isMe(r.team) ? "me" : ""}"><td class="r num">${r.rank}</td><td class="nm">${ppName(r.team)}<small class="ps"> ${rec(r)}</small></td>
          <td class="r num"><b>${P.clinched[r.team] ? "In" : P.out[r.team] ? "Out" : ppPct(x.odds)}</b></td><td class="r num up">${sure || x.ifWin == null ? "" : ppWin(x)}</td><td class="r num dn">${sure || x.ifLose == null ? "" : ppLose(x)}</td>
          ${P.nBye ? `<td class="r num pp-hs">${P.out[r.team] ? "" : ppPct(x.bye)}</td>` : ""}<td class="pp-hs"><span class="ps">${esc(x.line || "")}</span></td></tr>`; }).join("");
      const table = `<div class="card"><div class="mod-h"><h2>Every team</h2><span class="ps">Playoff odds now, with a win this week and with a loss</span></div><div class="table-wrap"><table class="t pp-t"><thead><tr><th class="r">#</th><th>Team</th>${cols}</tr></thead><tbody>${rows}</tbody></table></div></div>`;
      const guides = st.filter((r) => P.team[r.team].root.length && !isMe(r.team)).map((r) => `<details class="pp-g"><summary>${esc(T(r.team).name)}<small class="ps">${ppStakes(P, r.team) || esc(P.team[r.team].line || "")}</small></summary>${ppRoot(P, r.team)}</details>`).join("");
      return `<div class="wrap page"><div class="head"><h1 class="disp">Playoff picture</h1><span class="ps">${esc(weekLabel(P.week))}: ${P.weeksLeft === 1 ? "the last week" : `${P.weeksLeft} weeks left`} in the regular season. The top ${N} make it${P.nBye ? `, and the top ${P.nBye} get a first-round bye` : ""}.</span></div>
        <div class="cols2 pp-top">${mine || ""}${today}</div>
        ${table}
        ${guides ? `<div class="card"><div class="mod-h"><h2>Rooting guides</h2><span class="ps">The other games this week that move each team's odds most</span></div><div class="bd">${guides}</div></div>` : ""}
        <p class="ps" style="margin:0">From the rest of the regular season played out ${P.sims.toLocaleString("en-US")} times on each team's scoring so far and its current roster. "Win" and "Loss" are this week's game. A rooting swing is in percentage points; swings under 5 are left out as noise. Clinched, Out, "Win and you're in" and "Lose and you're out" are certain, from records alone.</p></div>`;
    }
    // the matchup page: what this week means for the playoffs
    function stakesLine(w, m) {
      const P = picture();
      if (!P || w !== P.week) return "";
      const xs = [m.a, m.b].map((id) => [id, ppStakes(P, id)]).filter((x) => x[1]);
      if (!xs.length) return "";
      return `<p class="pp-stakes"><b>Playoff stakes.</b> ${xs.map(([id, t]) => `${esc(T(id).name)}: ${t}.`).join(" ")} <a href="#league/picture">Playoff picture</a></p>`;
    }
    function medianLine(w, m) {
      if (!L().settings.median || w > L().settings.weeks) return "";
      const md = G.medianOf(L(), ctx, w, frac(w));
      if (md == null) return "";
      const side = (t, x) => `<b>${esc(T(t).name)}</b> ${x > md ? `<span class="win">${m.final ? "beat" : "is above"} it</span>` : x < md ? `<span class="loss">${m.final ? "lost to" : "is below"} it</span>` : "is level with it"}`;
      return `<div class="medline"><span>League median${m.final ? "" : " so far"}: <b>${fmtS(md)}</b></span><span>${side(m.a, m.sa)}</span><span>${side(m.b, m.sb)}</span></div>`;
    }
    // a playoff game's label: the round, and which bracket it's in
    // a placement game (settings.consolation "places"): "5th place" in the last round, "For 5th to 8th" before it
    function placeGame(place, rd) {
      const left = 2 ** (G.playoffPlan(L()).length - rd.round + 1), ordn = (k) => ord(k);
      return left <= 2 ? `${ordn(place)} place` : `For ${ordn(place)} to ${ordn(place + left - 1)}`;
    }
    function kindName(kind, w) {
      const rd = G.roundOf(L(), w);
      if (!rd) return "Playoffs";
      const leg = rd.weeks.length > 1 ? `, week ${rd.weeks.indexOf(w) + 1} of ${rd.weeks.length}` : "";
      if (kind === "chase" || rd.chase) return `The Chase${leg}: four teams, the highest total wins`;
      if ((kind === "title" || !kind) && rd.name === "Final") return `Championship${leg}`;
      return kind === "third" ? `Third place${leg}` : /^p\d+$/.test(kind || "") ? `${placeGame(+kind.slice(1), rd)}${leg}` : kind === "cons" ? `Consolation ${rd.name.toLowerCase()}${leg}` : `${rd.name}${leg}`;
    }
    // short week chips: "Week 9", then "Semis", "Final 1", "Final 2"
    function weekChip(x) {
      const rd = G.roundOf(L(), x);
      if (!rd) return `${weekLabel(x)}`;
      const short = { Final: "Final", Semifinals: "Semis", Quarterfinals: "Quarters", "The Chase": "Chase" }[rd.name] || rd.name.replace("Round ", "R");
      return rd.weeks.length > 1 ? `${short} ${rd.weeks.indexOf(x) + 1}` : short;
    }
    function playoffLine(s) {
      const n = s.playoffTeams, P = 2 ** Math.ceil(Math.log2(n)), byes = P - n, plan = G.playoffPlan(L());
      const chase = G.chaseOn && G.chaseOn(s) ? `, ending in the chase: the last four race for the highest total over ${plan[plan.length - 1].weeks.length} week${plan[plan.length - 1].weeks.length > 1 ? "s" : ""}, and the totals set first to fourth` : "";
      const legs = chase ? `${s.playoffLegs === "all2" && plan.length > 1 ? ", the rounds before it two weeks each" : ""}${chase}` : s.playoffLegs === "all2" ? ", every round two weeks" : s.playoffLegs === "final2" ? ", a two-week final" : "";
      const extra = s.consolation === "third" ? ", and a third-place game" : s.consolation === "bracket" ? ", and a consolation bracket for the teams that miss" : s.consolation === "places" ? ". Every playoff team plays every week for its final place" : "";
      return `${s.weeks} week${s.weeks === 1 ? "" : "s"}, then ${n} teams in the playoffs${byes ? ` (the top ${byes} get a bye)` : ""} over ${plan.reduce((a, rd) => a + rd.weeks.length, 0)} weeks${legs}${s.reseed && n > 2 ? `, reseeded every round so the best seed left plays the worst` : ""}${extra}`;
    }
    // If the season ended today: the seeds, first-round games (and byes) and the rounds after them.
    function bracketPreview() {
      const n = L().settings.playoffTeams, stAll = standings(), seeds = G.seedOrder(L()).slice(0, n).map((t, i) => Object.assign({}, stAll.find((r) => r.team === t), { rank: i + 1 }));
      if (n < 2) return `<p class="ps" style="margin:0">No playoffs in this league.</p>`;
      const P = 2 ** Math.ceil(Math.log2(n)), first = [];
      for (let i = 0; i < P / 2; i++) first.push([seeds[i], seeds[P - 1 - i] || null]);
      const team = (r) => `<div class="bk-t${isMe(r.team) ? " me" : ""}"><span class="sd">${r.rank}</span>${teamAv(T(r.team), "sm")}<span class="ell">${esc(T(r.team).name)}</span><span class="ps">${esc(recOf(r.team))}</span></div>`;
      const wk = (rd) => (rd.weeks.length > 1 ? `weeks ${rd.weeks[0]} and ${rd.weeks[1]}` : `week ${rd.weeks[0]}`);
      const tbd = `<div class="bk-g tbd"><div class="bk-t"><span class="ps">Winner</span></div><div class="bk-t"><span class="ps">Winner</span></div></div>`;
      const chaseBox = (rd, ri) => `<div class="bk-g chase">${ri === 0 ? seeds.slice(0, 4).map(team).join("") : Array.from({ length: 4 }, () => `<div class="bk-t"><span class="ps">Winner</span></div>`).join("")}</div>`;
      const wk2 = (rd) => (rd.weeks.length > 1 ? `weeks ${rd.weeks[0]} to ${rd.weeks[rd.weeks.length - 1]}` : `week ${rd.weeks[0]}`);
      return `<p class="ps" style="margin:0 0 10px">If the season ended today:</p><div class="bk">${G.playoffPlan(L()).map((rd, ri) => rd.chase ? `<div class="bk-r"><b class="ps">The Chase, ${wk2(rd)}: highest total wins</b>${chaseBox(rd, ri)}</div>` : `<div class="bk-r"><b class="ps">${esc(rd.name)}, ${wk(rd)}</b>${ri === 0
        ? first.map(([a, b]) => (b ? `<div class="bk-g">${team(a)}${team(b)}</div>` : `<div class="bk-g">${team(a)}<div class="bk-t"><span class="ps">Bye</span></div></div>`)).join("")
        : Array.from({ length: P / 2 ** (ri + 1) }, () => tbd).join("")}</div>`).join("")}</div>`;
    }
    /* The playoffs as a bracket: a column a round, the champion at the end, seeds beside each team. With placement
       games (every playoff team plays for its place) or a consolation bracket, those games follow in their own card
       (side: true). */
    function bracketCard(br, side) {
      const seeds = G.seedOrder(L()), seed = (t) => seeds.indexOf(t) + 1;
      const box = (m, wk) => {
        const wn = G.playoffWinner(L(), wk, m), tie = m.final && m.sa === m.sb;
        const ln = (t, sc, w, k) => `<div class="bk-t${w ? " w" : m.final ? " l" : ""}${isMe(t) ? " me" : ""}"${w && tie ? ` title="Won the tiebreak${L().settings.playoffTie === "h2h" ? ": the better head-to-head record in the regular season" : ": the better seed"}"` : ""}><i>${seed(t) || ""}</i>${teamAv(T(t), "sm")}<span class="ell">${esc(T(t).name)}${w && tie ? ` <small class="tag">TB</small>` : ""}</span><b>${m.final || m.live ? fmtS(sc) : ""}</b></div>`;
        const won = (_, k) => wn != null && wn === (k === "a" ? m.a : m.b);
        return `<a class="bk-g" href="${matchHref(wk, m.i)}">${ln(m.a, m.sa, won(m, "a"), "a")}${ln(m.b, m.sb, won(m, "b"), "b")}</a>`;
      };
      // the consolation bracket: the games for the places after the title (3rd, then 5th to 8th with "places", or a
      // consolation round for teams out of the title hunt), a column a week, each game labeled with what it's for
      if (side) {
        const cols2 = br.map((b) => ({ wk: b.week, round: b.round, games: b.games.filter((m) => m.kind && m.kind !== "title" && m.kind !== "chase") })).filter((c) => c.games.length);
        if (!cols2.length) return "";
        const label = (m, wk) => (m.kind === "third" ? "Third place" : /^p\d+$/.test(m.kind) ? kindName(m.kind, wk) : "Consolation");
        return `<div class="card bk-card"><div class="mod-h"><h2>Consolation bracket</h2><span class="ps">${L().settings.consolation === "places" ? "Every playoff team plays for its place" : "Playing for the places after the title"}</span></div>
          <div class="bk cons" style="--cols:${cols2.length}">${cols2.map((c) => `<div class="bk-col"><b class="bk-h">${esc(c.round)}<small>Week ${c.wk}</small></b><div class="bk-gs">${c.games.map((m) => `<div class="bk-lab"><small>${esc(label(m, c.wk))}</small>${box(m, c.wk)}</div>`).join("")}</div></div>`).join("")}</div></div>`;
      }
      const cols = br.map((b) => ({ name: b.round, wk: b.week, games: b.games.filter((m) => (m.kind || "title") === "title") })).filter((c) => c.games.length);
      const champ = over() ? championOf() : null;
      // the chase: the four, best total first, each week's score and the total (a week in progress counts live)
      const crow = G.postseason(L()).find((r) => r.chase && r.chase.teams), cwk = br.filter((b) => b.chase);
      if (crow && cwk.length) {
        const t4 = crow.chase.teams, wkSc = (t, b) => { const m = b.games.find((g) => g.a === t || g.b === t); return m ? (m.a === t ? (m.final ? m.sa : m.pa != null ? m.pa : m.sa) : (m.final ? m.sb : m.pb != null ? m.pb : m.sb)) : null; };
        const totals = Object.fromEntries(t4.map((t) => [t, cwk.reduce((a, b) => a + (wkSc(t, b) || 0), 0)]));
        const order = crow.chase.done ? crow.chase.order : t4.slice().sort((a, b) => totals[b] - totals[a] || t4.indexOf(a) - t4.indexOf(b));
        const done = crow.chase.done, plan = G.playoffPlan(L()).find((r) => r.chase);
        const rows4 = order.map((t, i) => `<div class="bk-t${done && i === 0 ? " w" : ""}${isMe(t) ? " me" : ""}"><i>${seed(t) || ""}</i>${teamAv(T(t), "sm")}<span class="ell">${esc(T(t).name)}</span><small class="ps">${cwk.map((b) => fmtS(wkSc(t, b) || 0)).join(" + ")}</small><b>${fmtS(totals[t])}</b></div>`).join("");
        cols.push({ name: "The Chase", wk: `${plan.weeks[0]}${plan.weeks.length > 1 ? `-${plan.weeks[plan.weeks.length - 1]}` : ""}`, html: `<div class="bk-g chase" title="Highest total over the chase's weeks wins">${rows4}</div>` });
      }
      return `<div class="card bk-card"><div class="mod-h"><h2>Playoff bracket</h2><span class="ps">Weeks ${L().settings.weeks + 1} to ${G.totalWeeks(L())}${L().settings.reseed ? ", reseeded each round" : ""}</span></div>
        <div class="bk" style="--cols:${cols.length + 1}">${cols.map((c) => `<div class="bk-col"><b class="bk-h">${esc(c.name)}<small>Week${String(c.wk).includes("-") ? "s" : ""} ${c.wk}</small></b><div class="bk-gs">${c.html || c.games.map((m) => box(m, c.wk)).join("")}</div></div>`).join("")}
          <div class="bk-col bk-champ"><b class="bk-h">Champion<small>${esc(L().season || "")}</small></b><div class="bk-gs"><div class="bk-cup">${champ != null ? `${teamAv(T(champ), "lg")}<b>${esc(T(champ).name)}</b>${T(champ).owner ? `<small class="ps">${esc(T(champ).owner)}</small>` : ""}` : `<b class="ps">To be decided</b>`}</div></div></div></div></div>`;
    }
    function standingsPage() {
      if (gl()) return survivorsPage();
      if (roto()) return rotoStandingsPage();
      if (tot()) return totalStandingsPage();
      const dv = !!L().divs;
      const zs = zones();
      const st = standings().map((r) => Object.assign({}, r, { team: T(r.team), me: isMe(r.team), href: teamHref(r.team), cut: !dv && r.rank === L().settings.playoffTeams && r.rank < L().teams.length, zone: zs[r.team], badge: (finishTag(r.team) || poTag(r.team) + seedTag(r)) + zoneTag(zs[r.team]) }));
      const pw = G.power(L(), ctx), po = poOdds(), extra = poCol();
      const tables = dv ? L().divNames.map((nm, k) => `<div class="stack" style="gap:8px"><h2 style="margin:0;font-size:16px">${esc(nm)}</h2>${U.standingsTable(st.filter((r) => r.div === k).map((r, i) => Object.assign({}, r, { rank: i + 1 })), { pfLabel: pts() ? "PF" : "Cats won", paLabel: pts() ? "PA" : "Cats lost", fmt: fmtS, extra, pfHide: extra ? "s" : undefined })}</div>`).join("")
        : L().split && G.splitOn(L()) ? G.splitNames(L()).map((nm, k) => `<div class="stack" style="gap:8px"><h2 style="margin:0;font-size:16px">${esc(nm)}</h2>${U.standingsTable(st.filter((r) => r.half === k), { pfLabel: pts() ? "PF" : "Cats won", paLabel: pts() ? "PA" : "Cats lost", fmt: fmtS, extra, pfHide: extra ? "s" : undefined })}</div>`).join("")
        : U.standingsTable(st, { pfLabel: pts() ? "PF" : "Cats won", paLabel: pts() ? "PA" : "Cats lost", fmt: fmtS, extra, pfHide: extra ? "s" : undefined });
      // the split: what happens after its week, until it does
      const sp = L().settings.split, splitNote = sp && !L().split ? `<p class="ps" style="margin:0">After week ${sp.after} the table splits in half. The top ${Math.ceil(L().teams.length / 2)} play only each other for the title${L().settings.playoffTeams ? " and the playoffs" : ""}; the bottom ${Math.floor(L().teams.length / 2)} play only each other, and can't finish above the top half.</p>` : L().split ? `<p class="ps" style="margin:0">The table split after week ${L().split.after}. Records carried over; each half plays only itself, and the whole top half finishes above the bottom half.</p>` : "";
      // a split season: which half this is, and what its table decides
      const hv = L().settings.halves, hvName = (t) => (T(t) ? esc(T(t).name) : esc((hv && hv.champ1Name) || "the first-half champion"));
      const halvesNote = !hv ? "" : hv.half !== 2
        ? `<p class="ps" style="margin:0"><b>First half.</b> ${L().halves ? `${hvName(L().halves.champ)} won it and is in the final. The redraft is next${hv.keepers ? `: every team keeps up to ${hv.keepers}` : ""}, worst team first.` : `Whoever leads after week ${L().settings.weeks} is the first-half champion. Then everyone redrafts${hv.keepers ? `, keeping up to ${hv.keepers}` : ""}, and the two half winners meet in the final.`}</p>`
        : `<p class="ps" style="margin:0"><b>Second half.</b> ${L().halves && L().halves.double ? `${hvName(hv.champ1)} won both halves and is the champion. No final needed.` : L().halves ? `${hvName(L().halves.champ)} won it and plays ${hvName(hv.champ1)}, the first-half champion, in the final.` : `${hvName(hv.champ1)} won the first half and is in the final. Whoever leads after week ${L().settings.weeks} joins them. If that's ${hvName(hv.champ1)} again, there's no final.`}</p>`;
      const br = G.bracket(L(), ctx);
      return `<div class="wrap page"><div class="head"><h1 class="disp">Standings</h1><span class="ps">${hv ? `Split season, ${G.HALF_NAMES[(hv.half || 1) - 1].toLowerCase()}. Ties break on ${pts() ? "points for" : "categories won"}.` : !L().settings.playoffTeams ? `No playoffs: first place wins the title. Ties break on ${pts() ? "points for" : "categories won"}.` : over() ? "Final regular-season standings. The playoffs decided the title." : `${dv ? `${L().settings.playoffTeams >= L().settings.divisions ? "Division winners get the top seeds, then the best records fill" : "The best records make"} the ${L().settings.playoffTeams} playoff spots` : `Top ${L().settings.playoffTeams} make the playoffs (the dashed line)`}${byes() ? `, and the top ${byes()} get a bye` : ""}.${L().settings.median ? " Records count a game against the league median each week." : ""} Ties break on ${pts() ? "points for" : "categories won"}.`}</span></div>
        ${splitNote}${halvesNote}
        ${tables}
        ${po ? `<p class="ps" style="margin:0">Playoffs: the chance of making the top ${L().settings.playoffTeams}, from the rest of the regular season played out ${po.sims.toLocaleString("en-US")} times on each team's scoring so far and its current roster. ${L().divs ? "" : "Clinched and Out are certain. "}Updates as weeks finish and rosters change.</p>` : ""}
        ${po && pictureOn() ? `<a class="pp-link" href="#league/picture"><b>Playoff picture</b><span>What a win or a loss does this week, byes, and who to root for</span></a>` : ""}
        ${br.length ? bracketCard(br) : ""}
        <div class="cols2">
          <div class="card"><div class="mod-h"><h2>Power rankings</h2><span class="ps">Record, scoring and roster strength</span></div><ol class="feed">${pw.map((r) => `<li style="grid-template-columns:24px auto minmax(0,1fr) auto;align-items:center;padding:8px 16px"><b class="ps num">${r.rank}</b>${teamAv(T(r.team), "sm")}<a class="ell" href="${teamHref(r.team)}" style="color:inherit;text-decoration:none"><b>${esc(T(r.team).name)}</b> <span class="ps">${recOf(r.team)}</span></a>${moveTag(r.move)}</li>`).join("")}</ol></div>
          ${bracketCard(br, true)}
          ${br.length ? "" : `<div class="card"><div class="mod-h"><h2>Playoffs</h2><span class="ps">Weeks ${L().settings.weeks + 1} to ${G.totalWeeks(L())}</span></div><div class="bd pobd">${bracketPreview()}</div></div>`}
        </div></div>`;
    }
    function scoreboardPage(arg) {
      if (gl()) return resultsPage();
      if (roto()) return rotoWeekPage(arg);
      if (tot()) return totalWeekPage(arg);
      const w = Math.min(curWeek(), +arg || ui.sbWeek || curWeek());
      const weeks = Array.from({ length: Math.min(curWeek(), G.totalWeeks(L())) }, (_, i) => i + 1);
      // a day of the week (category baseball with day box scores)
      const games = G.matchups(L(), ctx, w, frac(w)), wd = !pts() && sport.groups && games[0] ? weekDays(w, games[0]) : null;
      const dsel = wd && ui.mdayW === w && ui.mday != null && wd.days[ui.mday] && wd.days[ui.mday].teams ? ui.mday : null;
      return `<div class="wrap page"><div class="head"><h1 class="disp">Scoreboard</h1></div>
        <div class="chips" role="group" aria-label="Week">${weeks.map((x) => `<button type="button" data-sbweek="${x}" aria-pressed="${x === w}">${weekChip(x)}</button>`).join("")}</div>
        ${wd ? dayStrip(w, wd, dsel) : ""}${dsel != null ? dayBoard(w, games, wd, dsel) : `<div class="cols2 hide-m">${((ms) => { const fi = featuredGame(w, ms); return ms.map((m) => Object.assign({}, m, { feat: m.i === fi })); })(games).sort((a, b) => (isMe(b.a) || isMe(b.b) ? 2 : 0) + (b.feat ? 1 : 0) - (isMe(a.a) || isMe(a.b) ? 2 : 0) - (a.feat ? 1 : 0)).map((m) => `<a class="card${m.feat ? " sb-feat" : ""}" href="${matchHref(w, m.i)}" style="text-decoration:none;color:inherit${isMe(m.a) || isMe(m.b) ? ";border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)" : ""}">${m.feat ? `<div class="feat-tag">${w > L().settings.weeks ? esc(kindName("title", w)) : "Matchup of the week"}</div>` : w > L().settings.weeks && m.kind ? `<div class="feat-tag plain">${esc(kindName(m.kind, w))}</div>` : ""}${U.versus(Object.assign(versusVM(w, m), { cats: null }))}</a>`).join("")}</div>
        <div class="show-m sbm">${U.scoreboard(gamesVM(w), fmtS, { list: true })}</div>`}</div>`;
    }
    const TXK = { add: "add", drop: "drop", "add/drop": "add", waiver: "waiver", trade: "trade", veto: "trade", lease: "drop" };
    // a week's dates: "Mar 30 to Apr 5"
    const wkDates = (w) => { const a = new Date(G.weekStart(L(), w) + 12 * 36e5), b = new Date(G.weekStart(L(), w + 1) - 12 * 36e5), f = (d) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" }); return `${f(a)} to ${f(b)}`; };
    // a move's date the way a transaction log reads: "Sep 21, 7:42 PM"
    const txDate = (at) => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    // The transaction log as a table: when, who, what kind, who came and who went. One row per move.
    function txTable(items) {
      const cell = (ids, extra) => (ids || []).map((id) => `<div class="txp" data-player="${esc(id)}">${pname(sport, playerVM(id), extra || "", { size: "sm" })}</div>`).join("");
      const kind = (x) => ({ trade: `<span class="tag info">Trade</span>`, waiver: `<span class="tag gold">Waiver</span>`, add: `<span class="tag win">Add</span>`, "add/drop": `<span class="tag win">Add</span>`, drop: `<span class="tag">Drop</span>`, lease: `<span class="tag gold">Deal up</span>`, ir: `<span class="tag">IR</span>`, commish: `<span class="tag">Commish</span>`, veto: `<span class="tag loss">Veto</span>`, outbid: `<span class="tag">Outbid</span>` }[x.type] || `<span class="tag">${esc(x.type)}</span>`);
      const rows = items.map((x) => {
        const who = x.team >= 0 ? `<span class="row" style="gap:7px">${teamAv(T(x.team), "sm")}<b class="ell">${esc(T(x.team).name)}</b></span>` : `<span class="ps">League</span>`;
        // a trade's draft picks and waiver budget, under the players: picks is [to this team, to the other], faab is [$ sent, $ received]
        const more = (ks, amt) => (ks || []).map((k) => `<div class="txp txx">${esc(G.pickLabel(L(), k))}</div>`).join("") + (amt ? `<div class="txp txx">$${amt} of waiver budget</div>` : "");
        const added = x.type === "trade" ? cell(x.adds, `from ${esc(T(x.other).abbr)}`) + more(x.picks && x.picks[0], x.faab && x.faab[1]) : cell(x.adds, x.type === "waiver" && x.faab != null ? `$${x.faab}` : "");
        const gone = x.type === "trade" ? cell(x.drops, `to ${esc(T(x.other).abbr)}`) + more(x.picks && x.picks[1], x.faab && x.faab[0]) : cell(x.drops);
        const note = !added && !gone && x.text ? `<span class="ps">${esc(x.text)}</span>` : "";
        const bids = x.type === "waiver" && x.all && L().settings.showBids !== "won" ? `<small class="ps txbids">Bids: ${x.all.map(([t, b2]) => `${esc(T(t).abbr || T(t).name)} $${b2}`).join(", ")}</small>` : "";
        return `<tr><td class="txw"><b>${esc(txDate(x.at))}</b><small class="ps">Week ${x.week}</small></td><td class="txt">${who}</td><td class="c txk">${kind(x)}</td><td class="txa">${added || note}${bids}</td><td class="txd">${gone}</td></tr>`;
      }).join("");
      return items.length ? `<div class="table-wrap"><table class="t txtab"><thead><tr><th>When</th><th>Team</th><th class="c">Move</th><th>Added</th><th>Dropped</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<div class="card"><p class="empty" style="margin:0">No moves like that yet.</p></div>`;
    }
    function txVM(x) {
      const lines = [];
      if (x.type === "trade") { for (const id of x.adds) lines.push(U.txLine(sport, "trade", playerVM(id), `to ${esc(T(x.team).abbr)}`)); for (const id of x.drops) lines.push(U.txLine(sport, "trade", playerVM(id), `to ${esc(T(x.other).abbr)}`)); }
      // the picks and waiver budget that moved with it: picks is [to this team, to the other], faab is [$ to the other, $ to this team]
      if (x.type === "trade" && x.picks) [[x.picks[0], x.team], [x.picks[1], x.other]].forEach(([ks, to]) => { for (const k of ks || []) lines.push(`<span class="ps">${esc(G.pickLabel(L(), k))} to ${esc(T(to).abbr)}</span>`); });
      if (x.type === "trade" && x.faab) [[x.faab[0], x.other], [x.faab[1], x.team]].forEach(([amt, to]) => { if (amt) lines.push(`<span class="ps">$${amt} of waiver budget to ${esc(T(to).abbr)}</span>`); });
      else { for (const id of x.adds || []) lines.push(U.txLine(sport, x.type === "waiver" ? "waiver" : "add", playerVM(id), x.type === "waiver" && x.faab != null ? `$${x.faab}${x.bid != null && x.bid !== x.faab ? ` (bid $${x.bid})` : ""}${x.bids > 1 ? `, beat ${x.bids - 1} bid${x.bids > 2 ? "s" : ""}` : ""}` : "")); for (const id of x.drops || []) lines.push(U.txLine(sport, "drop", playerVM(id))); }
      // the losing bids, once waivers have run (unless the league keeps them private)
      if (x.type === "waiver" && x.all && L().settings.showBids !== "won") lines.push(`<span class="ps bids">Bids: ${x.all.map(([t, b2]) => `${esc(T(t).abbr || T(t).name)} $${b2}`).join(", ")}</span>`);
      if (x.type === "veto") lines.push(`<span class="ps">The league vetoed a trade</span>`);
      if (x.type === "draft" || x.text) lines.push(`<span class="ps">${esc(x.text || "")}</span>`);
      if (x.type === "chop") { lines.length = 0; lines.push(`<span class="ps">${esc(x.text)}</span>`); }
      if (x.type === "bite") { lines.length = 0; for (const id of x.adds) lines.push(U.txLine(sport, "trade", playerVM(id), `from ${esc(T(x.other).abbr)}`)); for (const id of x.drops) lines.push(U.txLine(sport, "trade", playerVM(id), `to ${esc(T(x.other).abbr)}`)); }
      const badge = x.type === "lease" ? `<span class="tag gold">Deal up</span>` : x.type === "deal" ? `<span class="tag gold">Deal</span>` : x.type === "split" ? `<span class="tag info">The split</span>` : x.type === "half" ? `<span class="tag gold">Half</span>` : x.type === "bite" ? `<span class="tag loss">Bite</span>` : x.type === "chop" ? `<span class="tag loss">Chopped</span>` : x.type === "champion" ? `<span class="tag win">Champion</span>` : x.type === "trade" ? `<span class="tag info">Trade</span>` : x.type === "waiver" ? `<span class="tag gold">Waiver</span>` : x.type === "veto" ? `<span class="tag loss">Veto</span>` : "";
      return { team: T(Math.max(0, x.team)), with: x.type === "trade" ? T(x.other) : null, when: now() - x.at < 2 * 864e5 && x.at <= now() ? U.ago(x.at, now()) : txDate(x.at), lines, badge };
    }
    /* ---------- league pick'em ----------
       Each week every manager picks the winner of each matchup here (opts.picks: list() of { week, team, picks, at,
       me }, save(week, picks); tools/fantasykit_picks.sql). Picks are keyed by the pair, low team id first, so a
       schedule shown in another order still lines up. They lock at the week's first kickoff in a league on real games
       (the saved kick times), at the week's start in a simulated one. Other teams' picks show once a week locks. */
    function pickOn() { return !!opts.picks && !gl() && !roto() && !tot() && !allplay1() && !pre(); }
    const pairKey = (a, b) => `${Math.min(a, b)}-${Math.max(a, b)}`;
    function pickLock(w) {
      if (w < L().week) return 0;
      if (L().kick && L().kick.week === w) { const ks = Object.values(L().kick.teams || {}).filter(Number.isFinite); if (ks.length) return Math.min(...ks); }
      if (w === L().week && !L().settings.real) return G.weekStart(L(), w);
      return null;
    }
    const pickLocked = (w) => { const k = pickLock(w); return k != null && now() >= k; };
    // the week to pick: this one until it locks, then the next (regular season only)
    const pickWeek = () => { const w = L().week; return !pickLocked(w) ? w : w + 1 <= L().settings.weeks ? w + 1 : null; };
    // who picked right in a finished week: { team: [right, picked] }
    function pickScore(w, rows) {
      const games = G.matchups(L(), ctx, w, 1).filter((m) => m.final && (m.w === "a" || m.w === "b")), out = {};
      for (const r of rows.filter((x) => x.week === w && x.picks)) {
        let right = 0, n = 0;
        for (const m of games) { const k = r.picks[pairKey(m.a, m.b)]; if (k == null) continue; n++; if (k === (m.w === "a" ? m.a : m.b)) right++; }
        if (n) out[r.team] = [right, n];
      }
      return out;
    }
    function picksPage() {
      const rows = opts.picks.list(), mid = me(), pw = pickWeek(), cw = L().week;
      const head = `<div class="head"><h1 class="disp">Pick'em</h1><span class="ps">Pick the winner of every matchup each week. Picks lock when the week's first game starts.</span></div>`;
      if (rows === undefined) return `<div class="wrap page">${head}<div class="card"><div class="bd"><p class="ps" style="margin:0">Loading picks…</p></div></div></div>`;
      // this week's card, or next week's once this one locks; a locked current week shows everyone's picks
      const card = (w, live) => {
        const games = G.matchups(L(), ctx, w, live ? frac(w) : 0), mineRow = rows.find((r) => r.week === w && r.team === mid);
        const draft = ui.pick && ui.pick.w === w ? ui.pick.p : (mineRow && mineRow.picks) || {};
        const locked = pickLocked(w), lk = pickLock(w), others = rows.filter((r) => r.week === w);
        const lockTxt = locked ? "Locked" : lk ? `Locks ${new Date(lk).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" }).replace(":00", "")}` : "Locks at the first kickoff";
        const can = !locked && mid != null;
        const side = (m, t, other) => {
          const k = pairKey(m.a, m.b), on = draft[k] === t, wp = m.winProb != null ? Math.round((t === m.a ? m.winProb : 1 - m.winProb) * 100) : null;
          const by = locked ? others.filter((r) => r.picks && r.picks[k] === t) : [];
          const won = m.final && ((m.w === "a" && t === m.a) || (m.w === "b" && t === m.b));
          return `<button type="button" class="pk-s${on ? " on" : ""}${won ? " won" : ""}" data-pick="${w}|${k}|${t}"${can ? "" : " disabled"} aria-pressed="${on}">
            ${teamAv(T(t), "sm")}<span class="pk-n"><b class="ell">${esc(T(t).name)}</b><small class="ps">${esc(recOf(t))}${wp != null && !m.final ? `, ${wp}% to win` : ""}</small></span>
            ${locked ? `<span class="pk-c" title="${esc(by.map((r) => T(r.team).name).join(", "))}">${by.length}</span>` : on ? `<span class="pk-ck" aria-hidden="true">&#10003;</span>` : ""}</button>`;
        };
        const list = games.map((m) => `<li>${side(m, m.a)}<span class="pk-vs">${m.final ? `${fmtS(m.sa)}-${fmtS(m.sb)}` : live && (m.sa || m.sb) ? `${fmtS(m.sa)}-${fmtS(m.sb)}` : "vs"}</span>${side(m, m.b)}</li>`).join("");
        const done = Object.keys(draft).length, picked = others.length;
        const foot = locked ? `${picked} of ${L().teams.length} teams picked. The numbers show how many picked each side.`
          : mid == null ? "Managers in the league can pick." : `${done} of ${games.length} picked${mineRow ? ", saved" : ""}. ${picked} of ${L().teams.length} teams have picked so far.`;
        return `<div class="card"><div class="mod-h"><h2>${esc(weekLabel(w))}</h2><span class="grow"></span><span class="ps">${lockTxt}</span></div><ul class="pk-l">${list}</ul><div class="bd ps" style="padding-top:0">${foot}</div></div>`;
      };
      const cards = [];
      if (pw != null) cards.push(card(pw, false));
      if (pw !== cw && cw <= L().settings.weeks) cards.unshift(card(cw, true));
      // the season so far: right picks over finished weeks, and each week's best
      const done = Array.from({ length: Math.min(cw - 1, L().settings.weeks) }, (_, i) => i + 1), tally = {}, best = [];
      for (const w of done) {
        const sc_ = pickScore(w, rows); let top = null;
        for (const [t, [r, n]] of Object.entries(sc_)) { const x = (tally[t] = tally[t] || { r: 0, n: 0, wk: 0 }); x.r += r; x.n += n; if (!top || r > top.r) top = { r, t: [+t] }; else if (r === top.r) top.t.push(+t); }
        if (top) { for (const t of top.t) tally[t].wk++; best.push({ w, top }); }
      }
      const board = Object.entries(tally).map(([t, x]) => ({ t: +t, ...x })).sort((a, b) => b.r - a.r || a.n - b.n || b.wk - a.wk);
      const lb = board.length ? `<div class="card"><div class="mod-h"><h2>Leaderboard</h2><span class="grow"></span><span class="ps">${done.length} week${done.length === 1 ? "" : "s"} scored</span></div><div class="table-wrap"><table class="t"><thead><tr><th>#</th><th>Team</th><th class="num">Right</th><th class="num">Pct</th><th class="num" title="Weeks with the most right picks">Best week</th></tr></thead><tbody>${board.map((x, i) => `<tr${isMe(x.t) ? ' class="me"' : ""}><td>${i === 0 || board[i - 1].r !== x.r ? i + 1 : ""}</td><td><span class="row" style="gap:7px">${teamAv(T(x.t), "sm")}<b class="ell">${esc(T(x.t).name)}</b></span></td><td class="num"><b>${x.r}</b>-${x.n - x.r}</td><td class="num">${x.n ? Math.round((x.r / x.n) * 100) : 0}%</td><td class="num">${x.wk || ""}</td></tr>`).join("")}</tbody></table></div>
        ${best.length ? `<div class="bd ps" style="padding-top:8px">${best.slice(-3).reverse().map((b) => `${esc(weekLabel(b.w))}: ${b.top.t.length > 2 ? `${b.top.t.length} teams tied` : b.top.t.map((t) => esc(T(t).name)).join(" and ")} with ${b.top.r} right`).join(". ")}.</div>` : ""}</div>`
        : `<div class="card"><div class="bd"><p class="ps" style="margin:0">The leaderboard starts once a week with picks is final.</p></div></div>`;
      return `<div class="wrap page">${head}<div class="stack" style="max-width:820px">${cards.join("")}${lb}</div></div>`;
    }
    /* ---------- side bets ----------
       One manager offers another a bet and the other takes it or turns it down (opts.bets; tools/fantasykit_bets.sql).
       The page settles each from the results: a week's scores (or their matchup, in a category league), the final
       standings, or the commissioner's call on a bet made in words. Money moves outside Draft Lab, like dues; the
       tally says who's up and who owes. */
    function betOn() { return !!opts.bets && !pre(); }
    const weekBets = () => !roto() && !tot() && !gl();
    function betWhat(b) { const A = T(b.by).name, B = T(b.to).name; return b.kind === "week" ? `${A} outscores ${B} in ${weekLabel(b.week).toLowerCase()}` : b.kind === "season" ? `${A} finishes ahead of ${B} this season` : b.terms || "a custom bet"; }
    // { done, winner (a team, or null on a tie), now: words for where it stands }
    function betState(b) {
      const A = b.by, B = b.to, nm = (t) => T(t).name;
      if (b.kind === "custom") return b.winner != null ? { done: true, winner: b.winner, now: `${nm(b.winner)} won, the commissioner says` } : { done: false, now: "The commissioner settles it" };
      if (b.kind === "season") {
        const order = G.standings(L()).map((r) => r.team), ia = order.indexOf(A), ib = order.indexOf(B);
        if (ia < 0 || ib < 0) return { done: false, now: "" };
        const lead = ia < ib ? A : B;
        return over() ? { done: true, winner: lead, now: `${nm(lead)} finished ahead, ${ord(Math.min(ia, ib) + 1)} to ${ord(Math.max(ia, ib) + 1)}` } : { done: false, now: `${nm(lead)} is ahead for now, ${ord(Math.min(ia, ib) + 1)} to ${ord(Math.max(ia, ib) + 1)}` };
      }
      const w = b.week, fin = !!(L().results && L().results[w]);
      if (w > L().week) return { done: false, now: `${weekLabel(w)} hasn't started` };
      const ms = G.matchups(L(), ctx, w, fin ? 1 : frac(w)), score = (t) => { const m = ms.find((x) => x.a === t || x.b === t); return m ? (m.a === t ? m.sa : m.sb) : null; };
      const face = ms.find((m) => (m.a === A && m.b === B) || (m.a === B && m.b === A));
      let lead = null, line = "";
      if (!pts() && face) { lead = face.w === "a" ? face.a : face.w === "b" ? face.b : null; line = `${fmtS(face.a === A ? face.sa : face.sb)}-${fmtS(face.a === A ? face.sb : face.sa)}`; }
      else { const sa = score(A), sb = score(B); if (sa == null || sb == null) return { done: false, now: "" }; lead = sa > sb ? A : sb > sa ? B : null; line = `${fmtS(sa)} to ${fmtS(sb)}`; }
      if (fin) return { done: true, winner: lead, now: lead == null ? `A tie, ${line}: no one pays` : `${nm(lead)} won it, ${line}` };
      return { done: false, now: lead == null ? `Tied so far, ${line}` : `${nm(lead)} leads, ${line}` };
    }
    function betsPage() {
      const list = opts.bets.list(), mid = me();
      const head = `<div class="head"><h1 class="disp">Side bets</h1><span class="ps">Bet another manager on a week, the season, or anything you agree on. Money moves outside Draft Lab, like dues; this page keeps score.</span></div>`;
      if (list === undefined) return `<div class="wrap page">${head}<div class="card"><div class="bd"><p class="ps" style="margin:0">Loading bets…</p></div></div></div>`;
      const amtTxt = (b) => (b.amt ? money(b.amt) : "bragging rights");
      const line = (b) => `<b>${esc(T(b.by).name)}</b> bet <b>${esc(T(b.to).name)}</b> ${esc(amtTxt(b))}: ${esc(betWhat(b))}`;
      const mineIn = (b) => b.by === mid || b.to === mid;
      const offers = list.filter((b) => b.status === "offered");
      const toMe = offers.filter((b) => b.to === mid), byMe = offers.filter((b) => b.by === mid);
      const live = list.filter((b) => b.status === "on").map((b) => Object.assign({ st: betState(b) }, b));
      const open = live.filter((b) => !b.st.done), done = live.filter((b) => b.st.done);
      // the tally: what each team is up or down on settled bets, and who owes whom
      const net = {}, owes = [];
      for (const b of done) {
        if (b.st.winner == null || !b.amt) continue;
        const lose = b.st.winner === b.by ? b.to : b.by;
        net[b.st.winner] = (net[b.st.winner] || 0) + b.amt; net[lose] = (net[lose] || 0) - b.amt;
        owes.push(`${T(lose).name} owes ${T(b.st.winner).name} ${money(b.amt)}`);
      }
      // the form: against whom, on what, for how much
      const others = L().teams.filter((t) => t.id !== mid && t.owner);
      const weeks = weekBets() && !over() ? Array.from({ length: 4 }, (_, i) => L().week + i).filter((w) => w <= G.totalWeeks(L()) && !pickLocked(w)) : [];
      const form = mid == null ? "" : !others.length ? `<div class="card"><div class="bd"><p class="ps" style="margin:0">Side bets need another manager in the league.</p></div></div>`
        : `<div class="card"><div class="mod-h"><h2>Make a bet</h2></div><form class="bd stack bet-f" style="gap:10px" data-betform>
          <label class="field"><span class="lbl">Against</span><select name="to" class="txsel">${others.map((t) => `<option value="${t.id}">${esc(t.name)}${t.owner ? `, ${esc(t.owner)}` : ""}</option>`).join("")}</select></label>
          <label class="field"><span class="lbl">On</span><select name="on" class="txsel">${weeks.map((w) => `<option value="w${w}">I outscore them in ${esc(weekLabel(w).toLowerCase())}</option>`).join("")}${over() ? "" : `<option value="season">I finish ahead of them this season</option>`}<option value="custom">Something else (the commissioner settles it)</option></select></label>
          <label class="field bet-terms" hidden><span class="lbl">The bet</span><input type="text" name="terms" maxlength="160" placeholder="Gibbs outscores Bijan the rest of the way"></label>
          <label class="field"><span class="lbl">Amount</span><span class="row" style="gap:6px;align-items:center"><span>$</span><input type="number" name="amt" min="0" max="1000" step="1" value="10" inputmode="numeric" style="max-width:110px"><span class="ps">$0 is bragging rights</span></span></label>
          <div class="row" style="justify-content:flex-end"><button class="btn go">Offer the bet</button></div></form></div>`;
      const row = (b, acts, note) => `<li class="bet-r"><div><span>${line(b)}</span>${note ? `<small class="ps">${note}</small>` : ""}</div>${acts ? `<div class="bet-a">${acts}</div>` : ""}</li>`;
      const sect = (title, items) => (items.length ? `<div class="card"><div class="mod-h"><h2>${title}</h2></div><ul class="bet-l">${items.join("")}</ul></div>` : "");
      const commish = !!opts.commish;
      const cards = [
        sect("Waiting on you", toMe.map((b) => row(b, `<button class="btn sm go" data-bet="yes|${b.id}">Take it</button><button class="btn sm ghost" data-bet="no|${b.id}">No thanks</button>`))),
        sect("Your offers", byMe.map((b) => row(b, `<button class="btn sm ghost" data-bet="cancel|${b.id}">Take it back</button>`, "Waiting on their answer"))),
        sect("Other offers", offers.filter((b) => !mineIn(b)).map((b) => row(b, "", "Waiting on an answer"))),
        sect("Live", open.map((b) => row(b, commish && b.kind === "custom" ? `<button class="btn sm" data-bet="win|${b.id}|${b.by}">${esc(T(b.by).name)} won</button><button class="btn sm" data-bet="win|${b.id}|${b.to}">${esc(T(b.to).name)} won</button>` : "", esc(b.st.now)))),
        sect("Settled", done.map((b) => row(b, commish && b.kind === "custom" ? `<button class="btn sm ghost" data-bet="win|${b.id}|">Undo the call</button>` : "", `<span class="${b.st.winner === mid ? "up" : b.st.winner != null && mineIn(b) ? "dn" : ""}">${esc(b.st.now)}</span>`))),
      ].join("");
      const tally = Object.keys(net).length ? `<div class="card"><div class="mod-h"><h2>The tally</h2><span class="grow"></span><span class="ps">Settled bets</span></div><div class="table-wrap"><table class="t"><tbody>${Object.entries(net).sort((a, b) => b[1] - a[1]).map(([t, v]) => `<tr${isMe(+t) ? ' class="me"' : ""}><td><span class="row" style="gap:7px">${teamAv(T(+t), "sm")}<b class="ell">${esc(T(+t).name)}</b></span></td><td class="num"><b class="${v > 0 ? "up" : v < 0 ? "dn" : ""}">${v > 0 ? "+" : v < 0 ? "-" : ""}${money(Math.abs(v))}</b></td></tr>`).join("")}</tbody></table></div><div class="bd ps" style="padding-top:8px">${esc(owes.join(". "))}.</div></div>` : "";
      const empty = !cards && !tally ? `<div class="card"><div class="bd"><p class="ps" style="margin:0">No bets yet this season.</p></div></div>` : "";
      return `<div class="wrap page">${head}<div class="stack" style="max-width:820px">${form}${cards}${tally}${empty}</div></div>`;
    }
    /* ---------- league chat (shared leagues pass opts.chat: posts(), send(body), unread(), seen()) ---------- */
    // Posts and the league's biggest moves, oldest first, so a trade shows up where people talked about it.
    function chatItems() {
      const posts = opts.chat.posts().map((p) => ({ at: p.at, p }));
      const moves = L().tx.filter((x) => x.type === "trade" || x.type === "chop" || x.type === "champion").map((x) => ({ at: x.at, x }));
      return posts.concat(moves).sort((a, b) => a.at - b.at);
    }
    const chatBody = (t) => esc(t).replace(/\n/g, "<br>");
    // reactions under a post (opts.chat.reacts(): [{ post, e, team, me }]): one chip per emoji with its count and who,
    // yours highlighted; the + opens the six to pick from. Tapping toggles yours.
    const RX = [["👍", "Thumbs up"], ["😂", "Laughing"], ["🔥", "Fire"], ["😮", "Wow"], ["💀", "Dead"], ["🗑️", "Trash"]];
    function reactRow(pid, open) {
      if (!opts.chat || !opts.chat.reacts) return "";
      const mine = me() != null, list = opts.chat.reacts().filter((r) => r.post === pid), groups = [];
      for (const [e, label] of RX) { const xs = list.filter((r) => r.e === e); if (xs.length) groups.push({ e, label, n: xs.length, me: xs.some((r) => r.me), who: [...new Set(xs.map((r) => (T(r.team) || {}).name).filter(Boolean))] }); }
      if (!groups.length && !mine) return "";
      const chips = groups.map((g) => `<button type="button" class="rx-b${g.me ? " on" : ""}" data-rx="${pid}|${g.e}" aria-pressed="${g.me}" title="${esc(g.who.join(", "))}"${mine ? "" : " disabled"} aria-label="${esc(`${g.label}, ${g.n}: ${g.who.join(", ")}`)}">${g.e}<span>${g.n}</span></button>`).join("");
      const pick = mine && open ? `<span class="rx-pick" role="group" aria-label="Pick a reaction">${RX.map(([e, label]) => `<button type="button" data-rx="${pid}|${e}" aria-label="${label}">${e}</button>`).join("")}</span>` : "";
      return `<div class="rx" data-post="${pid}">${chips}${mine ? `<button type="button" class="rx-add" data-rxopen="${pid}" aria-expanded="${!!open}" aria-label="Add a reaction" title="React">${open ? "&times;" : `<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><circle cx="9" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="6.6" cy="8.4" r="1" fill="currentColor"/><circle cx="11.4" cy="8.4" r="1" fill="currentColor"/><path d="M5.8 11.6c1.6 2 4.8 2 6.4 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M16.5 2.5v4M14.5 4.5h4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`}</button>` : ""}${pick}</div>`;
    }
    /* A poll in the chat (p.poll: { q, opts, closes }; opts.chat.votes(): [{ post, team, opt, me }]). Each choice is a
       button with its share of the votes as a bar and who picked it; tapping your choice again takes your vote back.
       After it closes the bars stay and the winner is marked. One vote a team. */
    function pollBox(p) {
      const pl = p.poll, vs = (opts.chat.votes ? opts.chat.votes() : []).filter((v) => v.post === p.id), mid = me();
      const open = now() < pl.closes, mine = vs.find((v) => v.team === mid), n = vs.length, teams = L().teams.length;
      const counts = pl.opts.map((_, i) => vs.filter((v) => v.opt === i).length), top = Math.max(0, ...counts);
      const can = open && mid != null && !!opts.chat.vote;
      const left = pl.closes - now();
      const when = !open ? "Closed" : left < 36e5 ? `Closes in ${Math.max(1, Math.round(left / 6e4))} min` : left < 48 * 36e5 ? `Closes in ${Math.round(left / 36e5)} hours` : `Closes ${new Date(pl.closes).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}`;
      const rows = pl.opts.map((o, i) => {
        const c = counts[i], pct = n ? Math.round((c / n) * 100) : 0, who = vs.filter((v) => v.opt === i).map((v) => (T(v.team) || {}).name).filter(Boolean);
        const win = !open && c && c === top, me_ = mine && mine.opt === i;
        return `<li><button type="button" class="pl-o${me_ ? " me" : ""}${win ? " win" : ""}" data-vote="${p.id}|${i}"${can ? "" : " disabled"} aria-pressed="${!!me_}" title="${esc(who.join(", "))}">
          <span class="pl-bar" style="width:${pct}%"></span><span class="pl-t">${esc(o)}${me_ ? ` <small>Your vote</small>` : ""}${win ? ` <small>${counts.filter((x) => x === top).length > 1 ? "Tied" : "Won"}</small>` : ""}</span><span class="pl-n">${c ? `${pct}%` : ""}</span></button></li>`;
      }).join("");
      return `<div class="pl" role="group" aria-label="${esc("Poll: " + pl.q)}"><b class="pl-q">${esc(pl.q)}</b><ul class="pl-l">${rows}</ul>
        <div class="ps pl-f">${n} of ${teams} team${teams === 1 ? "" : "s"} voted. ${when}${can ? (mine ? ". Tap your choice again to take it back" : "") : !open ? "" : mid == null ? ". Managers in the league can vote" : ""}.</div></div>`;
    }
    function pollDialog() {
      const D = U.dialog(`<h3 class="disp" style="margin:0 0 4px">Start a poll</h3><p class="ps" style="margin:0 0 12px">The whole league can vote, one vote a team. It goes in the chat.</p>
        <form class="stack" style="gap:10px"><label class="field"><span class="lbl">Question</span><input type="text" name="q" maxlength="200" required placeholder="Add a second flex spot next season?"></label>
        <div class="stack pl-opts" style="gap:6px"><span class="lbl" style="font-size:13px;font-weight:650;color:var(--muted)">Choices</span>${[0, 1].map((i) => `<input type="text" name="o" maxlength="80" aria-label="Choice ${i + 1}" placeholder="${i ? "No" : "Yes"}">`).join("")}</div>
        <button type="button" class="btn sm ghost" data-poadd style="justify-self:start">Add a choice</button>
        <label class="field"><span class="lbl">Open for</span><select name="h" class="txsel" style="justify-self:start;width:auto;min-width:170px"><option value="24">1 day</option><option value="72" selected>3 days</option><option value="168">1 week</option><option value="336">2 weeks</option></select></label>
        <div class="row" style="justify-content:flex-end;gap:8px"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn go">Post poll</button></div></form>`, (fd, f) => {
        const q = String(fd.get("q") || "").trim(), os = fd.getAll("o").map((x) => String(x).trim()).filter(Boolean);
        if (os.length < 2) { U.toast("Give it at least two choices", true); return false; }
        const btn = f.querySelector(".btn.go"); btn.disabled = true;
        opts.chat.poll(q, os, +fd.get("h") || 72).then((r) => {
          if (r && r.error) { btn.disabled = false; U.toast(r.error, true); return; }
          D.close(); render();
        }, (e) => { btn.disabled = false; U.toast(e.message, true); });
        return false;
      });
      D.querySelector("[data-poadd]").addEventListener("click", (e) => {
        const box = D.querySelector(".pl-opts"), n = box.querySelectorAll("input").length;
        if (n < 6) { box.insertAdjacentHTML("beforeend", `<input type="text" name="o" maxlength="80" aria-label="Choice ${n + 1}">`); box.lastElementChild.focus(); }
        if (n + 1 >= 6) e.currentTarget.remove();
      });
      setTimeout(() => { const q = D.querySelector("[name=q]"); if (q) q.focus(); }, 50);
    }
    const redrawReacts = (pid, open) => { for (const el of opts.el.querySelectorAll(`.rx[data-post="${pid}"]`)) el.outerHTML = reactRow(pid, open); };
    function chatLi(it, prev) {
      if (it.x) {
        const x = it.x, t = T(x.team);
        const text = x.type === "trade" ? `<b>${esc(t.name)}</b> and <b>${esc(T(x.other).name)}</b> made a trade` : x.type === "chop" ? `<b>${esc(t.name)}</b> was chopped` : `<b>${esc(t.name)}</b> won the title`;
        return `<li class="sys"><span class="txi ${x.type === "chop" ? "drop" : "trade"}" aria-hidden="true">${x.type === "chop" ? "&times;" : x.type === "trade" ? "&#8644;" : "&#9733;"}</span><span>${text}</span><time>${esc(U.ago(x.at, now()))}</time></li>`;
      }
      const p = it.p, t = T(p.team) || { name: p.author, abbr: "", color: 0 };
      // a run of posts from the same team within ten minutes reads as one message
      const cont = prev && prev.p && prev.p.team === p.team && it.at - prev.at < 6e5;
      return `<li class="${isMe(p.team) ? "mine " : ""}${cont ? "cont" : ""}">${cont ? `<span></span>` : faces()[p.team] && faces()[p.team].photo ? U.faceAv(faces()[p.team], p.author, "sm") : teamAv(t, "sm")}<div class="what">${cont ? "" : `<div class="who"><b>${esc(t.name)}</b><span class="ps">${esc(p.author)}</span><time>${esc(U.ago(p.at, now()))}</time></div>`}${p.poll ? pollBox(p) : `<p>${chatBody(p.body)}</p>`}${reactRow(p.id, ui.rxOpen === p.id)}</div></li>`;
    }
    function chatList(items) {
      return items.length ? `<ul class="chat">${items.map((it, i) => chatLi(it, items[i - 1])).join("")}</ul>` : `<div class="bd"><p class="ps" style="margin:0">No posts yet. Say hello, or talk some trash about this week's matchup.</p></div>`;
    }
    const chatForm = (big) => (me() != null ? `<form class="chat-f" id="fk-chatf"><label class="sr" for="fk-chat">Message the league</label><textarea id="fk-chat" rows="${big ? 2 : 1}" maxlength="500" placeholder="Message the league">${esc(ui.chatDraft || "")}</textarea>${big && opts.chat.poll ? `<button type="button" class="btn ghost" data-pollnew title="Start a poll">Poll</button>` : ""}<button class="btn go">Send</button></form>`
      : `<div class="bd ps">Only managers in this league can post.</div>`);
    function chatPage() {
      opts.chat.seen();
      return `<div class="wrap page"><div class="head"><h1 class="disp">Chat</h1><span class="ps">Everyone in the league sees this. Trades and big moves show up here too.</span></div>
        <div class="card chat-card" style="max-width:760px">${chatList(chatItems().slice(-200))}${chatForm(true)}</div></div>`;
    }
    function chatCard() {
      if (!opts.chat) return "";
      const items = chatItems().slice(-4), n = opts.chat.unread();
      return `<div class="card chat-card"><div class="mod-h"><h2>League chat</h2>${n ? `<span class="badge">${n}</span>` : ""}<a href="#league/chat">Open chat</a></div>${chatList(items)}${chatForm(false)}</div>`;
    }
    // the season in moves, above the log: how busy the wire was, who worked it most, who traded most, the priciest claim
    function txSummary() {
      const tx = L().tx.filter((x) => x.type !== "draft" && x.team >= 0);
      if (tx.length < 8) return "";
      const by = (f) => { const c = {}; for (const x of tx.filter(f)) c[x.team] = (c[x.team] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1])[0]; };
      const adds = tx.filter((x) => (x.adds || []).length && x.type !== "trade").length, trades = L().trades.filter((t) => t.status === "accepted").length;
      const busy = by((x) => x.type !== "trade"), dealer = by((x) => x.type === "trade");
      const big = L().settings.waivers === "faab" ? tx.filter((x) => x.type === "waiver" && x.faab != null).sort((a, b) => b.faab - a.faab)[0] : null;
      const cell = (k, v, sub) => `<div><small>${k}</small><b>${v}</b>${sub ? `<span class="ps ell">${sub}</span>` : ""}</div>`;
      return `<div class="tx-sum">${cell("Pickups", adds)}${cell("Trades", trades)}${busy ? cell("Busiest wire", `${busy[1]} moves`, esc(T(+busy[0]).name)) : ""}${dealer ? cell("Most trades", `${Math.round(dealer[1] / 1)}`, esc(T(+dealer[0]).name)) : ""}${big && big.faab ? cell("Top claim", `$${big.faab}`, `${esc((ctx.byId[(big.adds || [])[0]] || {}).n || "")}, ${esc(T(big.team).abbr)}`) : ""}</div>`;
    }
    function txPage() {
      const f = ui.txf;
      const tf = ui.txt != null && ui.txt !== "" ? +ui.txt : null;
      const items = L().tx.slice().reverse().filter((x) => x.type !== "draft" && (tf == null || x.team === tf || x.other === tf) && (!f || (f === "add" ? /add/.test(x.type) : f === "drop" ? (x.drops || []).length && x.type !== "trade" : x.type === f)));
      const lim = ui.txlim || 200;
      return `<div class="wrap page"><div class="head"><h1 class="disp">Transactions</h1><span class="ps">${((n) => (n ? `${n} move${n === 1 ? "" : "s"} this season` : "No moves yet this season"))(L().tx.filter((x) => x.type !== "draft").length)}</span></div>
        ${txSummary()}
        <div class="row txbar"><div class="chips" role="group" aria-label="Type">${[["", "All"], ["add", "Adds"], ["drop", "Drops"], ["waiver", "Waivers"], ["trade", "Trades"]].map(([k, n]) => `<button type="button" data-txf="${k}" aria-pressed="${k === f}">${n}</button>`).join("")}</div>
        <label class="sr" for="fk-txt">Team</label><select id="fk-txt" class="txsel"><option value="">Every team</option>${L().teams.map((t) => `<option value="${t.id}"${tf === t.id ? " selected" : ""}>${esc(t.name)}</option>`).join("")}</select></div>
        ${txTable(items.slice(0, lim))}${items.length > lim ? `<div class="row" style="justify-content:center;margin-top:12px"><button type="button" class="btn" data-txmore>Show more (${items.length - lim} left)</button></div>` : ""}</div>`;
    }
    /* Team stats: every team's season in each category and where it ranks (1 the best). A season brought in from
       another site uses that site's totals (L.imported.seasonStats); otherwise the weeks add up here: counting
       categories summed, rates averaged across the weeks played. */
    function teamStatsPage() {
      const cats = sc().cats, n = L().teams.length, given = L().imported && L().imported.seasonStats;
      const tot = L().teams.map((t) => {
        if (given && given[t.id]) return given[t.id];
        const o = {}, cnt = {};
        for (let w = 1; w <= Math.min(L().week - 1, L().settings.weeks); w++) for (const g of L().results[w] || []) {
          const side = g.a === t.id ? 0 : g.b === t.id ? 1 : -1;
          if (side < 0 || !g.cats) continue;
          for (const c of cats) { const v = (g.cats[c.k] || [])[side]; if (v == null) continue; o[c.k] = (o[c.k] || 0) + v; cnt[c.k] = (cnt[c.k] || 0) + 1; }
        }
        for (const c of cats) if (c.rate && cnt[c.k]) o[c.k] = o[c.k] / cnt[c.k];
        return o;
      });
      const rank = (c, t) => { const v = tot[t][c.k]; if (v == null) return null; return 1 + tot.filter((x) => x[c.k] != null && (c.low ? x[c.k] < v : x[c.k] > v)).length; };
      const sk = ui.tsSort && cats.find((c) => c.k === ui.tsSort);
      const st = standings(), order = sk ? L().teams.map((t) => t.id).sort((a, b) => (rank(sk, a) || 99) - (rank(sk, b) || 99)) : st.map((r) => r.team);
      const fmt = (c, v) => (v == null ? "-" : c.fmt ? c.fmt(v) : String(Math.round(v)));
      const heat = (r) => (r == null ? "" : r <= 3 ? " top" : r > n - 3 ? " bot" : "");
      return `<div class="wrap page"><div class="head"><h1 class="disp">Team stats</h1><span class="ps">${esc(L().season || "")} season totals${given ? ` from ${esc(L().imported.from || "")}` : ""}. The small number is the rank; tap a category to sort by it.</span></div>
        <div class="card"><div class="table-wrap"><table class="t ts"><thead><tr><th class="sortable${sk ? "" : " on"}" data-tssort="">Team</th>${cats.map((c, i) => `<th class="r sortable${sk === c ? " on" : ""}${i > 0 && (c.line || "") !== (cats[i - 1].line || "") ? " gs" : ""}" data-tssort="${esc(c.k)}">${esc(c.label)}</th>`).join("")}</tr></thead><tbody>
          ${order.map((t) => `<tr${isMe(t) ? ' class="me"' : ""}><td class="nm"><a class="row" style="gap:8px;color:inherit;text-decoration:none" href="${teamHref(t)}">${teamAv(T(t), "sm")}<span class="ell">${esc(T(t).name)}</span></a></td>${cats.map((c, i) => { const r = rank(c, t); return `<td class="r num${heat(r)}${i > 0 && (c.line || "") !== (cats[i - 1].line || "") ? " gs" : ""}">${fmt(c, tot[t][c.k])}<small>${r || ""}</small></td>`; }).join("")}</tr>`).join("")}
        </tbody></table></div></div></div>`;
    }
    // Every team's roster on one page, Yahoo's "Rosters": starters by slot, then the bench and IR, a card a team
    function rostersPage() {
      const w = curWeek();
      const card = (t) => {
        const lu = G.lineupFor(L(), ctx, t.id, w), ir = L().ir[t.id] || [], bench = L().rosters[t.id].filter((x) => !lu.includes(x) && !ir.includes(x));
        const li = (sl, id) => { const p = id && ctx.byId[id]; return `<li><span class="slot">${esc(sl)}</span>${p ? `<span data-player="${esc(p.id)}" class="ell" style="cursor:pointer">${esc(p.n)} <small class="ps">${esc(S.positions(p).join(", "))} ${esc(p.t || "")}</small></span>` : `<span class="ps">Empty</span>`}</li>`; };
        return `<div class="card rs-c${isMe(t.id) ? " me" : ""}"><div class="mod-h">${teamAv(t, "sm")}<h2 class="ell"><a href="${teamHref(t.id)}" style="color:inherit;text-decoration:none">${esc(t.name)}</a></h2><span class="ps">${esc(recOf(t.id))}</span></div><ul class="rs-l">${L().settings.lineup.map((sl, i) => li(sl, lu[i])).join("")}${bench.map((id) => li("BN", id)).join("")}${ir.map((id) => li("IR", id)).join("")}</ul></div>`;
      };
      return `<div class="wrap page"><div class="head"><h1 class="disp">Rosters</h1><span class="ps">Every team, starters first</span></div><div class="rs-grid">${L().teams.map(card).join("")}</div></div>`;
    }
    /* ---------- league history: past seasons (shared leagues pass opts.history()) plus this one ---------- */
    function seasonsAll() {
      const cur = G.summary(L()), past = ((opts.history && opts.history()) || []).filter((x) => x && x.year !== cur.year);
      cur.live = !over();
      return past.concat(cur).sort((a, b) => a.year - b.year);
    }
    const yearName = (x) => (x.season ? esc(x.season) : `Year ${esc(x.year)}`);
    function pastPage() {
      const all = seasonsAll(), done = all.filter((x) => !x.live), many = all.length > 1;
      const rec = (x) => `${x.w != null ? `${x.w}-${x.l}${x.t ? "-" + x.t : ""}` : "-"}`;
      const champRows = all.slice().reverse().map((x) => {
        const c = x.champion, row = c && (x.standings || []).find((r) => r.team === c.team), lead = x.live ? (x.standings || [])[0] : null;
        return `<tr><td class="nm"><b>${yearName(x)}</b>${x.live ? ` <span class="pill sm">Now</span>` : ""}</td>
          <td>${x.live ? (lead ? `<span class="ps">Leading:</span> ${esc(lead.name)}` : "") : c ? `<b>${esc(c.name)}</b>${c.owner ? `<small class="ps" style="display:block">${esc(c.owner)}</small>` : ""}` : `<span class="ps">No champion</span>`}</td>
          ${all.some((y) => !y.live && y.runnerUp) ? `<td class="hide-s">${!x.live && x.runnerUp ? esc(x.runnerUp.name) : ""}</td>` : ""}<td class="r num">${x.live ? (lead ? rec(lead) : "") : row ? rec(row) : ""}</td></tr>`;
      }).join("");
      // records across every season that kept them (seasons saved before records were kept are skipped)
      const best = {};
      for (const x of all) for (const [k, v] of Object.entries(x.records || {})) {
        const lower = k === "low" || k === "closest";
        if (!best[k] || (lower ? v.v < best[k].v : v.v > best[k].v)) best[k] = Object.assign({ year: x }, v);
      }
      const when = (r) => `${many ? `${yearName(r.year)}, ` : ""}week ${r.week || r.through}${r.po ? ", playoffs" : ""}`;
      const recRows = [
        best.high && ["Highest score", `<b>${fmtS(best.high.v)}</b> ${esc(best.high.name)}`, when(best.high)],
        best.low && ["Lowest score", `<b>${fmtS(best.low.v)}</b> ${esc(best.low.name)}`, when(best.low)],
        best.blowout && ["Biggest win", best.blowout.cats ? `<b>${best.blowout.score[0]}-${best.blowout.score[1]}</b> ${esc(best.blowout.winName)} over ${esc(best.blowout.loseName)}` : `<b>${fmtS(best.blowout.v)}</b> ${esc(best.blowout.winName)} over ${esc(best.blowout.loseName)}, ${fmtS(best.blowout.score[0])} to ${fmtS(best.blowout.score[1])}`, when(best.blowout)],
        best.closest && ["Closest win", `<b>${fmtS(best.closest.v)}</b> ${esc(best.closest.winName)} over ${esc(best.closest.loseName)}, ${fmtS(best.closest.score[0])} to ${fmtS(best.closest.score[1])}`, when(best.closest)],
        best.streak && ["Longest win streak", `<b>${best.streak.v} straight</b> ${esc(best.streak.name)}`, `${many ? `${yearName(best.streak.year)}, ` : ""}through week ${best.streak.through}`],
      ].filter(Boolean);
      // all-time standings: by team, across every season including this one
      const tot = {};
      for (const x of all) for (const r of x.standings || []) {
        const a = (tot[r.team] = tot[r.team] || { team: r.team, seasons: 0, w: 0, l: 0, t: 0, pts: 0, titles: 0, finals: 0, places: [] });
        a.seasons++; a.w += r.w || 0; a.l += r.l || 0; a.t += r.t || 0; a.pts += r.pts || 0;
        if (!x.live) { if (x.champion && x.champion.team === r.team) a.titles++; if ((x.champion && x.champion.team === r.team) || (x.runnerUp && x.runnerUp.team === r.team)) a.finals++; a.places.push(r.place || r.rank); }
      }
      const hasWL = !gl() && !flat();
      const rows = Object.values(tot).filter((a) => L().teams[a.team]).sort((a, b) => b.titles - a.titles || (hasWL ? (b.w + b.t / 2) / Math.max(1, b.w + b.l + b.t) - (a.w + a.t / 2) / Math.max(1, a.w + a.l + a.t) : 0) || b.pts - a.pts);
      const pct3 = (a) => { const g = a.w + a.l + a.t; return g ? ((a.w + a.t / 2) / g).toFixed(3).replace(/^0/, "") : "-"; };
      const avg = (a) => (a.places.length ? (a.places.reduce((s, x) => s + x, 0) / a.places.length).toFixed(1) : "-");
      // settings.historyUrl: the league's own record book elsewhere (Wipe Yoenis has davidsolar.dev/yoenis/)
      const hu = /^(https:\/\/|\/)[^\s"<>]*$/.test(L().settings.historyUrl || "") ? L().settings.historyUrl : null;
      return `<div class="wrap page"><div class="head"><h1 class="disp">League history</h1>${hu ? `<a class="btn sm" href="${esc(hu)}" style="margin-left:auto;order:3">The full record book</a>` : ""}<span class="ps">${done.length ? `${done.length} finished season${done.length > 1 ? "s" : ""}` : "The first season"}${all.some((x) => x.live) ? ", one under way" : ""}</span></div>
        <div class="cols2"><div class="stack">
          <div class="card"><div class="mod-h"><h2>Champions</h2></div><div class="table-wrap"><table class="t"><thead><tr><th>Season</th><th>Champion</th>${all.some((x) => !x.live && x.runnerUp) ? `<th class="hide-s">Runner-up</th>` : ""}<th class="r">Record</th></tr></thead><tbody>${champRows}</tbody></table></div>
            ${many ? "" : `<p class="ps" style="margin:10px 16px 14px">Each finished season is added here when the commissioner starts the next one.</p>`}</div>
          ${(() => { const bt = badgesNow().byTeam, ids = Object.keys(bt).map(Number).sort((a, b) => bt[b].length - bt[a].length);
            return ids.length ? `<div class="card"><div class="mod-h"><h2>Badges</h2><span class="ps">This season</span></div><ul class="feed">${ids.map((t) => `<li style="grid-template-columns:auto minmax(0,1fr);align-items:start;padding:10px 16px">${teamAv(T(t), "sm")}<span style="min-width:0"><a href="${teamHref(t)}" style="color:inherit;text-decoration:none"><b>${nm(t)}</b></a>${badgeChips(t)}</span></li>`).join("")}</ul></div>` : ""; })()}
          <div class="card"><div class="mod-h"><h2>Records</h2>${many ? `<span class="ps">All seasons</span>` : ""}</div>${recRows.length ? `<div class="bd"><dl class="kv rec">${recRows.map(([k, v, w]) => `<dt>${k}</dt><dd>${v}<small>${w}</small></dd>`).join("")}</dl></div>` : `<p class="empty">${pts() || gl() ? "Records start once a week is final." : "Score records are for points leagues; win streaks start once a week is final."}</p>`}</div>
        </div>
        <div class="card"><div class="mod-h"><h2>All-time standings</h2></div><div class="table-wrap"><table class="t"><thead><tr><th>Team</th>${many ? `<th class="r hide-s">Seasons</th>` : ""}${hasWL ? `<th class="r">Record</th><th class="r hide-s">Pct</th>` : ""}<th class="r">Titles</th>${many ? `<th class="r hide-s" title="Average finish">Avg</th>` : ""}${pts() ? `<th class="r hide-s">Points</th>` : ""}</tr></thead><tbody>
          ${rows.map((a) => `<tr${isMe(a.team) ? ` class="me"` : ""}><td class="nm"><a class="row" style="gap:8px;text-decoration:none;color:inherit" href="${teamHref(a.team)}">${teamAv(T(a.team), "sm")}<span class="ell">${esc(T(a.team).name)}</span></a></td>${many ? `<td class="r num hide-s">${a.seasons}</td>` : ""}${hasWL ? `<td class="r num">${rec(a)}</td><td class="r num hide-s">${pct3(a)}</td>` : ""}<td class="r num">${a.titles ? `<b>${a.titles}</b>` : "0"}</td>${many ? `<td class="r num hide-s">${avg(a)}</td>` : ""}${pts() ? `<td class="r num hide-s">${fmtS(a.pts)}</td>` : ""}</tr>`).join("")}
        </tbody></table></div></div></div></div>`;
    }
    /* ---------- managers: who runs each team, with their photo, record and titles ---------- */
    const faces = () => (opts.faces && opts.faces()) || {};
    const faceOf = (id) => { const t = T(id), f = faces()[id]; return t.owner ? Object.assign({ name: t.owner }, f || {}) : null; };
    function managerStats(id) {
      const r = standings().find((x) => x.team === id) || {}, all = seasonsAll();
      let titles = 0, w = 0, l = 0, t = 0, seasons = 0;
      const years = [];
      for (const x of all) { const row = (x.standings || []).find((y) => y.team === id); if (!row) continue; seasons++; w += row.w || 0; l += row.l || 0; t += row.t || 0; if (!x.live && x.champion && x.champion.team === id) { titles++; years.push(x.season || x.year); } }
      const now = gl() ? recOf(id) : flat() ? `${ord(r.rank)}` : `${r.w || 0}-${r.l || 0}${r.t ? "-" + r.t : ""}`;
      return { now, place: r.rank, titles, seasons, years, all: `${w}-${l}${t ? "-" + t : ""}` };
    }
    function managerCard(id, big) {
      const tm = T(id), f = faceOf(id), m = managerStats(id), hasWL = !gl() && !flat();
      const stats = `<div class="mgr-s"><span><small>${gl() ? "This season" : flat() ? "Place" : "Record"}</small><b>${esc(m.now)}</b></span>${!gl() && !flat() && m.place ? `<span><small>Place</small><b>${ord(m.place)}</b></span>` : ""}${m.seasons > 1 && hasWL ? `<span><small>All-time</small><b>${esc(m.all)}</b></span>` : ""}<span><small>Titles</small><b>${m.titles}</b></span></div>${m.years.length ? `<div class="mgr-yrs" aria-label="Title seasons">${m.years.map((y) => `<span>${esc(String(y))}</span>`).join("")}</div>` : ""}`;
      const tags = `${isMe(id) && !/^you$/i.test(tm.owner || "") ? `<span class="tag you">You</span>` : ""}${!tm.owner ? `<span class="tag">Bot</span>` : ""}`;
      if (big) return `<div class="mgr-card">${U.faceAv(f, tm.owner || "Bot", "xl")}<h3 class="disp" style="margin:6px 0 0">${esc(tm.owner || "A bot")}</h3><div class="mgr-tags">${tags}</div>
        <a class="mgr-t" href="${teamHref(id)}" data-close>${teamAv(tm, "sm")}<span class="ell">${esc(tm.name)}</span></a>${stats}
        ${isMe(id) && opts.editProfile ? `<button type="button" class="btn sm" data-editprofile>Edit your profile</button>` : ""}</div>`;
      return `<button type="button" class="mgr${isMe(id) ? " me" : ""}" data-mgr="${id}"><span class="mgr-h">${U.faceAv(f, tm.owner || "Bot", "lg")}<span style="min-width:0"><b class="ell">${esc(tm.owner || "A bot")}</b><span class="mgr-tags">${tags}</span></span></span>
        <span class="mgr-t">${teamAv(tm, "sm")}<span class="ell">${esc(tm.name)}</span></span>${stats}</button>`;
    }
    function managersPage() {
      const ids = standings().map((r) => r.team).concat(L().teams.map((t) => t.id)).filter((x, i, a) => a.indexOf(x) === i);
      const people = ids.filter((id) => T(id).owner).length;
      const bots = ids.filter((id) => !T(id).owner);
      const botList = bots.length ? `<div class="card" style="margin-top:14px"><div class="mod-h"><h2>${opts.invite != null ? "Open seats" : "Run by bots"}</h2><span class="ps">${bots.length} team${bots.length > 1 ? "s" : ""}</span>${opts.invite != null ? `<button type="button" class="btn sm" data-live="invite" style="margin-left:auto">Invite managers</button>` : ""}</div>
        <ul class="feed">${bots.map((id) => { const m = managerStats(id); return `<li style="grid-template-columns:auto minmax(0,1fr) auto;align-items:center;padding:9px 16px"><a class="row" href="${teamHref(id)}" style="gap:8px;text-decoration:none;color:inherit;grid-column:1 / 3">${teamAv(T(id), "sm")}<span class="ell"><b>${esc(T(id).name)}</b></span></a><span class="ps num">${esc(m.now)}${!gl() && !roto() && m.place ? `, ${ord(m.place)}` : ""}</span></li>`; }).join("")}</ul></div>` : "";
      return `<div class="wrap page"><div class="head"><h1 class="disp">Managers</h1><span class="ps">${people} of ${L().teams.length} teams have a manager${people < L().teams.length ? ", bots run the rest" : ""}.</span>${me() != null && opts.editProfile ? `<button type="button" class="btn sm" data-editprofile style="margin-left:auto">Edit your profile</button>` : ""}</div>
        <div class="mgrs">${ids.filter((id) => T(id).owner).map((id) => managerCard(id)).join("")}</div>${botList}${contactsCard()}</div>`;
    }
    /* The commissioner's address book (opts.contacts): every team's manager email, kept on the server and shown only
       to the commissioner, with an invite to email to any team nobody has claimed yet. */
    function contactsCard() {
      const cx = opts.contacts && opts.contacts();
      if (!cx) return "";
      if (cx.loading) return `<div class="card" style="margin-top:14px"><div class="bd"><p class="ps" style="margin:0">Loading managers' email addresses…</p></div></div>`;
      const rows = L().teams.map((t) => {
        const c = cx.teams[t.id] || {}, claimed = cx.claimed(t.id);
        const status = claimed ? `<span class="tag win">Joined</span>${c.account && c.account !== c.email ? ` <small class="ps">signed up as ${esc(c.account)}</small>` : ""}` : c.invited_at ? `<span class="tag gold">Invited</span> <small class="ps">${esc(U.ago(Date.parse(c.invited_at), now()))}${c.invites > 1 ? `, ${c.invites} times` : ""}</small>` : `<span class="tag">Not invited</span>`;
        return `<tr data-ct="${t.id}"><td class="nm"><span class="row" style="gap:8px">${teamAv(t, "sm")}<span class="ell"><b>${esc(t.name)}</b>${t.owner ? `<small class="ps" style="display:block">${esc(t.owner)}</small>` : ""}</span></span></td>
          <td><label class="sr" for="ct-${t.id}">Email for ${esc(t.name)}</label><input id="ct-${t.id}" class="ct-in" type="email" value="${esc(c.email || c.account || "")}" placeholder="name@example.com" autocomplete="off"></td>
          <td>${status}</td><td class="r act ct-acts"><button type="button" class="btn sm ghost" data-ctsave="${t.id}">Save</button>${claimed ? "" : `<button type="button" class="btn sm${c.invited_at ? "" : " go"}" data-ctinv="${t.id}">${c.invited_at ? "Send again" : "Send invite"}</button>`}</td></tr>`;
      }).join("");
      const open = L().teams.filter((t) => !cx.claimed(t.id) && (cx.teams[t.id] || {}).email && !(cx.teams[t.id] || {}).invited_at).length;
      return `<div class="card ct-card" style="margin-top:14px"><div class="mod-h"><h2>Manager emails</h2><span class="ps">Only you see these</span>${open > 1 ? `<button type="button" class="btn sm go" data-ctall style="margin-left:auto">Invite all ${open} not invited</button>` : ""}</div>
        <div class="table-wrap"><table class="t ct"><thead><tr><th>Team</th><th>Email</th><th>Status</th><th class="act"></th></tr></thead><tbody>${rows}</tbody></table></div>
        <p class="ps" style="margin:10px 16px 14px">An invite emails that manager the league's link with his team picked. Once he signs in, the team is his.</p></div>`;
    }
    const duesPage = () => (opts.dues ? `<div class="wrap page"><div class="head"><h1 class="disp">Dues</h1><span class="ps">Money moves through Venmo, PayPal, Cash App or Zelle. This keeps track of who's paid.</span></div><div id="fk-dues">${opts.dues()}</div></div>` : `<div class="wrap page"><p class="ps">This league doesn't have dues.</p></div>`);
    function settingsPage() {
      const s = L().settings;
      return `<div class="wrap page"><div class="head"><h1 class="disp">League rules</h1>${opts.commishTools ? `<a class="btn sm" href="#commish" style="margin-left:auto">Change them</a>` : ""}</div><div class="cols2">
        <div class="card"><div class="mod-h"><h2>Format</h2></div><div class="bd"><dl class="kv"><dt>Sport</dt><dd>${esc(sport.name)}</dd><dt>Scoring</dt><dd>${esc(sc().label)}</dd>${S.bonusLines(sc(), sport.key).length ? `<dt>Bonuses</dt><dd>${S.bonusLines(sc(), sport.key).map(esc).join("<br>")}</dd>` : ""}<dt>Stats</dt><dd>${s.real ? `Real box scores${(opts.hooks || {}).real ? ` from ${esc(opts.hooks.real.source)}` : ""}. A week closes once its last games are in` : L().willReal ? "Real box scores, once the draft is done. A week closes once its last games are in" : "Simulated from each player's season"}</dd><dt>Teams</dt><dd>${L().teams.length}</dd><dt>Format</dt><dd>${gl() ? `Guillotine: the lowest score each week is chopped${s.chops > 1 ? ` (${s.chops} a week)` : ""}. On a tie, the lower projection goes` : roto() ? "Rotisserie: season totals in each category, ranked" : tot() ? "Total points: no weekly games. Every point all season counts, and the most points wins" : s.tally === "cats" ? "Head to head: each category is a win or a loss" : s.tally === "allplay" ? "All-play: each week, your score against every team" : "Head to head"}${bb() ? ", best ball" : ""}${s.median ? ", plus a game each week against the league median" : ""}</dd>${L().divs ? `<dt>Divisions</dt><dd>${L().divNames.map((nm, k) => `${esc(nm)}: ${L().teams.filter((t) => L().divs[t.id] === k).map((t) => esc(t.name)).join(", ")}`).join("<br>")}</dd>` : ""}
          ${G.vampireOf(L()) != null ? `<dt>Vampire</dt><dd>${esc(T(G.vampireOf(L())).name)} skipped the draft and built from free agents. Each regular-season week it wins, it takes any player from the team it beat and gives back one of its own${s.vampire.samePos ? " at the same position" : ""}${s.vampire.double ? ", and bites the week's lowest scorer too" : ""}. No bites in the playoffs, and it claims first on waivers every week.</dd>` : ""}
          ${s.rental ? `<dt>Rental</dt><dd>What a player cost sets how long he's yours: ${s.rental.tiers.map((t, i, all) => { const turn = L().draft && L().draft.type !== "auction" && t.round, from = i && all[i - 1].round ? all[i - 1].round + 1 : 1; return `$${t.at} or more, ${esc(F.rentalLabel(t).toLowerCase())}${turn ? ` (in the draft, ${from === t.round ? `round ${t.round}` : `rounds ${from} to ${t.round}`})` : ""}`; }).join("; ")}. Under $${s.rental.tiers[s.rental.tiers.length - 1].at}, all season. A start is a week that ends with him in your starting lineup (a bye doesn't count). When the starts are used or the clock runs out, he goes back on waivers${s.rental.rebid ? "" : ", his old team sits out the next waiver run on him"}, and he comes back only through a claim of $1 or more. A trade moves his deal with him; a drop ends it.${L().draft && L().draft.type === "auction" ? " The draft and the season share one budget." : ""}${s.rental.playoffs === "stop" ? " Clocks stop for the playoffs: a deal still running when the regular season ends lasts until its starts run out." : ""}${s.rental.scale !== false ? ` After the draft the prices fall with the season: each line shrinks with the share of the season left${!over() && L().week > 1 ? `, so this week they're ${G.rentalNow(L()).tiers.map((t) => `$${t.at}`).join(", ")}` : ""}.` : ""}${s.rental.shrink ? ` Deals get shorter as the season goes: each line's starts and clock shrink with the share of the season left${!over() && L().week > 1 ? `, so this week the top line is ${esc(F.rentalLabel(G.rentalNow(L()).tiers[0]).toLowerCase())}` : ""}.` : ""}</dd>` : ""}
          ${s.pyo ? `<dt>Pick your opponent</dt><dd>Week 1 was drawn. After that, during each week the teams pick next week's opponents, worst record first, with 12 hours a turn. A team that runs out of time gets the weakest team left. Nobody picks the team they're playing that week.</dd>` : ""}
          ${s.robin ? `<dt>Robin Hood</dt><dd>After each regular-season week, the lowest scorer takes one player from the top scorer and gives one back${s.robin.like ? " at the same position" : ""}. The top scorer keeps his ${s.robin.protect} most valuable. Two days into the next week, it's made for him.</dd>` : ""}
          ${s.conquest ? `<dt>Conquest</dt><dd>Win your matchup and take one player from the team you beat, giving one back${s.conquest.like ? " at the same position" : ""}. The loser keeps his ${s.conquest.protect} most valuable. Two days into the next week, it's made for you.</dd>` : ""}
          ${s.crown ? `<dt>Kingslayer</dt><dd>Week 1's top scorer took the crown. Beat the king and you take it, with the bounty: it starts at $${s.crown.start} and grows $${s.crown.step} every week he keeps it${s.crown.keep ? `, and he earns $${s.crown.keep} of FAAB for each week he survives` : ""}. Regular season only.</dd>` : ""}
          ${s.halves ? `<dt>Split season</dt><dd>Two halves of ${s.halves.weeks[0]} and ${s.halves.weeks[1]} weeks. Each half's table decides its champion. Between them everyone redrafts${s.halves.keepers ? `, keeping up to ${s.halves.keepers} at their draft cost` : " from scratch"}, worst team first. The two half winners play a one-week final; win both halves and you're the champion with no final.</dd>` : ""}
          ${S.listOf && S.listOf(L()) ? `<dt>Player list</dt><dd>${esc(S.listLabel(L()))}${s.players.mode === "only" ? ": only these players could be drafted, and only they can be picked up" : ": these players couldn't be drafted and can't be picked up"}${(s.players.names || []).length ? `<br><span class="ps">${esc(s.players.names.join(", "))}</span>` : ""}</dd>` : ""}
          ${s.hangover ? `<dt>The Hangover</dt><dd>Last week's winners can't add free agents or put in waiver claims this week. Trades and lineup moves are fine.</dd>` : ""}
          ${s.deal ? `<dt>Deal or No Deal</dt><dd>Every regular-season week the banker offers each team a guaranteed score, a little under its lineup's projection, new every day. Take it before the week's first game and that's your score, whatever your players do.${s.deal.max ? ` ${s.deal.max} deal${s.deal.max > 1 ? "s" : ""} a season.` : ""}</dd>` : ""}${s.ladder ? `<dt>Ladder</dt><dd>The standings are a ladder, ${(s.ladder.seed || 0) > 0 ? `set by ${s.ladder.seed} seeding week${s.ladder.seed > 1 ? "s" : ""} where everyone plays for total ${pts() ? "points" : "roto points"}, no challenges` : "starting with the draft order upside down"}. Each week after that, before the first game, challenge a team up to ${s.ladder.reach} rung${s.ladder.reach > 1 ? "s" : ""} above you that nobody has booked; beat them and you swap places. Anyone left is paired from the bottom up.${s.playoffTeams ? " The playoffs seed from the ladder." : " The top rung at the end wins."}</dd>` : ""}${s.split ? `<dt>The split</dt><dd>After week ${s.split.after} the table splits in half and each half plays only itself the rest of the regular season. Records carry over; the top half finishes above the bottom half.</dd>` : ""}${s.pyramid ? `<dt>Promotion and relegation</dt><dd>${esc(window.FK.pyramid ? (() => { const r = window.FK.pyramid.rules(s.pyramid); return s.pyramid.tier === 1 ? `The bottom ${r.k} go down to the ${r.names[1]}` : `The top ${r.k} go up to the ${r.names[0]}`; })() : "")}${s.pyramid.mode === "playoff" ? ", plus a one-week playoff for one more place" : ""}.</dd>` : ""}${s.topBonus ? `<dt>Top-score bonus</dt><dd>The week's top scorer gets $${s.topBonus} of FAAB.</dd>` : ""}<dt>Season</dt><dd>${gl() ? `${s.weeks} weeks, until one team is left` : s.playoffTeams ? playoffLine(s) : `${s.weeks} weeks, no playoffs: first place wins`}</dd>${s.trades === false ? `<dt>Trades</dt><dd>None</dd>` : `<dt>Trade deadline</dt><dd>${s.deadline ? `After week ${s.deadline}` : "None"}</dd><dt>Trade review</dt><dd>${s.tradeReview === "none" ? "None" : s.tradeReview === "counter" ? `A ${fmtHours(s.reviewHours)} counter window, no vetoes. Any other team can bid for the same players, offering no more than the deal does, and the selling team can take the bid instead` : s.tradeReview === "commish" ? `The commissioner reviews for ${fmtHours(s.reviewHours)}` : `${fmtHours(s.reviewHours)}, ${Math.round(s.vetoShare * 100)}% of the league to veto`}</dd>${s.tradeMax ? `<dt>Trade size</dt><dd>${s.tradeMax}-for-${s.tradeMax} at most</dd>` : ""}<dt>Offers</dt><dd>Expire after ${fmtHours(s.offerHours || 48)}</dd>`}${s.keepers || s.dynasty ? `<dt>Draft order</dt><dd>${s.draftOrder === "lottery" ? `A lottery for the teams that miss the playoffs${s.lotteryOdds === "weighted" ? ", with more chances for worse records" : ", equal odds"}; playoff teams follow in reverse order of finish, so the champion picks last` : "Worst to first"}</dd>` : ""}</dl></div></div>
        <div class="stack"><div class="card"><div class="mod-h"><h2>Rosters</h2></div><div class="bd"><dl class="kv"><dt>Starters</dt><dd>${s.lineup.map((x) => `<span class="slot" style="margin:0 3px 3px 0">${esc(x)}</span>`).join("")}</dd><dt>Bench</dt><dd>${s.bench}</dd><dt>IR spots</dt><dd>${s.ir || "None"}</dd>${s.maxAdds ? `<dt>Pickups</dt><dd>Up to ${s.maxAdds} a week, counting adds and won claims</dd>` : ""}${s.minGoalieGames ? `<dt>Goalie minimum</dt><dd>At least ${s.minGoalieGames} appearances a week, or lose goalie categories. Both teams below the minimum tie those categories.</dd>` : ""}${s.minIP ? `<dt>Innings</dt><dd>At least ${s.minIP} a week. A team short of it loses ERA and WHIP that week</dd>` : ""}${sport.key === "mlb" ? `<dt>Positions</dt><dd>${(() => { const e = s.elig || S.ELIG; return `A hitter qualifies at a position with ${[e.g && `${e.g} games`, e.gs && `${e.gs} starts`].filter(Boolean).join(" or ")} there, a pitcher at SP with ${e.sp} starts and at RP with ${e.rp} relief appearances: last season's games, and once the season is under way, this season's too`; })()}</dd>` : ""}${s.posMax && Object.keys(s.posMax).length ? `<dt>Position limits</dt><dd>${Object.entries(s.posMax).map(([k, v]) => `${v} ${esc(k)}`).join(", ")}</dd>` : ""}${s.confMax ? `<dt>Conference limit</dt><dd>At most ${s.confMax} starters from one FBS college conference, by each school's conference this season. Independents like Notre Dame and schools outside FBS have no limit.</dd>` : ""}<dt>Lineups</dt><dd>${bb() ? "Best ball: set automatically" : "Set each week"}</dd>${s.dynasty ? `<dt>Dynasty</dt><dd>Every roster carries over. Each new season opens with a ${s.dynasty.rounds}-round rookie and free agent draft, worst team first${s.dynasty.picks !== false ? ", and next season's picks can be traded" : ""}.</dd>${s.dynasty && s.taxi ? `<dt>Taxi squad</dt><dd>${s.taxi} spot${s.taxi > 1 ? "s" : ""} for rookies and rookie-draft picks, off the roster limit. They can't start, and a promotion is for good.</dd>` : ""}` : s.keepers ? `<dt>Keepers</dt><dd>Up to ${s.keepers}, costing ${{ round: "the round he went in", round1: "one round earlier than he went", free: "a last-round pick", price: "what he went for", price5: "what he went for plus $5" }[s.keeperCost] || "the round he went in"}</dd>` : ""}<dt>Waivers</dt><dd>${s.waivers === "faab" ? `${s.faabBank ? `FAAB from the draft's time bank, $${Math.round(s.faab / 2)} to $${Math.round(s.faab * 1.5)}` : `$${s.faab} FAAB`}${gl() ? " for the whole season" : ""}, ${s.waiverAt != null ? `claims run ${Math.round(s.waiverAt / 24 * 10) / 10} days into each week` : `${G.waiverDays(L())} business day${G.waiverDays(L()) === 1 ? "" : "s"} after a drop, at 3 AM Eastern${G.gameLockOn(L()) ? "; a player whose game has started is locked until next week" : ""}`}` : "Rolling priority"}</dd><dt>Waiver order</dt><dd>${s.waivers === "faab" ? "The highest bid wins. On a tie, the better waiver priority wins" : "The best waiver priority wins"}. Winning a claim sends you to the back of the line, even within the same run.</dd></dl></div></div>
        ${sc().cats ? `<div class="card"><div class="mod-h"><h2>Categories</h2></div><div class="bd">${sc().cats.map((c) => `<span class="slot" style="margin:0 4px 4px 0">${esc(c.label)}</span>`).join("")}<p class="ps">${gl() ? "Each week, teams are ranked in every category: the best gets one point per team alive, the worst gets one. Lowest total is chopped." : "Head to head: win more categories than your opponent to win the week."}</p></div></div>` : ""}
      </div></div></div>`;
    }
    function draftPage() {
      const D = L().draft;
      if (!D) return `<div class="wrap page"><p class="empty">This league didn't draft here.</p></div>`;
      const dctx = FK.draft.context(D, opts.players, sport);
      const st = FK.draft.standings(D, dctx).sort((a, b) => a.rank - b.rank);
      const n = D.teams.length, cols = D.round1, auction = D.type === "auction", snake = D.type !== "linear" && !auction;
      const view = auction ? "team" : ui.dview || "board";
      const label = (k) => `${Math.floor(k / n) + 1}.${String((k % n) + 1).padStart(2, "0")}`;
      const head = `<div class="h"></div>${cols.map((id) => `<div class="h${isMe(id) ? " me" : ""}">${teamAv(T(id), "sm")}<b title="${esc(T(id).name)}">${esc(T(id).name)}</b></div>`).join("")}`;
      // the team whose slot a pick was before any trade: its place in the round (a snake runs back the other way)
      const origOf = (k) => { const r = Math.floor(k / n), pos = k % n; return cols[snake && r % 2 ? n - 1 - pos : pos]; };
      // o.by: the team that made a pick in another team's slot (the board); o.via: the slot's team it came from (by team)
      const cellOf = (pk, k, o = {}) => {
        const p = pk && pk.pid && ctx.byId[pk.pid];
        const by = o.by != null ? `<em class="by" title="${esc(T(o.by).name)} made this pick">${esc(T(o.by).abbr)}</em>` : o.via != null ? `<em class="by" title="Traded for: this was ${esc(T(o.via).name)}'s pick">${esc(T(o.via).abbr)}</em>` : "";
        const tag = `<i class="pk">${auction ? money(pk.price) : label(k)}${pk && pk.keeper ? `<span class="kp" title="Kept">K</span>` : ""}${by}</i>`;
        return `<div class="cell${p ? " f c" + U.colorOf(sport, p) : ""}${pk && isMe(pk.team) ? " me" : ""}${by ? " via" : ""}"${p ? ` data-player="${esc(p.id)}" role="button" tabindex="0"` : ""}>${p ? `${tag}<b>${esc(p.n)}</b><small>${S.positions(p).join(", ")} ${esc(p.t)}</small>` : ""}</div>`;
      };
      let cells = head;
      for (let r = 0; r < D.rounds; r++) {
        cells += `<div class="rn">${r + 1}</div>`;
        for (let c = 0; c < n; c++) {
          if (view === "board") {
            // the board: each round left to right in pick order (a snake runs back the other way), by the slot's team
            const pos = snake && r % 2 ? n - 1 - c : c, k = r * n + pos, pk = D.board[k], slotTeam = origOf(k);
            cells += cellOf(pk, k, { by: pk && pk.team !== slotTeam ? pk.team : null });
          } else if (auction) {
            const e = D.sales.filter((x) => x.team === cols[c])[r];
            cells += cellOf(e, r);
          } else {
            // by team: the picks this team made in this round, however many (traded picks included), and where its
            // own pick went when it traded it away
            const t = cols[c], mine = [];
            for (let k = r * n; k < (r + 1) * n; k++) { const x = D.board[k]; if (x && x.team === t && !x.gone) mine.push(k); }
            if (mine.length === 1) cells += cellOf(D.board[mine[0]], mine[0], { via: origOf(mine[0]) !== t ? origOf(mine[0]) : null });
            else if (mine.length > 1) cells += `<div class="cellstack" title="${mine.length} picks this round">${mine.map((k) => cellOf(D.board[k], k, { via: origOf(k) !== t ? origOf(k) : null })).join("")}</div>`;
            else {
              const k = Array.from({ length: n }, (_, j) => r * n + j).find((j) => origOf(j) === t), x = k != null ? D.board[k] : null;
              cells += x && x.team !== t ? `<div class="cell gone"><i class="pk">${label(k)}</i><small>Traded to <b>${esc(T(x.team).abbr)}</b></small></div>` : `<div class="cell gone"><small>No pick</small></div>`;
            }
          }
        }
      }
      const seg = auction ? "" : `<div class="seg" role="group" aria-label="Draft view"><button type="button" data-dview="board" aria-pressed="${view === "board"}">Board</button><button type="button" data-dview="team" aria-pressed="${view === "team"}">By team</button></div>`;
      const traded = !auction && D.board.some((x, k) => x && D.order && D.via && D.via[k] != null);
      return `<div class="wrap page"><div class="head"><h1 class="disp">Draft results</h1><span class="ps">${esc(FK.draft.FORMATS[FK.draft.formatOf(D)])}, ${D.rounds} rounds${D.done ? `, ${new Date(D.done).toLocaleDateString("en-US", { month: "long", day: "numeric" })}` : ""}</span><span class="grow"></span>${seg}${opts.draftHref ? `<a class="btn sm" href="${esc(opts.draftHref)}">Open the draft room</a>` : ""}</div>
        <p class="ps" style="margin:-6px 0 10px">${view === "board" ? `Every pick in order${snake ? ", each round snaking back" : ""}, under the team whose slot it was. A dashed pick was made by the team named on it.` : "Each team's own picks, round by round. A dashed pick came from the team named on it; a striped square is a pick it traded away."} K marks a keeper.</p>
        <div class="board fit"><div class="bgrid" style="--n:${n};grid-template-columns:24px repeat(${n},minmax(0,1fr))">${cells}</div></div>
        <div class="card"><div class="mod-h"><h2>Draft grades</h2><span class="ps">By each team's best lineup at draft time</span></div><div class="bd"><div class="teams">${st.map((r) => `<div class="row gradeitem">${teamAv(T(r.team), "md")}<div style="min-width:0"><b class="ell" style="display:block">${esc(T(r.team).name)}</b><span class="ps">${ord(r.rank)}${r.spent != null ? `, spent ${money(r.spent)}` : ""}</span></div><b class="grade disp">${r.grade}</b></div>`).join("")}</div></div></div></div>`;
    }


    /* ---------- pages: the guillotine ---------- */
    const pct = (x) => (x == null ? "" : x < 0.005 ? "<1%" : x > 0.995 ? ">99%" : Math.round(x * 100) + "%");
    // The chopping block: every team still alive, best to worst, with its odds of going this week.
    // A team the league protects this week (the demo keeps your seat safe until you arrive): settings.immune
    const safeUntil = (team) => (L().settings.immune || {})[team];
    const isProtected = (team, w) => safeUntil(team) >= w;
    // who goes this week: the result once it's final, otherwise the lowest teams that aren't protected
    function doomedOf(w, rows) {
      if (rows.length && rows[0].final) return rows.filter((r) => r.out).map((r) => r.team);
      return rows.filter((r) => !isProtected(r.team, w)).slice(-L().settings.chops).map((r) => r.team);
    }
    function blockList(w, opts = {}) {
      const rows = blockOf(w), live = w === L().week && !over();
      const final = rows.length && rows[0].final;
      const doomed = doomedOf(w, rows);
      const cut = rows.findIndex((r) => doomed.includes(r.team));
      const tie = final && rows.find((r) => doomed.includes(r.team) && rows.some((x) => !doomed.includes(x.team) && !isProtected(x.team, w) && Math.abs(x.score - r.score) < 1e-9));
      const max = Math.max(...rows.map((r) => r.score), 1);
      return `<ol class="blk${opts.compact ? " compact" : ""}">${rows.map((r, i) => {
        const t = T(r.team), out = final ? r.out : false;
        const danger = !final && r.chop != null && r.chop >= 0.25;
        return `${i === cut ? `<li class="cutline" aria-hidden="true"><span>${final ? "" : "The cut line"}</span></li>` : ""}<li class="${isMe(r.team) ? "me " : ""}${out ? "out " : ""}${danger ? "hot" : ""}">
          <span class="rk">${r.rank}</span>${teamAv(t, "sm")}<a class="ell nm" href="${teamHref(r.team)}"><b>${esc(t.name)}</b>${isMe(r.team) ? ` <span class="tag you">You</span>` : ""}${isProtected(r.team, w) ? ` <span class="tag" title="Can't be chopped through week ${safeUntil(r.team)}">Protected</span>` : ""}</a>
          <span class="sc"><b>${!final && !(r.frac > 0) ? (pts() ? fmtS(r.proj) : "-") : fmtS(r.score)}</b>${pts() && !final ? `<small>${r.frac > 0 ? `proj ${fmtS(r.score + r.proj * (1 - (r.frac || 0)))}` : "projected"}</small>` : !pts() ? `<small>${final ? "roto pts" : "roto pts so far"}</small>` : ""}</span>
          ${final ? `<span class="odds bare">${out ? `<span class="tag loss">Chopped</span>` : over() && G.champion(L()) === r.team ? `<span class="tag gold">Champion</span>` : ""}</span>` : `<span class="odds" title="Chance of being chopped this week"><i style="width:${Math.round((r.chop || 0) * 100)}%"></i><span>${pct(r.chop)}</span></span>`}
          <span class="bar" aria-hidden="true"><i style="width:${Math.max(0, (r.score / max) * 100).toFixed(1)}%"></i></span></li>`;
      }).join("")}</ol>${tie && !opts.compact ? `<p class="ps" style="margin:10px 16px 0">${esc(T(tie.team).name)} tied for the lowest score. Ties go to the higher projection, so ${esc(T(tie.team).abbr)} was chopped.</p>` : ""}${rows.some((r) => isProtected(r.team, w)) && !opts.compact ? `<p class="ps" style="margin:10px 16px 0">Protected teams can't be chopped this week${L().demo ? ": the demo keeps your seat safe until the week you arrived" : ""}, so the lowest team without protection goes.</p>` : ""}${live && !opts.compact ? `<p class="ps" style="margin:10px 16px 14px">${Math.round(frac(w) * 100)}% of the week played. Chop odds play out the rest of each team's projection a few hundred times.</p>` : ""}`;
    }
    // Where the chopped team's players went: the winning bid after the chop, or still unclaimed.
    function fateOf(c, pid) {
      const chopId = (L().tx.find((e) => e.type === "chop" && e.team === c.team) || { id: 0 }).id;
      const x = L().tx.find((e) => e.id > chopId && (e.type === "waiver" || /add/.test(e.type)) && (e.adds || []).includes(pid));
      if (x) return x.type === "waiver" ? `went to ${esc(T(x.team).abbr)} for $${x.faab}` : `went to ${esc(T(x.team).abbr)} off free agency`;
      return over() ? (c.week >= G.totalWeeks(L()) ? "was never claimed: the season ended" : "went unclaimed") : G.onWaivers(L(), pid, now()) ? "is up for bids" : "is a free agent";
    }
    function memoriam(limit) {
      const list = (L().chopped || []).slice().reverse().slice(0, limit || 99);
      if (!list.length) return `<p class="empty">No one has been chopped yet. The lowest score this week goes first.</p>`;
      return `<ul class="feed">${list.map((c) => {
        const best = c.roster.map((id) => ctx.byId[id]).filter(Boolean).sort((a, b) => b.$ - a.$).slice(0, 3);
        return `<li style="grid-template-columns:auto minmax(0,1fr);align-items:start;padding:10px 16px">${teamAv(T(c.team), "md")}<div style="min-width:0"><b>${esc(T(c.team).name)}</b> <span class="ps">week ${c.week}, ${fmtS(c.score)}${pts() ? " points" : " roto points"}, ${ord(c.place)} place</span>
          <div class="ps" style="margin-top:3px">${best.map((p) => `<span data-player="${esc(p.id)}" style="cursor:pointer"><b>${esc(p.n)}</b></span> ${fateOf(c, p.id)}`).join(", ")}${c.faab ? `. Left $${c.faab} unspent.` : ""}</div></div></li>`;
      }).join("")}</ul>`;
    }
    function upForBids(n) {
      const ids = Object.keys(L().waivers).filter((id) => G.onWaivers(L(), id, now()) && ctx.own[id] == null);
      const ps = ids.map((id) => ctx.byId[id]).filter(Boolean).sort((a, b) => b.$ - a.$).slice(0, n || 8);
      const mid = me(), mine = mid != null ? L().claims.filter((c) => c.team === mid && c.status === "open") : [];
      if (!ps.length) return `<p class="empty">Nothing on waivers right now. When a team is chopped, its whole roster lands here.</p>`;
      return `<ul class="feed">${ps.map((p) => { const c = mine.find((x) => x.add === p.id); return `<li style="grid-template-columns:minmax(0,1fr) auto;align-items:center;padding:8px 16px"><span data-player="${esc(p.id)}" style="cursor:pointer;min-width:0">${pname(sport, p, auctionLg() ? `${esc(p.prank)}, worth ${money(p.$)}` : `${esc(p.prank)}, #${p.rank} overall`)}</span>${mid != null && G.isAlive(L(), mid) ? (c ? `<span class="tag gold">Your bid $${c.bid}</span>` : `<button class="btn sm" data-add="${esc(p.id)}">Bid</button>`) : ""}</li>`; }).join("")}</ul>`;
    }
    function guillotineOverview() {
      const w = curWeek(), mid = me(), champ = over() ? G.champion(L()) : null;
      const mine = mid != null && !over() ? blockRow(w, mid) : null;
      const st = standings(), myRow = mid != null ? st.find((r) => r.team === mid) : null;
      const recent = L().tx.slice().reverse().filter((x) => x.type !== "draft").slice(0, 7);
      const s = L().settings;
      return `<div class="wrap page">
        ${champ != null ? `<div class="banner"><span>${teamAv(T(champ), "lg")}</span><div><b class="disp" style="font-size:26px">${esc(T(champ).name)} is the last team standing</b><div class="ps">${L().teams.length - 1} teams chopped, one a week.</div></div></div>` : ""}
        ${!over() ? `<div class="stack" style="gap:8px"><div class="row"><h2 style="margin:0;font-size:15px">${weekLabel(w)} scores</h2><a href="#matchup/${w}" class="small" style="margin-left:auto">The block</a></div>${scoreStrip(w)}</div>` : ""}
        <div class="cols"><div class="stack">
          ${!over() ? `<div class="card"><div class="mod-h"><h2>${weekLabel(w)}: the chopping block</h2><span class="ps">${L().alive.length} left, lowest ${s.chops > 1 ? s.chops + " go" : "goes"}</span><a href="#matchup/${w}">Full block</a></div>${blockList(w)}</div>` : ""}
          <div class="card"><div class="mod-h"><h2>In memoriam</h2><a href="#league/standings">Survivors</a></div>${memoriam(5)}</div>
          <div class="card"><div class="mod-h"><h2>Recent activity</h2><a href="#players/tx">All transactions</a></div>${U.feed(recent.map(txVM), "No moves yet.")}</div>
        </div><aside class="stack">
          ${myRow ? `<div class="card"><div class="mod-h">${teamAv(T(mid), "md")}<div style="min-width:0"><b class="ell" style="display:block">${esc(T(mid).name)}</b><span class="ps">${myRow.alive ? (over() ? "Champion" : `Alive, ${ord(myRow.rank)} in points`) : `Chopped in week ${myRow.out}`}</span></div></div>
            <div class="bd"><div class="stat-row"><div><small>FAAB left</small><b>$${T(mid).faab}</b></div><div><small>${mine ? "Chop odds" : "Weeks survived"}</small><b class="${mine && mine.chop >= 0.25 ? "loss" : ""}">${mine ? pct(mine.chop) : myRow.w}</b></div><div><small>Points</small><b>${fmtS(myRow.pf)}</b></div></div>
            ${myRow.alive && !over() ? `<div class="row" style="margin-top:12px;flex-wrap:wrap"><a class="btn sm" href="#team/roster">${bb() ? "See my roster" : "Set lineup"}</a><a class="btn sm" href="#players/claims">My bids</a><a class="btn sm" href="#players/fa">Free agents</a></div>` : ""}</div></div>` : ""}
          ${mid != null && !over() && L().claims.some((c) => c.team === mid && c.status === "open") ? `<div class="card"><div class="mod-h"><h2>Your bids</h2><a href="#players/claims">All bids</a></div><div class="bd" style="padding-bottom:0"><span class="ps">${esc(claimsRun())}</span></div>${claimList(L().claims.filter((c) => c.team === mid && c.status === "open"))}</div>` : ""}
          ${over() ? "" : `<div class="card"><div class="mod-h"><h2>Up for bids</h2>${!over() && Object.keys(L().waivers).some((id) => G.onWaivers(L(), id, now())) ? `<span class="ps">${esc(claimsRun())}</span>` : ""}</div>${upForBids(8)}</div>`}
        </aside></div></div>`;
    }
    // A scoreboard strip for a league with no head-to-head games: every team still alive, its score and chop odds.
    function scoreStrip(w) {
      const rows = blockOf(w), live = w === L().week;
      const list = rows.slice().sort((a, b) => (isMe(b.team) ? 1 : 0) - (isMe(a.team) ? 1 : 0));
      return `<div class="scoreboard${list.length <= 6 ? " fill" : ""}">${list.map((r) => `<a class="game solo${isMe(r.team) ? " me" : ""}" href="${teamHref(r.team)}"><div class="st"><span class="${live && frac(w) > 0 ? "live" : ""}">${live ? (frac(w) > 0 ? "Live" : "Projected") : "Final"}</span><span>${ord(r.rank)}</span></div>
        <div class="ln">${teamAv(T(r.team), "sm")}<span class="ell">${esc(T(r.team).name)}</span><span class="ab">${esc(T(r.team).abbr)}</span><b>${fmtS(r.score)}</b></div>
        <div class="ln"><small>${r.chop != null ? `${pct(r.chop)} to be chopped` : r.out ? "Chopped" : "Safe"}</small></div></a>`).join("")}</div>`;
    }
    function blockPage(sub) {
      let w = +sub || curWeek();
      w = Math.max(1, Math.min(w, curWeek()));
      const weeks = Array.from({ length: curWeek() }, (_, k) => k + 1).filter((x) => L().results[x] || x === L().week);
      const mid = me(), row = mid != null ? blockRow(w, mid) : null;
      return `<div class="wrap page"><div class="head"><h1 class="disp">The block, ${weekLabel(w).replace(/Week/, "week")}</h1><span class="ps">${bb() ? "Best ball: every roster's best lineup scores automatically. " : ""}The lowest score is chopped. On a tie, the lower projection goes.</span></div>
        <div class="chips" role="group" aria-label="Week">${weeks.map((x) => `<button type="button" data-mweek="${x}" aria-pressed="${x === w}">Wk ${x}</button>`).join("")}</div>
        <div class="cols"><div class="card">${blockList(w)}</div>
        <aside class="stack">${row ? myWeekCard(w, mid, row) : ""}</aside></div>${gamedayStatus(w)}${teamGameBoxes(w, blockOf(w).map(r=>r.team))}</div>`;
    }
    // Your week: who's starting (or, in best ball, who's counting) and what each has scored.
    function myWeekCard(w, id, row) {
      const ids = row.lineup || G.lineupFor(L(), ctx, id, w);
      const p = row.players || {};
      const rows = L().settings.lineup.map((slot, i) => { const q = ids[i] && ctx.byId[ids[i]]; return `<li><span class="slot">${esc(slot)}</span>${q ? `<span data-player="${esc(q.id)}" style="cursor:pointer;min-width:0">${pname(sport, q, "", { size: "sm" })}</span><b class="num">${pts() ? fmtS(p[q.id]) : q.v.toFixed(1)}</b>` : `<span class="ps">Empty</span><span></span>`}</li>`; }).join("");
      const blockRows = blockOf(w), doomed = doomedOf(w, blockRows);
      const onIt = doomed.includes(row.team);
      const safe = blockRows.filter((r) => !doomed.includes(r.team) && !isProtected(r.team, w));
      const lowSafe = safe[safe.length - 1], highDoom = blockRows.filter((r) => doomed.includes(r.team))[0];
      const margin = onIt ? row.score - (lowSafe ? lowSafe.score : row.score) : row.score - (highDoom ? highDoom.score : row.score);
      const line = isProtected(row.team, w) ? `Protected through week ${safeUntil(row.team)}, so you can't be chopped`
        : Math.abs(margin) < 1e-9 && (onIt ? lowSafe : highDoom) ? `Tied with ${esc(T((onIt ? lowSafe : highDoom).team).abbr)} at the cut line. The higher projection stays`
        : onIt ? (lowSafe ? `On the block, ${fmtS(-margin)} behind ${esc(T(lowSafe.team).abbr)}` : "On the block") : `${fmtS(margin)} clear of the block`;
      return `<div class="card"><div class="mod-h">${teamAv(T(id), "sm")}<b>Your week</b><span class="ps" style="margin-left:auto">${ord(row.rank)} of ${blockRows.length}</span></div>
        <div class="bd" style="padding-bottom:4px"><span class="ps">${line}</span></div>
        <ul class="rslots">${rows}</ul>${bb() ? `<p class="ps" style="margin:8px 12px 12px">Best ball picked these from your roster by what they scored.</p>` : ""}</div>`;
    }
    function survivorsPage() {
      const st = standings();
      return `<div class="wrap page"><div class="head"><h1 class="disp">Survivors</h1><span class="ps">${over() ? "The season is over." : `${L().alive.length} of ${L().teams.length} teams left. Teams still alive rank by points; the chopped rank by how long they lasted.`}</span></div>
        <div class="table-wrap"><table class="t"><thead><tr><th class="c">#</th><th>Team</th><th>Status</th><th class="r">Points</th><th class="r hide-s">Last week</th><th class="r hide-s">Close calls</th><th class="r">FAAB</th></tr></thead><tbody>
        ${st.map((r) => `<tr class="${isMe(r.team) ? "me" : ""}${!r.alive ? " dim" : ""}"><td class="c num">${r.rank}</td><td class="nm"><a href="${teamHref(r.team)}" style="color:inherit;text-decoration:none">${teamName(T(r.team), { owner: false })}</a></td><td>${r.alive ? (over() ? `<span class="tag win">Champion</span>` : `<span class="tag win">Alive</span>`) : `<span class="tag loss">Out week ${r.out}</span>`}</td><td class="r num"><b>${fmtS(r.pf)}</b></td><td class="r num hide-s">${fmtS(r.last)}</td><td class="r num hide-s" title="Weeks in the bottom two">${r.close}</td><td class="r num">$${T(r.team).faab}</td></tr>`).join("")}</tbody></table></div>
        <div class="card"><div class="mod-h"><h2>In memoriam</h2></div>${memoriam()}</div></div>`;
    }
    function resultsPage() {
      const w = ui.sbWeek || Math.max(1, Math.min(curWeek(), L().week - 1 || 1));
      const weeks = Object.keys(L().results).map(Number).sort((a, b) => a - b);
      if (!weeks.length) return `<div class="wrap page"><div class="head"><h1 class="disp">Weekly results</h1></div><p class="empty">No week has finished yet. See the live block on the block tab.</p></div>`;
      const show = weeks.includes(w) ? w : weeks[weeks.length - 1];
      return `<div class="wrap page"><div class="head"><h1 class="disp">Weekly results</h1></div>
        <div class="chips" role="group" aria-label="Week">${weeks.map((x) => `<button type="button" data-sbweek="${x}" aria-pressed="${x === show}">${weekLabel(x)}</button>`).join("")}</div>
        <div class="card"><div class="mod-h"><h2>Week ${show}</h2><span class="ps">${esc(T(L().results[show].chopped[0]).name)} was chopped</span></div>${blockList(show)}</div></div>`;
    }
    function historyPage(id) {
      const rows = Object.keys(L().results).map(Number).sort((a, b) => a - b).map((w) => {
        const res = L().results[w], b = res.block, r = b.find((x) => x.team === id);
        if (!r) return "";
        const last = b[b.length - 1], above = b[b.length - 2];
        const margin = r.out ? r.score - above.score : r.score - last.score;
        return `<tr><td><a href="#matchup/${w}">${weekLabel(w)}</a></td><td class="r num"><b>${fmtS(r.score)}</b></td><td class="r num">${ord(r.rank)} of ${b.length}</td><td class="r num ${r.out ? "loss" : margin < (pts() ? 10 : 4) ? "" : "win"}">${r.out ? `Chopped by ${fmtS(-margin)}` : `+${fmtS(margin)}`}</td></tr>`;
      }).join("");
      const live = !over() && G.isAlive(L(), id) ? blockRow(L().week, id) : null;
      return `<div class="wrap page">${teamHead(id)}<div class="table-wrap"><table class="t"><thead><tr><th>Week</th><th class="r">Score</th><th class="r">Rank</th><th class="r">Over the cut</th></tr></thead><tbody>
        ${live ? `<tr class="me"><td><a href="#matchup/${L().week}">${weekLabel(L().week)}</a> <span class="pill live">Live</span></td><td class="r num"><b>${fmtS(live.score)}</b></td><td class="r num">${ord(live.rank)} of ${L().alive.length}</td><td class="r num">${pct(live.chop)} to be chopped</td></tr>` : ""}${rows || `<tr><td colspan="4" class="empty">No weeks finished yet.</td></tr>`}</tbody></table></div></div>`;
    }

    /* ---------- pages: My Team ---------- */
    // o.all: the dropdown also offers "All teams" (the trades page), selected when o.all is "on"
    function teamHead(id, o = {}) {
      const t = T(id), r = standings().find((x) => x.team === id);
      return `<div class="team-h">${teamAv(t, "xl")}<div style="min-width:0"><h1 class="disp">${esc(t.name)}${isMe(id) ? ` <span class="tag you" style="font-size:13px;vertical-align:6px">You</span>` : ""}${G.vampireOf(L()) === id ? ` <span class="tag loss" style="font-size:13px;vertical-align:6px">Vampire</span>` : ""}</h1>
        <div class="meta">${gl() ? `<span><b>${esc(recOf(id))}</b>${r.alive ? `, ${ord(r.rank)} in points` : ""}</span>` : `<span><b>${r.w}-${r.l}${r.t ? "-" + r.t : ""}</b>, ${ord(r.rank)} place</span>`}<span class="m-pf">${pts() ? `<b>${fmtS(r.pf)}</b> points for` : `<b>${r.pf}</b> categories won`}</span><span>FAAB <b>$${t.faab}</b></span><span>Waiver<span class="m-lng"> priority</span> <b>${ord(t.priority + 1)}</b></span>${t.owner && !(isMe(id) && /^you$/i.test(t.owner)) ? `<a href="#league/managers" data-mgr="${id}"${isMe(id) ? ' class="th-me"' : ""} style="display:inline-flex;align-items:center;gap:6px;color:inherit;text-decoration:none">${U.faceAv(faceOf(id), t.owner, "sm")}Manager <b>${esc(t.owner)}</b></a>` : t.owner ? "" : `<span>Bot</span>`}</div>${badgeChips(id)}</div>
        <span class="grow"></span><div class="th-acts">${isMe(id) ? `<button class="btn" data-editteam>Edit team</button>` : ""}${!isMe(id) && canTrade() ? `<button class="btn go" data-trade="${id}">Propose a trade</button>` : ""}
        <label class="sr" for="team-pick">Team</label><select id="team-pick" style="width:auto;border-radius:999px">${o.all ? `<option value="all"${o.all === "on" ? " selected" : ""}>All teams</option>` : ""}${L().teams.map((x) => `<option value="${x.id}"${x.id === id && o.all !== "on" ? " selected" : ""}>${esc(x.name)}${isMe(x.id) ? " (you)" : ""}</option>`).join("")}</select></div></div>`;
    }
    // Where this week's numbers come from: real box scores (and when they last came in), or a simulation.
    function scoreNote() { const m = scoreMsg(); return m ? `<div class="wrap" style="padding-top:10px"><p class="ps" style="margin:0">${m}</p></div>` : ""; }
    function scoreMsg() {
      if (over()) return "";
      const R = (opts.hooks || {}).real, w = L().week, rw = G.realWeek(L(), ctx, w);
      const when = (t) => new Date(t).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
      let msg;
      if (rw && now() >= G.weekStart(L(), w + 1) && !rw.final) msg = `${weekLabel(w)} is over and lineups are locked. It closes when the last box scores come in, usually by the next morning.`;
      else if (rw) msg = `Real stats from ${esc(R.source || "the league feeds")}, updated ${when(R.updated)}.`;
      else msg = "Scores are simulated from each player's season, not real games.";
      return msg;
    }
    // a link to something that isn't there says so once, instead of quietly showing something else
    function badLink(msg) { if (ui.badLink === location.hash) return; ui.badLink = location.hash; setTimeout(() => U.toast(msg, true), 0); }
    let rosterTeam = null;
    // daily lineups: Yahoo's date tabs, Monday to Sunday of the week, today marked; past days read only
    function dayTabs(w, day, today) {
      const st = G.weekStart(L(), w);
      return `<div class="seg days" role="group" aria-label="Day">${Array.from({ length: 7 }, (_, k) => { const dt = new Date(st + k * 864e5 + 12 * 36e5); return `<button type="button" data-day="${k}" data-dw="${w}" aria-pressed="${k === day}"${today != null && k < today ? ' class="past"' : ""}><b>${dt.toLocaleDateString("en-US", { weekday: "short" })}</b><small>${today === k ? "Today" : dt.toLocaleDateString("en-US", { month: "short", day: "numeric" })}</small></button>`; }).join("")}</div>`;
    }
    // Hard Cap: a player's salary beside his name, and a team's payroll against the line
    const hcSal = (p) => (L().settings.hardCap && p && p.sal != null ? ` · ${S.money(p.sal)}${p.pending ? "*" : S.expiring(p) ? " exp" : ""}` : "");
    // a rental league: what's left of a player's deal (starts, and weeks on his clock); all-season players show nothing
    const dealText = (p) => {
      const lf = p && L().settings.rental ? G.leaseLeft(L(), p.id) : null;
      return lf ? `${lf.starts} of ${lf.of} start${lf.of === 1 ? "" : "s"} left${lf.weeks != null && !lf.toEnd ? `, ${lf.weeks} wk${lf.weeks === 1 ? "" : "s"}` : ""}` : "";
    };
    const dealTag = (p) => {
      if (!L().settings.rental || !p) return "";
      const lf = G.leaseLeft(L(), p.id);
      if (!lf) return "";
      const last = lf.starts <= 1 || (lf.weeks != null && lf.weeks <= 1);
      return ` <span class="deal${last ? " last" : ""}" title="${lf.used} of ${lf.of} starts used${lf.last != null ? (lf.toEnd ? ". His clock runs to the end of the season" : `. His clock runs through week ${lf.last}`) : ""}. A start counts when a week ends with him in your lineup.">${lf.starts} of ${lf.of} start${lf.of === 1 ? "" : "s"} left${lf.weeks != null ? ` · ${lf.weeks} wk${lf.weeks === 1 ? "" : "s"}` : ""}</span>`;
    };
    function hcBar(id) {
      const h = L().settings.hardCap;
      if (!h) return "";
      const pay = G.payroll(L(), ctx, id), room = h.line - pay, exp = L().rosters[id].map((x) => ctx.byId[x]).filter((p) => S.expiring(p));
      // near the line, a tenth of a million: "$357.2M of the $357.5M line", not "$357M of the $358M line" with room left
      const mm = (x) => (Math.abs(room) < 10e6 && Math.abs(x) >= 100e6 ? `$${(x / 1e6).toFixed(1)}M` : S.money(x));
      return `<div class="pkd-money hc-bar${room < 0 ? " over" : ""}"><span><b>${mm(pay)}</b> of the ${mm(h.line)} line</span><span>${room < 0 ? `<b class="loss">${S.money(-room)} over</b>: no adds until you're back under` : `${S.money(room)} room`}</span>${exp.length ? `<span class="ps">${exp.length} contract${exp.length === 1 ? "" : "s"} expiring this season${L().settings.dynasty ? ": re-sign or let go when it ends" : ""}</span>` : ""}</div>`;
    }
    /* A rental league: your rentals, scarcest first, and this week's call. The call is the bots' own rule (G.rentalSits):
       a rental with fewer starts left than weeks is scarce, and you sit the scarcest while your lineup without them still
       projects ahead of the team you play. Rentals leaving soon wear the gold chip. */
    function rentCard(id, w, lu, game, locked) {
      if (!L().settings.rental || !isMe(id) || over() || G.offseason(L())) return "";
      const ps = L().rosters[id].map((x) => ctx.byId[x]).filter((p) => p && G.leaseLeft(L(), p.id));
      if (!ps.length) return "";
      const left = G.totalWeeks(L()) - w + 1, playoffs = w > L().settings.weeks;
      const lfOf = (p) => G.leaseLeft(L(), p.id, w), wks = (lf) => (lf.weeks != null ? lf.weeks : left);
      const ratio = (p) => { const lf = lfOf(p); return lf.starts / Math.max(1, wks(lf)); };
      ps.sort((a, b) => ratio(a) - ratio(b) || (b.v || 0) - (a.v || 0));
      const scarce = ps.filter((p) => { const lf = lfOf(p); return lf.starts < wks(lf); });
      const opp = game ? T(game.a === id ? game.b : game.a).name : null;
      const names = (xs) => { const n = xs.map((p) => `<b>${esc(p.n)}</b>`); return n.length < 2 ? n.join("") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`; };
      const inLu = new Set(lu.filter(Boolean));
      const sit = !playoffs && opp ? G.rentalSits(L(), ctx, id, w) : [];
      const sitPs = sit.map((x) => ctx.byId[x]).filter(Boolean), starting = sitPs.filter((p) => inLu.has(p.id));
      let call, btn = "";
      if (playoffs) call = `Playoffs: every start goes${L().settings.rental.playoffs === "stop" ? ", and the clocks are stopped" : ""}. Play your best lineup.`;
      else if (!opp) call = "No game this week, so there's nothing to save starts for.";
      else if (sitPs.length) {
        call = `You project ahead of ${esc(opp)} without ${names(sitPs)}. Sit ${sitPs.length === 1 ? "him" : "them"} this week to save ${sitPs.length === 1 ? "his starts" : "their starts"} for a week you need ${sitPs.length === 1 ? "him" : "them"}.`;
        if (!starting.length) call += ` ${sitPs.length === 1 ? "He's" : "They're"} already on your bench.`;
        else if (!locked && !G.daily(L())) btn = `<button type="button" class="btn sm go" data-rentsit="${esc(sit.join(","))}">Sit ${sitPs.length === 1 ? "him" : "them"}</button>`;
        else if (G.daily(L())) call += " Keep them out of your lineup every day this week: a start counts once if he plays any day.";
      } else if (scarce.length) call = `Start your rentals: without ${names(scarce.slice(0, 2))} you don't project ahead of ${esc(opp)}.`;
      else call = "Every rental has a start for each week he has left, so play them all.";
      const row = (p) => {
        const lf = lfOf(p), tight = lf.starts < wks(lf);
        const note = sit.includes(p.id) ? (inLu.has(p.id) ? `<span class="tag">Sit</span>` : `<span class="ps">Saved</span>`) : !inLu.has(p.id) ? `<span class="ps">Bench</span>` : tight ? `<span class="ps">Scarce</span>` : "";
        return `<li style="grid-template-columns:minmax(0,1fr) auto;align-items:center;padding:8px 16px"><span data-player="${esc(p.id)}" style="cursor:pointer;min-width:0">${pname(sport, p, "")}</span><span class="rent-r">${dealTag(p).trim()}${note}</span></li>`;
      };
      const soon = ps.filter((p) => { const lf = lfOf(p); return lf.starts <= 1 || (lf.weeks != null && lf.weeks <= 1 && !lf.toEnd); }).length;
      return `<div class="card rent-card"><div class="mod-h"><h2>Your rentals</h2><span class="ps">${ps.length} on deals${soon ? `, ${soon} leaving soon` : ""}</span><a href="#players/market">Rental market</a></div>
        <div class="alert rent-call"><span>${call}</span>${btn}</div>
        <ul class="feed">${ps.map(row).join("")}</ul>
        <p class="ps" style="padding:0 16px 12px">A start counts when a week ends with him in your lineup. When his starts or his clock run out, he goes back on waivers.</p></div>`;
    }
    function rosterPage(arg) {
      const id = arg !== "" && arg != null && L().teams[+arg] ? +arg : me() != null ? me() : 0;
      if (arg !== "" && arg != null && !L().teams[+arg]) badLink(`There's no team ${arg} in this league, so here's ${isMe(id) ? "yours" : T(id).name}.`);
      const mine = isMe(id);
      rosterTeam = id;
      // between seasons the roster shows (and edits) the lineup it'll carry into next season
      const w = G.offseason(L()) ? L().week : ui.week && ui.week >= L().week ? ui.week : curWeek();
      const slots = L().settings.lineup;
      const game = !over() && !gl() ? findGame(w, id) : null;
      const brow = gl() && !over() && G.isAlive(L(), id) && w === L().week ? blockRow(w, id) : null;
      const side = game ? (game.a === id ? game.ta : game.tb) : null;
      // best ball shows the lineup that is counting right now; otherwise the lineup that's set
      const day = rosterDay(w), today = G.daily(L()) && w === L().week ? G.dayIdx(L(), w, now()) : null;
      const lu = (bb() && w === L().week && (brow ? brow.lineup : side && side.lineup)) || G.lineupFor(L(), ctx, id, w, day);
      const ptsOf = (pid) => {
        const v = brow ? (brow.players || {})[pid] : side ? (side.players || {})[pid] : null;
        if (v != null || !bb() || !pts() || w !== L().week || !ctx.byId[pid]) return v;
        return G.playerWeek(L(), ctx, ctx.byId[pid], w, frac(w)).pts;   // best ball: the bench scores too, it just doesn't count
      };
      const wk = G.WEEK[sport.key] || { weeks: 20 };
      // this week: what he should finish with (so far plus what's left); next week: his projection for it
      const soFar = (p) => { const v = ptsOf(p.id); return v != null ? v : frac(w) > 0 ? G.playerWeek(L(), ctx, p, w, frac(w)).pts || 0 : 0; };   // bench players too
      // a starter's projection counts his slot's weight too (a showdown captain's 1.5x)
      const projOf = (p) => { if (!pts()) return null; const m = G.slotMult(L(), lu.indexOf(p.id), p.id); return w === curWeek() ? soFar(p) + (projFor(p, soFar(p), w) - soFar(p)) * m : (p.v / wk.weeks) * m; };
      const ir = L().ir[id] || [], irMax = G.irSlots(L()), alive = G.isAlive(L(), id), taxi = G.taxiOf(L(), id), txMax = G.taxiSlots(L());
      const moving = ui.moving && L().rosters[id].includes(ui.moving) && !G.held(L(), id).includes(ui.moving) ? ctx.byId[ui.moving] : null;
      const movingSlot = moving ? lu.indexOf(moving.id) : -1;
      const locked = G.lineupLocked(L(), w, now()) || bb() || !alive || (today != null && day < today);
      // a player whose game has started (real leagues): he stays put, in the lineup or on the bench. With daily
      // lineups only today's games lock anyone; a later day is open
      const pl = (p) => !!p && !(today != null && day > today) && G.isLocked(L(), p, w, now());
      const fitsSlot = (i) => moving && i != null && S.fits(sport, moving, slots[i]) && !pl(lu[i] && ctx.byId[lu[i]]);
      // where the player being moved can go: an open or filled starting slot he fits, or a bench player who fits his slot
      const targetFor = (p, i) => {
        if (!moving || p === moving) return "";
        if (i != null) return fitsSlot(i) ? `<button class="btn xs go" data-here="${i}">${p ? "Swap" : "Move here"}</button>` : "";
        return p && movingSlot >= 0 && S.fits(sport, p, slots[movingSlot]) && !pl(p) ? `<button class="btn xs go" data-swapb="${esc(p.id)}" data-slot="${movingSlot}">Swap</button>` : "";
      };
      const actsFor = (p, onIR, onTaxi) => {
        if (!p) return "";
        if (onTaxi) return mine && alive && !over() ? `<button class="btn xs go" data-promote="${esc(p.id)}" title="Move up to the active roster for good">Promote</button>` : !mine && canTrade() ? `<button class="btn icon trade" data-trade="${id}" data-want="${esc(p.id)}" aria-label="Trade for ${esc(p.n)}" title="Trade for">&#8644;</button>` : "";
        if (!mine) return canTrade() ? `<button class="btn icon trade" data-trade="${id}" data-want="${esc(p.id)}" aria-label="Trade for ${esc(p.n)}" title="Trade for">&#8644;</button>` : "";
        if (!alive || (over() && !G.offseason(L()))) return "";
        if (onIR) return `<button class="btn xs${G.irEligible(p) ? "" : " go"}" data-activate="${esc(p.id)}">Activate</button>`;
        if (moving) return "";
        // locked: a starter can't leave the lineup (no IR, no drop); a locked bench player can still be dropped or stashed
        const lockedIn = pl(p) && lu.includes(p.id);
        if (lockedIn) return `<span class="lk-tag" title="His game has started. He's locked in until the week ends.">${LOCK}Locked</span>`;
        const irBtn = G.irEligible(p) && ir.length < irMax ? `<button class="btn xs" data-toir="${esc(p.id)}" title="Move to injured reserve">IR</button> ` : "";
        const txBtn = txMax && taxi.length < txMax && !lu.includes(p.id) && G.taxiEligible(L(), ctx, p.id) ? `<button class="btn xs" data-totaxi="${esc(p.id)}" title="Stash him on the taxi squad">Taxi</button> ` : "";
        return `${irBtn}${txBtn}${!locked && !pl(p) ? `<button class="btn xs hide-s" data-move="${esc(p.id)}">Move</button>` : ""}${L().settings.frozen ? "" : ` <button class="btn xs warn hide-s" data-drop="${esc(p.id)}" aria-label="Drop ${esc(p.n)}">Drop</button>`}`;
      };
      const blocked = new Set(L().settings.trades === false ? [] : G.blockOf(L(), ctx, id));
      const row = (slotLabel, p, i, onIR, onTaxi, grp) => {
        const can = mine && !locked && p && !onIR && !onTaxi && !pl(p);
        const tgt = targetFor(p, i);
        const on = fitsSlot(i) ? " on" : "";
        const cpt = slotLabel === "CPT" ? " cpt" : "";
        // while moving, a highlighted slot does the move (the same as its Swap button); any other slot cancels it
        const tgtAttr = moving && p !== moving ? (i != null && fitsSlot(i) ? `data-here="${i}"` : tgt && i == null ? `data-swapb="${esc(p.id)}" data-slot="${movingSlot}"` : `data-move=""`) : "";
        const slotEl = moving && tgtAttr && (can || (i != null && fitsSlot(i))) ? `<button type="button" class="slot slotbtn${on}${cpt}" ${tgtAttr} title="${tgtAttr === 'data-move=""' ? "Cancel the move" : `Move ${esc(moving.n)} here`}">${esc(slotLabel)}</button>`
          : can ? `<button type="button" class="slot slotbtn${on}${cpt}" data-move="${moving && p === moving ? "" : esc(p.id)}" title="${moving && p === moving ? "Cancel the move" : `Move ${esc(p.n)}`}">${esc(slotLabel)}</button>`
          : `<span class="slot${on}${cpt}${onIR ? " ir" : ""}${pl(p) && !onIR && !onTaxi ? " lk" : ""}"${pl(p) && !onIR && !onTaxi ? ` title="${esc(p.n)}'s game has started: locked until the week ends"` : ""}>${pl(p) && !onIR && !onTaxi ? LOCK : ""}${esc(slotLabel)}</span>`;
        const cls = [moving && p === moving ? "me" : "", tgt ? "tgt" : "", onIR ? "irrow" : ""].filter(Boolean).join(" ");
        // drag and drop: a starter, bench or IR player can be dragged; every slot, the bench and IR take drops
        const drag = mine && alive && (!over() || G.offseason(L())) && p && !onTaxi && (onIR || !locked) && (onIR || !pl(p)) ? ` data-dg="${esc(p.id)}" data-from="${onIR ? "ir" : i != null ? "s" + i : "bn"}"` : "";
        const zone = i != null ? (pl(p) ? "" : ` data-dz="s${i}"`) : onIR ? ` data-dz="ir"` : onTaxi ? "" : ` data-dz="bn"${p && !pl(p) ? ` data-dzp="${esc(p.id)}"` : ""}`;
        return `<tr class="${cls}"${drag}${zone}><td class="c" style="width:86px;white-space:nowrap">${drag ? `<span class="grip" aria-hidden="true"></span>` : ""}${slotEl}</td><td class="nm">${p ? `<span data-player="${esc(p.id)}" style="cursor:pointer">${pname(sport, p, `${esc(p.prank)}${hcSal(p)}${dealTag(p)}${onIR && !G.irEligible(p) ? `, <span class="win">healthy</span>` : ""}${blocked.has(p.id) ? `, <span class="blk-tag">on the block</span>` : ""}${heistTag(p)}`)}</span>${!onIR && !onTaxi && w === curWeek() && gameChip(p, w) ? `<div class="gmr">${gameChip(p, w)}</div>` : ""}` : `<span class="ps">${onIR ? "Open for a player who's out or on IR" : onTaxi ? "Open for a rookie" : L().heist && i != null ? "Open: stolen in the heist. Add a free agent here" : "Empty"}</span>`}</td>
          ${grp ? rvCols(grp).map((c) => `<td class="${c.cls || "r num"}">${p ? c.cell(p, onIR, onTaxi) : ""}</td>`).join("") : `<td class="r num">${p ? `<span class="ps">#${p.rank}</span>` : ""}</td><td class="r num hide-s">${p ? esc(p.prank || "") : ""}</td>`}
          <td class="r act">${tgt || actsFor(p, onIR, onTaxi)}</td></tr>`;
      };
      /* The roster, Yahoo's way: a table for each group of positions (hitters and pitchers, skaters and goalies; one
         table for hoops and football), each with its own stat columns, and a view switch: this week (first in a points
         league), the season's stats, projections, ranks, keeper costs (keeper leagues). */
      const groupKeys = sport.groups ? Object.keys(sport.groups) : ["all"];
      const views = rosterViews();
      const view = views.some((v) => v[0] === ui.rview) ? ui.rview : views[0][0];
      const grpOfSlot = (sl) => (sport.groups ? U.slotGroup(sport, sl) : "all");
      const grpOf = (p) => (sport.groups ? U.playerGroup(sport, p) : "all");
      function rvCols(grp) {
        const line = (c) => (view === "proj" ? "p" + c.line : c.line);
        const one = grp === "all";   // a sport with one table (hoops, football): its columns carry their own games played
        const cats = U.statColumns(sport, L().scoring).filter((c) => (one ? !c.posOnly : c.group === grp && c.col !== "gp"))
          // a points league sees fantasy points a game beside the real stats
          .concat(pts() && !U.statColumns(sport, L().scoring).some((c) => c.fpg) ? [{ fpg: true, label: "FP/G", title: "Fantasy points per game", fmt: (x) => (x == null ? "" : x.toFixed(1)) }] : []);
        if (view === "week" && pts()) return [
          { h: "Pts", title: w === curWeek() ? "Points this week so far" : "Points this week", cell: (p, onIR, onTaxi) => { if (onIR || onTaxi) return ""; const v = ptsOf(p.id); return v != null ? `<b>${fmtS(v)}</b>` : frac(w) > 0 ? `<span class="ps" title="On the bench: doesn't count">${fmtS(soFar(p))}</span>` : `<span class="ps">-</span>`; } },
          { h: "Proj", title: w === curWeek() ? "Projected finish this week" : "Projected points this week", cell: (p, onIR, onTaxi) => (onIR || onTaxi ? "" : fmtS(projOf(p))) },
          { h: "FP/G", title: "Fantasy points per game this season", cls: "r num hide-s", cell: (p) => (p.fpg != null ? p.fpg.toFixed(1) : `<span class="ps">-</span>`) },
          { h: "Rank", title: "Overall rank by value over replacement", cls: "r num hide-s", cell: (p) => `<span class="ps">#${p.rank}</span>` },
        ];
        // games played first: what the rest of the line is out of
        const gp = { h: "GP", title: view === "proj" ? "Projected games" : "Games played", cls: "r num hide-s", cell: (p) => { const col = sport.gamesCol || "g", v = view === "prev" ? U.prevStat(sport, p, { line: grp, col }) : S.stat(sport, p, line({ line: grp }), col); return v == null ? `<span class="ps">-</span>` : String(Math.round(v)); } };
        const lead = one ? [] : [gp];
        const hideS = (c) => (c.hide === "s" || c.col === "gp" || c.col === "g" ? " hide-s" : "");
        if (view === "prev") return lead.concat(cats.map((c) => ({ h: c.label, title: c.title, cls: `r num${hideS(c)}`, cell: (p) => { const v = U.prevStat(sport, p, c); return v == null ? `<span class="ps">-</span>` : c.fmt(v); } })));
        // a stat that isn't his position's (a receiver's passing yards) is a dash, and a zero is faint, so his own line reads
        const offPos = (p, c) => !!(c.pos && !S.positions(p).some((x) => c.pos.includes(x)));
        if (view === "recent") return [{ h: "GP", title: "Games played in these weeks", cls: "r num hide-s", cell: (p) => { const rp = recentOf(p); const k = Object.keys(rp.l).find((x) => (sport.data.lines[x].cols || []).some((c) => c === "gp" || c === (sport.gamesCol || "g"))); if (!k) return `<span class="ps">0</span>`; const cs = sport.data.lines[k].cols, i = cs.indexOf(cs.includes("gp") ? "gp" : sport.gamesCol || "g"); return String(Math.round(rp.l[k][i] || 0)); } }]
          .concat(pts() ? [{ h: "FPTS", title: "Fantasy points in these weeks", cls: "r num", cell: (p) => { const rp = recentOf(p); return rp.fpts == null ? `<span class="ps">-</span>` : `<b>${rp.fpts.toFixed(1)}</b>`; } }] : [])
          .concat(cats.filter((c) => !(one && (c.col === "gp" || c.col === "g")) && !(pts() && c.fpts)).map((c) => ({ h: c.label, title: c.title, cls: `r num${c.hide === "s" ? " hide-s" : ""}`, cell: (p) => { if (offPos(p, c)) return `<span class="ps">-</span>`; const rp = recentOf(p); if (!rp.recent) return `<span class="ps">-</span>`; const v = U.statCell(sport, rp, c); return v == null ? `<span class="ps">-</span>` : v === 0 && !c.fpts && !c.fpg ? `<span class="zero">${c.fmt(v)}</span>` : c.fmt(v); } })));
        if (view === "stats" || view === "proj") return lead.concat(cats.map((c) => ({ h: c.label, title: c.title, cls: `r num${hideS(c)}`, cell: (p) => { if (offPos(p, c)) return `<span class="ps">-</span>`; const v = U.statCell(sport, p, Object.assign({}, c, { line: line(c) })); return v == null ? `<span class="ps">-</span>` : v === 0 && !c.fpts && !c.fpg ? `<span class="zero">${c.fmt(v)}</span>` : c.fmt(v); } })));
        if (view === "ranks") {
          // another site's ranks for the season just played (L.ext.ranks: Yahoo's preseason and final ranks, % rostered)
          const ext = (L().ext && L().ext.ranks) || null, xr = (p) => (ext && ext[p.id]) || {}, src = (L().ext && L().ext.source) || "";
          const yr = Number(L().season) || "", num = (v) => (v != null ? `#${v}` : `<span class="ps">-</span>`);
          // in season: where he ranks now, on this season so far and overall, and at his position
          if (!over() && !G.offseason(L())) return [
            { h: "Overall", title: "Rank by value over replacement: this season's pace blended with the projection", cell: (p) => num(p.rank) },
            { h: "Pos", title: "Rank at his position", cell: (p) => esc(p.prank || "") },
            { h: "Season", title: "Rank on this season's stats so far, in this league's scoring", cls: "r num hide-s", cell: (p) => num(p.crank) },
          ].concat(sport.market && Object.values(ctx.byId).some((x) => x.mk && x.mk.own != null) ? [{ h: "% Ros", title: "Rostered in ESPN leagues", cls: "r num hide-s", cell: (p) => (p.mk && p.mk.own != null ? `${Math.round(p.mk.own)}%` : `<span class="ps">-</span>`) }] : []);
          const own = ext && Object.values(ext).some((r) => r.own != null) ? (p) => xr(p).own : sport.market && Object.values(ctx.byId).some((x) => x.mk && x.mk.own != null) ? (p) => (p.mk ? p.mk.own : null) : null;
          return [].concat(
            ext ? [{ h: `${yr} pre`, title: `${src} preseason rank, ${yr}`, cell: (p) => num(xr(p).pre) }] : [],
            [{ h: `${yr} final`, title: ext ? `${src} rank for the ${yr} season` : `Rank on ${yr} stats in this league's categories`, cell: (p) => num(ext && xr(p).szn != null ? xr(p).szn : p.crank) }],
            [{ h: `${yr ? yr + 1 : "Next"} proj`, title: "Rank on next season's projections in this league's categories", cell: (p) => num(p.rank) }],
            [{ h: "Pos", title: "Rank at his position on next season's projections", cell: (p) => esc(p.prank || "") }],
            own ? [{ h: "% Ros", title: ext ? `Rostered in ${src} leagues` : "Rostered in ESPN leagues", cls: "r num hide-s", cell: (p) => { const v = own(p); return v != null ? `${Math.round(v)}%` : `<span class="ps">-</span>`; } }] : []);
        }
        // two lines each, like the player's name and position: how he got here and when, then what he'd cost and how
        // long he's been kept
        if (view === "keep") return [
          { h: "Acquired", title: "How he joined this team", cls: "two-h", cell: (p) => acqCell(p) },
          { h: `${nextYear()} cost`, title: "What he'd cost to keep next season", cls: "two-h", cell: (p) => keepCell(p) },
        ];
        // this week: his games so far and to come
        return [{ h: "This week", cls: "", cell: (p, onIR, onTaxi) => (onIR || onTaxi ? "" : lineupChip(p, w) + (gameChip(p, w) || `<span class="ps">No games</span>`)) }];
      }
      const nextYear = () => (Number(L().season) ? Number(L().season) + 1 : "Next");
      const two = (a, b) => `<span class="two"><b>${a}</b><small>${b}</small></span>`;
      function keepCell(p) {
        const Z = window.FK.season; if (!Z) return "";
        const c = Z.keeperCost(L(), p.id), yrs = ((L().keepInfo || {})[p.id] || {}).years || 0;
        if (c.no) return c.no === "late" ? `<span class="two"><span class="tag inel" title="${esc(c.label || "Added after the keeper cutoff")}">Ineligible</span><small>${esc((c.label || "Added after the cutoff").replace(/, can't be kept$/, ""))}</small></span>` : two(c.no === "expired" ? "Deal up" : "Can't keep", c.no === "done" ? "Kept the limit" : c.no === "expired" ? "Back in the auction" : "Not keepable");
        // an auction keeper's years kept ride on his sale (c.kept is the year keeping him again would be); a contract
        // shows what's left on his deal
        const n = c.kept != null ? c.kept - 1 : yrs, kept = n ? `${n} year${n > 1 ? "s" : ""} kept` : "Never kept";
        if (c.years != null) return two(`$${c.price}`, `${c.years} year${c.years > 1 ? "s" : ""} left`);
        return c.round != null ? two(`Round ${c.round}`, kept) : c.price != null ? two(`$${c.price}`, kept) : "";
      }
      function acqCell(p) {
        const a = acquiredOf(p.id, rosterTeam);
        if (!a) return `<span class="ps">-</span>`;
        const D = L().draft, i = (a.how === "Drafted" || a.how === "Kept") && D && Array.isArray(D.board) ? D.board.findIndex((y) => y && y.pid === p.id && y.team === rosterTeam) : -1;
        if (i >= 0) { const n = D.teams.length, yr = L().season || ""; return two(a.how, `Pick ${Math.floor(i / n) + 1}.${String(i % n + 1).padStart(2, "0")}${yr ? ` in ${esc(String(yr))}` : ""}`); }
        return two(esc(a.how), a.detail);
      }
      const starters = slots.map((s, i) => row(s, lu[i] ? ctx.byId[lu[i]] : null, i, false)).join("");
      const benchIds = L().rosters[id].filter((x) => !lu.includes(x) && !ir.includes(x) && !taxi.includes(x));
      const bench = benchIds.map((x) => ctx.byId[x]).filter(Boolean).sort((a, b) => a.rank - b.rank).map((p) => row("BN", p, null, false)).join("") || `<tr><td colspan="6" class="empty">No one on the bench.</td></tr>`;
      const txRows = txMax ? taxi.map((x) => row("TX", ctx.byId[x], null, false, true)).join("") + Array.from({ length: Math.max(0, txMax - taxi.length) }, () => row("TX", null, null, false, true)).join("") : "";
      const irRows = irMax ? ir.map((x) => row("IR", ctx.byId[x], null, true)).join("") + Array.from({ length: Math.max(0, irMax - ir.length) }, () => row("IR", null, null, true)).join("") : "";
      function groupedTables() {
        const tbl = (grp, title) => {
          const cols = rvCols(grp), n = 3 + cols.length;
          const st = slots.map((sl, i) => [sl, i]).filter(([sl]) => grpOfSlot(sl) === grp).map(([sl, i]) => row(sl, lu[i] ? ctx.byId[lu[i]] : null, i, false, false, grp)).join("");
          const bn = benchIds.map((x) => ctx.byId[x]).filter((p) => p && grpOf(p) === grp).sort((a, b) => a.rank - b.rank).map((p) => row("BN", p, null, false, false, grp)).join("");
          return `<div class="table-wrap rtab"><table class="t roster"><thead><tr><th class="c">Slot</th><th>${title}</th>${cols.map((c) => `<th class="${c.cls || "r num"}"${c.title ? ` title="${esc(c.title)}"` : ""}>${esc(c.h)}</th>`).join("")}<th class="act"></th></tr></thead>
            <tbody>${st}<tr class="sec" data-dz="bn"><td colspan="${n}">Bench</td></tr>${bn || `<tr data-dz="bn"><td colspan="${n}" class="empty">No ${grp === "all" ? "one" : U.groupLabel(sport, grp).toLowerCase()} on the bench.</td></tr>`}</tbody></table></div>`;
        };
        const ipLine = (() => {
          if (!L().settings.minIP || over() || w !== L().week) return "";
          const tw = G.teamWeek(L(), ctx, id, w, frac(w)), c = (tw.parts || {}).era, ip = c ? c[1] : 0, need = L().settings.minIP, ok = ip >= need;
          return `<div class="ipbar${ok ? " ok" : ""}"><span><b>${(Math.floor(ip) + Math.round((ip % 1) * 3) / 10).toFixed(1)}</b> of ${need} innings this week${ok ? ". The minimum's in." : `. Short of ${need}, you lose ERA and WHIP.`}</span><i style="--p:${Math.min(100, Math.round((ip / need) * 100))}%"></i></div>`;
        })();
        const irT = irMax ? `<div class="table-wrap rtab"><table class="t roster"><thead><tr><th class="c">Slot</th><th>Injured reserve, ${ir.length} of ${irMax}</th><th class="r num">Rank</th><th class="r num hide-s">Pos</th><th class="act"></th></tr></thead><tbody data-dz="ir">${irRows}</tbody></table></div>` : "";
        const txT = txMax ? `<div class="table-wrap rtab"><table class="t roster"><thead><tr><th class="c">Slot</th><th>Taxi squad, ${taxi.length} of ${txMax}</th><th class="r num">Rank</th><th class="r num hide-s">Pos</th><th class="act"></th></tr></thead><tbody>${txRows}</tbody></table></div>` : "";
        const recentBar = view === "recent" ? (() => {
          const ws = recentWeeks(recentSpan()), md2 = (t) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
          const from = ws.length ? G.weekStart(L(), ws[ws.length - 1]) : null, to = ws.length ? Math.min(now(), G.weekStart(L(), ws[0] + 1) - 864e5) : null;
          return `<div class="row rc-bar"><div class="seg sm" role="group" aria-label="How far back">${RECENT.map(([k, n]) => `<button type="button" data-rspan="${k}" aria-pressed="${k === recentSpan()}">${n}</button>`).join("")}</div><span class="ps">${from ? `${md2(from)} to ${md2(to)}, from the box scores${pts() ? "" : ". Rates are for these weeks only"}.` : "No games yet."}</span></div>`;
        })() : "";
        return `<div class="seg rv" role="group" aria-label="Roster view">${views.map(([k, n]) => `<button type="button" data-rview="${k}" aria-pressed="${k === view}">${/ stats$/.test(n) ? `<span class="lng">${esc(n)}</span><span class="sht">${esc(n.replace(/ stats$/, ""))}</span>` : esc(n)}</button>`).join("")}</div>${recentBar}
          ${groupKeys.map((g) => tbl(g, g === "all" ? "Player" : U.groupLabel(sport, g))).join("")}${ipLine}${irT}${txT}`;
      }
      const weeks = [curWeek()].concat(curWeek() < G.totalWeeks(L()) ? [curWeek() + 1] : []);
      const claims = mine ? L().claims.filter((c) => c.team === id && c.status === "open") : [];
      return `<div class="wrap page roster-pg">${teamHead(id)}
        ${hcBar(id)}
        ${G.daily(L()) && !over() ? dayTabs(w, day, today) : ""}
        <div class="row wk-bar" style="flex-wrap:wrap${pre() ? ";display:none" : ""}">${weeks.length > 1 ? `<div class="seg" role="group" aria-label="Week">${weeks.map((x) => `<button type="button" data-week="${x}" aria-pressed="${x === w}">${weekLabel(x)}${x === L().week ? `<span class="wk-sfx">${now() < L().start ? ", upcoming" : ", now"}</span>` : ""}</button>`).join("")}</div>` : ""}
          ${game ? `<a class="pill wk-vs" href="${matchHref(w, game.i)}" style="text-decoration:none"><span class="vs-n">vs ${esc(T(game.a === id ? game.b : game.a).name)}</span>${w === L().week && frac(w) > 0 ? `<span class="vs-s">: ${fmtS(game.a === id ? game.sa : game.sb)} to ${fmtS(game.a === id ? game.sb : game.sa)}</span>` : ""}</a>` : ""}
          ${brow ? `<a class="pill" href="#matchup/${w}" style="text-decoration:none">${fmtS(brow.score)}, ${ord(brow.rank)} of ${L().alive.length}, ${pct(brow.chop)} to be chopped</a>` : ""}
          <span class="grow"></span>${mine && !over() && !bb() ? `<button class="btn sm autost${T(id).autoStart ? " on" : ""}" data-autostart aria-pressed="${!!T(id).autoStart}" title="${G.daily(L()) ? "Each day, starts your players with a game, best first, unless you've set that day yourself" : "Each week, starts your players with games, best first, unless you've set that week yourself"}"><i aria-hidden="true"></i>Auto-start</button>` : ""}${mine && !locked && !moving && hasGames(id, w) ? `<button class="btn sm" data-optimize="active" title="${G.daily(L()) ? "Starts everyone with a game that day" : "Starts everyone with a game this week"}, best first, and sits the rest"><span class="hide-xs">Start active players</span><span class="show-xs">Start active</span></button>` : ""}${mine && !locked && !moving ? `<button class="btn sm" data-optimize><span class="hide-xs">Start my best lineup</span><span class="show-xs">Best lineup</span></button>` : ""}</div>
        ${moving ? `<div class="movebar" role="status"><span>Moving <b>${esc(moving.n)}</b>. Pick a highlighted spot${movingSlot >= 0 ? ", or swap with a bench player" : ""}.</span><span class="grow"></span>${movingSlot >= 0 ? `<button class="btn sm" data-here="BN">To bench</button>` : ""}<button class="btn sm" data-move="">Cancel</button></div>` : ""}
        ${gl() && !alive ? `<div class="banner loss"><b>Chopped in week ${(L().chopped.find((c) => c.team === id) || {}).week}.</b> <span class="muted">This roster went back on waivers.</span></div>` : ""}
        ${mine && L().settings.frozen && L().heist && L().rosters[id].length < G.maxRoster(L()) && !over() ? `<div class="alert"><span>A steal left a spot open in your lineup. Pick up a free agent for it before his game starts: he scores normal points.</span><a class="btn sm go" href="#players/fa">Free agents</a></div>` : ""}
        ${rentCard(id, w, lu, game, locked)}
        ${claims.length ? `<div class="card"><div class="mod-h"><h2>Pending waiver claims</h2><span class="ps">${esc(claimsRun())}</span><a href="#players/claims">All claims</a></div>${claimList(claims)}</div>` : ""}
        ${groupedTables()}
        ${mine ? `<p class="ps">${bb() ? "Best ball: there's no lineup to set. Each week your best possible lineup scores, picked from what your players actually did." : !alive ? "" : G.offseason(L()) ? "Between seasons your roster stays open: drag a player or tap his slot to move him, and bring players off IR. Nothing counts until next season." : locked ? "This week is locked." : w === L().week && frac(w) > 0 ? `Drag a player onto a slot, or tap a slot, to move him. ${L().kick ? (S.football(sport) ? "Players lock when their game kicks off." : "Players lock for the week when their team's first game starts.") : `${weekLabel(w)} is under way; in this demo a change counts for the whole week.`} Starters left empty score nothing.` : `Drag a player onto a slot, or tap a slot, to move him. ${L().settings.real ? (S.football(sport) ? "Each player locks when his game kicks off" : "Each player locks for the week when his team's first game starts") : `${weekLabel(w)} lineups lock when it starts`}, and starters left empty score nothing.`}${irMax && alive ? " Drag a player who's out onto injured reserve to open a spot; IR spots don't count against your roster." : ""}${txMax && alive ? " Neither do taxi spots: stash rookies there, and promote one when he's ready to play. A promotion is for good." : ""}</p>` : ""}</div>`;
    }
    // Pending claims with their bids, each one cancellable.
    function claimList(list) {
      const mid = me(), faab = L().settings.waivers === "faab";
      const order = G.myClaims(L(), mid).filter((c) => list.includes(c));
      const canSwap = (a, b) => a && b && (!faab || a.bid === b.bid);
      return `<ul class="feed clms">${order.map((c, i) => `<li class="clm"><span class="n" title="Runs ${ord(i + 1)} of your claims">${i + 1}</span><div class="what">${U.txLine(sport, "add", ctx.byId[c.add])}${c.drop ? U.txLine(sport, "drop", ctx.byId[c.drop]) : ""}</div>${faab ? `<b class="dollar">$${c.bid}</b>` : "<span></span>"}<div class="ca">${order.length > 1 ? `<span class="ordb"><button type="button" class="btn icon xs" data-cup="${c.id}" aria-label="Run this claim earlier"${canSwap(order[i - 1], c) ? "" : " disabled"}>&#9650;</button><button type="button" class="btn icon xs" data-cdown="${c.id}" aria-label="Run this claim later"${canSwap(c, order[i + 1]) ? "" : " disabled"}>&#9660;</button></span>` : ""}<button class="btn sm" data-editclaim="${c.id}">${faab ? "Edit bid" : "Edit"}</button><button class="btn sm ghost" data-unclaim="${c.id}">Cancel</button></div></li>`).join("")}</ul>
        ${order.length > 1 ? `<p class="ps clm-note">${faab ? "Your claims run highest bid first. Among equal bids, the arrows set which runs first." : "Your claims run in this order, one each time your turn in the waiver line comes up."}</p>` : ""}`;
    }
    // What a player on waivers should cost: a fair range from his value, the league's budget and how much season is left.
    // Guillotine money is spent fast, so late in the season the same player costs a bigger share of what you have.
    function bidRange(p, tid) {
      const s = L().settings, have = T(tid).faab, min = s.minBid || 0;
      const total = Math.max(1, G.totalWeeks(L())), left = Math.max(1, total - L().week + 1), late = 1 - left / total, v = Math.max(1, p.$ || 1);
      // a depth add goes for a couple percent of a budget, a breakout starter for a quarter or more of it
      const good = Math.pow(Math.min(1, Math.max(0, v - 1) / 40), 0.8);
      const mid = gl() ? have * Math.max(0.01, Math.min(1, v / 45) * (0.06 + 0.8 * late * late)) : s.faab * (0.02 + 0.28 * good) * Math.sqrt(Math.max(0.3, left / total));
      const cl = (x) => Math.max(min, Math.min(have, Math.round(x)));
      // a rental league: what he's worth for the rest of the season, paid only for the deal each price buys (the bots'
      // own sums, draft.js rentalTop). Strong is the most that's worth paying: it stops short of a line not worth crossing
      if (s.rental) {
        const full = v * (s.faab / ((L().draft && L().draft.auction && L().draft.auction.budget) || 200)) * (left / total);
        const top = Math.max(min, F.rentalTop(G.rentalNow(L()), full, left, have));
        return { lo: cl(top * 0.5), mid: cl(top * 0.8), hi: cl(top), have, min };
      }
      return { lo: cl(mid * 0.6), mid: cl(mid), hi: cl(Math.max(mid * 1.6, mid + 2)), have, min };
    }
    // The last few winning bids in this league, the same position first, so a bid has something to go on.
    function recentWins(p) {
      const pos = S.positions(p)[0];
      const wins = L().tx.filter((x) => x.type === "waiver" && x.faab != null && x.adds && ctx.byId[x.adds[0]]).slice(-40).reverse();
      const pick = wins.filter((x) => S.positions(ctx.byId[x.adds[0]])[0] === pos).slice(0, 3);
      return (pick.length ? pick : wins.slice(0, 3)).map((x) => ({ p: ctx.byId[x.adds[0]], bid: x.faab, team: x.team, week: x.week, bids: x.bids }));
    }
    // A vampire's bite: one player to take from the victim, one of the vampire's own to give back.
    function biteDialog(id) {
      const b = (L().bites || []).find((x) => x.id === id && x.status === "open"), mid = me();
      if (!b) { U.toast("That bite is no longer open", true); return; }
      const like = b.like != null ? !!b.like : !!(L().settings.vampire && L().settings.vampire.samePos), room = L().rosters[mid].length - G.held(L(), mid).length < G.maxRoster(L());
      const off = new Set((b.protect || []).concat(b.by != null ? L().ir[b.victim] || [] : []));
      const theirs = L().rosters[b.victim].map((x) => ctx.byId[x]).filter(Boolean).sort((a, c) => off.has(a.id) - off.has(c.id) || a.rank - c.rank);
      const mine = L().rosters[mid].map((x) => ctx.byId[x]).filter(Boolean).sort((a, c) => c.rank - a.rank);
      const list = (ps, name) => `<div class="table-wrap" style="max-height:38dvh"><table class="t dense droplist"><tbody>${ps.map((q, i) => { const lock = name === "take" && off.has(q.id); return `<tr data-pos="${esc(S.positions(q)[0])}"${lock ? ' class="dim"' : ""}><td style="width:28px"><input type="radio" name="${name}" value="${esc(q.id)}" id="${name}${i}"${lock ? " disabled" : i === 0 && (name === "take" || !room) ? " checked" : ""}></td><td><label for="${name}${i}" style="cursor:pointer">${pname(sport, q, esc(q.prank))}</label></td><td class="r ps">${lock ? `<span class="tag">${(L().ir[b.victim] || []).includes(q.id) ? "IR" : "Protected"}</span>` : `#${q.rank}`}</td></tr>`; }).join("")}</tbody></table></div>`;
      const head = b.why === "robin" ? `Robin Hood: rob ${esc(T(b.victim).name)}` : b.why === "conquest" ? `The spoils: raid ${esc(T(b.victim).name)}` : `Bite ${esc(T(b.victim).name)}`;
      const why = b.why === "robin" ? `You had week ${b.week}'s lowest score and they had the highest. They keep their ${(b.protect || []).length} best.` : b.why === "conquest" ? `You beat them in week ${b.week}. They keep their ${(b.protect || []).length} best.` : b.why === "lowest" ? "The week's lowest scorer." : `You beat them in week ${b.week}.`;
      const verb = b.by != null ? (b.why === "robin" ? "Rob them" : "Take him") : "Bite";
      const Dl = U.dialog(`<h3 class="disp">${head}</h3><p class="ps" style="margin:0">${why} Take any one of their players${room ? "" : ` and give back one of yours${like ? " at the same position" : ""}`}. If you don't by ${esc(new Date(b.due).toLocaleString("en-US", { weekday: "long", hour: "numeric", minute: "2-digit" }))}, the best one is taken for you.</p>
        <form class="stack"><div class="cols2" style="gap:12px"><div class="field"><span class="lbl">Take from ${esc(T(b.victim).abbr)}</span>${list(theirs, "take")}</div>
        <div class="field"><span class="lbl">${room ? "Give back (optional: you have an open spot)" : "Give back"}</span>${list(mine, "give")}</div></div>
        <div class="acts"><button type="button" class="btn ghost" data-skipbite>${b.by != null ? "Pass" : "Skip this bite"}</button><span class="grow"></span><button type="button" class="btn" data-close>Later</button><button class="btn go">${verb}</button></div></form>`,
        (fd) => act(() => G.bite(L(), ctx, b.id, fd.get("take"), fd.get("give") || null, now()), `${(ctx.byId[fd.get("take")] || {}).n} is yours.`), { wide: true });
      // like for like: only the positions that match the player you're taking
      const sync = () => {
        if (!like) return;
        const on = Dl.querySelector('input[name="take"]:checked'), pos = on ? on.closest("tr").dataset.pos : null;
        Dl.querySelectorAll('input[name="give"]').forEach((r) => { const ok = r.closest("tr").dataset.pos === pos; r.disabled = !ok; r.closest("tr").classList.toggle("dim", !ok); if (!ok && r.checked) r.checked = false; });
        const first = Dl.querySelector('input[name="give"]:not([disabled])'); if (first && !Dl.querySelector('input[name="give"]:checked')) first.checked = true;
      };
      Dl.addEventListener("change", sync); sync();
      const sk = Dl.querySelector("[data-skipbite]");
      if (sk) sk.addEventListener("click", () => { Dl.close(); act(() => G.skipBite(L(), b.id, now()), b.by != null ? "Passed." : "Bite skipped."); });
    }
    // Who to drop when a full roster brings a player back from IR.
    function activateDialog(pid, taxi) {
      const mid = me(), p = ctx.byId[pid];
      const ros = L().rosters[mid].filter((x) => x !== pid && !G.held(L(), mid).includes(x)).map((x) => ctx.byId[x]).filter(Boolean).sort((a, b) => a.vor - b.vor);
      U.dialog(`<div class="pc-h">${U.playerAv(sport, p, "lg")}<div><h3 class="disp">${taxi ? "Promote" : "Activate"} ${esc(p.n)}</h3><div class="ps">Your roster is full, so someone has to go to make room.</div></div></div>
        <form class="stack"><div class="field"><span class="lbl">Drop</span><div class="table-wrap" style="max-height:44dvh"><table class="t dense droplist"><tbody>${ros.map((q, i) => `<tr><td style="width:28px"><input type="radio" name="drop" value="${esc(q.id)}" id="ad${i}"${i === 0 ? " checked" : ""}></td><td><label for="ad${i}" style="cursor:pointer">${pname(sport, q, esc(q.prank))}</label></td><td class="r ps">#${q.rank}</td></tr>`).join("")}</tbody></table></div></div>
        <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">${taxi ? "Promote" : "Activate"} and drop</button></div></form>`,
        (fd) => act(() => (taxi ? G.promote : G.activate)(L(), ctx, mid, pid, fd.get("drop"), now()), taxi ? `${p.n} is on the active roster.` : `${p.n} is back from IR.`));
    }
    // Your team's look: name, abbreviation, color and crest, or an uploaded logo.
    function editTeam() {
      const mid = me(), t = T(mid);
      const st = { color: t.color || 0, shape: U.shapeOf(t), glyph: t.glyph === false ? "abbr" : U.glyphOf(t), img: t.img || null };
      const Dl = U.dialog(`<h3>Edit your team</h3><form class="stack et">
        <div class="row" id="et-prev" style="gap:14px"></div>
        <div style="display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:10px"><div class="field"><label for="et-name">Team name</label><input type="text" id="et-name" name="name" maxlength="28" value="${esc(t.name)}"></div><div class="field"><label for="et-abbr">Abbreviation</label><input type="text" id="et-abbr" name="abbr" maxlength="3" value="${esc(t.abbr)}" style="text-transform:uppercase"></div></div>
        <div class="field"><span class="lbl">Color</span><div class="swatches">${Array.from({ length: 12 }, (_, i) => `<button type="button" class="sw av c${i}" data-et-color="${i}" aria-label="Color ${i + 1}"></button>`).join("")}</div></div>
        <div class="field"><span class="lbl">Shape</span><div class="swatches">${Object.keys(U.SHAPES).map((k) => `<button type="button" class="pick" data-et-shape="${k}" aria-label="${k}"></button>`).join("")}</div></div>
        <div class="field"><span class="lbl">Icon</span><div class="swatches">${Object.keys(U.GLYPHS).concat("abbr").map((k) => `<button type="button" class="pick" data-et-glyph="${k}" aria-label="${k === "abbr" ? "Abbreviation" : k}"></button>`).join("")}</div></div>
        <div class="field"><label for="et-img">Or upload a logo</label><input type="file" id="et-img" accept="image/*"><span class="ps">Square images look best. It's cropped square and sized for the draft TV. <button type="button" class="btn link" data-et-noimg>Use the crest instead</button></span></div>
        ${opts.club && opts.club() && opts.clubTeam ? `<label class="row" style="gap:8px;align-items:flex-start"><input type="checkbox" name="everywhere" checked style="margin-top:3px"><span>Use this name, abbreviation, color and crest in every ${esc(opts.club().name)} sport<br><span class="ps">An uploaded logo stays in this league.</span></span></label>` : ""}
        <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Save team</button></div></form>`,
        (fd) => {
          const name = String(fd.get("name") || "").trim(), abbr = String(fd.get("abbr") || "").trim().toUpperCase();
          if (!name) { U.toast("Give your team a name", true); return false; }
          const clash = L().teams.find((x) => x.id !== mid && (x.abbr || "").toUpperCase() === abbr);
          if (abbr && clash) { U.toast(`${clash.name} already uses ${abbr}`, true); return false; }
          const look = { name, abbr: abbr || name.split(/\s+/).map((x) => x[0]).join("").slice(0, 3).toUpperCase(), color: st.color, shape: st.shape, glyph: st.glyph === "abbr" ? false : st.glyph };
          // part of an all-sport league: the server saves the look in every sport (this league too), then the page reloads it
          if (fd.get("everywhere") && opts.clubTeam) {
            opts.clubTeam(look).then((ok) => { if (!ok) return; if (st.img) { T(mid).img = st.img; save(); } else if (T(mid).img) { delete T(mid).img; save(); } setTimeout(render, 0); });
            return;
          }
          Object.assign(T(mid), look);
          if (st.img) T(mid).img = st.img; else delete T(mid).img;
          save(); U.toast("Team saved."); setTimeout(render, 0);
        });
      const abbrNow = () => ($("#et-abbr", Dl).value || t.abbr).toUpperCase();
      const redraw = () => {
        $$("[data-et-color]", Dl).forEach((b) => { const on = +b.dataset.etColor === st.color; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
        $$("[data-et-shape]", Dl).forEach((b) => { const on = b.dataset.etShape === st.shape && !st.img; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); b.innerHTML = teamAv({ name: "x", color: st.color, shape: b.dataset.etShape, glyph: "star" }, "md"); });
        $$("[data-et-glyph]", Dl).forEach((b) => { const k = b.dataset.etGlyph, on = k === st.glyph && !st.img; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); b.innerHTML = teamAv({ name: "x", abbr: abbrNow(), color: st.color, shape: st.shape, glyph: k === "abbr" ? false : k }, "md"); });
        const v = { name: $("#et-name", Dl).value || t.name, abbr: abbrNow(), color: st.color, shape: st.shape, glyph: st.glyph === "abbr" ? false : st.glyph, img: st.img };
        $("#et-prev", Dl).innerHTML = `${teamAv(v, "xl")}<div style="min-width:0"><b class="disp ell" style="font-size:24px;display:block">${esc(v.name)}</b><div class="row ps" style="margin-top:4px">${teamAv(v, "sm")} ${esc(v.abbr)}</div></div>`;
      };
      Dl.addEventListener("click", (e) => {
        const c = e.target.closest("[data-et-color]"), sh = e.target.closest("[data-et-shape]"), g = e.target.closest("[data-et-glyph]");
        if (c) { st.color = +c.dataset.etColor; redraw(); } else if (sh) { st.shape = sh.dataset.etShape; st.img = null; redraw(); } else if (g) { st.glyph = g.dataset.etGlyph; st.img = null; redraw(); }
        else if (e.target.closest("[data-et-noimg]")) { st.img = null; redraw(); }
      });
      Dl.addEventListener("input", (e) => { if (e.target.id === "et-name" || e.target.id === "et-abbr") redraw(); });
      $("#et-img", Dl).addEventListener("change", (e) => {
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        const img = new Image(), url = URL.createObjectURL(f);
        img.onload = () => { const c = document.createElement("canvas"); c.width = c.height = 256; const x = c.getContext("2d"); const sz = Math.min(img.width, img.height); x.drawImage(img, (img.width - sz) / 2, (img.height - sz) / 2, sz, sz, 0, 0, 256, 256); const wp = c.toDataURL("image/webp", 0.86); st.img = wp.startsWith("data:image/webp") ? wp : c.toDataURL("image/png"); URL.revokeObjectURL(url); redraw(); };
        img.onerror = () => U.toast("That file isn't an image", true);
        img.src = url;
      });
      redraw();
    }
    // Things waiting on you, at the top of every page: trade offers, votes, waiver claims, a healthy player on IR.
    function alertsBar(r) {
      const mid = me();
      if (mid == null) return "";
      const items = [];
      // a vampire league: the vampire's open bite, its empty roster before week 1, and a bite that just hit you
      const vamp = G.vampireOf(L());
      if (vamp === mid) {
        const b = G.openBite(L());
        if (b) items.push(`<button type="button" class="alert loss" data-bite="${b.id}"><span>${b.why === "lowest" ? `<b>${esc(T(b.victim).name)}</b> was the week's lowest scorer.` : `You beat <b>${esc(T(b.victim).name)}</b>.`} Take one of their players and give one back, by ${esc(new Date(b.due).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" }))} or it's made for you.</span><b class="go">Bite</b></button>`);
        if (L().week === 1 && L().rosters[mid].length < G.maxRoster(L())) items.push(`<a class="alert" href="#players"><span>You're the vampire: you skipped the draft. Build your roster from free agents, ${G.maxRoster(L()) - L().rosters[mid].length} spots to fill.</span><b class="go">Free agents</b></a>`);
      } else if (vamp != null) {
        const hit = (L().bites || []).filter((b) => b.status === "done" && b.victim === mid && now() - b.done < 72 * 36e5).pop();
        if (hit) items.push(`<a class="alert loss" href="#players/tx"><span>The vampire bit you: <b>${esc((ctx.byId[hit.take] || {}).n || "")}</b> is gone${hit.give ? `, and <b>${esc((ctx.byId[hit.give] || {}).n || "")}</b> joined your roster` : ""}.</span><b class="go">See it</b></a>`);
      }
      // Robin Hood and Conquest: a raid you get to make, and one made on you
      const when = (t) => esc(new Date(t).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" }));
      for (const b of G.openRaids(L(), mid)) items.push(`<button type="button" class="alert loss" data-bite="${b.id}"><span>${b.why === "robin" ? `<b>Robin Hood.</b> You had the low score: take one of <b>${esc(T(b.victim).name)}</b>'s players` : `<b>The spoils.</b> You beat <b>${esc(T(b.victim).name)}</b>: take one of their players`} and give one back, by ${when(b.due)} or it's made for you.</span><b class="go">${b.why === "robin" ? "Rob them" : "Take one"}</b></button>`);
      const raided = (L().bites || []).filter((b) => b.by != null && b.status === "done" && b.victim === mid && now() - b.done < 72 * 36e5).pop();
      if (raided) items.push(`<a class="alert loss" href="#players/tx"><span>${raided.why === "robin" ? "Robin Hood struck" : `${esc(T(raided.by).name)} took the spoils`}: <b>${esc((ctx.byId[raided.take] || {}).n || "")}</b> is gone${raided.give ? `, and <b>${esc((ctx.byId[raided.give] || {}).n || "")}</b> joined your roster` : ""}.</span><b class="go">See it</b></a>`);
      { const d = L().settings.deal && pts() ? G.dealOffer(L(), mid) : null;
        if (d && !d.taken && !d.passed && now() < G.dealDue(L(), L().week)) items.push(`<a class="alert info" href="#league/overview"><span><b>The banker's offer: ${(Math.round(d.offer * 10) / 10).toFixed(1)}.</b> Take a guaranteed score for ${weekLabel(L().week).replace(/Week/, "week")}, or play it out. It ends at the first game.</span></a>`); }
      if (L().ladder && !L().ladder.done && now() < L().ladder.due && G.ladderTargets(L(), mid).length) items.push(`<a class="alert info" href="#league/overview"><span><b>Challenge someone.</b> Pick your week ${L().ladder.week} match on the ladder before ${esc(new Date(L().ladder.due).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" }))}, or you'll be paired.</span></a>`);
      if (L().pyo && !L().pyo.done && G.pyoTurn(L()) === mid) items.push(`<button type="button" class="alert info" data-pyo><span><b>Your pick.</b> Choose your week ${L().pyo.week} opponent by ${when(Math.min(L().pyo.at + G.PYO_HOURS * 36e5, L().pyo.due))}, or the weakest team left is picked for you.</span><b class="go">Pick</b></button>`);
      const hg = G.hungover(L(), mid);
      if (hg && r.tab === "players") items.push(`<div class="alert"><span><b>The Hangover.</b> You won last week, so no adds or claims until week ${L().week + 1}. Trades and lineups are fine.</span></div>`);
      // a dynasty's new season: rosters run long after the rookie draft until everyone cuts down
      const cut = L().week === 1 ? G.overLimit(L(), mid) : 0;
      if (cut) items.push(`<a class="alert loss" href="#team/roster"><span>Cut ${cut} player${cut === 1 ? "" : "s"} before week 1 starts ${esc(new Date(L().start).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" }))}. If you don't, your lowest-valued bench players are dropped.</span><b class="go">Your roster</b></a>`);
      if (!(r.tab === "team" && r.sub === "trades")) {
        // the whole league sees trades: one waiting on your vote, and ones that just went through
        const tradeSide = (ps, pk, fb) => ps.map((x) => (ctx.byId[x] || {}).n).filter(Boolean).concat((pk || []).length ? ["picks"] : [], fb ? [`$${fb} of waiver budget`] : []).join(", ") || "nothing back in this sport";
        const fresh = L().trades.filter((t) => t.status === "accepted" && t.from !== mid && t.to !== mid && now() - (t.done || t.at) < 48 * 36e5);
        for (const t of fresh.slice(-2)) items.push(`<a class="alert info" href="#players/tx"><span><b>${esc(T(t.from).name)}</b> and <b>${esc(T(t.to).name)}</b> made a trade: ${esc(tradeSide(t.get, t.pickGet, t.faabGet))} for ${esc(tradeSide(t.give, t.pickGive, t.faabGive))}.</span><b class="go">Transactions</b></a>`);
        const offers = L().trades.filter((t) => t.status === "pending" && t.to === mid);
        for (const t of offers.slice(0, 2)) items.push(`<a class="alert" href="#team/trades">${teamAv(T(t.from), "sm")}<span><b>${esc(T(t.from).name)}</b> sent you a trade offer</span><b class="go">Review</b></a>`);
        if (offers.length > 2) items.push(`<a class="alert" href="#team/trades"><span>${offers.length - 2} more trade offers</span><b class="go">Review</b></a>`);
        const votes = L().trades.filter((t) => t.status === "review" && G.voters(L(), t).includes(mid) && !(t.votes || {})[mid]).length;
        if (votes) items.push(`<a class="alert" href="#team/trades"><span>${votes === 1 ? "A trade needs" : `${votes} trades need`} your vote. It goes through unless the league vetoes it.</span><b class="go">Vote</b></a>`);
      }
      const claims = L().claims.filter((c) => c.team === mid && c.status === "open").length;
      if (claims && !(r.tab === "players" && r.sub === "claims") && !(r.tab === "team" && r.sub === "roster") && !(r.tab === "league" && r.sub === "overview")) items.push(`<a class="alert info" href="#players/claims"><span>${claims} waiver claim${claims === 1 ? "" : "s"} pending. ${esc(claimsRun())}</span><b class="go">See claims</b></a>`);
      if (!bb() && !over() && G.isAlive(L(), mid) && !(r.tab === "team" && r.sub === "roster")) {
        const lu = G.lineupFor(L(), ctx, mid, curWeek()), ir = G.held(L(), mid);
        const bench = L().rosters[mid].filter((x) => !lu.includes(x) && !ir.includes(x)).map((x) => ctx.byId[x]).filter(Boolean);
        const open = L().settings.lineup.filter((sl, i) => !lu[i] && bench.some((p) => S.fits(sport, p, sl)));
        const named = Object.entries(open.reduce((m, x) => ((m[x] = (m[x] || 0) + 1), m), {})).map(([k, n]) => (n > 1 ? `${n} ${k}` : k));
        if (open.length) items.push(`<a class="alert" href="#team/roster"><span>Your ${esc(named.join(", "))} ${open.length === 1 ? "spot is" : "spots are"} empty this week</span><b class="go">Fix lineup</b></a>`);
      }
      // in the offseason nobody's lineup counts, so a healthy player on IR is nothing to fix
      if (!over()) for (const id of G.irBlocked(L(), ctx, mid)) items.push(`<a class="alert" href="#team/roster"><span><b>${esc(ctx.byId[id].n)}</b> is healthy and still on IR</span><b class="go">Activate</b></a>`);
      return items.length ? `<div class="wrap alerts" role="status">${items.join("")}</div>` : "";
    }

    /* ---------- rotisserie ---------- */
    const fmtPts = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(1));
    const catFmt = (c, v) => (v == null ? "-" : c.fmt ? c.fmt(v) : Number.isInteger(v) ? String(v) : v.toFixed(1));
    // the season so far, with this week's stats added in while it's being played
    const rotoRows = () => G.standings(L(), null, over() ? null : G.rotoLive(L(), ctx, frac(L().week)));
    function rotoTable(rows, full) {
      const cats = sc().cats;
      const cols = [
        { k: "rank", label: "#", cls: "c num", html: (r) => r.rank },
        { k: "team", label: "Team", td: "nm", html: (r) => `<a href="${teamHref(r.team)}" style="color:inherit;text-decoration:none">${teamName(T(r.team), { you: isMe(r.team) })}</a>` },
      ].concat(full ? cats.map((c) => ({ k: c.k, label: c.label, cls: "r num", hide: "s", html: (r) => `${catFmt(c, r.vals[c.k])}<small class="rp">${fmtPts(r.catPts[c.k] || 0)}</small>` })) : [],
        [{ k: "pts", label: "Points", cls: "r num", html: (r) => `<b>${fmtPts(r.pts)}</b>` }, { k: "gb", label: "Back", cls: "r num", html: (r) => (r.rank === 1 ? "-" : fmtPts(r.gb)) }]);
      return U.table({ cols, rows, cls: "stand roto", rowAttr: (r) => `class="${isMe(r.team) ? "me" : ""}"` });
    }
    function rotoOverview() {
      const rows = rotoRows(), mid = me(), mine = mid != null ? rows.find((r) => r.team === mid) : null, n = rows.length;
      const champ = over() ? championOf() : null;
      const cats = sc().cats;
      const recent = L().tx.slice().reverse().filter((x) => x.type !== "draft").slice(0, 7);
      const myCard = mine ? `<div class="card"><div class="mod-h">${teamAv(T(mid), "md")}<div style="min-width:0"><b class="ell" style="display:block">${esc(T(mid).name)}</b><span class="ps">${ord(mine.rank)} of ${n}, ${fmtPts(mine.pts)} points</span></div></div>
        <div class="bd"><div class="catrank">${cats.map((c) => `<div><small>${esc(c.label)}</small><b>${catFmt(c, mine.vals[c.k])}</b><span class="ps">${ord(n + 1 - Math.round(mine.catPts[c.k] || 0))}</span></div>`).join("")}</div>
        ${over() ? "" : `<div class="row" style="margin-top:12px;flex-wrap:wrap"><a class="btn sm" href="#team/roster">Set lineup</a>${canTrade() ? `<button class="btn sm" data-trade>Propose a trade</button>` : ""}<a class="btn sm" href="#players/fa">Free agents</a></div>`}</div></div>` : "";
      return `<div class="wrap page">
        ${champ != null ? `<div class="banner"><span>${teamAv(T(champ), "lg")}</span><div><b class="disp" style="font-size:26px">${esc(T(champ).name)} won the title</b><div class="ps">First in the final standings, with ${fmtPts(rows[0].pts)} points.</div></div></div>` : ""}
        <div class="cols"><div class="stack">
          ${myCard ? `<div class="m-only stack">${myCard}</div>` : ""}
          <div class="card"><div class="mod-h"><h2>Standings</h2><span class="ps">${over() ? "Final" : L().week > 1 ? `Weeks 1 to ${L().week}, this week so far included` : `${weekLabel(1)} so far`}</span><a href="#league/standings">By category</a></div>${rotoTable(rows, false)}</div>
          <div class="card"><div class="mod-h"><h2>How it works</h2></div><div class="bd"><p class="small" style="margin:0">Rotisserie: no weekly games. In each category, the best season total gets ${n} points and the worst gets 1; ties split the points. Most points wins.</p></div></div>
        </div><aside class="stack">
          ${myCard ? `<div class="d-only stack">${myCard}</div>` : ""}
          <div class="card"><div class="mod-h"><h2>Recent activity</h2><a href="#players/tx">All transactions</a></div>${U.feed(recent.map(txVM), "No moves yet.")}</div>
        </aside></div></div>`;
    }
    function rotoStandingsPage() {
      const rows = rotoRows();
      return `<div class="wrap page"><div class="head"><h1 class="disp">Standings</h1><span class="ps">Season totals in each category, and the roto points each earns (small). ${over() ? "Final." : "This week so far is included."}</span></div>
        <div class="card">${rotoTable(rows, true)}</div></div>`;
    }
    // One week's category totals for every team: this week live, or a past week.
    function rotoWeekPage(arg) {
      const cur = Math.min(L().week, G.totalWeeks(L()));
      const w = Math.max(1, Math.min(+arg || cur, cur)), cats = sc().cats;
      const done = L().results[w] && L().results[w].roto;
      const data = done ? L().results[w].roto : (G.rotoLive(L(), ctx, frac(w)) || { rows: {} }).rows;
      const rows = L().teams.map((t) => ({ team: t.id, vals: (data[t.id] || { cats: {} }).cats }));
      const best = Object.fromEntries(cats.map((c) => [c.k, rows.map((r) => r.vals[c.k] || 0).reduce((a, b) => (c.low ? Math.min(a, b) : Math.max(a, b)), c.low ? Infinity : -Infinity)]));
      const cols = [{ k: "team", label: "Team", td: "nm", html: (r) => `<a href="${teamHref(r.team)}" style="color:inherit;text-decoration:none">${teamName(T(r.team), { you: isMe(r.team) })}</a>` }]
        .concat(cats.map((c) => ({ k: c.k, label: c.label, cls: "r num", html: (r) => { const v = r.vals[c.k]; return `<span class="${v === best[c.k] && v ? "win" : ""}">${catFmt(c, v)}</span>`; } })));
      const weeks = Array.from({ length: cur }, (_, i) => i + 1);
      return `<div class="wrap page"><div class="head"><h1 class="disp">${weekLabel(w)} categories</h1><span class="ps">${done ? "Final for the week." : `${Math.round(frac(w) * 100)}% of the week played.`} The week's best in each category is green. Weeks add up to the season standings.</span></div>
        <div class="chips" role="group" aria-label="Week">${weeks.map((x) => `<button type="button" data-mweek="${x}" aria-pressed="${x === w}">${weekLabel(x)}</button>`).join("")}</div>
        <div class="card">${U.table({ cols, rows, rowAttr: (r) => `class="${isMe(r.team) ? "me" : ""}"` })}</div></div>`;
    }
    /* ---------- total points ---------- */
    const totalRows = () => G.standings(L(), null, over() ? null : G.totalLive(L(), ctx, frac(L().week)));
    // the season table: points, this week so far (or last week), the best week, weeks won and points back
    function totalTable(rows, full) {
      const live = !over() && rows.some((r) => r.now != null);
      const cols = [
        { k: "rank", label: "#", cls: "c num", html: (r) => r.rank },
        { k: "team", label: "Team", td: "nm", html: (r) => `<a href="${teamHref(r.team)}" style="color:inherit;text-decoration:none">${teamName(T(r.team), { you: isMe(r.team) })}</a>` },
        { k: "pf", label: "Points", cls: "r num", html: (r) => `<b>${fmtS(r.pf)}</b>` },
      ].concat(live ? [{ k: "now", label: "This week", cls: "r num", hide: "s", html: (r) => fmtS(r.now || 0) }] : [{ k: "last", label: "Last week", cls: "r num", hide: "s", html: (r) => (r.last == null ? "-" : fmtS(r.last)) }],
        full ? [{ k: "high", label: "Best week", cls: "r num", hide: "s", html: (r) => (r.weeks.length ? fmtS(r.high) : "-") }, { k: "top", label: "Weeks won", cls: "r num", hide: "s", html: (r) => r.top || 0 },
          { k: "avg", label: "Per week", cls: "r num", hide: "s", html: (r) => (r.weeks.length ? fmtS(Math.round((r.pf - (r.now || 0)) / r.weeks.length * 10) / 10) : "-") }] : [],
        [{ k: "gb", label: "Back", cls: "r num", html: (r) => (r.rank === 1 ? "-" : fmtS(r.gb)) }]);
      return U.table({ cols, rows, cls: "stand", rowAttr: (r) => `class="${isMe(r.team) ? "me" : ""}"` });
    }
    function totalOverview() {
      const rows = totalRows(), mid = me(), mine = mid != null ? rows.find((r) => r.team === mid) : null, n = rows.length;
      const champ = over() ? championOf() : null, played = rows.length ? rows[0].weeks.length : 0;
      const recent = L().tx.slice().reverse().filter((x) => x.type !== "draft").slice(0, 7);
      const ahead = mine && mine.rank > 1 ? rows[mine.rank - 2] : null;
      const myCard = mine ? `<div class="card"><div class="mod-h">${teamAv(T(mid), "md")}<div style="min-width:0"><b class="ell" style="display:block">${esc(T(mid).name)}</b><span class="ps">${ord(mine.rank)} of ${n}, ${fmtS(mine.pf)} points</span></div></div>
        <div class="bd"><div class="catrank"><div><small>${over() || mine.now == null ? "Last week" : "This week"}</small><b>${fmtS(over() || mine.now == null ? (mine.last || 0) : mine.now)}</b></div><div><small>Best week</small><b>${mine.weeks.length ? fmtS(mine.high) : "-"}</b></div><div><small>${ahead ? "To catch " + esc(T(ahead.team).abbr || T(ahead.team).name) : "Lead"}</small><b>${ahead ? fmtS(Math.round((ahead.pf - mine.pf) * 100) / 100) : rows[1] ? fmtS(Math.round((mine.pf - rows[1].pf) * 100) / 100) : "-"}</b></div></div>
        ${over() ? "" : `<div class="row" style="margin-top:12px;flex-wrap:wrap"><a class="btn sm" href="#team/roster">Set lineup</a>${canTrade() ? `<button class="btn sm" data-trade>Propose a trade</button>` : ""}<a class="btn sm" href="#players/fa">Free agents</a></div>`}</div></div>` : "";
      return `<div class="wrap page">
        ${champ != null ? `<div class="banner"><span>${teamAv(T(champ), "lg")}</span><div><b class="disp" style="font-size:26px">${esc(T(champ).name)} won the title</b><div class="ps">The most points all season, ${fmtS(rows[0].pf)}.</div></div></div>` : ""}
        <div class="cols"><div class="stack">
          ${myCard ? `<div class="m-only stack">${myCard}</div>` : ""}
          <div class="card"><div class="mod-h"><h2>Standings</h2><span class="ps">${over() ? "Final" : played ? `Weeks 1 to ${L().week}, this week so far included` : `${weekLabel(1)} so far`}</span><a href="#league/standings">Full table</a></div>${totalTable(rows, false)}</div>
          <div class="card"><div class="mod-h"><h2>How it works</h2></div><div class="bd"><p class="small" style="margin:0">Total points: no weekly games and no playoffs. Every point your starters score all season adds up, and the most points wins the title. Ties go to the best single week.</p></div></div>
        </div><aside class="stack">
          ${myCard ? `<div class="d-only stack">${myCard}</div>` : ""}
          <div class="card"><div class="mod-h"><h2>Recent activity</h2><a href="#players/tx">All transactions</a></div>${U.feed(recent.map(txVM), "No moves yet.")}</div>
        </aside></div></div>`;
    }
    function totalStandingsPage() {
      return `<div class="wrap page"><div class="head"><h1 class="disp">Standings</h1><span class="ps">Every point all season. Ties go to the best single week. ${over() ? "Final." : "This week so far is included."}</span></div>
        <div class="card">${totalTable(totalRows(), true)}</div></div>`;
    }
    // One week's scores, every team ranked: this week live, or a past week.
    function totalWeekPage(arg) {
      const cur = Math.min(L().week, G.totalWeeks(L()));
      const w = Math.max(1, Math.min(+arg || cur, cur));
      const done = L().results[w] && L().results[w].total;
      const live = done ? null : G.totalLive(L(), ctx, frac(w)) || { rows: {} };
      const rows = (done ? done.map((r) => ({ team: r.team, score: r.score })) : L().teams.map((t) => ({ team: t.id, score: live.rows[t.id] || 0 })))
        .sort((a, b) => b.score - a.score || a.team - b.team).map((r, i) => Object.assign(r, { rank: i + 1 }));
      const top = rows.length ? Math.max(1, rows[0].score) : 1;
      const weeks = Array.from({ length: cur }, (_, i) => i + 1);
      return `<div class="wrap page"><div class="head"><h1 class="disp">${weekLabel(w)}</h1><span class="ps">${done ? "Final for the week." : `${Math.round(frac(w) * 100)}% of the week played.`} Every team's points this week, which add up to the season standings.</span></div>
        <div class="chips" role="group" aria-label="Week">${weeks.map((x) => `<button type="button" data-mweek="${x}" aria-pressed="${x === w}">${weekLabel(x)}</button>`).join("")}</div>
        <div class="card"><ol class="feed">${rows.map((r) => `<li style="grid-template-columns:24px auto minmax(0,1fr) auto;align-items:center;padding:9px 16px"${isMe(r.team) ? ' class="me"' : ""}><span class="num ps">${r.rank}</span>${teamAv(T(r.team), "md")}<div style="min-width:0"><a href="${teamHref(r.team)}" style="color:inherit;text-decoration:none"><b class="ell" style="display:block">${esc(T(r.team).name)}</b></a><div style="height:5px;border-radius:3px;background:var(--surface-3);margin-top:5px;overflow:hidden"><i style="display:block;height:100%;width:${Math.max(2, Math.round(100 * r.score / top))}%;background:${r.rank === 1 ? "var(--win)" : "var(--accent)"}"></i></div></div><b class="num">${fmtS(r.score)}</b></li>`).join("")}</ol></div></div>`;
    }
    function schedulePage(arg) {
      const id = arg !== "" && arg != null && L().teams[+arg] ? +arg : me() != null ? me() : 0;
      if (arg !== "" && arg != null && !L().teams[+arg]) badLink(`There's no team ${arg} in this league, so here's ${isMe(id) ? "yours" : T(id).name}.`);
      if (gl()) return historyPage(id);
      const rows = [];
      for (let w = 1; w <= G.totalWeeks(L()); w++) {
        const games = w <= L().settings.weeks ? L().schedule[w - 1] : w <= L().week ? G.playoffGames(L(), ctx, w) : [];
        const i = games.findIndex((g) => g[0] === id || g[1] === id);
        if (i < 0) {
          if (w > L().settings.weeks) {
            const rd = G.roundOf(L(), w), row = rd && w <= L().week && G.postseason(L()).find((x) => x.round === rd.round);
            const bye = row && row.main.some((g) => g.bye === id);
            rows.push(`<tr><td class="c num">${w}</td><td class="ps hide-s">${esc(wkDates(w))}</td><td colspan="3" class="ps">${bye ? `A bye through the ${esc(rd.name.toLowerCase())}` : w <= L().week ? "Out of the playoffs" : "Playoffs"}</td></tr>`);
          }
          continue;
        }
        const [a, b] = games[i], opp = a === id ? b : a;
        const res = L().results[w] && L().results[w][i];
        const mineA = a === id;
        const r = res ? (res.w === "t" ? "T" : (res.w === "a") === mineA ? "W" : "L") : "";
        rows.push(`<tr${w === L().week ? ` class="me"` : ""}><td class="c num"><a href="${matchHref(w, i)}">${w}</a></td><td class="ps hide-s">${esc(wkDates(w))}</td><td>${teamName(T(opp), { owner: false })}${w > L().settings.weeks ? ` <span class="tag info">${esc(kindName(games[i].kind, w))}</span>` : ""}</td><td class="r num">${res ? `<span class="${r === "W" ? "win" : r === "L" ? "loss" : ""}" style="font-weight:850">${r}</span> ${fmtS(mineA ? res.sa : res.sb)}-${fmtS(mineA ? res.sb : res.sa)}` : w === L().week ? `<span class="pill live">Live</span>` : ""}</td><td class="ps hide-s r">${recOf(opp)}</td></tr>`);
      }
      return `<div class="wrap page">${teamHead(id)}<div class="table-wrap"><table class="t sched"><thead><tr><th class="c">Week</th><th class="hide-s">Dates</th><th>Opponent</th><th class="r">Result</th><th class="hide-s r">Their record</th></tr></thead><tbody>${rows.join("")}</tbody></table></div></div>`;
    }
    function tradeVM(t) {
      const mid = me();
      const ctr = L().settings.tradeReview === "counter";
      const label = { pending: t.rivalOf != null ? "Rival bid" : "Pending", review: ctr ? "Counter window" : "Under review", accepted: "Accepted", rejected: "Rejected", cancelled: "Cancelled", vetoed: "Vetoed", countered: "Countered", outbid: "Outbid", failed: "Failed", expired: "Expired" }[t.status];
      const ends = t.status === "pending" ? `Expires ${new Date(G.offerEnds(L(), t)).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric" })}` : "";
      let acts = "";
      if (t.status === "pending" && t.to === mid && t.rivalOf != null) acts = `<button class="btn sm win" data-tr-accept="${t.id}">Take this bid</button><button class="btn sm warn" data-tr-reject="${t.id}">Turn it down</button><span class="grow"></span><span class="ps">Take it before the counter window closes, or your original deal goes through</span>`;
      else if (t.status === "pending" && t.to === mid) acts = `<button class="btn sm win" data-tr-accept="${t.id}">Accept</button><button class="btn sm" data-tr-counter="${t.id}">Counter</button><button class="btn sm warn" data-tr-reject="${t.id}">Reject</button><span class="grow"></span><span class="ps">${esc(ends)}</span>`;
      else if (t.status === "pending" && t.from === mid) acts = `<span class="ps">Waiting on ${esc(T(t.to).name)}. ${esc(ends)}</span><span class="grow"></span><button class="btn sm" data-tr-cancel="${t.id}">Cancel offer</button>`;
      else if (t.status === "review") {
        const v = (t.votes || {})[mid], vetoes = Object.values(t.votes || {}).filter((x) => x === "veto").length;
        const cm = !!opts.commishTools, byCm = L().settings.tradeReview === "commish";
        const when = U.ago(t.reviewEnds, now()).includes("ago") ? "soon" : new Date(t.reviewEnds).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
        const cmBtn = cm ? `<button class="btn sm warn" data-tr-cmveto="${t.id}">${byCm ? "Veto" : "Veto as commissioner"}</button>` : "";
        const bids = G.rivalsOf(L(), t.id).length;
        const canBid = ctr && mid != null && mid !== t.from && mid !== t.to && !over();
        const bidBtns = canBid ? [[t.from, t.give, t.pickGive], [t.to, t.get, t.pickGet]].filter(([, ps, pk]) => ps.length || (pk || []).length).map(([seller, ps]) => `<button class="btn sm" data-tr-rival="${t.id}" data-seller="${seller}">Bid for ${esc(ps.map((x) => (ctx.byId[x] || {}).n || "?").join(" and ") || "the picks")}</button>`).join("") : "";
        if (ctr) acts = `<span class="ps">Goes through ${when} unless ${bids ? `a team takes one of ${bids} rival bid${bids === 1 ? "" : "s"}` : "a team takes a rival bid"}</span><span class="grow"></span>${bidBtns}${cmBtn}`;
        else acts = byCm ? `<span class="ps">Goes through ${when} unless the commissioner vetoes it</span><span class="grow"></span>${cmBtn}`
          : `<span class="ps">Goes through ${when} unless ${G.vetoesNeeded(L(), t)} teams veto (${vetoes} so far)</span><span class="grow"></span>${G.voters(L(), t).includes(mid) ? (v ? `<span class="tag">${v === "veto" ? "You voted to veto" : "You approved"}</span>` : `<button class="btn sm" data-tr-ok="${t.id}">Approve</button><button class="btn sm warn" data-tr-veto="${t.id}">Veto</button>`) : ""}${cmBtn}`;
      } else if (t.why) acts = `<span class="ps">${esc(T(t.to).name)}: &ldquo;${esc(t.why)}&rdquo;</span>`;
      return { id: t.id, status: t.status, statusLabel: label, from: T(t.from), to: T(t.to), give: t.give.map(playerVM).concat((t.pickGive || []).map(pickVM)), get: t.get.map(playerVM).concat((t.pickGet || []).map(pickVM)), faab: [t.faabGive, t.faabGet], note: t.note, when: U.ago(t.done || t.at, now()), acts, sub: t.rivalOf != null ? `For the same players as a deal in its counter window` : t.counterOf ? "Counteroffer" : "" };
    }
    function tradesPage(arg) {
      const mid = me();
      // another team's trades, or every trade in the league ("All teams" in the dropdown)
      const pick = arg === "all" ? "all" : arg !== "" && arg != null && L().teams[+arg] && +arg !== mid ? +arg : null;
      if (pick != null || mid == null) {
        const list = L().trades.slice().reverse().filter((t) => t.status !== "pending" && (pick === "all" || pick == null || t.from === pick || t.to === pick));
        const who = pick === "all" || pick == null ? "the league" : T(pick).name;
        return `<div class="wrap page">${teamHead(pick === "all" || pick == null ? (mid != null ? mid : 0) : pick, { all: pick === "all" || pick == null ? "on" : true })}
          <div class="head"><h2 class="disp" style="font-size:24px;margin:0">${pick === "all" || pick == null ? "Every trade" : "Trades"}</h2><span class="ps">${list.length} in ${esc(who)}${pick === "all" || pick == null ? " this season" : ""}</span></div>
          ${list.length ? `<div class="tr-grid">${list.map((t) => U.tradeCard(sport, tradeVM(t))).join("")}</div>` : `<div class="card"><p class="empty" style="margin:0">No trades yet.</p></div>`}</div>`;
      }
      const all = L().trades.slice().reverse();
      const toMe = all.filter((t) => t.status === "pending" && t.to === mid), fromMe = all.filter((t) => t.status === "pending" && t.from === mid);
      const review = all.filter((t) => t.status === "review"), done = all.filter((t) => !["pending", "review"].includes(t.status) && (t.from === mid || t.to === mid || t.status === "accepted")).slice(0, 20);
      const sec = (title, list, empty) => `<div class="stack"><h2 style="margin:0;font-size:16px">${title}</h2>${list.length ? list.map((t) => U.tradeCard(sport, tradeVM(t))).join("") : `<div class="card"><p class="empty" style="margin:0">${empty}</p></div>`}</div>`;
      return `<div class="wrap page">${mid != null ? teamHead(mid, { all: true }) : ""}<div class="head"><${mid != null ? 'h2 class="disp" style="font-size:24px;margin:0"' : 'h1 class="disp"'}>Trades</${mid != null ? "h2" : "h1"}><span class="grow"></span>${canTrade() ? `<button class="btn go" data-trade>Propose a trade</button>` : mid != null && L().settings.deadline && L().week > L().settings.deadline && !over() ? `<span class="ps">The trade deadline was week ${L().settings.deadline}.</span>` : ""}</div>${G.offseason(L()) && L().settings.trades !== false ? `<div class="banner info"><b>Offseason trading is open.</b> <span class="muted">Trade players and picks for the next two seasons until next season starts. Roster limits wait until next season's week 1.</span></div>` : ""}
        <div class="cols"><div class="stack">${sec("Offers for you", toMe, "No offers waiting.")}${sec("Your offers", fromMe, "You haven't sent any open offers.")}${sec("League review", review, "No trades under review.")}</div>
        <aside class="stack">${picksCard()}${blockCard(99, true)}${sec("Recent trades", done, "No trades yet.")}</aside></div></div>`;
    }
    // A dynasty's tradeable picks: the ones you hold for next season's rookie and free agent draft.
    function picksCard() {
      if (!G.pickRounds(L()) || me() == null) return "";
      const ks = G.picksOf(L(), me());
      return `<div class="card"><div class="mod-h"><h2>Your draft picks</h2><span class="ps">Next two seasons</span></div>${ks.length ? ((li) => `<ul class="feed">${ks.slice(0, 6).map(li).join("")}</ul>${ks.length > 6 ? `<details class="pk-all"><summary>All ${ks.length} picks</summary><ul class="feed">${ks.slice(6).map(li).join("")}</ul></details>` : ""}`)((k) => { const p = pickVM(k); return `<li style="grid-template-columns:minmax(0,1fr) auto;align-items:center;padding:8px 16px">${pname(sport, p)}${auctionLg() ? `<span class="ps num">${money(p.$)}</span>` : ""}</li>`; }) : `<div class="bd"><p class="ps" style="margin:0">You've traded away all your picks.</p></div>`}<div class="bd ps" style="border-top:1px solid var(--line)">Next season's values follow the standings: a worse record means an earlier pick${(opts.hooks || {}).prospects && opts.hooks.prospects.length ? `, and each projects to the prospect this league would take there: next year's class from the <a href="../draft/">Big Board</a>, priced against this league's players at his position, so your lineup and scoring move quarterbacks and tight ends up or down` : ""}. Picks two seasons out are priced at the middle of their round.</div></div>`;
    }
    // The trading block: who each team would move, and what it wants. limit caps the teams shown; full adds your
    // own block with a note you can edit.
    function blockCard(limit, full) {
      if (L().settings.trades === false || (over() && !G.offseason(L()))) return "";
      const mid = me();
      const rows = L().teams.filter((t) => t.id !== mid && G.isAlive(L(), t.id)).map((t) => ({ t, ids: G.blockOf(L(), ctx, t.id), note: G.blockNote(L(), ctx, t.id) })).filter((x) => x.ids.length);
      const mine = mid != null ? G.blockOf(L(), ctx, mid) : [];
      if (!rows.length && !full) return "";
      const offer = (t, id) => (canTrade() && mid != null ? `<button class="btn xs" data-trade="${t.id}" data-want="${esc(id)}" aria-label="Offer for ${esc(ctx.byId[id].n)}">Offer</button>` : "");
      const li = (x) => `<li>${teamAv(x.t, "md")}<div class="what"><div class="row" style="gap:8px"><b class="ell">${esc(x.t.name)}</b>${x.note ? `<span class="ps ell">${esc(x.note)}</span>` : ""}</div>
        ${x.ids.map((id) => `<div class="row bkp"><span data-player="${esc(id)}" style="cursor:pointer;min-width:0;flex:1">${pname(sport, ctx.byId[id], `${esc(ctx.byId[id].prank)}`, { size: "sm" })}</span>${x.t.id === mid ? `<button class="btn xs ghost" data-unblock="${esc(id)}">Take off</button>` : offer(x.t, id)}</div>`).join("")}</div></li>`;
      const yours = full && mid != null ? `<div class="bd" style="border-top:1px solid var(--line)"><form class="stack" id="fk-blocknote" style="gap:8px"><label class="lbl" for="fk-bn">What you're looking for</label><div class="row"><input type="text" id="fk-bn" maxlength="80" placeholder="What you need, like an RB" value="${esc((L().blockNote || {})[mid] || "")}" style="flex:1;min-width:0"><button class="btn sm">Save</button></div></form>
        <form class="row" id="fk-blockadd" style="gap:8px;margin-top:10px"><label class="sr" for="fk-ba">Put a player on the block</label><select id="fk-ba" style="flex:1;min-width:0"><option value="">Put a player on the block</option>${L().rosters[mid].filter((x) => !mine.includes(x) && ctx.byId[x]).map((x) => ctx.byId[x]).sort((a, b) => (b.$ || 0) - (a.$ || 0)).map((p) => `<option value="${esc(p.id)}">${esc(p.n)}, ${esc(S.positions(p).join("/"))}</option>`).join("")}</select><button class="btn sm">Add</button></form></div>${mine.length ? `<ul class="feed">${li({ t: T(mid), ids: mine, note: "" })}</ul>` : ""}` : "";
      return `<div class="card"><div class="mod-h"><h2>Trading block</h2>${full ? "" : `<a href="#team/trades">All teams</a>`}</div>${rows.length ? `<ul class="feed">${rows.slice(0, limit).map(li).join("")}</ul>` : `<div class="bd"><p class="ps" style="margin:0">Nobody has put players on the block yet.</p></div>`}${yours}</div>`;
    }
    // taking more players than you send, in season: pick who to drop, then accept
    function acceptWithDrops(id) {
      const t = L().trades.find((x) => x.id === id), mid = me();
      if (!t || t.to !== mid) return;
      const need = G.dropsNeeded(L(), t), mine = L().rosters[mid].filter((x) => !t.get.includes(x) && ctx.byId[x] && !G.held(L(), mid).includes(x)).map((x) => ctx.byId[x]).sort((a, b) => b.rank - a.rank);
      const Dl = U.dialog(`<h3>Make room for the trade</h3><p class="ps" style="margin:0 0 10px">You're getting ${t.give.length} and sending ${t.get.length}, so pick ${need} player${need === 1 ? "" : "s"} to drop. ${L().settings.tradeReview === "none" ? "The trade goes through right away." : "The drops happen when the trade goes through."}</p>
        <form class="stack" style="gap:10px"><div class="tw2-list" style="max-height:52dvh;padding:0">${mine.map((p) => `<button type="button" class="tw2-row" data-dropid="${esc(p.id)}" aria-pressed="false"><span class="tw2-ck" aria-hidden="true"></span><span class="tw2-who">${pname(sport, p, "", { size: "sm" })}</span><span class="tw2-rk">#${p.rank}<small>${esc(p.prank || "")}</small></span></button>`).join("")}</div>
        <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go" disabled>Drop ${need} and accept</button></div></form>`, () => {
        const ids = $$("[data-dropid].on", Dl).map((x) => x.dataset.dropid);
        act(() => G.respond(L(), ctx, id, true, now(), "", ids), L().settings.tradeReview === "none" ? "Trade accepted." : "Accepted. The league gets its review window.");
      });
      Dl.addEventListener("click", (e) => {
        const b = e.target.closest("[data-dropid]"); if (!b) return;
        const on = $$("[data-dropid].on", Dl);
        if (!b.classList.contains("on") && on.length >= need) on[0].classList.remove("on");
        b.classList.toggle("on"); b.setAttribute("aria-pressed", String(b.classList.contains("on")));
        $(".acts .btn.go", Dl).disabled = $$("[data-dropid].on", Dl).length !== need;
      });
    }
    function openTrade(other, want, prefill) {
      const mid = me();
      if (mid == null) return;
      if (!canTrade()) { U.toast(over() ? "The season is over" : `The trade deadline was week ${L().settings.deadline}`, true); return; }
      const teams = L().teams;
      const roster = (id) => L().rosters[id].map((x) => ctx.byId[x]).filter(Boolean).sort((a, b) => a.rank - b.rank);
      const t0 = other != null ? other : teams.find((t) => t.id !== mid).id;
      U.tradeWindow({ sport, teams, me: mid, other: t0, roster, title: prefill && prefill.rivalOf != null ? "Rival bid" : prefill && prefill.counterOf ? "Counteroffer" : "Propose a trade",
        value: (ps, faab) => G.sideValue(ctx, ps.map((p) => p.id), faab, L()), faab: L().settings.faabTrades === false ? null : (id) => T(id).faab, showValues: auctionLg(), scoring: L().scoring,
        theirDrops: (tr) => (G.dropsNeeded ? G.dropsNeeded(L(), { to: tr.to, get: tr.get, give: tr.give }) : 0),
        roomFor: (tr) => G.offseason(L()) ? 0 : Math.max(0, L().rosters[mid].length - tr.give.length + tr.get.length - G.maxRoster(L()) - G.held(L(), mid).filter((x) => !tr.give.includes(x)).length),
        check: (tr) => { const x = Object.assign({ dropsTo: [], rivalOf: prefill && prefill.rivalOf }, tr); if (x.rivalOf != null) { x.from = mid; const r = G.rivalCheck(L(), x); if (!r.ok) return r; } return G.tradeCheck(L(), ctx, x); },
        prefill: prefill || (want ? { get: [want] } : null),
        // draft picks only when the league trades them now (some leagues only between seasons)
        picks: G.pickRounds(L()) && !(L().settings.pickTrades === "offseason" && !G.offseason(L())) ? (id) => G.picksOf(L(), id).map(pickVM) : null,
        // between seasons in a keeper league, what each player would cost to keep is what the trade is about
        note: L().settings.rental ? (p) => dealText(p) : G.offseason(L()) && L().settings.keepers && window.FK.season ? (p) => { const c = window.FK.season.keeperCost(L(), p.id); return c.no ? "can't be kept" : c.round != null ? `keep in round ${c.round}` : c.price != null ? `keep for $${c.price}` : ""; } : null,
        submit: (tr) => { const r = G.propose(L(), ctx, mid, tr.to, tr.give, tr.get, now(), Object.assign({}, tr, prefill && prefill.rivalOf != null ? { rivalOf: prefill.rivalOf } : {})); if (!r.ok) return r; save(); U.toast(`Offer sent to ${T(tr.to).name}.`); setTimeout(() => { G.tick(L(), ctx, now() + 1); save(); render(); }, 1200); render(); return r; } });
    }

    /* ---------- Matchup ---------- */
    // which stat group a lineup spot is: pitchers' spots (SP, RP, P) or hitters'
    const slotGrp = (sl) => (sport.groups ? U.slotGroup(sport, sl) : "all");
    // a category box score's tables: one per group of positions (hitters, pitchers), or one for hoops
    const boxGroups = () => (sport.groups ? Object.keys(sport.groups) : ["all"]);
    const boxTitle = (g) => (g === "all" ? "Starters" : U.groupLabel(sport, g));
    // A baseball category matchup, Yahoo's way: each team's box for the week, hitters and pitchers apart, every
    // category. A week brought in from Yahoo came as team totals, so it says so instead of making up player lines.
    // A week brought in from another site: its box scores come from a file beside the league (L.imported.boxUrl):
    // { weeks: { week: { team: [[player id, slot, days started, stats]] } } }, stats as parts that add up (ab, h, tb,
    // obpab for OPS; outs, er, bbh for ERA and WHIP). Loaded once, the first time a week needs it.
    let boxFile = null, boxAsked = false;
    function importedBox(w) {
      const url = L().imported && L().imported.boxUrl;
      if (!url || !/^(\/|https:\/\/)[^\s"<>]*$/.test(url)) return null;
      if (!boxAsked) { boxAsked = true; fetch(url).then((r) => (r.ok ? r.json() : null)).then((j) => { boxFile = j || { weeks: {} }; render(); }).catch(() => { boxFile = { weeks: {} }; render(); }); }
      return boxFile ? (boxFile.weeks || {})[w] || {} : undefined;
    }
    const boxVal = (st, col) => {
      const s2 = st || {}, d = (a, b) => (b ? a / b : null);
      if (col === "avg") return d(s2.h || 0, s2.ab);
      if (col === "ops") return s2.ab ? (s2.obpab || 0) / s2.ab + (s2.tb || 0) / s2.ab : null;
      if (col === "ip") return s2.outs != null ? Math.floor(s2.outs / 3) + (s2.outs % 3) / 3 : null;
      if (col === "era") return d((s2.er || 0) * 27, s2.outs);
      if (col === "whip") return d((s2.bbh || 0) * 3, s2.outs);
      return s2[col] != null ? s2[col] : 0;
    };
    // the two teams' box scores side by side; on a phone, one at a time, swiped between or picked from two tabs
    const mboxWrap = (m, a, b) => `<div class="mb-tabs seg" role="group" aria-label="Box score">${[m.a, m.b].map((t, i) => `<button type="button" data-mbtab="${i}" aria-pressed="${i === 0}">${teamAv(T(t), "sm")}<span>${esc(T(t).abbr || T(t).name)}</span></button>`).join("")}</div><div class="mboxes">${a}${b}</div>`;
    // box score tables from rows of [player id, slot, days started (or null for one day), stats as parts]; with
    // o.total, a totals row under each table
    const sumParts = (rows) => { const o = {}; for (const r of rows) for (const [k, v] of Object.entries(r[3] || {})) o[k] = (o[k] || 0) + v; return o; };
    function partBoxes(m, rowsOf, o = {}) {
      const cols = (grp) => U.statColumns(sport, L().scoring).filter((c) => c.group === grp && typeof c.col === "string");
      const cell = (st, c) => { const v = boxVal(st, c.col); return `<td class="r num">${v == null ? `<span class="ps">-</span>` : c.fmt(v)}</td>`; };
      const box = (team) => {
        const rows = rowsOf(team) || [];
        const tbl = (grp, title) => {
          const cs = cols(grp), order = L().settings.lineup;
          const mine = rows.filter((r) => (sport.slots[r[1]] ? slotGrp(r[1]) === grp : r[3] && (grp === "pit" ? r[3].outs != null : r[3].ab != null)));
          mine.sort((x, y) => order.indexOf(x[1]) - order.indexOf(y[1]));
          const tr = mine.map(([pid, sl, days, st]) => { const p = ctx.byId[pid], sub = days == null ? "" : `${days} day${days === 1 ? "" : "s"}`; return `<tr><td class="c"><span class="slot">${esc(sl)}</span></td><td class="nm">${p ? `<span data-player="${esc(p.id)}" style="cursor:pointer">${pname(sport, p, sub, { size: "sm" })}</span>` : `<span>${esc(String(pid).replace(/^y:/, ""))}</span>${sub ? ` <small class="ps">${sub}</small>` : ""}`}</td>${cs.map((c) => cell(st, c)).join("")}</tr>`; }).join("");
          const tot = o.total && mine.length ? `<tfoot><tr class="mtot"><td></td><td><b>Totals</b></td>${cs.map((c) => cell(sumParts(mine), c)).join("")}</tr></tfoot>` : "";
          return `<table class="t mbox"><thead><tr><th class="c">Slot</th><th>${title}</th>${cs.map((c) => `<th class="r num"${c.title ? ` title="${esc(c.title)}"` : ""}>${esc(c.label)}</th>`).join("")}</tr></thead><tbody>${tr || `<tr><td colspan="${cs.length + 2}" class="empty">${o.empty ? o.empty(title) : `No ${title.toLowerCase()} started.`}</td></tr>`}</tbody>${tot}</table>`;
        };
        return `<div class="card mbox-c"><div class="mod-h">${teamAv(T(team), "sm")}<h2>${esc(T(team).name)}</h2><span class="grow"></span><span class="ps">${esc(o.sub || "Everyone who started, with the days he started")}</span></div><div class="table-wrap">${Object.keys(sport.groups).map((g) => tbl(g, U.groupLabel(sport, g))).join("")}</div></div>`;
      };
      return mboxWrap(m, box(m.a), box(m.b));
    }
    function importedBoxes(w, m, wk) { return partBoxes(m, (t) => wk[t]); }

    /* ---------- One day of a matchup ----------
       Going back to a day the way Yahoo's date picker does: each team's starters that day with their lines and the
       team's totals, who won each category on the day, and the best lines anywhere in the league. A week brought in
       from another site reads a file a week beside the league (L.imported.dayUrl, {w} standing for the week):
       { start, end, days: [{ date, teams: { team: [[player id, slot, stats as parts]] } }] }. A daily league here
       builds the same thing from its own day lineups and box scores. */
    const dayFiles = {};
    const okUrl = (u) => typeof u === "string" && /^(\/|https:\/\/)[^\s"<>]*$/.test(u);
    function linePartsOf(line) {
      const o = {}, D = sport.data.lines, g = (k, c) => { const i = D[k] ? D[k].cols.indexOf(c) : -1; return i >= 0 ? line[k][i] || 0 : 0; };
      if (line.bat) { for (const c of ["r", "h", "hr", "rbi", "sb", "tb"]) if (g("bat", c)) o[c] = g("bat", c); o.ab = g("bat", "ab"); o.obpab = g("bat", "obp") * o.ab; }
      if (line.pit) { for (const c of ["w", "l", "sv", "k", "hld", "qs"]) if (g("pit", c)) o[c] = g("pit", c); o.outs = Math.round(g("pit", "ip") * 3); o.er = g("pit", "er"); o.bbh = g("pit", "bb") + g("pit", "h"); }
      return o;
    }
    let liveDays = null;
    function weekDays(w, m) {
      const I = L().imported;
      if (m.final && !m.ta && !m.tb && I) {
        if (!okUrl(I.dayUrl)) return null;
        if (!(w in dayFiles)) {
          dayFiles[w] = undefined;
          fetch(I.dayUrl.replace("{w}", w)).then((r) => (r.ok ? r.json() : null)).then((j) => { dayFiles[w] = j && Array.isArray(j.days) ? j : null; render(); }).catch(() => { dayFiles[w] = null; render(); });
        }
        return dayFiles[w];
      }
      if (!G.hasDays(L(), ctx, w)) return null;
      if (liveDays && liveDays.w === w && liveDays.at > now() - 60000 && liveDays.v === L().version) return liveDays.data;
      const st = G.weekStart(L(), w), upto = w < L().week ? 7 : G.dayIdx(L(), w, now()) + 1;
      const days = Array.from({ length: 7 }, (_, d) => ({ date: new Date(st + d * 864e5 + 12 * 36e5).toISOString().slice(0, 10), teams: d < upto ? {} : null }));
      for (const t of L().teams) for (const [p, line, d] of G.dailyLines(L(), ctx, t.id, w)) {
        if (!days[d].teams) continue;
        const k = G.lineupFor(L(), ctx, t.id, w, d).indexOf(p.id), sl = k >= 0 ? L().settings.lineup[k] : line.pit ? "P" : "UTIL";
        (days[d].teams[t.id] = days[d].teams[t.id] || []).push([p.id, sl, linePartsOf(line)]);
      }
      const data = { start: days[0].date, days };
      liveDays = { w, at: now(), v: L().version, data };
      return data;
    }
    const dayLabel = (ds, long) => { const dt = new Date(ds + "T12:00:00Z"); return dt.toLocaleDateString("en-US", long ? { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" } : { weekday: "short", timeZone: "UTC" }); };
    const dayShort = (ds) => new Date(ds + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
    // the day picker: the whole week, then each day; a day still to come can't be picked
    function dayStrip(w, wd, sel) {
      const today = new Date(now()).toISOString().slice(0, 10);
      return `<div class="seg mdays" role="group" aria-label="Day" style="--n:${wd.days.length + 1}"><button type="button" data-mday="" data-mdw="${w}" aria-pressed="${sel == null}"><b>Week</b><small>All ${wd.days.length} days</small></button>${wd.days.map((d, k) => `<button type="button" data-mday="${k}" data-mdw="${w}" aria-pressed="${sel === k}"${d.teams ? "" : ` disabled title="${d.date > today ? "Still to come" : "No box scores for this day"}"`}><b>${esc(dayLabel(d.date))}</b><small>${d.date === today ? "Today" : esc(dayShort(d.date))}</small></button>`).join("")}</div>`;
    }
    // the day's totals for both teams in every category, who won each, and the day's record
    function dayScore(m, day) {
      const { cells, wa, wb, tie } = dayRecord(m, day);
      const row = (team, side, rec) => `<tr><td class="nm"><span class="row" style="gap:8px">${teamAv(T(team), "sm")}<b class="ds-l">${esc(T(team).name)}</b><b class="ds-s">${esc(T(team).abbr)}</b></span></td>${cells.map((x) => `<td class="r num${x.win === side ? " dwin" : ""}">${x[side]}</td>`).join("")}<td class="r num drec">${rec}</td></tr>`;
      return `<div class="card dscore"><div class="mod-h"><h2>${esc(dayLabel(day.date, true))}</h2><span class="grow"></span><span class="ps">Each team's totals that day</span></div><div class="table-wrap"><table class="t"><thead><tr><th>Team</th>${cells.map((x) => `<th class="r num"${x.c.low ? ' title="Lower is better"' : ""}>${esc(x.c.label)}</th>`).join("")}<th class="r num">Day</th></tr></thead><tbody>${row(m.a, "a", `${wa}-${wb}-${tie}`)}${row(m.b, "b", `${wb}-${wa}-${tie}`)}</tbody></table></div></div>`;
    }
    function dayRecord(m, day) {
      const cats = sc().cats, rowsA = (day.teams || {})[m.a] || [], rowsB = (day.teams || {})[m.b] || [];
      const pA = sumParts(rowsA.map((r) => [r[0], r[1], null, r[2]])), pB = sumParts(rowsB.map((r) => [r[0], r[1], null, r[2]]));
      const colOf = (c) => c.col || c.rate || c.k;
      let wa = 0, wb = 0, tie = 0;
      const cells = cats.map((c) => {
        const a = boxVal(pA, colOf(c)), b = boxVal(pB, colOf(c));
        let win = null;
        if (a != null && b != null && Math.abs(a - b) > 1e-9) win = (a > b) !== !!c.low ? "a" : "b";
        else if (a == null && b != null) win = "b";
        else if (b == null && a != null) win = "a";
        if (win === "a") wa++; else if (win === "b") wb++; else tie++;
        const f = c.fmt || ((x) => String(Math.round(x)));
        return { c, a: a == null ? "-" : f(a), b: b == null ? "-" : f(b), win };
      });
      return { cells, wa, wb, tie };
    }
    // the scoreboard on one day: every game's record that day, then the day's best lines
    function dayBoard(w, games, wd, k) {
      const day = wd.days[k];
      if (!day || !day.teams) return "";
      const li = (m) => { const r = dayRecord(m, day), side = (t, n, won) => `<span class="db-t${won ? " won" : ""}">${teamAv(T(t), "sm")}<b class="ds-l">${esc(T(t).name)}</b><b class="ds-s">${esc(T(t).abbr)}</b><span class="db-n">${n}</span></span>`;
        return `<a class="db-g" href="${matchHref(w, m.i)}">${side(m.a, r.wa, r.wa > r.wb)}<span class="ps db-x">${r.tie ? `${r.tie} tied` : "vs"}</span>${side(m.b, r.wb, r.wb > r.wa)}</a>`; };
      return `<div class="card dboard"><div class="mod-h"><h2>${esc(dayLabel(day.date, true))}</h2><span class="grow"></span><span class="ps">Categories won that day</span></div><div class="db-l">${games.map(li).join("")}</div></div>${dayStars(day)}`;
    }
    // a line in words: 3-for-5, 2 HR, 4 RBI / 7 IP, 1 ER, 9 K, W
    function lineWords(st) {
      if (st.outs != null && !st.ab) {
        const bits = [`${S.fmt.ip(st.outs / 3)} IP`, `${Math.round(st.er || 0)} ER`, `${st.k || 0} K`];
        for (const [k, l] of [["w", "W"], ["sv", "SV"], ["hld", "HLD"], ["qs", "QS"]]) if (st[k]) bits.push(st[k] > 1 ? `${st[k]} ${l}` : l);
        return bits.join(", ");
      }
      const bits = [`${st.h || 0}-for-${st.ab || 0}`];
      for (const [k, l] of [["hr", "HR"], ["rbi", "RBI"], ["r", "R"], ["sb", "SB"]]) if (st[k]) bits.push(st[k] > 1 ? `${st[k]} ${l}` : l);
      return bits.join(", ");
    }
    // a rough game score, to pick the day's best lines
    const dayVal = (st) => (st.outs != null && !st.ab
      ? st.outs / 2 + (st.k || 0) - 2 * (st.er || 0) - 0.6 * (st.bbh || 0) + 4 * (st.w || 0) + 4 * (st.sv || 0) + 2 * (st.hld || 0) + 2 * (st.qs || 0) - 2 * (st.l || 0)
      : (st.tb || 0) + (st.r || 0) + (st.rbi || 0) + 2 * (st.sb || 0) + (st.hr || 0) - 0.25 * Math.max(0, (st.ab || 0) - (st.h || 0)));
    function dayStars(day) {
      const all = [];
      for (const [t, rows] of Object.entries(day.teams || {})) for (const [pid, sl, st] of rows) all.push({ t: +t, pid, st, pit: st.outs != null && !st.ab, v: dayVal(st) });
      const top = (pit) => all.filter((x) => x.pit === pit).sort((a, b) => b.v - a.v).slice(0, 3);
      const li = (x) => { const p = ctx.byId[x.pid]; return `<li><span class="grow">${p ? `<span data-player="${esc(p.id)}" style="cursor:pointer">${pname(sport, p, "", { size: "sm" })}</span>` : `<b>${esc(String(x.pid).replace(/^y:/, ""))}</b>`}<small class="dline">${esc(lineWords(x.st))}</small></span><a href="${teamHref(x.t)}" class="row" style="gap:6px;text-decoration:none;color:inherit" title="${esc(T(x.t).name)}">${teamAv(T(x.t), "sm")}<span class="ps">${esc(T(x.t).abbr)}</span></a></li>`; };
      const h = top(false), p = top(true);
      if (!h.length && !p.length) return "";
      return `<div class="card dstars"><div class="mod-h"><h2>Best of the day</h2><span class="grow"></span><span class="ps">Across the league, starters only</span></div><div class="dstars-g"><div><b class="ps">Hitters</b><ul class="dl">${h.map(li).join("")}</ul></div><div><b class="ps">Pitchers</b><ul class="dl">${p.map(li).join("")}</ul></div></div></div>`;
    }
    function dayView(w, m, wd, k) {
      const day = wd.days[k];
      if (!day || !day.teams) return "";
      const rowsOf = (t) => ((day.teams || {})[t] || []).map((r) => [r[0], r[1], null, r[2]]);
      return `${dayScore(m, day)}${dayStars(day)}${partBoxes(m, rowsOf, { total: true, sub: `Starters who played, ${dayShort(day.date)}`, empty: (title) => `No ${title.toLowerCase()} played.` })}`;
    }
    function catBoxes(w, m, la, lb) {
      if (m.final && !m.ta && !m.tb && L().imported) {
        const wk = importedBox(w);
        if (wk === undefined) return `<div class="card"><div class="bd"><p class="ps" style="margin:0">Loading the box score…</p></div></div>`;
        if (wk && (wk[m.a] || wk[m.b])) return importedBoxes(w, m, wk);
        return `<div class="card"><div class="bd"><p class="ps" style="margin:0">This week came over from ${esc(L().imported.from || "another site")} as each team's category totals (above), so there's no player-by-player box score for it.</p></div></div>`;
      }
      // hoops (one table): the week's totals, so a counting stat reads whole (38 minutes, not 38.0); shooting
      // percentages from the week's makes and tries
      const whole = (c) => Object.assign({}, c, { fmt: (v) => (v == null ? "" : c.ratio ? c.fmt(v) : Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10)) });
      const cols = (grp) => U.statColumns(sport, L().scoring).filter((c) => (grp === "all" ? !c.posOnly && c.col !== "min" && (typeof c.col === "string" || c.ratio) : c.group === grp && typeof c.col === "string")).map((c) => (grp === "all" ? whole(c) : c));
      // daily lineups: everyone who started at least one day, his line from just those days
      if (G.hasDays(L(), ctx, w)) {
        const dbox = (team) => {
          const dl = G.dailyLines(L(), ctx, team, w), ids = [...new Set(dl.map((x) => x[0].id))];
          const slotOf = (pid) => { for (let d = 6; d >= 0; d--) { const k = G.lineupFor(L(), ctx, team, w, d).indexOf(pid); if (k >= 0 && dl.some((x) => x[0].id === pid && x[2] === d)) return L().settings.lineup[k]; } return "BN"; };
          const tbl = (grp, title) => {
            const cs = cols(grp), mine = ids.filter((pid) => (sport.groups ? slotGrp(slotOf(pid)) || U.playerGroup(sport, ctx.byId[pid]) : "all") === grp).sort((a, b) => L().settings.lineup.indexOf(slotOf(a)) - L().settings.lineup.indexOf(slotOf(b)));
            const tr = mine.map((pid) => { const p = ctx.byId[pid], x = G.dailyPlayerLine(L(), ctx, team, pid, w), ps = { l: x.line }; return `<tr><td class="c"><span class="slot">${esc(slotOf(pid))}</span></td><td class="nm"><span data-player="${esc(pid)}" style="cursor:pointer">${pname(sport, p, `${x.days} day${x.days === 1 ? "" : "s"}`, { size: "sm" })}</span></td>${cs.map((c) => { const v = U.statCell(sport, ps, c); return `<td class="r num">${v == null ? `<span class="ps">-</span>` : c.fmt(v)}</td>`; }).join("")}</tr>`; }).join("");
            return `<table class="t mbox"><thead><tr><th class="c">Slot</th><th>${title}</th>${cs.map((c) => `<th class="r num">${esc(c.label)}</th>`).join("")}</tr></thead><tbody>${tr || `<tr><td colspan="${cs.length + 2}" class="empty">No ${title.toLowerCase()} have played yet.</td></tr>`}</tbody></table>`;
          };
          return `<div class="card mbox-c"><div class="mod-h">${teamAv(T(team), "sm")}<h2>${esc(T(team).name)}</h2><span class="grow"></span><span class="ps">Each player's days in the lineup</span></div><div class="table-wrap">${boxGroups().map((g) => tbl(g, boxTitle(g))).join("")}</div></div>`;
        };
        return mboxWrap(m, dbox(m.a), dbox(m.b));
      }
      // the team's totals under a hoops box score: counting stats added up, percentages from the summed makes and tries
      const addLine = (acc, x) => { for (const [k, v] of Object.entries(x || {})) if (Array.isArray(v)) { const t = (acc[k] = acc[k] || []); v.forEach((n, j) => { if (typeof n === "number") t[j] = (t[j] || 0) + n; }); } return acc; };
      const box = (team, lu) => {
        const tbl = (grp, title) => {
          const cs = cols(grp), sum = {};
          const rows = L().settings.lineup.map((sl, i) => [sl, i]).filter(([sl]) => slotGrp(sl) === grp).map(([sl, i]) => {
            const p = lu[i] && ctx.byId[lu[i]], wl = p && frac(w) > 0 ? G.playerWeek(L(), ctx, p, w, frac(w)) : null;
            const gpc = grp === "all" && cs.find((c) => /^g(p)?$/.test(c.col || "")), ps = wl && !(gpc && !U.statCell(sport, { l: wl }, gpc)) ? { l: wl } : null;
            if (ps && grp === "all") addLine(sum, wl);
            return `<tr><td class="c"><span class="slot">${esc(sl)}</span></td><td class="nm">${p ? `<span data-player="${esc(p.id)}" style="cursor:pointer">${pname(sport, p, "", { size: "sm" })}</span>` : `<span class="ps">Empty</span>`}</td>${cs.map((c) => { const v = ps ? U.statCell(sport, ps, c) : null; return `<td class="r num">${v == null ? `<span class="ps">-</span>` : c.fmt(v)}</td>`; }).join("")}</tr>`;
          }).join("");
          const tot = grp === "all" && Object.keys(sum).length ? `<tfoot><tr class="mtot"><td></td><td><b>Totals</b></td>${cs.map((c) => { const v = U.statCell(sport, { l: sum }, c); return `<td class="r num">${v == null ? `<span class="ps">-</span>` : c.fmt(v)}</td>`; }).join("")}</tr></tfoot>` : "";
          return `<table class="t mbox"><thead><tr><th class="c">Slot</th><th>${title}</th>${cs.map((c) => `<th class="r num"${c.title ? ` title="${esc(c.title)}"` : ""}>${esc(c.label)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody>${tot}</table>`;
        };
        // the innings minimum: how far along this team is (short of it, ERA and WHIP go to the other side)
        const min = L().settings.minIP, side = team === m.a ? m.ta : m.tb, ip = side && side.parts && side.parts.era ? side.parts.era[1] : null;
        const ipTag = min && ip != null ? `<span class="tag ${ip >= min ? "win" : m.final ? "loss" : ""}" title="At least ${min} innings a week, or this team loses ERA and WHIP">${S.fmt.ip(ip)} of ${min} IP</span>` : "";
        return `<div class="card mbox-c"><div class="mod-h">${teamAv(T(team), "sm")}<h2>${esc(T(team).name)}</h2><span class="grow"></span>${ipTag}</div><div class="table-wrap">${boxGroups().map((g) => tbl(g, boxTitle(g))).join("")}</div></div>`;
      };
      return mboxWrap(m, box(m.a, la), box(m.b, lb));
    }
    function matchupPage(sub, arg) {
      if (allplay1()) return weekBoardPage();
      if (gl()) return blockPage(sub);
      if (roto()) return rotoWeekPage(sub);
      if (tot()) return totalWeekPage(sub);
      let w = +sub || curWeek(), i = arg !== "" && arg != null ? +arg : null;
      const asked = w;
      w = Math.max(1, Math.min(w, curWeek()));
      const games = G.matchups(L(), ctx, w, frac(w));
      if (sub && asked !== w) badLink(`Week ${asked} ${asked > curWeek() ? "hasn't happened yet" : "doesn't exist"}. Showing ${weekLabel(w).replace(/Week/, "week")}.`);
      else if (i != null && !games[i]) badLink(`${weekLabel(w)} has no game ${i + 1}. Showing your matchup.`);
      let m = i != null && games[i] ? games[i] : games.find((g) => isMe(g.a) || isMe(g.b)) || games[0];
      if (m && isMe(m.b)) m = flip(m);
      if (!m) return `<div class="wrap page"><p class="empty">No games this week.</p></div>`;
      // best ball shows the lineup that actually counted
      const la = (bb() && m.ta && m.ta.lineup) || G.lineupFor(L(), ctx, m.a, w), lb = (bb() && m.tb && m.tb.lineup) || G.lineupFor(L(), ctx, m.b, w);
      const ptsA = (m.ta && m.ta.players) || {}, ptsB = (m.tb && m.tb.players) || {};
      const wk = G.WEEK[sport.key] || { weeks: 20 };
      // before the week's first game, each line shows his projection, not a zero
      const preWk = pts() && !m.final && !m.live && !(m.sa || m.sb);
      const rows = L().settings.lineup.map((slot, k) => {
        const pa = la[k] && ctx.byId[la[k]], pb = lb[k] && ctx.byId[lb[k]];
        const xa = pa && !preWk ? (pts() ? ptsA[pa.id] : weekLine(pa, w)) : null, xb = pb && !preWk ? (pts() ? ptsB[pb.id] : weekLine(pb, w)) : null;
        const cmp = pts() && xa != null && xb != null;
        return { slot, a: { p: pa, pts: xa, proj: pts() && pa && !m.final ? (xa || 0) + (projFor(pa, xa, w) - (xa || 0)) * G.slotMult(L(), k, pa.id) : null, w: cmp && xa > xb, game: pa ? gameChip(pa, w) : "" }, b: { p: pb, pts: xb, proj: pts() && pb && !m.final ? (xb || 0) + (projFor(pb, xb, w) - (xb || 0)) * G.slotMult(L(), k, pb.id) : null, w: cmp && xb > xa, game: pb ? gameChip(pb, w) : "" } };
      });
      // playing, yet to play and done, for each lineup
      const tallyOf = (ids) => { const c = { in: 0, pre: 0, post: 0 }; for (const id of ids) { const p = id && ctx.byId[id], gs = p && gamesOf(p, w); if (!gs) return null; const g = gameNow(gs); if (!g) c.post++; else if (g.state === "in") c.in++; else if (gs.some((x) => x.state === "pre")) c.pre++; else c.post++; } return c; };
      const ta = !m.final && tallyOf(la), tb = !m.final && tallyOf(lb);
      const pips = (c, name) => `<div class="left-t"><b>${esc(name)}</b><span class="lp in" title="Playing now">${c.in} playing</span><span class="lp pre" title="Yet to play">${c.pre} to play</span><span class="lp post" title="Done">${c.post} done</span></div>`;
      const leftHtml = ta && tb ? `<div class="left-l">${pips(ta, T(m.a).name)}${pips(tb, T(m.b).name)}</div>` : "";
      // scoring plays from the live feed, for both lineups, newest first
      const lvw = liveWeek(w), mine = new Set(la.concat(lb).filter(Boolean));
      const plays = lvw && lvw.feed ? lvw.feed.filter((x) => mine.has(x.id)).slice(-40).reverse().map((x) => {
        const p = ctx.byId[x.id]; if (!p) return null;
        const R = (opts.hooks || {}).real, d = pts() && R ? G.realPts(R.cols ? { line: R.line, cols: R.cols } : { lines: R.lines }, sc(), x.d, p) : null;
        const txt = playText(x.d); if (!txt && !d) return null;
        const side = la.includes(x.id) ? "a" : "b";
        return `<li class="${side}">${U.playerAv ? U.playerAv(sport, p, "sm") : ""}<span class="grow"><b>${esc(p.n)}</b><small>${esc(txt)}</small></span>${d != null ? `<b class="pl-d ${d >= 0 ? "up" : "dn"}">${d >= 0 ? "+" : ""}${fmtS(d)}</b>` : ""}<span class="ps">${esc(U.ago(new Date(x.at).getTime(), now()))}</span></li>`;
      }).filter(Boolean).slice(0, 12) : [];
      const playsHtml = plays.length ? `<div class="card plays"><div class="mod-h"><h2>Scoring plays</h2><span class="ps">Updates every minute</span></div><ul class="pl-l">${plays.join("")}</ul></div>` : "";
      const weeks = Array.from({ length: curWeek() }, (_, k) => k + 1);
      // a day of the week: Yahoo's date picker (category baseball, with day box scores)
      const wd = !pts() && sport.groups ? weekDays(w, m) : null;
      const dsel = wd && ui.mdayW === w && ui.mday != null && wd.days[ui.mday] && wd.days[ui.mday].teams ? ui.mday : null;
      const boxes = !pts() ? (dsel != null ? dayView(w, m, wd, dsel) : catBoxes(w, m, la, lb)) : "";
      return `<div class="wrap page">
        <div class="head"><h1 class="disp">${w > L().settings.weeks ? esc(kindName(m.kind, w)) : L().settings.showdown ? `${esc(L().settings.showdown.label)} showdown` : `${weekLabel(w)} matchup`}</h1>${!pts() ? `<span class="ps">Each starter's line for the week so far.</span>` : ""}</div>
        <div class="row" style="flex-wrap:wrap"><div class="chips" role="group" aria-label="Week">${weeks.map((x) => `<button type="button" data-mweek="${x}" aria-pressed="${x === w}">${weekChip(x)}</button>`).join("")}</div></div>
        ${over() && oneWeekLg() ? finishCard() : ""}<div class="card">${U.versus(versusVM(w, m))}${leftHtml || outlookLine(m)}${medianLine(w, m)}${stakesLine(w, m)}${dealLine(m)}</div>${categoryPlan(m, w)}${w === 1 && L().heist ? heistCard(m.a) : ""}${playsHtml}${gamedayStatus(w)}
        ${wd ? dayStrip(w, wd, dsel) : ""}${boxes}<div class="cols2" style="grid-template-columns:minmax(0,1fr)${!pts() ? ";display:none" : ""}">${U.vsTable(sport, rows, pts() ? (preWk ? { a: m.pa, b: m.pb, proj: true } : { a: m.sa, b: m.sb }) : null, (x) => (x == null ? "-" : typeof x === "string" ? (/^(No games|Didn't play|Yet to play|Playing now|Done this week|No games this week|\d+ games? left)$/.test(x) ? `<span class="ps">${x}</span>` : x) : x.toFixed(1)))}</div>
        <div class="stack" style="gap:8px"><b class="ps">Other games, ${weekLabel(w).replace(/Week/, "week")}</b>${U.scoreboard(gamesVM(w), fmtS)}</div></div>`;
    }

    function teamGameBoxes(w, teams) {
      if (!liveWeek(w)) return "";
      return `<div class="stack">${teams.map(id => {
        const ids = G.lineupFor(L(), ctx, id, w).filter(Boolean);
        return `<details class="card team-game-box"${isMe(id) ? " open" : ""}><summary>${esc(T(id).name)} · player box scores</summary><div class="team-game-list">${ids.map(pid => { const p = ctx.byId[pid]; return p ? `<div>${pname(sport,p)}<div class="gmr">${gameChip(p,w)}</div></div>` : ""; }).join("")}</div></details>`;
      }).join("")}</div>`;
    }
    function gamedayStatus(w) {
      if (!L().settings.real) return "";
      const lv = liveWeek(w), age = lv ? now() - Date.parse(lv.updated) : Infinity;
      // nothing to wait for before the week's first game
      if (!lv && (w > L().week || frac(w) === 0)) return "";
      const delayed = !lv || lv.stale || (lv.errors || []).length || age > 180000;
      return `<div class="gameday-status" role="status"><b>Game box scores</b><span>${!lv ? "Waiting for the game feed" : `${delayed ? "Feed delayed · " : ""}Updated ${esc(new Date(lv.updated).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"}))}`}. Refreshes about once a minute. Fantasy totals use your league’s scoring.</span></div>`;
    }

    /* ---------- Players ---------- */
    // the day a player on waivers clears (11/20), Eastern time like the waiver runs
    const clearDay = (pid) => { const t = G.clearAt(L(), pid); return t ? new Date(t).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "numeric", day: "numeric" }) : ""; };
    function statusOf(p) {
      const own = ctx.own[p.id];
      if (own != null) return `<a href="${teamHref(own)}" class="row" style="gap:6px;text-decoration:none;color:inherit">${teamAv(T(own), "sm")}<span class="ps">${esc(T(own).abbr)}</span></a>`;
      if (G.onWaivers(L(), p.id, now())) return `<span class="tag gold" title="On waivers until ${G.waiverWhen(G.clearAt(L(), p.id))}">W${clearDay(p.id) ? ` ${clearDay(p.id)}` : ""}</span>`;
      if (G.isLocked(L(), p, L().week, now())) return `<span class="tag gold" title="Game started; claims wait until next week">Locked</span>`;
      return `<span class="tag win">FA</span>`;
    }
    /* The watch list: the players you're following, hitters and pitchers in their own tables with their stats and
       who has them. Empty, it says how to add players and suggests the free agents worth a look. */
    /* The trade finder (category leagues). Each team's need in a category is how low it ranks there among the
       league's starting lineups; a deal scores for a team by the category value it gains, weighted by those needs.
       It suggests 1-for-1 deals (hitter for hitter, pitcher for pitcher) and 2-for-1s that help both teams and stay
       close in overall value, best for you first. */
    /* The trade finder. Three ways to look:
         fit   deals that help both lineups where each is weakest, at close to even value
         buy   you win now: send players whose value is in a cheap keeper cost, get players who produce more now
         sell  the reverse: send production, get keeper value for next season
       "Now" is a player's value this season (between seasons, next season's projection); "keeper value" is how many
       rounds he beats his keeper cost by (a 1st-round talent kept in round 15 is worth 14 rounds). */
    /* The trade finder in a points league: what a deal does to each team's best starting lineup. A player's weekly
       value is a blend of what he's scored here (his last six weeks he played, once he has three) and his projection;
       a player listed out counts for less. A deal scores for a team by the points a week its best lineup gains, so a
       bench player who'd start for them is worth something and a third quarterback isn't. It suggests 1-for-1s and
       2-for-1s both ways that help both lineups at close to even trade value (the trade window's meter), best for you
       first. */
    function finderPts() {
      const mid = me(), slots = L().settings.lineup, wk = G.WEEK[sport.key] || { weeks: 20 };
      const OUTR = /^(out|o|ir|il|suspended|susp|pup|nfi)/i, rvs = {};
      const rv = (id) => {
        if (rvs[id] != null) return rvs[id];
        const p = ctx.byId[id]; if (!p) return (rvs[id] = 0);
        const proj = (p.v || 0) / wk.weeks, W = weeksOf(p), played = W.done.filter((x) => x.v > 0).slice(-6);
        let v = played.length >= 3 ? 0.6 * (played.reduce((a, x) => a + x.v, 0) / played.length) + 0.4 * proj : proj;
        if (p.inj && OUTR.test(String(p.inj))) v *= 0.35;
        return (rvs[id] = Math.max(0, v));
      };
      const best = (ids) => FK.draft.assign(sport, ids.map((id) => ctx.byId[id]).filter(Boolean).map((p) => Object.assign({}, p, { v: rv(p.id) })), slots).map((p, i) => (p ? { id: p.id, slot: slots[i], v: p.v } : null)).filter(Boolean);
      const lv = (ids) => best(ids).reduce((a, x) => a + x.v, 0);
      const trv = (ids) => G.sideValue(ctx, ids, 0, L());
      const roster = (t) => L().rosters[t].filter((id) => ctx.byId[id]);
      const mine = roster(mid), myBase = lv(mine), max = L().settings.tradeMax || 9;
      const tops = (ids) => ids.slice().sort((a, b) => rv(b) - rv(a)).slice(0, 10);
      const pairs = (ids) => { const tp = tops(ids), o = []; for (let i = 0; i < tp.length; i++) for (let j = i + 1; j < tp.length; j++) o.push([tp[i], tp[j]]); return o; };
      const out = [];
      for (const t of L().teams) {
        if (t.id === mid) continue;
        const theirs = roster(t.id), base = lv(theirs);
        const gives = mine.map((x) => [x]).concat(max >= 2 ? pairs(mine) : []), gets = theirs.map((x) => [x]).concat(max >= 2 ? pairs(theirs) : []);
        for (const give of gives) for (const get of gets) {
          if (give.length === 2 && get.length === 2) continue;
          const a = trv(give), b = trv(get), swing = (b - a) / ((a + b) || 1);
          if (Math.abs(swing) > 0.12) continue;
          const g1 = lv(mine.filter((x) => !give.includes(x)).concat(get)) - myBase;
          if (g1 < 0.8) continue;
          const g2 = lv(theirs.filter((x) => !get.includes(x)).concat(give)) - base;
          if (g2 < 0.4) continue;
          out.push({ to: t.id, give, get, g1, g2, swing, score: Math.min(g1, g2 * 1.3) - 0.15 * (give.length + get.length - 2) });
        }
      }
      out.sort((x, y) => y.score - x.score);
      const per = {}, sent = {}, picks = out.filter((x) => { const k = x.give.slice().sort().join(","); if ((per[x.to] || 0) >= 2 || (sent[k] || 0) >= 2) return false; per[x.to] = (per[x.to] || 0) + 1; sent[k] = (sent[k] || 0) + 1; return true; }).slice(0, 14);
      // where a player would start for the team getting him, if he would
      const startsAt = (team, ids, inn) => { const b = best(ids); return inn.map((id) => { const x = b.find((y) => y.id === id); return x ? x.slot : null; }); };
      const pl = (ids, slotsIn) => ids.map((id, i) => { const p = ctx.byId[id]; return `<div class="tf-p" data-player="${esc(id)}">${pname(sport, p, `${fmtS(rv(id))} a week${slotsIn && slotsIn[i] ? `, starts at ${esc(slotsIn[i])}` : slotsIn ? ", bench" : ""}`, { size: "sm" })}</div>`; }).join("");
      const meter = (sw) => (Math.abs(sw) < 0.08 ? "About even" : sw > 0 ? "Leans your way" : "Leans their way");
      const row = (x) => {
        const mineAfter = mine.filter((id) => !x.give.includes(id)).concat(x.get), theirsAfter = roster(x.to).filter((id) => !x.get.includes(id)).concat(x.give);
        return `<li class="tf-r"><div class="tf-t">${teamAv(T(x.to), "md")}<span><b class="ell">${esc(T(x.to).name)}</b><small class="ps">${esc(recOf(x.to))}</small></span></div>
        <div class="tf-side"><small>You send</small>${pl(x.give, startsAt(x.to, theirsAfter, x.give))}</div><span class="tf-ar" aria-hidden="true">&#8644;</span><div class="tf-side"><small>You get</small>${pl(x.get, startsAt(mid, mineAfter, x.get))}</div>
        <div class="tf-why"><div><small>Your lineup</small><b class="up">+${fmtS(x.g1)} a week</b></div><div><small>Their lineup</small><b>+${fmtS(x.g2)} a week</b></div><div><small>Trade value</small><b>${meter(x.swing)}</b></div></div>
        <div class="tf-go"><button class="btn sm go" data-tfprop="${x.to}" data-give="${esc(x.give.join(","))}" data-get="${esc(x.get.join(","))}">Propose</button></div></li>`;
      };
      // your thinnest starting spot: the slot where your starter is furthest below the league's typical starter there
      const typical = {};
      for (const t of L().teams) for (const x of best(roster(t.id))) (typical[x.slot] = typical[x.slot] || []).push(x.v);
      const med = (a) => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : 0; };
      const thin = best(mine).map((x) => [x.slot, x.v - med(typical[x.slot] || [])]).sort((a, b) => a[1] - b[1]).filter((x) => x[1] < 0).slice(0, 2).map((x) => x[0]);
      const lead = `Deals that make your best starting lineup score more each week and help the other team's too, at close to even trade value.${thin.length ? ((u) => ` Your thinnest spot${u.length > 1 ? "s are" : " is"} <b>${esc(u.join(" and "))}</b>.`)([...new Set(thin)]) : ""} Points a week blend what each player has scored here with his projection.`;
      return `<div class="wrap page"><div class="head"><h1 class="disp">Trade finder</h1><span class="ps">For ${esc(T(mid).name)}</span></div>
        <p class="tf-lead">${lead}</p>
        ${picks.length ? `<ul class="tf-list card">${picks.map(row).join("")}</ul>` : `<div class="card"><p class="empty" style="margin:0">No deal helps both lineups right now. Try again after a few moves around the league.</p></div>`}</div>`;
    }
    function finderPage() {
      if (!canTrade()) return `<div class="wrap page"><div class="head"><h1 class="disp">Trade finder</h1></div><div class="card"><p class="empty" style="margin:0">${over() ? "The season is over. The finder opens again once the offseason starts and trades are back on." : L().settings.deadline && L().week > L().settings.deadline ? `The trade deadline was week ${L().settings.deadline}, so there's nothing to propose until the offseason.` : "Trades aren't open right now."}</p></div></div>`;
      if (pts()) return finderPts();
      const mid = me(), mode = ["fit", "buy", "sell"].includes(ui.tfMode) ? ui.tfMode : "fit";
      const cats = sc().cats.map((c) => c.k), n = L().teams.length, wk = Math.min(L().week, G.totalWeeks(L()));
      const zc = (id) => (ctx.byId[id] && ctx.byId[id].zc) || {}, val = (id) => (ctx.byId[id] && ctx.byId[id].v) || 0;
      const lu = (t) => G.lineupFor(L(), ctx, t, wk).filter(Boolean);
      const tot = L().teams.map((t) => { const o = {}; for (const id of lu(t.id)) for (const k of cats) o[k] = (o[k] || 0) + (zc(id)[k] || 0); return o; });
      const need = L().teams.map((t) => Object.fromEntries(cats.map((k) => { const r = 1 + tot.filter((x) => (x[k] || 0) > (tot[t.id][k] || 0)).length; return [k, 0.35 + (r - 1) / Math.max(1, n - 1)]; })));
      const grp = (id) => U.playerGroup(sport, ctx.byId[id]);
      const gain = (t, inn, out) => cats.reduce((a, k) => a + need[t][k] * (inn.reduce((s2, id) => s2 + (zc(id)[k] || 0), 0) - out.reduce((s2, id) => s2 + (zc(id)[k] || 0), 0)), 0);
      const Z = window.FK.season, keepOn = !!(Z && (L().settings.keepers || L().settings.keeperRule));
      // rounds of keeper value: where his projected rank would go in a draft against what keeping him costs
      const kv = {};
      const keepVal = (id) => {
        if (kv[id] != null) return kv[id];
        const p = ctx.byId[id]; if (!p || !keepOn) return (kv[id] = 0);
        const c = Z.keeperCost(L(), id); if (c.no || c.round == null) return (kv[id] = 0);
        return (kv[id] = Math.max(0, c.round - Math.ceil(p.rank / n)));
      };
      const keepers = new Set(((L().next && L().next.picks) || {})[mid] || []);
      const mine = L().rosters[mid].filter((id) => ctx.byId[id] && (mode !== "fit" || !keepers.has(id))), max = L().settings.tradeMax || 9;
      const out = [];
      const nowV = (ids) => ids.reduce((x, id) => x + val(id), 0), keepV = (ids) => ids.reduce((x, id) => x + keepVal(id), 0);
      for (const t of L().teams) {
        if (t.id === mid) continue;
        const theirs = L().rosters[t.id].filter((id) => ctx.byId[id]);
        const tops = (ids) => ids.slice().sort((x, y) => val(y) + keepVal(y) - val(x) - keepVal(x)).slice(0, 18);
        const singles = (ids) => ids.map((x) => [x]);
        const pairs = (ids) => { const tp = tops(ids), o = []; for (let i = 0; i < tp.length; i++) for (let j = i + 1; j < tp.length; j++) o.push([tp[i], tp[j]]); return o; };
        const gives = singles(mine).concat(max >= 2 ? pairs(mine) : []), gets = singles(theirs).concat(max >= 2 && mode !== "fit" ? pairs(theirs) : []);
        for (const give of gives) for (const get of gets) {
          if (give.length === 2 && get.length === 2) continue;
          if (mode === "fit") {
            if (get.length !== 1 || give.some((a2) => grp(a2) !== grp(get[0]))) continue;
            const g1 = gain(mid, get, give) + (give.length === 2 ? 0.6 * Math.max(0, val(get[0]) - Math.max(...give.map(val))) : 0), g2 = gain(t.id, give, get);
            const vg = nowV(give), vb = nowV(get);
            const even = give.length === 1 ? Math.abs(vg - vb) <= Math.max(1.5, 0.3 * Math.max(Math.abs(vg), Math.abs(vb))) : vg >= vb * 0.9 && vg <= vb * 1.6 && vb > Math.max(...give.map(val));
            if (g1 > (give.length === 2 ? 0.4 : 0.25) && g2 > (give.length === 2 ? 0.4 : 0.25) && even) out.push({ to: t.id, give, get, g1, g2, score: Math.min(g1, g2 * 1.2) });
            continue;
          }
          // buyer: more now for you, more keeper value for them (seller: the other way). Value now in z units, keeper
          // value in rounds; a round of keeper value is about a quarter of a z unit of production
          const dNow = nowV(get) - nowV(give), dKeep = keepV(give) - keepV(get);
          const youNow = mode === "buy" ? dNow : -dNow, themKeep = mode === "buy" ? dKeep : -dKeep;
          if (youNow < 1 || themKeep < 3) continue;
          const fair = Math.abs(youNow - themKeep * 0.25) <= Math.max(1.5, 0.35 * youNow);
          if (!fair) continue;
          out.push({ to: t.id, give, get, dNow, dKeep, score: Math.min(youNow, themKeep * 0.25) - 0.1 * (give.length + get.length) });
        }
      }
      out.sort((x, y) => y.score - x.score);
      // a couple per team, and no one package of yours in more than two, so the list has range
      const per = {}, sent = {}, picks = out.filter((x) => { const k = x.give.slice().sort().join(","); if ((per[x.to] || 0) >= 2 || (sent[k] || 0) >= 2) return false; per[x.to] = (per[x.to] || 0) + 1; sent[k] = (sent[k] || 0) + 1; return true; }).slice(0, 14);
      const label = (k) => (sc().cats.find((c) => c.k === k) || {}).label;
      const helps = (t, inn, outp) => cats.map((k) => [k, need[t][k] * (inn.reduce((s2, id) => s2 + (zc(id)[k] || 0), 0) - outp.reduce((s2, id) => s2 + (zc(id)[k] || 0), 0))]).filter(([, v]) => v > 0.12).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([k]) => label(k)).filter(Boolean);
      const keepTxt = (id) => { if (!keepOn) return ""; const c = Z.keeperCost(L(), id); return c.no ? "can't be kept" : c.round != null ? `keep Rd ${c.round}` : ""; };
      const pl = (ids) => ids.map((id) => { const p = ctx.byId[id]; return `<div class="tf-p" data-player="${esc(id)}">${pname(sport, p, `${esc(p.prank || "")}${keepTxt(id) ? `, ${esc(keepTxt(id))}` : ""}`, { size: "sm" })}</div>`; }).join("");
      const tags = (xs) => (xs.length ? `<span class="tf-tags">${xs.map((x) => `<span class="tag">${esc(x)}</span>`).join("")}</span>` : "");
      const why = (x) => mode === "fit"
        ? `<div><small>You gain</small>${tags(helps(mid, x.get, x.give)) || `<span class="ps">depth</span>`}</div><div><small>They gain</small>${tags(helps(x.to, x.give, x.get)) || `<span class="ps">depth</span>`}</div>`
        : `<div><small>${mode === "buy" ? "You gain now" : "You gain in keepers"}</small><b>${mode === "buy" ? `+${x.dNow.toFixed(1)} value` : `+${-x.dKeep} rounds`}</b></div><div><small>${mode === "buy" ? "They gain in keepers" : "They gain now"}</small><b>${mode === "buy" ? `+${x.dKeep} rounds` : `+${(-x.dNow).toFixed(1)} value`}</b></div>`;
      const row = (x) => `<li class="tf-r"><div class="tf-t">${teamAv(T(x.to), "md")}<span><b class="ell">${esc(T(x.to).name)}</b><small class="ps">${esc(recOf(x.to))}</small></span></div>
        <div class="tf-side"><small>You send</small>${pl(x.give)}</div><span class="tf-ar" aria-hidden="true">&#8644;</span><div class="tf-side"><small>You get</small>${pl(x.get)}</div>
        <div class="tf-why">${why(x)}</div><div class="tf-go"><button class="btn sm go" data-tfprop="${x.to}" data-give="${esc(x.give.join(","))}" data-get="${esc(x.get.join(","))}">Propose</button></div></li>`;
      const weak = cats.map((k) => [k, need[mid][k]]).sort((x, y) => y[1] - x[1]).slice(0, 4).map(([k]) => label(k));
      const lead = mode === "fit" ? `Your lineup ranks lowest in <b>${esc(weak.join(", "))}</b>. These deals add there while giving the other team something it needs, at close to even value${keepers.size ? ". Your declared keepers are left out" : ""}.`
        : mode === "buy" ? `Win now: you send players whose value is a cheap keeper cost and get players who produce more${G.offseason(L()) ? " next season" : " this season"}. The other team banks keeper value.`
        : `Build for next season: you send production and get players who beat their keeper cost by the most rounds. The other team gets the better player now.`;
      const seg = `<div class="seg" role="group" aria-label="Trade finder mode">${[["fit", "Best fit"], ["buy", "Buyer"], ["sell", "Seller"]].map(([k, nm]) => `<button type="button" data-tfmode="${k}" aria-pressed="${k === mode}"${!keepOn && k !== "fit" ? " disabled" : ""}>${nm}</button>`).join("")}</div>`;
      return `<div class="wrap page"><div class="head"><h1 class="disp">Trade finder</h1><span class="ps">For ${esc(T(mid).name)}</span><span class="grow"></span>${seg}</div>
        <p class="tf-lead">${lead}</p>
        ${picks.length ? `<ul class="tf-list card">${picks.map(row).join("")}</ul>` : `<div class="card"><p class="empty" style="margin:0">${mode === "fit" ? "No deal helps both teams right now. Try again after a few moves around the league." : "No keeper deal lines up right now. Try the other mode, or Best fit."}</p></div>`}</div>`;
    }
    function watchPage(actions) {
      const mid = me(), w = watch(), q = (ui.pf.q || "").toLowerCase();
      const mine = opts.players.filter((p) => w.includes(p.id) && (!q || p.n.toLowerCase().includes(q)));
      const groups = sport.groups && !pts() ? Object.keys(sport.groups).map((g) => [g, U.groupLabel(sport, g)]) : [[null, "Players"]];
      const inGrp = (p, g) => !g || U.playerGroup(sport, p) === g;
      const tbl = (list, g, title) => {
        const cols = U.poolColumns(sport, { allLine: true, players: opts.players, salary: !!L().settings.hardCap, money: auctionLg(), value: pts(), group: g, scoring: L().scoring, owner: statusOf, ownerSort: (p) => (ctx.own[p.id] == null ? -1 : ctx.own[p.id]), actions });
        const rows = U.sortRows(list, cols, ui.psort);
        return `<div class="stack" style="gap:6px;margin-top:14px"><h2 style="margin:0;font-size:15px">${title} <span class="ps">${rows.length}</span></h2>${U.table({ cols, rows, sort: ui.psort, dense: true, id: g ? `fk-watch-${g}` : "fk-watch", empty: "None yet.", rowAttr: (p) => `data-player="${esc(p.id)}"${ctx.own[p.id] === mid ? ' class="me"' : ""}` })}</div>`;
      };
      const head = `<div class="head"><h1 class="disp">Watch list</h1><span class="ps">${mine.length ? `${mine.length} player${mine.length === 1 ? "" : "s"} you're following` : "Players you're following"}</span></div>`;
      if (!w.length) {
        const free = opts.players.filter((p) => ctx.own[p.id] == null).sort((a, b) => a.rank - b.rank);
        return `<div class="wrap page">${head}<div class="card"><div class="bd stack"><p style="margin:0"><b>Follow players here.</b> Tap the star next to anyone on Free agents or All players, or on his player card. He shows up in this list with his stats, his status and who has him, so you can keep an eye on a pickup or a trade target.</p></div></div>
          ${groups.map(([g, t]) => tbl(free.filter((p) => inGrp(p, g)).slice(0, 6), g, `Free agent ${g ? t.toLowerCase() : "players"} worth a look`)).join("")}</div>`;
      }
      return `<div class="wrap page">${head}<div class="tools">${U.search(ui.pf)}</div>${groups.map(([g, t]) => (mine.some((p) => inGrp(p, g)) ? tbl(mine.filter((p) => inGrp(p, g)), g, t) : "")).join("")}</div>`;
    }
    function playersPage(sub) {
      const mid = me(), w = watch();
      if (sub === "claims") return claimsPage();
      if (sub === "tx") return txPage();
      if (sub === "news" && hasNews()) return newsPage();
      if (sub === "trends") return trendsPage();
      if (sub === "finder") return finderPage();
      if (sub === "market" && L().settings.rental) return marketPage();
      let rows = opts.players.filter((p) => U.passes(sport, p, ui.pf));
      // who's shown, Yahoo's way: everyone, available (free agents and waivers), either alone, all taken, your team,
      // or any one team. Free agents opens on available, All players on everyone
      const show = ui.pshow && (sub === "fa" || sub === "all" || !sub) ? ui.pshow : sub === "fa" ? "avail" : "all";
      const onW = (p) => G.onWaivers(L(), p.id, now());
      const proTeams = [...new Set(opts.players.map((p) => p.t).filter((t) => t && t !== "FA"))].sort();
      if (ui.ppro && (sub === "fa" || sub === "all" || !sub)) rows = rows.filter((p) => p.t === ui.ppro);
      const keptNow = new Set(((L().draft && L().draft.board) || []).filter((x) => x && x.keeper).map((x) => x.pid));
      if (sub === "fa" || sub === "all" || !sub) rows = rows.filter((p) => { const o = ctx.own[p.id]; return show === "all" ? true : show === "avail" ? o == null : show === "fa" ? o == null && !onW(p) : show === "w" ? o == null && onW(p) : show === "taken" ? o != null : show === "mine" ? o === mid : show === "il" ? o == null && G.irEligible(p) : show === "keep" ? keptNow.has(p.id) : show === "watch" ? w.includes(p.id) : o === +show; });
      if (sub === "watch") rows = rows.filter((p) => w.includes(p.id));
      // two quick filters: healthy players only, and players who'd start for you over someone in your lineup now
      const OUT = /^(out|o|ir|il|doubtful|d|suspended|susp|pup|nfi|inj)/i;
      if (ui.phealthy) rows = rows.filter((p) => !p.inj || !OUT.test(String(p.inj)));
      const startsFor = (() => {
        if (mid == null || !ui.pstarts) return null;
        const lu = G.lineupFor(L(), ctx, mid, curWeek()), sl = L().settings.lineup;
        return (p) => ctx.own[p.id] !== mid && sl.some((slot, i) => S.fits(sport, p, slot) && (!lu[i] || !ctx.byId[lu[i]] || (p.vor || 0) > (ctx.byId[lu[i]].vor || 0)));
      })();
      if (startsFor) rows = rows.filter(startsFor);
      // recent form: the table reads each player's last 1, 2 or 4 weeks of box scores instead of his season
      const range = recentOn() && RECENT.some((x) => x[0] === ui.prange) ? ui.prange : null;
      if (range) rows = rows.map((p) => recentOf(p, range));
      const actions = (p) => {
        const own = ctx.own[p.id];
        const star = mid != null ? `<button class="star${w.includes(p.id) ? " on" : ""}" data-watch="${esc(p.id)}" aria-label="${pre() ? "Queue" : "Watch"} ${esc(p.n)}" aria-pressed="${w.includes(p.id)}">${w.includes(p.id) ? "&#9733;" : "&#9734;"}</button>` : "";
        if (mid == null || !canMove()) return star;
        const myClaim = own == null ? L().claims.find((c) => c.team === mid && c.add === p.id && c.status === "open") : null;
        if (myClaim) return `${star}<a class="tag gold" href="#players/claims" title="Your pending claim">Bid $${myClaim.bid}</a>`;
        if (own == null) return `${star}<button class="btn icon add" data-add="${esc(p.id)}" aria-label="${G.needsClaim(L(), p.id, now()) ? "Claim" : "Add"} ${esc(p.n)}" title="${G.needsClaim(L(), p.id, now()) ? "Put in a claim" : "Add"}">+</button>`;
        if (own === mid) return `${star}<button class="btn icon drop" data-drop="${esc(p.id)}" aria-label="Drop ${esc(p.n)}">&minus;</button>`;
        return L().settings.trades === false ? star : `${star}<button class="btn icon trade" data-trade="${own}" data-want="${esc(p.id)}" aria-label="Trade for ${esc(p.n)}">&#8644;</button>`;
      };
      // on a phone the Status column sits out when everyone listed is available; a waiver player is marked by his name
      const ownerHide = ["avail", "fa", "w"].includes(show) || sub === "watch";
      const nameTail = show === "avail" ? (p) => (ctx.own[p.id] == null && onW(p) ? `<span class="tag gold wtag-s" title="On waivers: put in a claim">W</span>` : "") : null;
      const cols = U.poolColumns(sport, { allLine: true, players: opts.players, salary: !!L().settings.hardCap, money: auctionLg(), value: pts(), group: U.groupOf(sport, ui.pf), scoring: L().scoring, owner: statusOf, ownerHide, nameTail, gpHide: true, ownerSort: (p) => (ctx.own[p.id] == null ? -1 : ctx.own[p.id]), actions, extra: pts() && !over() && !G.offseason(L()) && !pre() ? [{ k: "wkp", label: `Wk ${curWeek()}`, cls: "r num", title: `Projected fantasy points for the rest of week ${curWeek()}: his projection for the games he has left`, sort: (p) => projFor(p, 0, curWeek()), html: (p) => { const v = projFor(p, 0, curWeek()); return v > 0.05 ? `<b>${v.toFixed(1)}</b>` : `<span class="ps">0.0</span>`; } }] : [] });
      // Yahoo's columns beside ours: games played, last season's preseason and final ranks, and % rostered (another
      // site's, when the league came from one: L.ext)
      { const ext = (L().ext && L().ext.ranks) || null, xr = (p) => (ext && ext[p.id]) || {}, yr = Number(L().season) || "", grp = U.groupOf(sport, ui.pf);
        const add = [].concat(grp && sport.cols[grp] && sport.cols[grp].g != null ? [{ k: "gp", label: "GP", cls: "r num gpc", hide: "s", title: "Games played last season", sort: (p) => S.stat(sport, p, grp, "g") || 0, html: (p) => { const v = S.stat(sport, p, grp, "g"); return v == null ? `<span class="ps">-</span>` : String(Math.round(v)); } }] : [],
          ext ? [{ k: "pre", label: "Pre", cls: "r num hide-s", title: `${L().ext.source} preseason rank, ${yr}`, sort: (p) => xr(p).pre || 1e4, asc: true, html: (p) => (xr(p).pre ? String(xr(p).pre) : `<span class="ps">-</span>`) },
            { k: "fin", label: "Final", cls: "r num hide-s", title: `${L().ext.source} rank for the ${yr} season`, sort: (p) => xr(p).szn || 1e4, asc: true, html: (p) => (xr(p).szn ? String(xr(p).szn) : `<span class="ps">-</span>`) },
            { k: "ros", label: "% Ros", cls: "r num hide-s", title: `Rostered in ${L().ext.source} leagues`, sort: (p) => (xr(p).own != null ? xr(p).own : -1), html: (p) => (xr(p).own != null ? `${Math.round(xr(p).own)}%` : `<span class="ps">-</span>`) }] : []);
        const at = Math.max(1, cols.findIndex((c) => c.k === "pos" || c.k === "prank") + 1);
        if (add.length) cols.splice(at, 0, ...add); }
      // switching to recent form sorts by fantasy points over it (points leagues), unless you've picked a sort
      const fptsCol = range && pts() ? cols.find((c) => c.label === "FPTS") || cols.find((c) => c.label === "FP/G") : null;
      if (ui.prSort) { ui.prSort = false; ui.psort = fptsCol ? { k: fptsCol.k, dir: -1 } : range ? ui.psort : { k: "rank", dir: 1 }; }
      const psort = ui.psort;
      rows = U.sortRows(rows, cols, psort);
      if (sub === "watch") return watchPage(actions);
      return `<div class="wrap page"><div class="head"><h1 class="disp">${sub === "fa" ? "Free agents" : sub === "watch" ? (pre() ? "Your queue" : "Watchlist") : "All players"}</h1><span class="ps">${rows.length} players. ${pre() ? (sub === "watch" ? "Your draft queue, in order: when you're on the clock with auto-pick on, the top one left is yours. Reorder it in the draft room." : "Star a player to put him in your draft queue.") : "FA is free to add now; W is on waivers, so put in a claim."}</span></div>
        ${L().openWaivers > now() && sub !== "all" ? `<div class="banner" style="margin-bottom:12px"><b>Everyone the draft left is on waivers until ${esc(G.waiverWhen(L().openWaivers))}.</b> <span class="muted">Put in claims now${L().settings.waivers === "faab" ? " with a bid" : ""}. They all run then${L().settings.waivers === "faab" ? ", highest bid first" : ", in waiver order"}.</span></div>` : ""}
        ${(() => {
          // how many filters are on beyond the defaults, for the phone's Filters button
          const n = [range, ui.phealthy, ui.pstarts, ui.ppro, ui.pshow && ui.pshow !== (sub === "fa" ? "avail" : "all") ? 1 : 0, U.statSet && U.statSet(sport) === "adv"].filter(Boolean).length;
          return `<div class="tools pf-top">${U.search(ui.pf)}<button type="button" class="btn pf-btn${ui.pfOpen ? " on" : ""}" data-pfopen aria-expanded="${!!ui.pfOpen}">Filters${n ? ` <b>${n}</b>` : ""}</button></div>`;
        })()}
        <div class="tools pf-more${ui.pfOpen ? " open" : ""}">${U.statSwitch ? U.statSwitch(sport) : ""}${recentOn() ? `<div class="seg stsw" role="group" aria-label="Stats from"><button type="button" data-prange="0" aria-pressed="${!range}">Season</button>${RECENT.map(([k, n]) => `<button type="button" data-prange="${k}" aria-pressed="${range === k}">${n.replace(/^Last 2 weeks$/, "2 weeks").replace(/^Last 4 weeks$/, "4 weeks")}</button>`).join("")}</div>` : ""}${U.setSwitch ? U.setSwitch(sport) : ""}${sub === "watch" ? "" : `<label class="sr" for="fk-pshow">Show</label><select id="fk-pshow" class="txsel"><optgroup label="Players">${[["all", "All players"], ["avail", "All available"], ["fa", "Free agents only"], ["w", "Waivers only"], ["il", "IL eligible, available"], ["keep", "Kept this season"], ["watch", "My watch list"], ["taken", "All taken"]].map(([k, n]) => `<option value="${k}"${show === k ? " selected" : ""}>${n}</option>`).join("")}${mid != null ? `<option value="mine"${show === "mine" ? " selected" : ""}>My team</option>` : ""}</optgroup><optgroup label="A team">${L().teams.filter((t) => t.id !== mid).map((t) => `<option value="${t.id}"${show === String(t.id) ? " selected" : ""}>${esc(t.name)}</option>`).join("")}</optgroup></select>`}${proTeams.length > 1 ? `<label class="sr" for="fk-pro">Pro team</label><select id="fk-pro" class="txsel"><option value="">Every ${esc(sport.league || "pro")} team</option>${proTeams.map((t) => `<option value="${esc(t)}"${ui.ppro === t ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>` : ""}<div class="pf-tg" role="group" aria-label="Quick filters"><button type="button" class="tgl${ui.phealthy ? " on" : ""}" data-pflag="phealthy" aria-pressed="${!!ui.phealthy}">Healthy only</button>${mid != null ? `<button type="button" class="tgl${ui.pstarts ? " on" : ""}" data-pflag="pstarts" aria-pressed="${!!ui.pstarts}" title="Players who'd start for you over someone in your lineup now">Would start for me</button>` : ""}</div></div>${range ? `<p class="ps rc-note">${(() => { const ws = recentWeeks(range), md2 = (t) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" }); return ws.length ? `Stats from ${md2(G.weekStart(L(), ws[ws.length - 1]))} to ${md2(Math.min(now(), G.weekStart(L(), ws[0] + 1) - 864e5))}. Rank and projection stay season-long.` : "No games yet."; })()}</p>` : ""}${U.posFilter(sport, ui.pf.pos, [], L().settings.lineup)}
        ${U.table({ cols, rows, sort: psort, dense: true, limit: ui.plimit || 250, id: "fk-players", empty: sub === "watch" ? "Star players to watch them here." : "No one matches.", rowAttr: (p) => `data-player="${esc(p.id)}"${ctx.own[p.id] === mid ? ' class="me"' : ""}` })}</div>`;
    }
    /* A rental league's market: this week's price lines, the players back on waivers from finished deals (claim only,
       $1 or more), and the ones whose deals end this week, so you can line up next week's claims. */
    function marketPage() {
      const mid = me(), w = L().week, RT = G.rentalNow(L()), wl = watch();
      const total = G.totalWeeks(L()), left = Math.max(0, total - w + 1);
      const lastDeal = (pid) => { for (let i = L().tx.length - 1; i >= 0; i--) { const x = L().tx[i]; if (x.type === "lease" && x.drops && x.drops.includes(pid)) return x; } return null; };
      const star = (p) => (mid != null ? `<button class="star${wl.includes(p.id) ? " on" : ""}" data-watch="${esc(p.id)}" aria-label="Watch ${esc(p.n)}" aria-pressed="${wl.includes(p.id)}">${wl.includes(p.id) ? "&#9733;" : "&#9734;"}</button>` : "");
      // what a line buys from here: a deal can't outlast the season, so late on a line can mean the rest of it
      const eff = (x) => (!x || x.starts >= left ? "Rest of season" : x.weeks && x.weeks < left ? F.rentalLabel(x) : `${x.starts} starts by season's end`);
      const allSeason = RT.tiers.every((x) => x.starts >= left);
      const byVal = (a, b) => (b.$ || 0) - (a.$ || 0) || (a.rank || 1e5) - (b.rank || 1e5);
      // back on waivers: off a rental this season and on nobody's roster
      const back = Object.keys(L().leased || {}).filter((pid) => ctx.byId[pid] && ctx.own[pid] == null && U.passes(sport, ctx.byId[pid], ui.pf)).map((pid) => ctx.byId[pid]).sort(byVal);
      const backRow = (p) => {
        const x = lastDeal(p.id), had = x && x.team != null && L().teams[x.team] ? T(x.team) : null;
        const R = mid != null ? bidRange(p, mid) : null, fair = R ? Math.max(1, R.mid) : null;
        const blocked = mid != null && G.rebidBlocked(L(), mid, p.id, now());
        const terms = fair != null ? F.rentalTerms(RT, { price: fair }) : null;
        const act = mid == null ? "" : blocked ? `<span class="ps" title="Your deal with him just ended, so you sit out this waiver run on him">Not this run</span>` : `<button class="btn xs" data-add="${esc(p.id)}">Claim</button>`;
        return `<li class="mk-row"><span data-player="${esc(p.id)}" style="cursor:pointer;min-width:0">${pname(sport, p, had ? `last with ${esc(had.abbr)}${x.why === "clock" ? ", clock ran out" : ""}` : "")}</span><span class="mk-r">${fair != null ? `<span class="mk-fair" title="Fair claim for you, and the deal it buys this week">Fair $${fair}<small>${esc(eff(terms))}</small></span>` : ""}${star(p)}${act}</span></li>`;
      };
      // coming back after this week: the clock's last week, or his last start if he starts
      const soon = [];
      if (w <= total - 1) for (const t of L().teams) {
        if (!G.isAlive(L(), t.id)) continue;
        const lu = new Set(G.lineupFor(L(), ctx, t.id, w).filter(Boolean));
        for (const pid of L().rosters[t.id]) {
          const lf = G.leaseLeft(L(), pid, w), p = ctx.byId[pid];
          if (!lf || !p || !U.passes(sport, p, ui.pf)) continue;
          const clock = lf.weeks === 1 && !lf.toEnd, last = lf.starts <= 1;
          if (clock || (last && lu.has(pid))) soon.push({ p, t, why: clock ? (lf.starts > 1 ? `clock ends with ${lf.starts} starts unused` : "last week on his clock") : "last start, if he plays" });
          else if (last) soon.push({ p, t, why: "one start left, on the bench this week", maybe: true });
        }
      }
      soon.sort((a, b) => !!a.maybe - !!b.maybe || byVal(a.p, b.p));
      const soonRow = ({ p, t, why, maybe }) => `<li class="mk-row${maybe ? " maybe" : ""}"><span data-player="${esc(p.id)}" style="cursor:pointer;min-width:0">${pname(sport, p, `${isMe(t.id) ? "yours" : esc(t.abbr)}, ${why}`)}</span><span class="mk-r">${dealTag(p).trim()}${isMe(t.id) ? "" : star(p)}</span></li>`;
      const lines = RT.tiers.map((x) => `<li><b>$${x.at}+</b><span>${esc(eff(x))}</span></li>`).join("") + `<li><b>Under $${RT.tiers[RT.tiers.length - 1].at}</b><span>All season</span></li>`;
      const cap = 20, more = (n) => (n > cap ? `<li class="empty">And ${n - cap} more. Narrow it by position above.</li>` : "");
      return `<div class="wrap page"><div class="head"><h1 class="disp">Rental market</h1><span class="ps">Players back from rentals come only through a claim of $1 or more, and the claim's price sets the deal. ${esc(claimsRun())}</span></div>
        <div class="card mk-lines"><div class="mod-h"><h2>This week's prices</h2><span class="ps">${w > 1 && L().settings.rental.shrink ? (L().settings.rental.scale !== false ? "Prices and deals both shrink as the season goes." : "Deals get shorter as the season goes.") : L().settings.rental.scale !== false && w > 1 ? "They fall as the season goes." : "The draft's lines."} ${allSeason ? `With ${left} week${left === 1 ? "" : "s"} left, every deal lasts the season: the price only decides who gets him.` : `${left} week${left === 1 ? "" : "s"} left, playoffs included: no deal runs past the season.`}</span></div><ul class="mk-tiers">${lines}</ul></div>
        <div class="tools" style="margin:12px 0">${U.posFilter(sport, ui.pf.pos, [], L().settings.lineup)}</div>
        <div class="card"><div class="mod-h"><h2>Back on waivers</h2><span class="ps">${back.length} off a rental</span></div><ul class="feed">${back.slice(0, cap).map(backRow).join("") || `<li class="empty">Nobody yet. When a deal's starts or clock run out, he lands here.</li>`}${more(back.length)}</ul></div>
        <div class="card"><div class="mod-h"><h2>Coming back after ${esc(weekLabel(w).toLowerCase())}</h2><span class="ps">${w > total - 1 ? "The season ends first" : `${soon.filter((x) => !x.maybe).length} deal${soon.filter((x) => !x.maybe).length === 1 ? "" : "s"} ending`}</span></div><ul class="feed">${soon.slice(0, cap).map(soonRow).join("") || `<li class="empty">${w > total - 1 ? "No deal ends before the season does." : "No deal ends this week."}</li>`}${more(soon.length)}</ul>
          <p class="ps" style="padding:0 16px 12px">Star the ones you want: they hit waivers when the week ends${L().settings.rental.rebid ? "" : ", and their old team sits out the first run"}.</p></div></div>`;
    }
    function claimsPage() {
      const mid = me();
      const mine = L().claims.filter((c) => c.team === mid).slice().reverse();
      const open = mine.filter((c) => c.status === "open"), past = mine.filter((c) => c.status !== "open").slice(0, 20);
      const shared = Object.entries(open.reduce((m, c) => (c.drop ? ((m[c.drop] = (m[c.drop] || 0) + 1), m) : m), {})).filter(([, k]) => k > 1);
      const sharedNote = shared.length ? `<div class="alert" style="margin:0 16px 10px"><span>${shared.map(([id, k]) => `${k} claims drop <b>${esc((ctx.byId[id] || {}).n || "the same player")}</b>`).join("; ")}. Claims run highest bid first, so once one wins, the others that drop him fail. Pick a different drop for any you'd want too.</span></div>` : "";
      const row = (c) => `<li style="grid-template-columns:minmax(0,1fr) auto auto;align-items:center"><div class="what">${U.txLine(sport, "add", ctx.byId[c.add])}${c.drop ? U.txLine(sport, "drop", ctx.byId[c.drop]) : ""}</div><b class="dollar">$${c.bid}</b>${c.status === "open" ? `<button class="btn sm" data-unclaim="${c.id}">Cancel</button>` : `<span class="status ${c.status === "won" ? "accepted" : "rejected"}">${c.status === "won" ? "Won" : c.status === "lost" ? `Lost to ${esc(T(c.lostTo).abbr)}` : c.status === "cancelled" ? "Cancelled" : "Failed"}${c.week ? `, week ${c.week}` : ""}</span>`}${c.why ? `<span class="ps" style="grid-column:1/-1">${esc(c.why)}</span>` : ""}</li>`;
      return `<div class="wrap page"><div class="head"><h1 class="disp">Waiver claims</h1><span class="ps">${esc(claimsRun())} Highest bid wins; ties go to waiver priority (you're ${ord(T(mid).priority + 1)}). You have $${T(mid).faab}.</span></div>
        <div class="cols2"><div class="card"><div class="mod-h"><h2>Pending</h2></div>${sharedNote}${open.length ? claimList(open) : `<p class="empty">No pending claims. Players on waivers have a gold W in <a href="#players/fa">Free agents</a>; claim one there.</p>`}</div>
        <div class="card"><div class="mod-h"><h2>Results</h2></div>${past.length ? `<ul class="feed">${past.map(row).join("")}</ul>` : `<p class="empty">Nothing yet.</p>`}</div></div></div>`;
    }
    // Add a free agent (or claim one on waivers), choosing who to drop.
    function addDialog(pid, edit) {
      const mid = me(), p = ctx.byId[pid];
      const onW = G.needsClaim(L(), pid, now()) || G.isLocked(L(), p, L().week, now());
      const irs = G.held(L(), mid);
      const full = L().rosters[mid].length - irs.length >= G.maxRoster(L());
      // the least valuable player first, a bench player ahead of a starter, so the suggested drop never empties a lineup spot
      const luNow = new Set(G.lineupFor(L(), ctx, mid, curWeek()).filter(Boolean));
      const ros = L().rosters[mid].filter((x) => !irs.includes(x) && !G.isLocked(L(), ctx.byId[x], L().week, now())).map((x) => ctx.byId[x]).sort((a, b) => (luNow.has(a.id) - luNow.has(b.id)) || a.vor - b.vor);
      if (!edit && L().settings.maxAdds && G.pickupsLeft(L(), mid) <= 0) { U.toast(`You've used all ${L().settings.maxAdds} pickups this week`, true); return; }
      const faab = onW && L().settings.waivers === "faab";
      const R = faab ? bidRange(p, mid) : null;
      const RT = G.rentalNow(L()), back = !!(L().leased && L().leased[pid]);
      if (R && back) { R.min = Math.max(1, R.min); R.lo = Math.max(R.min, R.lo); R.mid = Math.max(R.min, R.mid); R.hi = Math.max(R.min, R.hi); }
      const others = L().claims.filter((c) => c.team === mid && c.status === "open" && c.add !== pid);
      const othersBid = others.reduce((t, c) => t + c.bid, 0);
      const start = edit ? edit.bid : R ? R.mid : 0;
      const drops = others.reduce((m, c) => (c.drop ? ((m[c.drop] = 1), m) : m), {});
      const wins = faab ? recentWins(p) : [];
      // one chip per amount; when two land on the same dollar, Fair wins, then Strong, then Low
      const quick = R ? [["Min", R.min, 0], ["Low", R.lo, 1], ["Fair", R.mid, 3], ["Strong", R.hi, 2]].filter(([, v, k], i, a) => !a.some(([, v2, k2]) => v2 === v && k2 > k)) : [];
      const bidBox = R ? `<div class="bidbox" style="--pct:${R.have ? Math.round((start / R.have) * 100) : 0}%">
          <div class="bid-top"><label for="bid">${L().settings.waiverPrice === "second" ? "Your top bid" : "Your bid"}</label><span class="bid-amt"><span aria-hidden="true">$</span><input type="number" inputmode="numeric" id="bid" name="bid" min="${R.min}" max="${R.have}" value="${start}" aria-describedby="bid-note"></span></div>
          <input type="range" class="bid-r" min="${R.min}" max="${R.have}" value="${start}" step="1" aria-label="Bid amount" tabindex="-1">
          <div class="bid-sc"><span>$${R.min}</span><span class="bid-fair" style="left:${R.have ? (R.lo / R.have) * 100 : 0}%;width:${R.have ? ((R.hi - R.lo) / R.have) * 100 : 0}%" title="Fair range"></span><span>$${R.have}</span></div>
          <div class="bid-q" role="group" aria-label="Quick bids">${quick.map(([k, v]) => `<button type="button" data-q="${v}" aria-pressed="${v === start}">${k} <b>$${v}</b></button>`).join("")}</div>
          ${L().settings.waiverPrice === "second" ? `<p class="ps" style="margin:0">If you win, you pay the next-highest bid plus $1, never more than this. So bid what he's really worth to you.</p>` : ""}<p class="ps bid-note" id="bid-note"></p>
          ${wins.length ? `<div class="bid-wins"><span class="lbl">Recent winning bids</span>${wins.map((x) => `<span><b>$${x.bid}</b> ${esc(x.p.n)} <span class="ps">${esc(S.positions(x.p)[0])}, to ${esc(T(x.team).abbr)} in week ${x.week}${x.bids > 1 ? ` over ${x.bids - 1} other bid${x.bids > 2 ? "s" : ""}` : ""}</span></span>`).join("")}</div>` : ""}</div>` : "";
      const D = U.dialog(`${!edit && L().settings.maxAdds ? `<p class="ps" style="margin:0 0 6px">${G.pickupsLeft(L(), mid)} of ${L().settings.maxAdds} pickups left this week.</p>` : ""}<div class="pc-h">${U.playerAv(sport, p, "lg")}<div><h3 class="disp">${edit ? "Change your claim for" : onW ? "Claim" : "Add"} ${esc(p.n)}</h3><div class="ps">${p.inj ? `<span class="tag inj">${esc(p.inj)}</span> ` : ""}${posChips(sport, p)} ${U.proTeam(sport, p.t)}, ${esc(p.prank)}${onW ? `. On waivers: ${esc(claimsRun().replace(/^Claims/, "claims"))}` : ""}</div></div></div>
        <form class="stack">${bidBox}${full ? `<div class="field"><span class="lbl">Pick who to drop to make room</span><div class="table-wrap" style="max-height:${R ? 30 : 44}dvh"><table class="t dense droplist"><tbody>${ros.map((q, i) => `<tr><td style="width:28px"><input type="radio" name="drop" value="${esc(q.id)}" id="d${i}"${i === 0 ? " required" : ""}${(edit ? edit.drop === q.id : i === 0) ? " checked" : ""}></td><td><label for="d${i}" style="cursor:pointer">${pname(sport, q, `${esc(q.prank)}${drops[q.id] ? `, <span class="blk-tag">dropped in another claim</span>` : ""}${!edit && i === 0 ? `, <span class="win">${luNow.has(q.id) ? "least valuable on your roster" : "least valuable on your bench"}</span>` : ""}`)}</label></td><td class="r ps">#${q.rank}</td></tr>`).join("")}</tbody></table></div></div>` : `<p class="ps" style="margin:0">You have an open roster spot.</p>`}
          <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">${edit ? "Save the claim" : onW ? (faab ? `Bid <span class="bid-go">$${start}</span>` : "Put in the claim") : full ? "Add and drop" : "Add"}</button></div></form>`,
        (fd) => {
          const drop = fd.get("drop") || null;
          if (full && !drop) { U.toast("Pick who to drop first", true); return false; }
          const bid = +(fd.get("bid") || 0);
          if (faab && bid > T(mid).faab) { U.toast(`You only have $${T(mid).faab} of FAAB`, true); return false; }
          if (onW) return act(() => G.claim(L(), ctx, mid, pid, drop, bid, now()), edit ? "Claim saved." : L().settings.waiverAt == null ? `${faab ? "Bid in" : "Claim in"}. It runs ${G.waiverWhen(G.clearAt(L(), pid))}.` : `Bid in. ${claimsRun()}`);
          return act(() => G.addDrop(L(), ctx, mid, pid, drop, now()), `${p.n} added.`);
        });
      if (!R) return;
      const num = D.querySelector("#bid"), rng = D.querySelector(".bid-r"), box = D.querySelector(".bidbox"), note = D.querySelector("#bid-note"), go = D.querySelector(".bid-go");
      const sync = (v, from) => {
        v = Math.max(R.min, Math.min(R.have, Math.round(+v || 0)));
        if (from !== num) num.value = v;
        if (from !== rng) rng.value = v;
        box.style.setProperty("--pct", `${R.have ? (v / R.have) * 100 : 0}%`);
        D.querySelectorAll("[data-q]").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.q === v)));
        if (go) go.textContent = `$${v}`;
        const where = v < R.lo ? "Below the fair range" : v > R.hi ? "Above the fair range" : "In the fair range";
        const up = RT ? F.rentalNext(RT, v) : null;
        const tier = RT ? F.rentalTerms(RT, { price: v }) : null, wkLeft = Math.max(1, G.totalWeeks(L()) - L().week + 1);
        const short = tier && Math.min(tier.starts, tier.weeks || Infinity) > wkLeft ? ` (${wkLeft} week${wkLeft === 1 ? " is" : "s are"} left in the season)` : "";
        const deal = RT ? `<span class="deal-n${up && up.at - v <= 10 ? " warn" : ""}">At $${v} he's yours for <b>${esc(F.rentalLabel(tier).toLowerCase())}</b>${short}${up && up.at - v <= 10 ? `. $${up.at} or more: ${esc(F.rentalLabel(up.tier).toLowerCase())}` : ""}${back ? ". He came off a rental, so the lowest bid is $1" : ""}.</span>` : "";
        note.innerHTML = `${where} of $${R.lo} to $${R.hi}${R.have ? `, ${Math.round((v / R.have) * 100)}% of your budget` : ""}. If it wins you'll have <b>$${R.have - v}</b> left${othersBid ? `, before your other ${others.length === 1 ? "bid" : `${others.length} bids`} of $${othersBid}` : ""}.${deal}`;
      };
      D.oninput = (e) => { if (e.target === num || e.target === rng) sync(e.target.value, e.target); };
      D.onclick = (e) => { const q = e.target.closest("[data-q]"); if (q) { sync(q.dataset.q); num.focus(); } };
      sync(start);
    }
    function dropDialog(pid) {
      const p = ctx.byId[pid];
      U.confirm(`Drop ${p.n}?`, G.waiverDays(L()) ? `He goes on waivers until ${G.waiverWhen(G.waiverClear(L(), now()))}, then becomes a free agent.` : "He becomes a free agent right away.", "Drop him", () => act(() => G.addDrop(L(), ctx, me(), null, pid, now()), `${p.n} dropped.`));
    }
    // A points league's player card: what he's scored in this league each week, with his average.
    // A points player's weeks in this league: each finished week, and the current one so far against its projection.
    function weeksOf(p) {
      const last = Math.min(L().week - 1, G.totalWeeks(L()));
      const done = Array.from({ length: last }, (_, i) => ({ w: i + 1, v: Math.max(0, G.playerWeek(L(), ctx, p, i + 1, 1).pts || 0) }));
      const cw = over() ? null : curWeek(), so = cw && frac(cw) > 0 ? Math.max(0, G.playerWeek(L(), ctx, p, cw, frac(cw)).pts || 0) : 0;
      return { done, cur: cw ? { w: cw, so, pj: Math.max(so, projFor(p, so, cw) || 0) } : null, avg: done.length ? done.reduce((t, x) => t + x.v, 0) / done.length : null };
    }
    function weekBars(p, W) {
      if (!pts()) return catWeeks(p);
      const vals = W.done.map((x) => x.v), n = vals.length + (W.cur ? 1 : 0);
      if (n < 2) return "";
      const max = Math.max(...vals, W.cur ? W.cur.pj : 0, 1), avg = W.avg || 0, bw = 22, gap = 6, H = 64;
      const x = (i) => i * (bw + gap), y = (v) => H - (v / max) * (H - 6), hgt = (v) => Math.max(2, H - y(v));
      const bars = W.done.map((d, i) => `<g><title>Week ${d.w}: ${fmtS(d.v)}</title><rect x="${x(i)}" y="${Math.min(H - 2, y(d.v)).toFixed(1)}" width="${bw}" height="${hgt(d.v).toFixed(1)}" rx="${d.v ? 3 : 1}" class="${d.v >= avg ? "hi" : ""}"></rect><text x="${x(i) + bw / 2}" y="${H + 13}" text-anchor="middle">${d.w}</text></g>`).join("");
      // this week: an outline to the projection, filled to what he has so far
      const c = W.cur, k = vals.length;
      const now = c ? `<g><title>Week ${c.w}: ${fmtS(c.so)} so far, projected ${fmtS(c.pj)}</title><rect x="${x(k) + 1}" y="${Math.min(H - 2, y(c.pj)).toFixed(1)}" width="${bw - 2}" height="${hgt(c.pj).toFixed(1)}" rx="3" class="pj"></rect>${c.so > 0 ? `<rect x="${x(k)}" y="${Math.min(H - 2, y(c.so)).toFixed(1)}" width="${bw}" height="${hgt(c.so).toFixed(1)}" rx="3" class="so"></rect>` : ""}<text x="${x(k) + bw / 2}" y="${H + 13}" text-anchor="middle" class="cw">${c.w}</text></g>` : "";
      const Wd = x(n) - gap;
      return `<div class="wkbars"><div class="ps"><b>Points by week</b>${W.avg != null ? `, ${fmtS(avg)} a week on average` : ""}${c ? `. The outlined bar is week ${c.w}'s projection` : ""}</div><svg viewBox="0 -2 ${Wd} ${H + 18}" role="img" aria-label="Points by week: ${W.done.map((d) => `week ${d.w} ${fmtS(d.v)}`).join(", ")}${c ? `, week ${c.w} ${fmtS(c.so)} so far of ${fmtS(c.pj)} projected` : ""}" preserveAspectRatio="xMinYMid meet" style="max-width:${Math.max(Wd, 120)}px">${bars}${now}${vals.length ? `<line x1="0" x2="${x(k) - gap}" y1="${y(avg).toFixed(1)}" y2="${y(avg).toFixed(1)}" class="avg"></line>` : ""}</svg></div>`;
    }
    const nextYearOf = () => (Number(L().season) ? Number(L().season) + 1 : "Next");
    // what a player would cost to keep, in a few words for the card's headline row
    function keepShort(p) {
      const c = window.FK.season.keeperCost(L(), p.id);
      if (c.no) return c.no === "late" ? `<span class="tag inel" title="${esc(c.label || "")}">Ineligible</span>` : `<span class="ps" style="font-size:13px">${c.no === "done" ? "Kept the limit" : "Can't keep"}</span>`;
      const yrs = ((L().keepInfo || {})[p.id] || {}).years || 0;
      return c.round != null ? `Rd ${c.round}<em>${yrs ? `kept ${yrs} year${yrs > 1 ? "s" : ""}` : "never kept"}</em>` : c.price != null ? money(c.price) : "-";
    }
    // His season and projection in the league's own categories, a row each (hitting, pitching, or both for a two-way player)
    function seasonCats(p) {
      const cols = U.statColumns(sport, L().scoring), lines = (sport.data && sport.data.lines) || {}, yr = (sport.data && sport.data.season) || L().season;
      const groups = ["bat", "pit", "pg", "sk", "goalie"].filter((g) => p.l && (p.l[g] || p.l["p" + g]));
      if (!groups.length) return "";
      const tbl = (g) => {
        const cs = cols.filter((c) => ((c.group || c.line) === g || (!c.group && !c.line)) && (!sport.gamesCol || c.col !== sport.gamesCol));
        if (!cs.length) return "";
        const gamesCol = sport.gamesCol || "g", gp = sport.cols[g] && sport.cols[g][gamesCol] != null;
        // (a projection's per-game line carries no game count: its GP is a dash, not a zero)
        const row = (lab, line, cls) => `<tr class="${cls}"><th scope="row"><span>${esc(lab)}</span></th>${gp ? `<td class="num">${(() => { const v = S.stat(sport, p, line, gamesCol); return v != null && (v > 0 || cls !== "prj") ? Math.round(v) : `<span class="ps">-</span>`; })()}</td>` : ""}${cs.map((c) => { const v = U.statCell(sport, p, Object.assign({}, c, { line })); return `<td class="num">${v == null ? `<span class="ps">-</span>` : c.fmt(v)}</td>`; }).join("")}</tr>`;
        return `<table class="pc-ln"><thead><tr><th>${sport.groups && sport.groups[g] ? U.groupLabel(sport, g) : "Season"}</th>${gp ? `<th class="num" title="Games">GP</th>` : ""}${cs.map((c) => `<th class="num">${esc(c.label)}</th>`).join("")}</tr></thead><tbody>${p.l[g] ? row(String(yr), g, "act") : ""}${lines["p" + g] && p.l["p" + g] ? row(sport.key === "nhl" ? "Full-season proj" : `${Number(yr) ? Number(yr) + 1 : ""} proj`.trim(), "p" + g, "prj") : ""}</tbody></table>`;
      };
      return `<div class="pc-lns">${groups.map(tbl).join("")}</div>`;
    }
    // the counting categories that say the most about a player, the big ones first: PTS REB AST, R HR RBI, K W SV
    const PREF = ["pts", "reb", "ast", "tpm", "stl", "blk", "r", "hr", "rbi", "sb", "k", "w", "sv", "qs", "hld"];
    const topCats = (p, n = 5) => sc().cats.filter((c) => c.col && p.l[c.line || "pg"] && (sport.cols[c.line || "pg"] || {})[c.col] != null).sort((a, b) => ((PREF.indexOf(a.col) + 99) % 99) - ((PREF.indexOf(b.col) + 99) % 99)).slice(0, n);
    const catVal = (ln, c) => { const v = ln && ln[c.line || "pg"], i = (sport.cols[c.line || "pg"] || {})[c.col]; return v && i != null ? v[i] || 0 : 0; };
    // A category player's weeks: his line in the big categories, one row a week, this week so far and projected
    function catWeeks(p) {
      const cats = topCats(p);
      const last = Math.min(L().week - 1, G.totalWeeks(L()));
      if (!cats.length || last < 1) return "";
      const ws = Array.from({ length: last }, (_, i) => i + 1).slice(-6);
      const row = (lab, ln, cls = "") => `<tr class="${cls}"><th scope="row">${lab}</th>${cats.map((c) => `<td class="num">${Math.round(catVal(ln, c))}</td>`).join("")}</tr>`;
      const cw = over() ? null : curWeek();
      const proj = cw ? G.projectLine(L(), ctx, ctx.own[p.id] != null ? ctx.own[p.id] : -1, p, cw, frac(cw)) : null;
      const tot = proj ? Object.fromEntries(Object.keys(proj[1]).map((k) => [k, (proj[1][k] || []).map((v, i) => v + ((proj[0][k] || [])[i] || 0))])) : null;
      return `<div class="stack" style="gap:6px"><div class="ps"><b>By week</b></div><div class="table-wrap"><table class="t dense pc-wt"><thead><tr><th>Week</th>${cats.map((c) => `<th class="num">${esc(c.label)}</th>`).join("")}</tr></thead><tbody>
        ${ws.map((w) => row(String(w), G.playerWeek(L(), ctx, p, w, 1))).join("")}${cw ? row(`${cw}, so far`, frac(cw) > 0 ? G.playerWeek(L(), ctx, p, cw, frac(cw)) : {}, "cur") + row(`${cw}, projected`, tot, "pj") : ""}</tbody></table></div></div>`;
    }
    // What's ahead this week: his games, and what he has and should end up with
    function weekPanel(p, W) {
      if (over()) return "";
      const w = curWeek(), gs = gamesOf(p, w);
      const games = gs ? (gs.length ? gs.map(oneGame).join("") : `<span class="gm none">No game this week</span>`) : "";
      let nums;
      if (pts()) nums = `${W.cur.so > 0 ? `<div><small>So far</small><b>${fmtS(W.cur.so)}</b></div>` : ""}<div><small>Projected</small><b>${fmtS(W.cur.pj)}</b></div>${W.avg != null ? `<div><small>His average</small><b>${fmtS(W.avg)}</b></div>` : ""}`;
      else {
        const [a, b] = G.projectLine(L(), ctx, ctx.own[p.id] != null ? ctx.own[p.id] : -1, p, w, frac(w));
        nums = topCats(p, 4).map((c) => `<div><small>${esc(c.label)}</small><b>${Math.round(catVal(a, c) + catVal(b, c))}</b></div>`).join("");
      }
      const left = gs && gs.length > 1 ? `<span class="ps">${gs.filter((g) => g.state !== "post").length} of ${gs.length} games left</span>` : "";
      // nothing but this week's projection (no schedule to show, no points yet): that's one number, and it goes in
      // the card's top row instead of a box of its own
      if (pts() && !games && !(W.cur && W.cur.so > 0) && W.avg == null && !p.inj) return "";
      return `<div class="pc-wk"><div class="pc-wk-h"><b>${weekLabel(w)}${pts() ? "" : ", projected"}</b>${left}${p.inj ? `<span class="tag inj">${esc(p.inj)}</span>` : ""}</div>${games ? `<div class="pc-gms">${games}</div>` : ""}<div class="pc-wk-n">${nums}</div></div>`;
    }
    // Everything that's happened to him in this league, newest first
    function leagueLog(p) {
      const items = [], D = L().draft;
      for (const x of L().tx) {
        const got = (x.adds || []).includes(p.id), lost = (x.drops || []).includes(p.id);
        if (!got && !lost) continue;
        const t = T(x.team), o = x.other != null ? T(x.other) : null, ab = (y) => `<b>${esc(y.name)}</b>`;
        const text = x.type === "trade" ? (got ? `Traded to ${ab(t)} by ${ab(o)}` : `Traded to ${ab(o)} by ${ab(t)}`)
          : x.type === "waiver" && got ? `Claimed by ${ab(t)}${x.faab != null ? ` for $${x.faab}${x.bid != null && x.bid !== x.faab ? ` on a $${x.bid} bid` : ""}${x.bids > 1 ? `, over ${x.bids - 1} other bid${x.bids > 2 ? "s" : ""}` : ""}` : ""}`
          : got ? `Added by ${ab(t)}` : `Dropped by ${ab(t)}`;
        items.push({ at: x.at, week: x.week, text });
      }
      if (D) {
        if (D.type === "auction") { const x = (D.sales || []).find((y) => y.pid === p.id); if (x) items.push({ at: x.at || D.done, week: 0, text: `${x.keeper ? "Kept" : "Bought"} by <b>${esc(T(x.team).name)}</b> for ${money(x.price)}` }); }
        else { const i = (D.board || []).findIndex((y) => y && y.pid === p.id); if (i >= 0) { const x = D.board[i], n = D.teams.length; items.push({ at: x.at || D.done, week: 0, text: `${x.keeper ? "Kept" : "Drafted"} by <b>${esc(T(x.team).name)}</b> in round ${Math.floor(i / n) + 1} (${i + 1} overall)` }); } }
      }
      if (!items.length) return "";
      items.sort((a, b) => b.at - a.at);
      return `<div class="stack" style="gap:6px"><div class="ps"><b>In this league</b></div><ul class="pc-log">${items.slice(0, 8).map((x) => `<li><span>${x.text}</span><small>${x.at ? esc(md(x.at)) : x.week ? `Week ${x.week}` : "Draft"}</small></li>`).join("")}</ul></div>`;
    }
    /* Baseball splits and game log on the player card, from MLB's Stats API (it answers pages directly): the last 7, 14
       and 30 days, the season, vs lefties and righties, home and away, then his games, newest first, in this league's
       categories. Fetched when the card opens, kept for the visit. */
    const MLB_ABBR = { 108: "LAA", 109: "ARI", 110: "BAL", 111: "BOS", 112: "CHC", 113: "CIN", 114: "CLE", 115: "COL", 116: "DET", 117: "HOU", 118: "KC", 119: "LAD", 120: "WSH", 121: "NYM", 133: "ATH", 134: "PIT", 135: "SD", 136: "SEA", 137: "SF", 138: "STL", 139: "TB", 140: "TEX", 141: "TOR", 142: "MIN", 143: "PHI", 144: "ATL", 145: "CWS", 146: "MIA", 147: "NYY", 158: "MIL" };
    const mlbCache = {};
    function mlbAgg(games, grp) {
      const n = (k) => games.reduce((a, g) => a + (Number(g.stat[k]) || 0), 0);
      if (grp === "bat") {
        const ab = n("atBats"), h = n("hits"), bb = n("baseOnBalls"), hbp = n("hitByPitch"), sf = n("sacFlies"), tb = n("totalBases"), den = ab + bb + hbp + sf;
        const obp = den ? (h + bb + hbp) / den : null;
        return { g: games.length, pa: n("plateAppearances"), ab, r: n("runs"), h, hr: n("homeRuns"), rbi: n("rbi"), sb: n("stolenBases"), tb, bb, avg: ab ? h / ab : null, obp, ops: obp != null && ab ? obp + tb / ab : null };
      }
      const outs = games.reduce((a, g) => a + (g.stat.outs != null ? Number(g.stat.outs) : (() => { const [w, f] = String(g.stat.inningsPitched || "0").split("."); return Number(w) * 3 + Number(f || 0); })()), 0);
      const ip = outs / 3, er = n("earnedRuns"), bbh = n("baseOnBalls") + n("hits");
      const qs = games.filter((g) => Number(g.stat.gamesStarted) && (g.stat.outs != null ? Number(g.stat.outs) : 0) >= 18 && Number(g.stat.earnedRuns) <= 3).length;
      return { g: games.length, gs: n("gamesStarted"), ip, w: n("wins"), l: n("losses"), sv: n("saves"), hld: n("holds"), k: n("strikeOuts"), er, bb: n("baseOnBalls"), h: n("hits"), era: ip ? er * 9 / ip : null, whip: ip ? bbh / ip : null, qs };
    }
    async function mlbSplits(p, el) {
      if (!el) return;
      const grp = p.l && p.l.pit && !(p.l && p.l.bat) ? "pit" : S.positions(p).every((x) => x === "SP" || x === "RP" || x === "P") ? "pit" : "bat";
      const season = Number(L().season) || Number(sport.data && sport.data.season) || new Date().getFullYear();
      const key = `${p.id}:${grp}:${season}`;
      try {
        const j = mlbCache[key] || (mlbCache[key] = await fetch(`https://statsapi.mlb.com/api/v1/people/${encodeURIComponent(p.id)}/stats?stats=gameLog,statSplits&sitCodes=vl,vr,h,a&group=${grp === "pit" ? "pitching" : "hitting"}&season=${season}&gameType=R`).then((r) => (r.ok ? r.json() : null)));
        const log = ((j && j.stats) || []).find((x) => x.type && x.type.displayName === "gameLog"), sp = ((j && j.stats) || []).find((x) => x.type && x.type.displayName === "statSplits");
        const games = ((log && log.splits) || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1));
        if (!games.length) { el.innerHTML = `<p class="ps" style="margin:0">No ${season} games for him yet.</p>`; return; }
        const cols = [{ col: "g", label: "G", fmt: (v) => String(v) }].concat(grp === "pit" ? [{ col: "gs", label: "GS", fmt: (v) => String(v) }] : [], U.statColumns(sport, L().scoring).filter((c) => c.group === grp && typeof c.col === "string"));
        const fmt = (c, v) => (v == null ? "-" : c.fmt ? c.fmt(v) : String(Math.round(v)));
        // the windows: back from today in season, back from his last game once it's over
        const last = Date.parse(games[0].date + "T12:00:00Z"), end = over() || now() - last > 3 * 864e5 ? last : now();
        const within = (d) => games.filter((g) => end - Date.parse(g.date + "T12:00:00Z") < d * 864e5);
        const name = { vl: grp === "pit" ? "vs lefty hitters" : "vs lefties", vr: grp === "pit" ? "vs righty hitters" : "vs righties", h: "Home", a: "Away" };
        const splitRow = (code) => { const x = ((sp && sp.splits) || []).find((y) => y.split && y.split.code === code); return x ? [name[code], mlbAgg([x], grp), x.stat.gamesPlayed] : null; };
        const rows = [["Last 7 days", mlbAgg(within(7), grp)], ["Last 14 days", mlbAgg(within(14), grp)], ["Last 30 days", mlbAgg(within(30), grp)], [`${season} season`, mlbAgg(games, grp)]]
          .concat(["vl", "vr", "h", "a"].map(splitRow).filter(Boolean).map(([nm, a, g]) => [nm, Object.assign(a, { g: Number(g) || a.g })]));
        const thead = `<tr><th></th>${cols.map((c) => `<th class="num">${esc(c.label)}</th>`).join("")}</tr>`;
        const splitT = `<table class="pc-ln pc-sp"><thead>${thead.replace("<th></th>", `<th>${grp === "pit" ? "Pitching" : "Hitting"} splits</th>`)}</thead><tbody>${rows.map(([nm, a], i) => `<tr class="${i === 3 ? "act" : ""}${i === 4 ? " gs" : ""}"><th scope="row"><span>${esc(nm)}</span></th>${cols.map((c) => `<td class="num">${fmt(c, a[c.col])}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
        const gl = (n) => games.slice(0, n).map((g) => { const a = mlbAgg([g], grp), opp = MLB_ABBR[g.opponent && g.opponent.id] || (g.opponent && g.opponent.name) || ""; return `<tr><th scope="row"><span>${esc(new Date(g.date + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric" }))}</span> <small class="ps">${g.isHome ? "vs" : "@"} ${esc(opp)}</small></th>${cols.map((c) => `<td class="num">${c.col === "g" ? (g.isWin ? `<span class="win">W</span>` : `<span class="ps">L</span>`) : fmt(c, a[c.col])}</td>`).join("")}</tr>`; }).join("");
        const glHead = thead.replace("<th></th>", "<th>Game log</th>").replace(`<th class="num">G</th>`, `<th class="num">Res</th>`);
        el.innerHTML = `${splitT}<table class="pc-ln pc-gl"><thead>${glHead}</thead><tbody>${gl(10)}</tbody></table>${games.length > 10 ? `<button type="button" class="btn sm ghost pc-glmore">All ${games.length} games</button>` : ""}`;
        const more = el.querySelector(".pc-glmore");
        if (more) more.addEventListener("click", () => { el.querySelector(".pc-gl tbody").innerHTML = gl(games.length); more.remove(); });
      } catch (e) { el.innerHTML = `<p class="ps" style="margin:0">MLB's stats didn't answer, so splits and the game log aren't here right now.</p>`; }
    }
    /* ---------- Player news (baseball) ----------
       Two sources, merged newest first: MLB.com stories that name the player (data/news-mlb.json, pulled every two
       hours; the headline links to the story) and MLB's transaction wire straight from its Stats API (injured list
       moves, call-ups and options, trades, signings, releases). */
    const NEWS_DAYS = 21;
    // baseball: MLB.com plus the transaction wire; football, basketball, hockey: ESPN's stories (ESPN's college feed is
    // mostly game previews that name players by last name only, so college hoops has none)
    // (functions, so the tab list can ask before this part of the file has run)
    function hasNews() { return ["mlb", "nfl", "nba", "nhl"].includes(sport.key); }
    function hasWire() { return sport.key === "mlb"; }
    let newsFile, newsAsked = false, wire, wireAsked = false;
    // a jersey number change isn't news
    const noNews = (x) => /number/i.test(x.typeDesc || "") || x.typeCode === "NUM" || /changed (his )?(uniform |jersey )?number/i.test(x.description || "");
    const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
    function newsData() {
      if (!newsAsked) { newsAsked = true; fetch(`data/news-${sport.key}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).then((j) => { newsFile = j && Array.isArray(j.items) ? j : { items: [] }; newsRender(); }).catch(() => { newsFile = { items: [] }; newsRender(); }); }
      return newsFile;
    }
    function wireData() {
      if (!hasWire()) return [];
      if (!wireAsked) { wireAsked = true; fetch(`https://statsapi.mlb.com/api/v1/transactions?sportId=1&startDate=${isoDay(now() - NEWS_DAYS * 864e5)}&endDate=${isoDay(now())}`).then((r) => (r.ok ? r.json() : null)).then((j) => { wire = (j && j.transactions) || []; newsRender(); }).catch(() => { wire = []; newsRender(); }); }
      return wire;
    }
    // only the news page and the home card wait on these files; anywhere else there's nothing to redraw
    const newsRender = () => { const r = route(); if ((r.tab === "players" && r.sub === "news") || r.tab === "league" && (!r.sub || r.sub === "overview")) render(); };
    // a transaction's kind, in a word, with its tag color
    function wireKind(x) {
      const d = (x.description || "").toLowerCase(), t = (x.typeDesc || "").toLowerCase();
      if (/injured list/.test(d)) return /activated|reinstated/.test(d) ? ["Back", "win"] : /transferred/.test(d) ? ["IL", "loss"] : ["IL", "loss"];
      if (t === "trade") return ["Trade", "gold"];
      if (/free agency/.test(d + t)) return ["Free agent", "gold"];
      if (/designated|released|outright/.test(d + t)) return [/released/.test(d + t) ? "Released" : /outright/.test(d + t) ? "Outrighted" : "DFA", "loss"];
      if (/optioned/.test(d)) return ["Optioned", ""];
      if (/recalled|selected|purchased/.test(d)) return ["Called up", "win"];
      if (/signed|claimed/.test(d + t)) return [/claimed/.test(d + t) ? "Claimed" : "Signed", "win"];
      if (/retire/.test(d + t)) return ["Retired", ""];
      return [x.typeDesc || "Move", ""];
    }
    // every news item, as { at, ids, kind, cls, text, url }
    function newsItems() {
      const nf = newsData(), wr = wireData();
      if (nf === undefined && wr === undefined) return undefined;
      const out = [];
      for (const s of (nf && nf.items) || []) out.push({ at: Date.parse(s.at), ids: (s.ids || []).filter((id) => ctx.byId[id]), kind: s.src || "News", cls: "story", text: s.t, url: /^https:\/\//.test(s.u || "") ? s.u : null });
      for (const x of wr || []) { const id = x.person && String(x.person.id); if (!id || !ctx.byId[id] || !x.description || noNews(x)) continue; const [k, c] = wireKind(x); out.push({ at: Date.parse((x.effectiveDate || x.date) + "T12:00:00Z"), ids: [id], kind: k, cls: c, text: x.description, url: null, wire: true }); }
      // one move logged twice (a trade for each club) shows once
      const seen = new Set();
      return out.filter((n) => n.ids.length && !isNaN(n.at)).sort((a, b) => b.at - a.at).filter((n) => { const k = n.text + "|" + n.ids.join(); if (seen.has(k)) return false; seen.add(k); return true; });
    }
    function newsLi(n, o = {}) {
      const tag = `<span class="tag ${n.cls === "story" ? "nw-s" : n.cls}">${esc(n.kind)}</span>`;
      const who = o.noWho ? "" : `<span class="nw-who">${n.ids.slice(0, 3).map((id) => { const p = ctx.byId[id], own = ctx.own[id]; return `<span class="nw-p"><span data-player="${esc(id)}" style="cursor:pointer">${pname(sport, p, "", { size: "sm" })}</span>${own != null ? `<a href="${teamHref(own)}" class="nw-own" title="On ${esc(T(own).name)}">${teamAv(T(own), "sm")}<span class="ps">${esc(T(own).abbr)}</span></a>` : `<span class="tag win nw-fa">FA</span>`}</span>`; }).join("")}</span>`;
      const text = n.url ? `<a href="${esc(n.url)}" target="_blank" rel="noopener" class="nw-t">${esc(n.text)}</a>` : `<span class="nw-t">${esc(n.text)}</span>`;
      return `<li class="nw">${who}<span class="nw-b">${tag}${text}</span><span class="ps nw-at">${esc(new Date(n.at).toLocaleDateString("en-US", { month: "short", day: "numeric" }))}</span></li>`;
    }
    // the card's section: his last year of moves (his own query to MLB) and the stories that name him
    async function playerNews(p, el) {
      if (!el) return;
      let moves = [];
      if (hasWire()) try {
        const j = await fetch(`https://statsapi.mlb.com/api/v1/transactions?playerId=${encodeURIComponent(p.id)}&startDate=${isoDay(now() - 400 * 864e5)}&endDate=${isoDay(now())}`).then((r) => (r.ok ? r.json() : null));
        moves = ((j && j.transactions) || []).filter((x) => x.description && !noNews(x)).map((x) => { const [k, c] = wireKind(x); return { at: Date.parse((x.effectiveDate || x.date) + "T12:00:00Z"), ids: [String(p.id)], kind: k, cls: c, text: x.description, url: null }; });
      } catch (e) { /* the stories still show */ }
      const nf = newsFile || await fetch(`data/news-${sport.key}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (nf && !newsFile) newsFile = nf;
      const stories = ((nf && nf.items) || []).filter((s) => (s.ids || []).includes(String(p.id))).map((s) => ({ at: Date.parse(s.at), ids: [String(p.id)], kind: s.src || "News", cls: "story", text: s.t, url: /^https:\/\//.test(s.u || "") ? s.u : null }));
      // stories that name him first (a team's game recap is tagged with everyone who played in it), newest first in each
      const last = String(p.n || "").split(" ").filter((x) => !/^(jr\.?|sr\.?|ii|iii|iv|v)$/i.test(x)).pop() || "", names = (n) => (last && new RegExp(`\\b${last.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(n.text)) || n.cls !== "story";
      const seen = new Set(), all = stories.concat(moves).sort((a, b) => (names(b) - names(a)) || b.at - a.at).filter((n) => { if (seen.has(n.text)) return false; seen.add(n.text); return true; });
      const od = !hasWire() ? null : ownFile !== undefined ? ownFile : await fetch("data/own-mlb.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      const ow = ownOf(od, String(p.id), 7), owTxt = ow ? `<span class="pc-own" title="Yahoo % rostered, the last 30 days">${spark(ow.row, ow.chg > 0 ? "up" : ow.chg < 0 ? "dn" : "")}<b>${ow.cur}%</b> rostered on Yahoo${ow.chg ? ` <em class="${ow.chg > 0 ? "up" : "dn"}">${ow.chg > 0 ? "+" : ""}${ow.chg} this week</em>` : ""}</span>` : "";
      el.innerHTML = `<div class="mod-h" style="padding:0;flex-wrap:wrap"><h3 style="margin:0;font-size:14px">News</h3><span class="grow"></span>${owTxt || `<span class="ps">${hasWire() ? "MLB.com and MLB transactions" : "ESPN"}</span>`}</div>${all.length ? `<ul class="nw-l">${all.slice(0, 4).map((n) => newsLi(n, { noWho: true })).join("")}</ul>${all.length > 4 ? `<button type="button" class="btn sm ghost nw-more">Show all ${all.length}</button>` : ""}` : `<p class="ps" style="margin:6px 0 0">No news on him in the last year.</p>`}`;
      const more = el.querySelector(".nw-more");
      if (more) more.addEventListener("click", () => { el.querySelector(".nw-l").innerHTML = all.map((n) => newsLi(n, { noWho: true })).join(""); more.remove(); });
    }
    // the league's news: players on your team, on any roster here, or anyone in the pool; or one team's
    function newsPage() {
      const mid = me(), show = ui.newsShow || (mid != null ? "mine" : "owned"), items = newsItems();
      const keep = (n) => show === "all" ? true : show === "owned" ? n.ids.some((id) => ctx.own[id] != null) : show === "fa" ? n.ids.some((id) => ctx.own[id] == null) : show === "mine" ? n.ids.some((id) => ctx.own[id] === mid) : n.ids.some((id) => String(ctx.own[id]) === show);
      const kinds = ui.newsKind || "", list = (items || []).filter(keep).filter((n) => !kinds || (kinds === "story" ? n.cls === "story" : n.cls !== "story"));
      const sel = `<label class="sr" for="fk-nshow">Whose news</label><select id="fk-nshow" class="txsel">${(mid != null ? [["mine", "My team"]] : []).concat([["owned", "Every rostered player"], ["fa", "Free agents"], ["all", "Everyone"]]).map(([k, n]) => `<option value="${k}"${show === k ? " selected" : ""}>${n}</option>`).join("")}<optgroup label="A team">${L().teams.filter((t) => t.id !== mid).map((t) => `<option value="${t.id}"${show === String(t.id) ? " selected" : ""}>${esc(t.name)}</option>`).join("")}</optgroup></select>`;
      const seg = !hasWire() ? "" : `<div class="seg" role="group" aria-label="Kind">${[["", "All"], ["story", "Stories"], ["wire", "Moves"]].map(([k, n]) => `<button type="button" data-nkind="${k}" aria-pressed="${kinds === k}">${n}</button>`).join("")}</div>`;
      return `<div class="wrap page"><div class="head"><h1 class="disp">Player news</h1><span class="ps">The last ${NEWS_DAYS} days: ${hasWire() ? "MLB.com stories and MLB's transaction wire" : "ESPN stories"}</span></div>
        <div class="tools">${sel}${seg}</div>
        <div class="card">${items === undefined ? `<div class="bd"><p class="ps" style="margin:0">Loading the news…</p></div>` : list.length ? `<ul class="nw-l nw-page">${list.slice(0, ui.newsMore ? 400 : 60).map((n) => newsLi(n)).join("")}</ul>${list.length > 60 && !ui.newsMore ? `<div class="bd"><button type="button" class="btn sm ghost" data-nmore>Show all ${list.length}</button></div>` : ""}` : `<div class="bd"><p class="ps" style="margin:0">${show === "mine" ? "Nothing on your players lately." : "Nothing here lately."}</p></div>`}</div></div>`;
    }
    // the home page's card: the latest on rostered players, yours first
    function newsCard() {
      if (!hasNews()) return "";
      const items = newsItems(), mid = me();
      if (items === undefined) return `<div class="card"><div class="mod-h"><h2>Player news</h2><a href="#players/news">All news</a></div><div class="bd"><p class="ps" style="margin:0">Loading…</p></div></div>`;
      const owned = items.filter((n) => n.ids.some((id) => ctx.own[id] != null));
      const mine = mid != null ? owned.filter((n) => n.ids.some((id) => ctx.own[id] === mid)) : [];
      const pick = mine.slice(0, 3).concat(owned.filter((n) => !mine.includes(n))).slice(0, 6).sort((a, b) => b.at - a.at);
      if (!pick.length) return "";
      return `<div class="card nw-card"><div class="mod-h"><h2>Player news</h2><a href="#players/news">All news</a></div><ul class="nw-l">${pick.map((n) => newsLi(n)).join("")}</ul></div>`;
    }
    /* ---------- Ownership trends ----------
       Yahoo's % rostered, pulled once a day into data/own-<sport>.json for the pro sports ({ dates, players: { id:
       [% each date] } }, tools/ownership_pull.py), for who's rising and falling across all of Yahoo; and this league's
       own adds and drops. */
    let ownFile, ownAsked = false, trendFile, trendAsked = false;
    // football: Sleeper's trending adds and drops across its leagues (data/trend-nfl.json, tools/fantasykit_data.py)
    function trendData() {
      if (sport.key !== "nfl") return null;
      if (!trendAsked) { trendAsked = true; fetch("data/trend-nfl.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).then((j) => { trendFile = j && j.windows ? j : null; const r = route(); if (r.tab === "players" && r.sub === "trends") render(); }).catch(() => { trendFile = null; }); }
      return trendFile;
    }
    function ownData() {
      if (!OWN_SPORTS.has(sport.key)) return null;
      if (!ownAsked) { ownAsked = true; fetch(`data/own-${sport.key}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).then((j) => { ownFile = j && Array.isArray(j.dates) ? j : null; const r = route(); if (r.tab === "players" && r.sub === "trends") render(); }).catch(() => { ownFile = null; }); }
      return ownFile;
    }
    // his % now and its change over the last n days (or as far back as the history goes)
    function ownOf(od, id, n) {
      const row = od && od.players && od.players[id];
      if (!row) return null;
      const last = row.length - 1, cur = row[last];
      if (cur == null) return null;
      let k = Math.max(0, last - n);
      while (k < last && row[k] == null) k++;
      return { cur, chg: k < last ? cur - row[k] : null, row: row.slice(Math.max(0, last - 29)) };
    }
    function spark(vals, cls = "") {
      const v = vals.map((x) => (x == null ? null : x)), ok = v.filter((x) => x != null);
      if (ok.length < 2) return "";
      const lo = Math.min(...ok), hi = Math.max(...ok), W = 72, H = 20, sx = W / Math.max(1, v.length - 1), y = (x) => H - 2 - ((x - lo) / Math.max(1, hi - lo)) * (H - 4);
      const pts2 = v.map((x, i) => (x == null ? null : `${(i * sx).toFixed(1)},${y(x).toFixed(1)}`)).filter(Boolean).join(" ");
      return `<svg class="spark ${cls}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><polyline points="${pts2}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
    }
    function trendsPage() {
      const mid = me(), win = [7, 30, 0].includes(ui.trWin) ? ui.trWin : 7, od = ownData();
      const since = win ? now() - win * 864e5 : -Infinity;
      const whoCell = (id) => { const own = ctx.own[id]; return own != null ? `<a href="${teamHref(own)}" class="nw-own" title="On ${esc(T(own).name)}">${teamAv(T(own), "sm")}<span class="ps">${esc(T(own).abbr)}</span></a>` : mid != null && canMove() ? `<button class="btn icon add" data-add="${esc(id)}" aria-label="Add ${esc(ctx.byId[id].n)}">+</button>` : `<span class="tag win">FA</span>`; };
      const prow = (id, right) => `<li class="tr-r"><span data-player="${esc(id)}" style="cursor:pointer;min-width:0">${pname(sport, ctx.byId[id], "", { size: "sm" })}</span>${right}${whoCell(id)}</li>`;
      // Yahoo: the biggest movers over the window, then the most rostered players still free here
      let yahoo = "";
      if (OWN_SPORTS.has(sport.key)) {
        if (od === undefined) yahoo = `<div class="card"><div class="bd"><p class="ps" style="margin:0">Loading Yahoo's % rostered…</p></div></div>`;
        else if (od) {
          const n = win || od.dates.length, rows = Object.keys(od.players).filter((id) => ctx.byId[id]).map((id) => [id, ownOf(od, id, n)]).filter((x) => x[1]);
          const moved = rows.filter((x) => x[1].chg != null && x[1].chg !== 0);
          const col = (title, list, up) => `<div><b class="ps">${title}</b><ul class="dl tr-l">${list.map(([id, o]) => prow(id, `<span class="tr-v">${spark(o.row, up ? "up" : "dn")}<b class="num">${o.cur}%</b><em class="${up ? "up" : "dn"}">${o.chg > 0 ? "+" : ""}${o.chg}</em></span>`)).join("") || `<li class="empty">No moves yet.</li>`}</ul></div>`;
          const free = rows.filter(([id]) => ctx.own[id] == null).sort((a, b) => b[1].cur - a[1].cur).slice(0, 10);
          const days = od.dates.length;
          yahoo = `<div class="card tr-card"><div class="mod-h"><h2>Across Yahoo</h2><span class="grow"></span><span class="ps">% rostered${days > 1 ? `, change over ${win && win < days ? `${win} days` : `${days} days of history`}` : ""}</span></div>
            ${days > 1 ? `<div class="dstars-g">${col("Rising", moved.filter((x) => x[1].chg > 0).sort((a, b) => b[1].chg - a[1].chg).slice(0, 10), true)}${col("Falling", moved.filter((x) => x[1].chg < 0).sort((a, b) => a[1].chg - b[1].chg).slice(0, 10), false)}</div>` : `<div class="bd" style="padding-bottom:4px"><p class="ps" style="margin:0">The daily history starts ${esc(new Date(od.dates[0] + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" }))}; risers and fallers show from the second day.</p></div>`}
            ${free.length ? `<div class="dstars-g tr-free"><div><b class="ps">Most rostered on Yahoo, free here</b><ul class="dl tr-l">${free.map(([id, o]) => prow(id, `<span class="tr-v"><b class="num">${o.cur}%</b></span>`)).join("")}</ul></div></div>` : ""}</div>`;
        } else yahoo = `<div class="card"><div class="bd"><p class="ps" style="margin:0">Yahoo's % rostered isn't in yet. It's pulled once a day.</p></div></div>`;
      }
      // Sleeper: the last day or the last week (this page's 7 days or longer reads its week)
      let sleeper = "";
      if (sport.key === "nfl") {
        const td = trendData();
        if (td === undefined) sleeper = `<div class="card"><div class="bd"><p class="ps" style="margin:0">Loading Sleeper's trends…</p></div></div>`;
        else if (td) {
          const hrs = ui.trSl === 24 ? "24" : "168", wv = td.windows[hrs] || td.windows["168"] || td.windows["24"] || {};
          const scol = (title, list, up) => `<div><b class="ps">${title}</b><ul class="dl tr-l">${(list || []).filter(([id]) => ctx.byId[id]).slice(0, 15).map(([id, c]) => prow(id, `<span class="tr-v"><b class="num ${up ? "up" : "dn"}" title="${c.toLocaleString("en-US")}">${c >= 1e6 ? `${(c / 1e6).toFixed(1)}M` : c >= 1e4 ? `${Math.round(c / 1e3)}K` : c.toLocaleString("en-US")}</b><small class="ps">${up ? "adds" : "drops"}</small></span>`)).join("") || `<li class="empty">Nothing yet.</li>`}</ul></div>`;
          const sseg = `<div class="seg" role="group" aria-label="Sleeper over"><button type="button" data-trsl="24" aria-pressed="${hrs === "24"}">24 hours</button><button type="button" data-trsl="168" aria-pressed="${hrs === "168"}">7 days</button></div>`;
          sleeper = `<div class="card tr-card"><div class="mod-h"><h2>Across Sleeper</h2><span class="grow"></span>${sseg}</div><div class="dstars-g">${scol("Most added", wv.add, true)}${scol("Most dropped", wv.drop, false)}</div><div class="bd" style="padding-top:0"><p class="ps" style="margin:0">Adds and drops in Sleeper leagues. Updated ${esc(U.ago ? U.ago(Date.parse(td.updated)) : td.updated)}.</p></div></div>`;
        } else sleeper = `<div class="card"><div class="bd"><p class="ps" style="margin:0">Sleeper's trends aren't in yet. They update daily.</p></div></div>`;
      }
      // this league: adds and drops in the window
      const adds = {}, drops = {};
      for (const x of L().tx || []) {
        if (x.at < since || !["add", "waiver", "drop"].includes(x.type) && !(x.type == null && (x.adds || x.drops))) continue;
        for (const id of x.adds || []) if (ctx.byId[id]) adds[id] = (adds[id] || 0) + 1;
        for (const id of x.drops || []) if (ctx.byId[id]) drops[id] = (drops[id] || 0) + 1;
      }
      const top = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 10);
      const lcol = (title, list, verb) => `<div><b class="ps">${title}</b><ul class="dl tr-l">${list.map(([id, c]) => prow(id, `<span class="tr-v"><b class="num">${c}</b><small class="ps">${verb}${c === 1 ? "" : "s"}</small></span>`)).join("") || `<li class="empty">None ${win ? `in the last ${win} days` : "this season"}.</li>`}</ul></div>`;
      const league = `<div class="card tr-card"><div class="mod-h"><h2>In this league</h2><span class="grow"></span><span class="ps">Adds and drops</span></div><div class="dstars-g">${lcol("Most added", top(adds), "add")}${lcol("Most dropped", top(drops), "drop")}</div></div>`;
      const seg = `<div class="seg" role="group" aria-label="Over">${[[7, "7 days"], [30, "30 days"], [0, "Season"]].map(([k, n]) => `<button type="button" data-trwin="${k}" aria-pressed="${win === k}">${n}</button>`).join("")}</div>`;
      return `<div class="wrap page"><div class="head"><h1 class="disp">Ownership trends</h1><span class="ps">Who's being picked up and let go</span></div>${pre() && !yahoo ? "" : `<div class="tools">${seg}</div>`}<div class="stack">${yahoo}${sleeper}${pre() ? "" : league}</div></div>`;
    }
    function playerCard(pid) {
      const p = ctx.byId[pid], mid = me(), own = ctx.own[pid];
      if (!p) return;
      let actions = "";
      if (mid != null) {
        const w = watch();
        actions += pre() ? `<button class="btn${w.includes(pid) ? "" : " go"}" data-card="watch">${w.includes(pid) ? "Take out of your queue" : "Add to your queue"}</button>` : `<button class="btn" data-card="watch">${w.includes(pid) ? "Unwatch" : "Watch"}</button>`;
        if (own == null && canMove()) actions += `<button class="btn go" data-card="add">${G.needsClaim(L(), pid, now()) ? "Put in a claim" : "Add"}</button>`;
        else if (own === mid && canMove()) actions += `${L().settings.trades !== false && !over() ? `<button class="btn" data-card="block">${G.blockOf(L(), ctx, mid).includes(pid) ? "Take off the block" : "Put on the block"}</button>` : ""}<button class="btn warn" data-card="drop">Drop</button>`;
        else if (own != null && own !== mid && canTrade()) actions += `<button class="btn go" data-card="trade">Trade for him</button>`;
      }
      actions += `<button class="btn" data-card="compare">Compare</button>`;
      const status = own != null ? `${teamAv(T(own), "sm")} On ${esc(T(own).name)}` : G.onWaivers(L(), pid, now()) ? `<span class="tag gold" title="Claims run ${esc(G.waiverWhen(G.clearAt(L(), pid)))}">On waivers until ${clearDay(pid)}</span>` : `<span class="tag win">Free agent</span>`;
      // the headline numbers: rank and position, then how he's scoring here (season average, the last three weeks),
      // how often his team starts him, and what he'd go for in an auction
      const W = pts() ? weeksOf(p) : null, last3 = W && W.done.length >= 4 ? W.done.slice(-3).reduce((t, x) => t + x.v, 0) / 3 : null;
      const trend = last3 != null && W.avg ? (last3 - W.avg) / W.avg : null;
      const startWeeks = own != null ? Array.from({ length: Math.min(L().week - 1, G.totalWeeks(L())) }, (_, i) => i + 1) : [];
      const started = startWeeks.filter((w) => G.lineupFor(L(), ctx, own, w).includes(pid)).length;
      // baseball between seasons: last season's ranks (another site's, when the league came from one), next season's
      // projected rank, how he got here and what he'd cost to keep
      const ext = (L().ext && L().ext.ranks && L().ext.ranks[pid]) || null, yr0 = Number(L().season) || null, acq = own != null ? acquiredOf(pid, own) : null;
      const base = p.crank != null || ext ? [].concat(ext && ext.pre ? [[`${yr0} preseason`, `#${ext.pre}`]] : [], [[`${yr0} final`, (ext && ext.szn) || p.crank ? `#${(ext && ext.szn) || p.crank}` : "-"]], [[`${yr0 ? yr0 + 1 : "Next"} projected`, `#${p.rank}`]], [["Position", esc(p.prank)]])
        : [["Overall", p.pro && p.prk && !(p.v > 0) ? `P${p.prk}` : `#${p.rank}`], ["Position", esc(p.prank)]];
      const stats = base
        .concat(W && W.avg != null ? [["Per week", fmtS(W.avg)]] : pts() ? [[sport.weekOf != null ? `Week ${sport.weekOf}` : "Projection", sport.weekOf != null ? fmtS(p.v / 17) : String(Math.round(p.v))]] : [])
        .concat(trend != null ? [["Last 3 weeks", `${fmtS(last3)}<em class="${trend >= 0.1 ? "up" : trend <= -0.1 ? "dn" : ""}">${trend >= 0 ? "+" : ""}${Math.round(trend * 100)}%</em>`]] : [])
        .concat(startWeeks.length && !bb() && !L().imported ? [["Started", `${started} of ${startWeeks.length}`]] : [])
        .concat(acq ? [["Acquired", `${esc(acq.how)}<em>${acq.detail}</em>`]] : !auctionLg() && draftedAt(pid) ? [["Drafted", `Round ${draftedAt(pid).r}<em>pick ${draftedAt(pid).n} overall</em>`]] : [])
        .concat((L().settings.keepers || L().settings.dynasty) && window.FK.season ? [[`${nextYearOf()} keeper`, keepShort(p)]] : [])
        .concat(auctionLg() ? [["Auction", p.$ ? money(p.$) : "-"]] : []);
      const mu = !over() ? muOf(p, curWeek()) : null;
      if (mu) stats.push([`${weekLabel(curWeek())} opponent`, mu.bye ? "Bye" : `${mu.home ? "vs" : "@"} ${esc(mu.def)}${mu.rank ? `<em class="${mu.ease === "easy" ? "up" : mu.ease === "tough" ? "dn" : ""}" title="${esc(muTip(p, mu))}">${esc(muShort(p, mu))}</em>` : ""}`]);
      // a category league leads with his season in the league's own categories; a season brought in from another
      // site has no weekly lines here, so there's no week-by-week table for it
      const mlbOn = sport.key === "mlb" && /^\d+$/.test(String(p.id)), newsOn = hasNews() && !mlbOn;
      const wkp = weekPanel(p, W || {});
      // (a one-week game already leads with that NFL week's projection: no second copy under the league's week label)
      if (!wkp && pts() && W && W.cur && W.cur.pj != null && !over() && sport.weekOf == null) stats.splice(2, 0, [`${weekLabel(curWeek())}`, fmtS(W.cur.pj)]);
      const Dl = U.dialog(U.playerCard(sport, p, { scoring: L().scoring, actions, status, stats, logo: true, recent: !mlbOn, yahooOwn: !(mlbOn && hasWire()), noZ: !pts(), news: newsOn || mlbOn ? false : undefined, week: wkp, extra: (pts() ? weekBars(p, W) : seasonCats(p) + (L().imported ? "" : catWeeks(p))) + (newsOn ? `<div class="pc-news" aria-live="polite"><p class="ps" style="margin:0">Loading news…</p></div>` : "") + (mlbOn ? `<div class="pc-news" aria-live="polite"><p class="ps" style="margin:0">Loading news…</p></div><div class="pc-mlb" aria-live="polite"><p class="ps" style="margin:0">Loading splits and game log…</p></div>` : ""), after: leagueLog(p), fold: true, lines: pts() ? undefined : false }), null, { wide: true, sheet: true });
      if (mlbOn) { playerNews(p, Dl.querySelector(".pc-news")); mlbSplits(p, Dl.querySelector(".pc-mlb")); }
      else if (newsOn) playerNews(p, Dl.querySelector(".pc-news"));
      $$("[data-card]", Dl).forEach((b) => b.addEventListener("click", () => {
        const a = b.dataset.card; Dl.close();
        if (a === "watch") { const w = watch(); const i = w.indexOf(pid); if (i >= 0) w.splice(i, 1); else w.push(pid); save(); render(); }
        else if (a === "add") addDialog(pid);
        else if (a === "drop") dropDialog(pid);
        else if (a === "trade") openTrade(own, pid);
        else if (a === "compare") compareDialog([pid]);
        else if (a === "block") { const on = !G.blockOf(L(), ctx, mid).includes(pid); act(() => G.setBlock(L(), mid, pid, on), on ? `${p.n} is on the block.` : `${p.n} is off the block.`); }
      }));
    }

    /* ---------- Compare players ----------
       Up to three players side by side in this league's scoring: where they rank, how they've scored here (points
       leagues: per week, the last three weeks, this week's projection, best week; category leagues: the season line in
       the league's own categories), who has them, and the latest headline. The best number in each row is marked. */
    const cmpFold = (x) => String(x || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, "");
    function compareRows(ps) {
      const rows = [], add = (label, vals, o = {}) => rows.push(Object.assign({ label, vals }, o));
      add("Rostered by", ps.map((p) => { const o = ctx.own[p.id]; return o != null ? `<span class="cmp-own">${teamAv(T(o), "sm")}<span class="ell">${esc(T(o).abbr || T(o).name)}</span></span>` : G.onWaivers(L(), p.id, now()) ? `<span class="tag gold">Waivers</span>` : `<span class="tag win">Free agent</span>`; }), { html: true });
      add("Overall", ps.map((p) => (p.rank != null ? p.rank : null)), { low: true, fmt: (v) => `#${v}` });
      add("Position", ps.map((p) => esc(p.prank || "-")), { html: true });
      if (ps.some((p) => p.inj)) add("Injury", ps.map((p) => (p.inj ? `<span class="tag loss">${esc(p.inj)}</span>` : `<span class="ps">-</span>`)), { html: true });
      if (pts()) {
        const Ws = ps.map(weeksOf);
        if (Ws.some((W) => W.done.length)) {
          add("Per week", Ws.map((W) => W.avg));
          add("Last 3 weeks", Ws.map((W) => (W.done.length >= 3 ? W.done.slice(-3).reduce((t, x) => t + x.v, 0) / 3 : null)));
          if (!over() && Ws.some((W) => W.cur)) add(`${weekLabel(curWeek())} projection`, Ws.map((W) => (W.cur ? W.cur.pj : null)));
          const mus = !over() ? ps.map((p) => muOf(p, curWeek())) : [];
          if (mus.some(Boolean)) add(`${weekLabel(curWeek())} matchup`, mus.map((m, i) => (!m ? `<span class="ps">-</span>` : m.bye ? "Bye" : `<span title="${m.rank ? esc(muTip(ps[i], m)) : ""}">${m.home ? "vs" : "@"} ${esc(m.def)}</span>${m.rank ? `<small class="cmp-mu ${m.ease === "easy" ? "up" : m.ease === "tough" ? "dn" : ""}">${esc(muShort(ps[i], m))}</small>` : ""}`)), { html: true });
          add("Best week", Ws.map((W) => (W.done.length ? Math.max(...W.done.map((x) => x.v)) : null)));
          add("Season total", Ws.map((W) => (W.done.length ? W.done.reduce((t, x) => t + x.v, 0) : null)));
        } else add(sport.weekOf != null ? "Projected a week" : "Projection", ps.map((p) => (p.v == null ? null : sport.weekOf != null ? p.v / 17 : p.v)));
      } else {
        // the league's categories, a block per kind of line (hitting, pitching; skaters, goalies), this season's when
        // anyone here has one, otherwise the projection
        const cols = U.statColumns(sport, L().scoring), yr = (sport.data && sport.data.season) || L().season;
        for (const g of ["bat", "pit", "pg", "sk", "goalie"]) {
          if (!ps.some((p) => p.l && (p.l[g] || p.l["p" + g]))) continue;
          const line = ps.some((p) => p.l && p.l[g]) ? g : "p" + g;
          const cs = cols.filter((c) => ((c.group || c.line) === g || (!c.group && !c.line)) && (!sport.gamesCol || c.col !== sport.gamesCol));
          if (!cs.length) continue;
          rows.push({ section: `${sport.groups && sport.groups[g] ? U.groupLabel(sport, g) + ", " : ""}${line === g ? yr : "projected"}` });
          const gamesCol = sport.gamesCol || "g";
          if (sport.cols[g] && sport.cols[g][gamesCol] != null) add("Games", ps.map((p) => (p.l && p.l[line] ? S.stat(sport, p, line, gamesCol) : null)), { fmt: (v) => String(Math.round(v)), plain: true });
          // games and minutes played say how much he's played, not how well
          for (const c of cs) add(c.label, ps.map((p) => (p.l && p.l[line] ? U.statCell(sport, p, Object.assign({}, c, { line })) : null)), { low: !!c.low, fmt: c.fmt, plain: c.col === gamesCol || c.col === "min" });
        }
      }
      if (auctionLg()) add("Auction", ps.map((p) => p.$ || null), { fmt: money });
      if ((L().settings.keepers || L().settings.dynasty) && window.FK.season) add(`${nextYearOf()} keeper`, ps.map(keepShort), { html: true });
      const latest = (p) => (newsFile && newsFile.items || []).find((x) => (x.ids || []).includes(String(p.id)));
      if (hasNews() && ps.some(latest)) add("Latest news", ps.map((p) => { const n = latest(p); return n ? `<span class="cmp-nw">${/^https:\/\//.test(n.u || "") ? `<a href="${esc(n.u)}" target="_blank" rel="noopener">${esc(n.t)}</a>` : esc(n.t)}<small class="ps">${esc(new Date(n.at).toLocaleDateString("en-US", { month: "short", day: "numeric" }))}</small></span>` : `<span class="ps">-</span>`; }), { html: true, wrap: true });
      return rows;
    }
    function compareHtml(ids) {
      const ps = ids.map((id) => ctx.byId[id]);
      const head = ps.map((p) => `<th scope="col" class="cmp-p"><button type="button" class="cmp-rm" data-cmprm="${esc(p.id)}" aria-label="Take ${esc(p.n)} out">&times;</button><button type="button" class="cmp-who" data-cmpcard="${esc(p.id)}">${U.playerAv(sport, p, "")}<b>${esc(p.n)}</b><small class="ps">${esc([p.t, (p.pos || []).join("/")].filter(Boolean).join(" "))}</small></button></th>`).join("");
      const slot = ps.length < 3 ? `<th scope="col" class="cmp-p cmp-add"><label class="sr" for="fk-cmpq">Add a player to compare</label><input id="fk-cmpq" class="txsel" type="search" autocomplete="off" placeholder="Add a player" value="${esc(ui.cmpQ || "")}"><ul class="cmp-hits" role="listbox"></ul></th>` : "";
      const body = compareRows(ps).map((r) => {
        if (r.section) return `<tr class="cmp-sec"><th scope="rowgroup" colspan="${ps.length + 1 + (slot ? 1 : 0)}">${esc(r.section)}</th></tr>`;
        // the best is judged on the numbers as shown, so two players at 0.8 tie
        const shown = r.html ? r.vals : r.vals.map((v) => (v == null || !isFinite(v) ? null : r.fmt ? r.fmt(v) : fmtS(v)));
        const key = (t) => (t == null ? null : Number(String(t).replace(/[^0-9.\-]/g, "")));
        const nums = r.html ? [] : shown.map(key).filter((v) => v != null && isFinite(v));
        const best = !r.plain && nums.length > 1 && new Set(nums).size > 1 ? (r.low ? Math.min(...nums) : Math.max(...nums)) : null;
        const cells = r.vals.map((v, i) => r.html ? `<td class="${r.wrap ? "cmp-w" : ""}">${v}</td>` : shown[i] == null ? `<td class="num"><span class="ps">-</span></td>` : `<td class="num${best != null && key(shown[i]) === best ? " cmp-b" : ""}">${shown[i]}</td>`).join("");
        return `<tr><th scope="row">${esc(r.label)}</th>${cells}${slot ? "<td></td>" : ""}</tr>`;
      }).join("");
      return `<h3 class="disp" style="margin:0 0 4px">Compare players</h3><p class="ps" style="margin:0 0 12px">In this league's scoring. The best number in each row is marked.</p>
        <div class="cmp-wrap"><table class="cmp"><thead><tr><th></th>${head}${slot}</tr></thead><tbody>${body}</tbody></table></div>`;
    }
    function compareHits(D) {
      const q = cmpFold(ui.cmpQ).trim(), ul = D.querySelector(".cmp-hits");
      if (!ul) return;
      if (q.length < 2) { ul.innerHTML = ""; return; }
      const words = q.split(/\s+/);
      const hits = Object.values(ctx.byId).filter((p) => !ui.cmpIds.includes(p.id) && p.n && words.every((w) => cmpFold(p.n).includes(w))).sort((a, b) => (a.rank || 1e9) - (b.rank || 1e9)).slice(0, 6);
      ul.innerHTML = hits.length ? hits.map((p) => `<li><button type="button" data-cmpadd="${esc(p.id)}">${esc(p.n)} <small class="ps">${esc([p.t, (p.pos || []).join("/")].filter(Boolean).join(" "))}</small></button></li>`).join("") : `<li class="ps">No one by that name</li>`;
    }
    function compareDialog(ids) {
      ui.cmpIds = ids.filter((id) => ctx.byId[id]).slice(0, 3); ui.cmpQ = "";
      if (hasNews()) newsData();
      const draw = () => {
        const D = U.dialog(compareHtml(ui.cmpIds), null, { wide: true });
        D.onclick = (e) => {
          const t = e.target.closest("[data-cmprm],[data-cmpadd],[data-cmpcard]");
          if (!t) return;
          if (t.dataset.cmprm) { ui.cmpIds = ui.cmpIds.filter((id) => id !== t.dataset.cmprm); if (!ui.cmpIds.length) { D.close(); return; } draw(); }
          else if (t.dataset.cmpadd) { ui.cmpIds = ui.cmpIds.concat(t.dataset.cmpadd).slice(0, 3); ui.cmpQ = ""; draw(); const q = $("#fk-cmpq", D.ownerDocument); if (q) q.focus(); }
          else if (t.dataset.cmpcard) playerCard(t.dataset.cmpcard);
        };
        D.oninput = (e) => { if (e.target.id === "fk-cmpq") { ui.cmpQ = e.target.value; compareHits(D); } };
        const q = D.querySelector("#fk-cmpq");
        if (q && ui.cmpIds.length < 2) setTimeout(() => q.focus(), 50);
      };
      draw();
    }

    /* The season's last word on the front page, in the league's own colors: the champion and the title game on the
       left; the podium and what each place pays (the dues' prizes, when the league has them) on the right. */
    // the commissioner's pinned note (L.notes, the last one), at the top of the front page
    function noteCard() {
      const n = (L().notes || [])[(L().notes || []).length - 1];
      if (!n) return "";
      return `<div class="cm-note"><b>From the commissioner</b><p>${esc(n.text).replace(/\n/g, "<br>")}</p><small class="ps">${esc(U.ago(n.at, now()))}</small></div>`;
    }
    function champHero(champ) {
      const br = U.leagueBrand(L().name, L().settings.brand), tw = G.totalWeeks(L());
      const fin = gl() || flat() ? null : G.matchups(L(), ctx, tw, 1).find((m) => m.kind === "title" && (m.a === champ || m.b === champ));
      const opp = fin ? (fin.a === champ ? fin.b : fin.a) : null, sw = fin ? (fin.a === champ ? [fin.sa, fin.sb] : [fin.sb, fin.sa]) : null;
      const sm = G.summary(L()), row = sm.standings.find((r) => r.team === champ) || {}, prizes = (opts.prizes && opts.prizes()) || null;
      const reg = standings();
      const pod = prizes && prizes.length ? prizes.slice().sort((a, b) => (a.kind === b.kind ? a.place - b.place : a.kind === "playoff" ? -1 : 1))
        : [1, 2, 3].map((k) => ({ label: k === 1 ? "Champion" : k === 2 ? "Runner-up" : "Third place", kind: "playoff", place: k, team: (sm.standings.find((r) => r.place === k) || {}).team }));
      const li = (x) => { const t = x.team != null ? T(x.team) : null; return `<li class="${x.kind === "season" ? "rs" : ""}"><span class="ch-pl">${x.kind === "season" ? `RS${x.place}` : ord(x.place)}</span>${t ? teamAv(t, "sm") : `<span class="av sm"></span>`}<span class="ch-nm"><b class="ell">${t ? esc(t.name) : "To be decided"}</b><small>${esc(x.label)}</small></span>${x.amount ? `<b class="ch-amt">${money(x.amount)}</b>` : ""}</li>`; };
      const t = T(champ);
      return `<section class="ch-hero fk-band" style="--band:${esc(br.bg || "#14202E")};--lc:${esc(br.hex || `var(--t${br.color})`)}">
        <div class="ch-main"><span class="ch-k">${esc(L().season || "")} champion</span>
          <div class="ch-team">${teamAv(t, "xl")}<div style="min-width:0"><h2 class="disp">${esc(t.name)}</h2><span class="ps">${[t.owner ? esc(t.owner) : "", reg.find((r) => r.team === champ) ? `${ord(reg.find((r) => r.team === champ).rank)} in the regular season` : ""].filter(Boolean).join(", ")}</span></div></div>
          ${fin ? `<p class="ch-fin">Beat <b>${esc(T(opp).name)}</b> <b class="num">${fmtS(sw[0])}-${fmtS(sw[1])}</b> in the championship${row.w != null ? `, after a ${row.w}-${row.l}${row.t ? "-" + row.t : ""} season` : ""}.</p>` : ""}
          <a class="btn sm" href="#league/history">League history</a></div>
        <ol class="ch-pod">${pod.map(li).join("")}</ol></section>`;
    }
    /* ---------- the league's masthead: its name, crest and week tracker, one line tall on every page ---------- */
    function mastVM() {
      if (pre()) { const Lg = L(); return { brand: U.leagueBrand(Lg.name, Lg.settings.brand), sub: `${esc(sport.name)}, ${Lg.teams.length} teams, ${esc(sc().label.replace(/ \(.*\)$/, ""))}.`, weeks: [], weekLine: pre().when(), note: "", champs: [] }; }
      const Lg = L(), br = U.leagueBrand(Lg.name, Lg.settings.brand), total = G.totalWeeks(Lg), reg = Lg.settings.weeks, w = Lg.week;
      const st = gl() || flat() ? null : standings(), my = me() != null && st ? st.find((r) => r.team === me()) : null;
      const currentCollege = FK.experience && FK.experience.sportWeek ? FK.experience.sportWeek(sport, now()) : null;   // a page mid-update can briefly lack experience.js
      const lines = [esc(sport.name), `${Lg.teams.length} teams`, esc(sc().label.replace(/ \(.*\)$/, ""))];
      if (currentCollege) lines.push(`NCAAF Week ${currentCollege} now`);
      if (gl()) lines.push("guillotine"); else if (roto()) lines.push("rotisserie"); else if (tot()) lines.push("total points");
      const champ = over() ? championOf() : null;
      let you = champ != null ? `<b>${esc(T(champ).name)}</b> won the title.` : my && my.w + my.l + my.t > 0 ? `You're <b>${ord(my.rank)} at ${my.w}-${my.l}${my.t ? "-" + my.t : ""}</b>.` : "";
      // a one-night or one-week game has no record to speak of: where you sit on its leaderboard, as the page below shows it
      if (allplay1() && me() != null && champ == null) { const wr = weekRows(), i = wr.rows.findIndex((r) => r.t === me()); if (i >= 0) you = `You're <b>${wr.started ? "" : "projected "}${ord(i + 1)} of ${wr.rows.length}</b>.`; }
      const weeks = total > 1 ? Array.from({ length: total }, (_, i) => { const n = i + 1; return { n, label: weekLabel(n), po: n > reg, gap: n === reg + 1, k: over() || n < w ? "done" : n === w ? "now" : "next" }; }) : [];
      const weekLine = over() ? "Season over" : sport.key === "cfb" ? `${weekLabel(w)}${now() < Lg.start ? ", upcoming" : ""} · league period ${w} of ${total}` : oneWeekLg() ? "One week" : w > reg ? `Playoffs, ${weekLabel(w).replace(/Week/, "week")}` : `${weekLabel(w)} of ${reg}${total > reg ? `, then ${total - reg} of playoffs` : ""}`;
      const champs = seasonsAll().filter((x) => !x.live && x.champion).slice(-4).map((x) => { const t = Lg.teams[x.champion.team]; return { season: x.season || `Year ${x.year}`, name: x.champion.name, abbr: (t && t.name === x.champion.name && t.abbr) || U.initials(x.champion.name).slice(0, 3), color: t ? t.color : 0 }; });
      return { brand: br, sub: `${lines.join(", ")}.${you ? " " + you : ""}`, weeks, weekLine, note: scoreMsg(), champs };
    }

    /* ---------- render ---------- */
    let drawn = false;
    function render() {
      if (dead) return;
      // a dialog open before the page's first draw (the invite dialog on a new league): draw it when that closes
      if (U.dialogOpen()) { const d = document.getElementById("fk-dlg"); if (!drawn && d && !d.dataset.redraw) { d.dataset.redraw = "1"; d.addEventListener("close", () => { delete d.dataset.redraw; render(); }, { once: true }); } return; }
      drawn = true;
      blockCache = {};
      // the league's accent and band colors for every page's branded modules (--lc, --lband)
      { const br = U.leagueBrand(L().name, L().settings.brand); opts.el.style.setProperty("--lc", br.hex || `var(--t${br.color})`); if (br.bg) opts.el.style.setProperty("--lband", br.bg); }
      const r = route();
      const tabs = TABS().map(([k, n]) => [k, n, k === "team" ? pendingTrades() : 0]);
      const subs = subsOf(r.tab);
      const hrefOf = (t, s) => "#" + t + (s ? "/" + s : "");
      const front = r.tab === "league" && (!r.sub || r.sub === "overview");
      // the league chat sits at the right end of the main nav, with its unread count
      const chatLink = opts.chat ? [hrefOf("league", "chat"), "Chat", opts.chat.unread(), r.tab === "league" && r.sub === "chat"] : null;
      opts.top.innerHTML = U.shell({ brand: opts.brand, title: opts.switcher ? opts.switcher() : "", tabs, tab: r.tab, subs, sub: r.sub, hrefOf, right: opts.right ? opts.right() : "", tabbar: true, mast: mastVM(), slim: true, navEnd: chatLink });
      document.body.classList.add("fk-hasbar");
      // the sticky header's height, so sticky bars on the page (the "Moving" bar) sit just under it
      // (on a phone the league's masthead scrolls away and only its page tabs stay pinned, so that's the height)
      const topEl = opts.top.querySelector(".fk-top") || opts.top, mastEl = topEl.querySelector(".fk-mast"), mastH = mastEl ? Math.round(mastEl.getBoundingClientRect().height) : 0, phone = matchMedia("(max-width:700px)").matches;
      document.documentElement.style.setProperty("--fk-mast-h", `${mastH}px`);
      document.documentElement.style.setProperty("--fk-top-h", `${Math.round(topEl.getBoundingClientRect().height) - (phone ? mastH : 0)}px`);
      const keep = $("#fk-players") ? $("#fk-players").scrollTop : 0;
      const focus = U.focusKey(opts.el) || U.focusKey(opts.top);
      let html = "";
      if (r.tab === "league") html = { overview, chat: chatPage, picks: picksPage, bets: betsPage, standings: standingsPage, picture: picturePage, scoreboard: () => scoreboardPage(r.arg), recap: () => recapPage(r.arg), managers: managersPage, transactions: txPage, teamstats: teamStatsPage, rosters: rostersPage, dues: duesPage, history: pastPage, rules: settingsPage }[r.sub]();
      else if (r.tab === "team") html = { roster: () => rosterPage(r.arg), schedule: () => schedulePage(r.arg), trades: () => tradesPage(r.arg) }[r.sub]();
      if (pre() && (r.tab === "team" || (r.tab === "league" && (r.sub === "standings" || r.sub === "managers")))) html = `<div class="wrap" style="padding-top:12px"><div class="banner pre-note"><b>Before the draft.</b> ${r.tab === "team" ? (r.sub === "schedule" ? "The schedule as it stands. It's set when the draft ends." : "These are the spots to fill. Rosters fill in at the draft; build your queue on the Players tab.") : "Everyone's 0-0 until the season starts after the draft."} <a href="#draft">Enter the draft room</a></div></div>` + html;
      else if (r.tab === "matchup") html = matchupPage(r.sub, r.arg);
      else if (r.tab === "players") html = playersPage(r.sub);
      else if (r.tab === "draft") html = draftPage();
      else if (r.tab === "commish") html = `<div class="wrap page">${pre() ? pre().commish() : opts.commishTools(r.sub, { contacts: contactsCard })}</div>`;
      // every page names itself: in the tab title, and as a heading for screen readers when the page has none
      const tabName = (TABS().find(([k]) => k === r.tab) || [, ""])[1], subName = (subs.find(([k]) => k === r.sub) || [, ""])[1];
      const pageName = subName && subName !== "Overview" ? subName : tabName;
      document.title = `${pageName ? pageName + " | " : ""}${L().name}`;
      if (!/<h1[\s>]/.test(html)) html = `<h1 class="sr">${esc(pageName || L().name)}, ${esc(L().name)}</h1>` + html;
      const scores = r.tab === "matchup" || (r.tab === "league" && r.sub === "scoreboard") ? scoreNote() : "";
      // where the scores come from and when they last updated: under the front page, off the header
      const dataNote = front && !pre() ? scoreMsg() : "";
      opts.el.innerHTML = (opts.notice ? opts.notice() : "") + alertsBar(r) + scores + html + (dataNote ? `<div class="wrap"><p class="lg-datanote ps">${dataNote}</p></div>` : "");
      if (L().heist) setTimeout(heistReveal, 0);
      for (const box of $$(".fk-nav nav, .fk-subs .wrap, .chips", document)) {
        const on = $('[aria-current="page"], [aria-pressed="true"]', box);
        if (on && box.scrollWidth > box.clientWidth) box.scrollLeft += on.getBoundingClientRect().left - box.getBoundingClientRect().left - (box.clientWidth - on.clientWidth) / 2;
      }
      if ($("#fk-players")) $("#fk-players").scrollTop = keep;
      // the chat opens at the newest post
      const cl = r.sub === "chat" && $(".chat-card .chat", opts.el); if (cl) cl.scrollTop = cl.scrollHeight;
      U.keyboardPlayers(opts.el);
      // a phone's pages: a long name shrinks to fit its narrow column (or wraps to two lines) instead of "J. Champ…"
      // (every player name and position line, and the team names in tables and atop the draft board)
      if (U.fitLines && matchMedia("(max-width:600px)").matches) U.fitLines(opts.el, ".pname .pn, .pname .sub, table.t td .ell, .bgrid .h b");
      U.refocus(document, focus);
    }

    /* ---------- drag and drop on the roster ---------- */
    // A mouse drags a row once it moves a few pixels; a finger holds still for a moment first, so a swipe still scrolls.
    // While dragging, every place the player can go lights up, and letting go there makes the same move the buttons do.
    let drag = null;
    function dropsFor(pid, from) {
      const p = ctx.byId[pid], slots = L().settings.lineup, mid = me(), ir = L().ir[mid] || [], ok = new Map();
      if (!p) return ok;
      if (from === "ir") { ok.set("bn", { why: "Activate" }); return ok; }
      slots.forEach((s, i) => { if (from !== "s" + i && S.fits(sport, p, s)) ok.set("s" + i, { why: "Start" }); });
      if (from.startsWith("s")) {
        ok.set("bn", { why: "Bench" });
        const k = +from.slice(1);
        const lu = G.lineupFor(L(), ctx, mid, rosterWeek(), rosterDay()), tx = G.taxiOf(L(), mid);
        for (const q of L().rosters[mid]) { const qp = ctx.byId[q]; if (qp && q !== pid && !lu.includes(q) && !ir.includes(q) && !tx.includes(q) && S.fits(sport, qp, slots[k])) ok.set("bn:" + q, { why: "Swap" }); }
      }
      if (G.irEligible(p) && ir.length < G.irSlots(L())) ok.set("ir", { why: "To IR" });
      return ok;
    }
    const rosterWeek = () => (ui.week && ui.week >= L().week ? ui.week : curWeek());
    // daily lineups: the day the roster page is showing (today unless another is picked), else undefined
    const rosterDay = (w = rosterWeek()) => (G.daily(L()) ? (ui.day != null && w === ui.dayWeek ? ui.day : G.dayNow(L(), w, now())) : undefined);
    const zoneKey = (el) => (!el ? null : el.dataset.dzp ? "bn:" + el.dataset.dzp : el.dataset.dz);
    function dropAt(key) {
      const { pid, from } = drag, mid = me(), w = rosterWeek(), p = ctx.byId[pid];
      if (!key || !drag.ok.has(key)) return;
      if (from === "ir") { const r = G.activate(L(), ctx, mid, pid, null, now()); if (r.needDrop) activateDialog(pid); else if (!r.ok) U.toast(r.why, true); else { save(); U.toast(`${p.n} is back from IR.`); render(); } return; }
      if (key === "ir") return act(() => G.toIR(L(), ctx, mid, pid, now()), `${p.n} is on IR. His roster spot is open.`);
      if (key.startsWith("bn:")) return act(() => G.move(L(), ctx, mid, w, key.slice(3), +from.slice(1), now(), rosterDay(w)));
      if (key === "bn") return act(() => G.move(L(), ctx, mid, w, pid, "BN", now(), rosterDay(w)));
      act(() => G.move(L(), ctx, mid, w, pid, +key.slice(1), now(), rosterDay(w)));
    }
    function endDrag(e, commit) {
      if (!drag) return;
      const d = drag; drag = null;
      clearTimeout(d.hold);
      document.removeEventListener("touchmove", d.block, { passive: false });
      if (d.ghost) d.ghost.remove();
      opts.el.querySelectorAll(".dz-ok,.dz-on,.dragging").forEach((x) => x.classList.remove("dz-ok", "dz-on", "dragging"));
      document.body.classList.remove("fk-dragging");
      if (commit && d.live) { drag = d; dropAt(d.over); drag = null; }
    }
    function startLive(d, x, y) {
      d.live = true;
      d.ok = dropsFor(d.pid, d.from);
      d.row.classList.add("dragging");
      opts.el.querySelectorAll("[data-dz]").forEach((z) => { if (d.ok.has(zoneKey(z))) z.classList.add("dz-ok"); });
      const p = ctx.byId[d.pid], g = document.createElement("div");
      g.className = "drag-ghost"; g.innerHTML = `${U.playerAv(sport, p, "sm")}<b>${esc(p.n)}</b><small></small>`;
      document.body.appendChild(g); d.ghost = g;
      document.body.classList.add("fk-dragging");
      if (navigator.vibrate) try { navigator.vibrate(10); } catch (err) { /* no buzz */ }
      moveGhost(d, x, y);
    }
    function moveGhost(d, x, y) {
      d.ghost.style.transform = `translate(${x + 12}px, ${y + 12}px)`;
      d.ghost.style.visibility = "hidden";
      const under = document.elementFromPoint(x, y);
      d.ghost.style.visibility = "";
      const z = under && under.closest("[data-dz]"), key = zoneKey(z);
      opts.el.querySelectorAll(".dz-on").forEach((q) => q.classList.remove("dz-on"));
      d.over = key && d.ok.has(key) ? key : null;
      if (d.over) z.classList.add("dz-on");
      d.ghost.querySelector("small").textContent = d.over ? d.ok.get(d.over).why : "";
      // near the top or bottom of the screen, scroll so the whole roster is in reach
      d.lastX = x; d.lastY = y;
      if (!d.scrollT) {
        // keeps scrolling while the finger or mouse rests near an edge (below the sticky header at the top)
        const step = () => {
          if (drag !== d || !d.live) { d.scrollT = 0; return; }
          const top = (opts.top && opts.top.getBoundingClientRect().bottom) || 0, edge = 70;
          const v = d.lastY < top + edge ? -Math.ceil((top + edge - d.lastY) / 5) : d.lastY > innerHeight - edge ? Math.ceil((d.lastY - innerHeight + edge) / 5) : 0;
          if (v) { scrollBy(0, Math.max(-24, Math.min(24, v))); moveGhost(d, d.lastX, d.lastY); }
          d.scrollT = requestAnimationFrame(step);
        };
        d.scrollT = requestAnimationFrame(step);
      }
    }

    opts.el.addEventListener("pointerdown", (e) => {
      const row = e.target.closest("tr[data-dg]");
      // the whole row drags, the player's name too (a tap on it still opens his card; a drag swallows that click)
      if (!row || e.button > 0 || e.target.closest("button:not(.slotbtn),a,input,select")) return;
      const d = { pid: row.dataset.dg, from: row.dataset.from, row, x: e.clientX, y: e.clientY, id: e.pointerId, touch: e.pointerType !== "mouse", live: false };
      d.block = (ev) => { if (drag && drag.live) ev.preventDefault(); };
      document.addEventListener("touchmove", d.block, { passive: false });
      if (d.touch) d.hold = setTimeout(() => { if (drag === d) startLive(d, d.x, d.y); }, 280);
      drag = d;
    });
    window.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.live) {
        const far = Math.hypot(e.clientX - drag.x, e.clientY - drag.y);
        if (drag.touch) { if (far > 10) endDrag(e, false); return; }
        if (far < 6) return;
        startLive(drag, e.clientX, e.clientY);
      }
      e.preventDefault();
      moveGhost(drag, e.clientX, e.clientY);
    }, { passive: false });
    window.addEventListener("pointerup", (e) => { if (drag && e.pointerId === drag.id) { const was = drag.live; endDrag(e, true); if (was) { const stop = (ev) => { ev.stopPropagation(); ev.preventDefault(); window.removeEventListener("click", stop, true); }; window.addEventListener("click", stop, true); setTimeout(() => window.removeEventListener("click", stop, true), 50); } } });
    window.addEventListener("pointercancel", (e) => { if (drag && e.pointerId === drag.id) endDrag(e, false); });
    window.addEventListener("keydown", (e) => { if (e.key === "Escape" && drag) endDrag(e, false); });
    opts.el.addEventListener("contextmenu", (e) => { if (drag && drag.live) e.preventDefault(); });

    opts.el.addEventListener("click", async (e) => {
      const add = e.target.closest("[data-rxopen]"), b = !add && e.target.closest("[data-rx]");
      if (add) { const pid = +add.dataset.rxopen, was = ui.rxOpen; if (was != null && was !== pid) redrawReacts(was, false); ui.rxOpen = was === pid ? null : pid; redrawReacts(pid, ui.rxOpen === pid); const f = opts.el.querySelector(`.rx[data-post="${pid}"] .rx-pick button`); if (f) f.focus(); return; }
      const pkb = !add && !b && e.target.closest("[data-pick]");
      if (pkb && opts.picks && !pkb.disabled) {
        const [w, k, t] = pkb.dataset.pick.split("|"), wk = +w, mineRow = (opts.picks.list() || []).find((r) => r.week === wk && r.team === me());
        const cur = Object.assign({}, ui.pick && ui.pick.w === wk ? ui.pick.p : (mineRow && mineRow.picks) || {});
        if (cur[k] === +t) delete cur[k]; else cur[k] = +t;
        ui.pick = { w: wk, p: cur }; render();
        clearTimeout(ui.pickT);
        // a run of taps saves once
        ui.pickT = setTimeout(async () => {
          const r = await opts.picks.save(wk, ui.pick.p).catch((err) => ({ error: err.message }));
          if (r && r.error) U.toast(r.error, true);
          ui.pick = null; render();
        }, 600);
        return;
      }
      const pv = !add && !b && e.target.closest("[data-vote],[data-pollnew]");
      if (pv && opts.chat) {
        if (pv.dataset.pollnew != null) { pollDialog(); return; }
        if (pv.disabled || !opts.chat.vote) return;
        const [pid, oi] = pv.dataset.vote.split("|");
        pv.disabled = true;
        const r = await opts.chat.vote(+pid, +oi).catch((err) => ({ error: err.message }));
        if (r && r.error) { U.toast(r.error, true); pv.disabled = false; return; }
        render(); return;
      }
      if (!b || !opts.chat || !opts.chat.react || b.disabled) return;
      const [pid, emo] = b.dataset.rx.split("|"), id = +pid;
      b.disabled = true;
      const r = await opts.chat.react(id, emo).catch((err) => ({ error: err.message }));
      if (r && r.error) { U.toast(r.error, true); b.disabled = false; return; }
      ui.rxOpen = null; redrawReacts(id, false);
    });
    opts.el.addEventListener("input", (e) => { if (e.target.id === "fk-chat") ui.chatDraft = e.target.value; });
    opts.el.addEventListener("keydown", (e) => {
      // Enter sends, Shift+Enter starts a new line
      if (e.target.id === "fk-chat" && e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.target.form.requestSubmit(); }
    });
    opts.el.addEventListener("submit", async (e) => {
      if (e.target.id !== "fk-chatf" || !opts.chat) return;
      e.preventDefault();
      const body = (ui.chatDraft || "").trim();
      if (!body || ui.sending) return;
      ui.sending = true;
      const btn = e.target.querySelector("button"); if (btn) btn.disabled = true;
      const r = await opts.chat.send(body).catch((err) => ({ error: err.message }));
      ui.sending = false;
      if (r && r.error) { if (btn) btn.disabled = false; U.toast(r.error, true); return; }
      ui.chatDraft = ""; render();
      const box = $("#fk-chat", opts.el); if (box) box.focus();
    });
    opts.el.addEventListener("submit", (e) => {
      if (e.target.id === "fk-blockadd" && me() != null) {
        e.preventDefault();
        const pid = $("#fk-ba", opts.el).value; if (!pid) return;
        act(() => G.setBlock(L(), me(), pid, true), `${ctx.byId[pid].n} is on the block.`);
        return;
      }
      if (e.target.id !== "fk-blocknote" || me() == null) return;
      e.preventDefault();
      const v = $("#fk-bn", opts.el).value.replace(/\s+/g, " ").trim().slice(0, 80);
      L().blockNote = Object.assign({}, L().blockNote, { [me()]: v });
      save(); render(); U.toast(v ? "Note saved." : "Note cleared.");
    });
    opts.el.addEventListener("click", (e) => {
      const tone = e.target.closest("[data-story-tone]");
      if (tone) { stories.set("tone", tone.dataset.storyTone === "banter" ? "banter" : "straight"); render(); return; }
      const mb = e.target.closest("[data-more]");
      if (mb) { ui.plimit = (ui.plimit || 250) + 250; render(); return; }
      const b = e.target.closest("[data-ctsave],[data-ctinv],[data-ctall],[data-day],[data-tssort],[data-tfmode],[data-tfprop],[data-dview],[data-rview],[data-rspan],[data-prange],[data-pflag],[data-pfopen],[data-txmore],[data-tr-rival],[data-rematch],[data-pyo],[data-ladder],[data-deal],[data-mgr],[data-editprofile],[data-unblock],[data-editteam],[data-toir],[data-activate],[data-totaxi],[data-promote],[data-bite],[data-swapb],[data-add],[data-drop],[data-trade],[data-move],[data-here],[data-optimize],[data-rentsit],[data-week],[data-watch],[data-unclaim],[data-editclaim],[data-cup],[data-cdown],[data-sbweek],[data-mweek],[data-mday],[data-nkind],[data-nmore],[data-trwin],[data-trsl],[data-mbtab],[data-statview],[data-statset],[data-autostart],[data-txf],[data-fpos],[data-tr-accept],[data-tr-reject],[data-tr-counter],[data-tr-cancel],[data-tr-ok],[data-tr-veto],[data-tr-cmveto],[data-copyfinal],[data-rcweek],[data-copyrecap],[data-sharerecap],[data-weekimg],th[data-sort]");
      if (b) {
        e.preventDefault(); e.stopPropagation();
        const d = b.dataset, mid = me();
        if (d.ctsave != null || d.ctinv != null) {
          const t = +(d.ctsave != null ? d.ctsave : d.ctinv), inp = opts.el.querySelector(`#ct-${t}`), em = inp ? inp.value.trim() : "";
          const cx = opts.contacts(), c = cx.teams[t] || {};
          const go = async () => {
            if (em !== (c.email || "")) { const r = await cx.set(t, em, T(t).owner || ""); if (r && r.error) { U.toast(r.error, true); return; } }
            if (d.ctinv != null) { const r = await cx.invite(t); if (r && r.error) { U.toast(r.error, true); return; } U.toast(`Invite sent to ${em}.`); }
            else U.toast("Saved.");
            await cx.reload(); render();
          };
          if (d.ctinv != null && !em) { U.toast("Add an email address first.", true); return; }
          go();
        }
        else if (b.hasAttribute("data-ctall")) {
          const cx = opts.contacts(), list = L().teams.filter((t) => !cx.claimed(t.id) && (cx.teams[t.id] || {}).email && !(cx.teams[t.id] || {}).invited_at);
          U.confirm(`Email ${list.length} invites?`, `Each manager gets the league's link with his team picked: ${list.map((t) => esc(t.name)).join(", ")}.`, "Send them", async () => {
            let n = 0; for (const t of list) { const r = await cx.invite(t.id); if (r && r.ok) n++; }
            U.toast(`${n} invite${n === 1 ? "" : "s"} sent.`); await cx.reload(); render();
          });
        }
        else if (d.day != null) { ui.day = +d.day; ui.dayWeek = +d.dw; ui.moving = null; render(); }
        else if (d.tssort != null) { ui.tsSort = d.tssort || null; render(); }
        else if (d.tfmode) { ui.tfMode = d.tfmode; render(); }
        else if (d.mgr != null) { const Dl = U.dialog(managerCard(+d.mgr, true)); Dl.onclick = (ev) => { if (ev.target.closest("[data-editprofile]")) { Dl.close(); opts.editProfile(); } }; }
        else if (b.hasAttribute("data-editprofile")) opts.editProfile();
        else if (d.unblock) act(() => G.setBlock(L(), mid, d.unblock, false), `${ctx.byId[d.unblock].n} is off the block.`);
        else if (b.hasAttribute("data-editteam")) editTeam();
        else if (d.toir) act(() => G.toIR(L(), ctx, mid, d.toir, now()), `${ctx.byId[d.toir].n} is on IR. His roster spot is open.`);
        else if (d.bite) biteDialog(+d.bite);
        else if (b.hasAttribute("data-pyo")) pyoDialog();
        else if (b.hasAttribute("data-ladder")) ladderGo(+b.dataset.ladder);
        else if (b.hasAttribute("data-deal")) dealGo(b.dataset.deal);
        else if (d.totaxi) act(() => G.toTaxi(L(), ctx, mid, d.totaxi, now()), `${ctx.byId[d.totaxi].n} is on the taxi squad. His roster spot is open.`);
        else if (d.promote) { const r = G.promote(L(), ctx, mid, d.promote, null, now()); if (r.needDrop) activateDialog(d.promote, true); else if (!r.ok) U.toast(r.why, true); else { save(); U.toast(`${ctx.byId[d.promote].n} is on the active roster.`); render(); } }
        else if (d.activate) { const r = G.activate(L(), ctx, mid, d.activate, null, now()); if (r.needDrop) activateDialog(d.activate); else if (!r.ok) U.toast(r.why, true); else { save(); U.toast(`${ctx.byId[d.activate].n} is back from IR.`); render(); } }
        else if (d.swapb) { const w = ui.week && ui.week >= L().week ? ui.week : curWeek(); ui.moving = null; act(() => G.move(L(), ctx, mid, w, d.swapb, +d.slot, now(), rosterDay(w))); }
        else if (d.add) addDialog(d.add);
        else if (d.drop) dropDialog(d.drop);
        else if (d.trade !== undefined && b.hasAttribute("data-trade")) openTrade(d.trade === "" ? null : +d.trade, d.want || null);
        else if (d.move !== undefined && b.hasAttribute("data-move")) { ui.moving = d.move || null; render(); }
        else if (d.here !== undefined && b.hasAttribute("data-here")) { const w = ui.week && ui.week >= L().week ? ui.week : curWeek(); const pid = ui.moving; ui.moving = null; act(() => G.move(L(), ctx, mid, w, pid, d.here === "BN" ? "BN" : +d.here, now(), rosterDay(w))); }
        else if (d.rentsit) {
          // the rentals call: your best lineup without the rentals it says to sit
          const w = ui.week && ui.week >= L().week ? ui.week : curWeek(), out = new Set(d.rentsit.split(","));
          act(() => G.setLineup(L(), ctx, mid, w, G.bestLineup(L(), ctx, mid, w, now(), { only: (p) => !out.has(p.id) }), now()), out.size === 1 ? "Benched. His start is saved." : "Benched. Their starts are saved.");
        }
        else if (b.hasAttribute("data-optimize")) {
          const w = ui.week && ui.week >= L().week ? ui.week : curWeek(), active = b.dataset.optimize === "active";
          // daily lineups: a game that day (Yahoo's Start Active Players); weekly: a game this week
          const dd = rosterDay(w), only = active ? (p) => { const gs = gamesOf(p, w); return !gs || (dd != null ? gs.some((g) => G.dayIdx(L(), w, Date.parse(g.at)) === dd) : gs.length > 0); } : null;
          act(() => G.setLineup(L(), ctx, mid, w, G.bestLineup(L(), ctx, mid, w, now(), { only, day: rosterDay(w) }), now(), rosterDay(w)), active ? (dd != null ? "Everyone with a game that day is in." : "Everyone with a game this week is in.") : "Best lineup set.");
        }
        else if (d.week) { ui.week = +d.week; render(); }
        else if (d.watch) { const w = watch(); const i = w.indexOf(d.watch); if (i >= 0) w.splice(i, 1); else w.push(d.watch); save(); render(); }
        else if (b.hasAttribute("data-rematch")) { if (opts.rematch) opts.rematch(); }
        else if (b.hasAttribute("data-copyfinal")) { const txt = finishText(); (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(() => U.toast("Copied. Paste it in your group chat."), () => U.dialog(`<h3>The result</h3><textarea rows="6" style="width:100%">${esc(txt)}</textarea><div class="acts"><button class="btn" data-close>Done</button></div>`)); }
        else if (d.unclaim) act(() => G.cancelClaim(L(), +d.unclaim), "Claim cancelled.");
        else if (d.editclaim) { const c = L().claims.find((x) => x.id === +d.editclaim && x.status === "open"); if (c) addDialog(c.add, c); }
        else if (d.cup || d.cdown) act(() => G.moveClaim(L(), me(), +(d.cup || d.cdown), d.cup ? -1 : 1));
        else if (d.rcweek) { location.hash = `#league/recap/${d.rcweek}`; }
        else if (d.copyrecap) { const rc = recapOf(+d.copyrecap); if (rc) { const txt = recapText(rc); (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(() => U.toast("Recap copied. Paste it in your group chat."), () => U.dialog(`<h3>Week ${rc.week} recap</h3><textarea rows="14" style="width:100%;font:inherit;font-size:13px" readonly>${esc(txt)}</textarea><div class="acts"><button type="button" class="btn" data-close>Close</button></div>`)); } }
        else if (d.sharerecap) { const rc = recapOf(+d.sharerecap); if (rc) navigator.share({ title: `${L().name}, week ${rc.week} recap`, text: recapText(rc) }).catch(() => {}); }
        else if (d.weekimg) weekImageDialog(+d.weekimg);
        else if (d.sbweek) { ui.sbWeek = +d.sbweek; location.hash = `#league/scoreboard/${d.sbweek}`; }
        else if (d.mweek) { location.hash = `#matchup/${d.mweek}`; }
        else if (b.hasAttribute("data-autostart")) { const on = !T(mid).autoStart; act(() => G.setAutoStart(L(), mid, on), on ? (G.daily(L()) ? "Auto-start is on: each day your players with a game start, unless you set the lineup yourself." : "Auto-start is on: each week your players with games start, unless you set the lineup yourself.") : "Auto-start is off."); }
        else if (d.statview) { U.setView(sport, d.statview); if (d.statview === "proj") ui.prange = null; render(); }
        else if (d.statset) { U.setStatSet(sport, d.statset); if (ui.psort && /^s\d+$/.test(ui.psort.k)) ui.psort = { k: "rank", dir: 1 }; render(); }
        else if (d.mbtab != null) { const box = b.closest(".mb-tabs").nextElementSibling; if (box && box.children[+d.mbtab]) box.scrollTo({ left: box.children[+d.mbtab].offsetLeft - box.children[0].offsetLeft, behavior: "smooth" }); }
        else if (d.trwin != null) { ui.trWin = +d.trwin; render(); }
        else if (d.trsl != null) { ui.trSl = +d.trsl; render(); }
        else if (d.nkind != null) { ui.newsKind = d.nkind; render(); }
        else if (b.hasAttribute("data-nmore")) { ui.newsMore = true; render(); }
        else if (d.mday != null) { ui.mday = d.mday === "" ? null : +d.mday; ui.mdayW = +d.mdw; render(); }
        else if (d.txf !== undefined && b.hasAttribute("data-txf")) { ui.txf = d.txf; render(); }
        else if (d.fpos !== undefined && b.hasAttribute("data-fpos")) { ui.pf.pos = d.fpos; render(); }
        else if (d.trAccept && L().trades.some((x) => x.id === +d.trAccept && x.rivalOf != null)) { const id = +d.trAccept; U.confirm("Take this bid?", "It goes through now, and the deal it beat is off.", "Take the bid", () => act(() => G.respond(L(), ctx, id, true, now()), "Done. The rival bid went through.")); }
        else if (d.trAccept && G.dropsNeeded && (() => { const t = L().trades.find((x) => x.id === +d.trAccept); return t && G.dropsNeeded(L(), t) > 0; })()) acceptWithDrops(+d.trAccept);
        else if (d.trAccept) { const id = +d.trAccept; U.confirm("Accept this trade?", L().settings.tradeReview === "none" ? "It goes through right away." : `The ${L().settings.tradeReview === "commish" ? "commissioner gets" : "league gets"} ${fmtHours(L().settings.reviewHours)} to review it before it goes through.`, "Accept trade", () => act(() => G.respond(L(), ctx, id, true, now()), L().settings.tradeReview === "none" ? "Trade accepted." : `Accepted. The league has ${fmtHours(L().settings.reviewHours)} to review it.`)); }
        else if (d.trReject) act(() => G.respond(L(), ctx, +d.trReject, false, now()), "Offer rejected.");
        else if (d.trCancel) act(() => G.cancelTrade(L(), +d.trCancel, now()), "Offer cancelled.");
        else if (d.trOk) act(() => G.vote(L(), ctx, +d.trOk, mid, false, now()), "You approved the trade.");
        else if (d.trCmveto) { const id = +d.trCmveto; U.confirm("Veto this trade?", "It won't go through, and both teams keep their players.", "Veto trade", () => act(() => G.commishVeto(L(), id, now()), "Trade vetoed.")); }
        else if (d.trVeto) act(() => G.vote(L(), ctx, +d.trVeto, mid, true, now()), "You voted to veto.");
        else if (d.rview) { ui.rview = d.rview; render(); }
        else if (d.rspan) { ui.rspan = +d.rspan; render(); }
        else if (d.prange != null) { ui.prange = +d.prange || null; ui.prSort = true; if (ui.prange && sport.statView === "proj") U.setView(sport, "stats"); render(); }
        else if (d.pflag) { ui[d.pflag] = !ui[d.pflag]; render(); }
        else if (d.pfopen != null) { ui.pfOpen = !ui.pfOpen; render(); }
        else if (d.tfprop != null) openTrade(+d.tfprop, null, { give: d.give.split(","), get: d.get.split(",") });
        else if (d.dview) { ui.dview = d.dview; render(); }
        else if (b.hasAttribute("data-txmore")) { ui.txlim = (ui.txlim || 200) + 300; render(); }
        else if (d.trRival) {
          const t = L().trades.find((x) => x.id === +d.trRival), seller = +d.seller, isFrom = seller === t.from;
          openTrade(seller, null, { get: (isFrom ? t.give : t.get).slice(), pickGet: ((isFrom ? t.pickGive : t.pickGet) || []).slice(), give: [], rivalOf: t.id, lockGet: true });
        }
        else if (d.trCounter) { const t = L().trades.find((x) => x.id === +d.trCounter); openTrade(t.from, null, { give: t.get.slice(), get: t.give.slice(), pickGive: (t.pickGet || []).slice(), pickGet: (t.pickGive || []).slice(), faabGive: t.faabGet, faabGet: t.faabGive, counterOf: t.id }); }
        else if (d.sort) { const cols = U.poolColumns(sport, { allLine: true, players: opts.players, salary: !!L().settings.hardCap, money: auctionLg(), value: pts(), scoring: L().scoring, group: U.groupOf(sport, ui.pf), owner: statusOf, ownerSort: (p) => ctx.own[p.id] }); ui.psort = U.nextSort(ui.psort, d.sort, cols); render(); }
        return;
      }
      const pl = e.target.closest("[data-player]");
      if (pl && !e.target.closest("a")) { e.preventDefault(); playerCard(pl.dataset.player); }
    });
    opts.el.addEventListener("input", (e) => { if (e.target.id === "fk-q") { ui.pf.q = e.target.value; render(); } });
    opts.el.addEventListener("scroll", (e) => {
      const box = e.target;
      if (!box.classList || !box.classList.contains("mboxes") || !box.clientWidth) return;
      const step = box.children[1] ? box.children[1].offsetLeft - box.children[0].offsetLeft : box.clientWidth, i = Math.round(box.scrollLeft / step), tabs = box.previousElementSibling;
      if (tabs && tabs.classList.contains("mb-tabs")) tabs.querySelectorAll("[data-mbtab]").forEach((x) => x.setAttribute("aria-pressed", String(+x.dataset.mbtab === i)));
    }, true);
    // side bets: the form (a bet in words shows its box), and the answers
    opts.el.addEventListener("change", (e) => { const f = e.target.closest("[data-betform]"); if (f && e.target.name === "on") { const box = f.querySelector(".bet-terms"); box.hidden = e.target.value !== "custom"; if (!box.hidden) box.querySelector("input").focus(); } });
    opts.el.addEventListener("submit", async (e) => {
      const f = e.target.closest("[data-betform]");
      if (!f || !opts.bets) return;
      e.preventDefault();
      const fd = new FormData(f), on = String(fd.get("on") || ""), btn = f.querySelector(".btn.go");
      const kind = on === "season" ? "season" : on === "custom" ? "custom" : "week", week = kind === "week" ? +on.slice(1) : null;
      btn.disabled = true;
      const r = await opts.bets.offer(+fd.get("to"), kind, week, String(fd.get("terms") || ""), Math.round(+fd.get("amt") || 0)).catch((err) => ({ error: err.message }));
      btn.disabled = false;
      if (r && r.error) { U.toast(r.error, true); return; }
      U.toast(`Bet offered to ${T(+fd.get("to")).name}. They'll hear about it.`);
      f.reset(); f.querySelector(".bet-terms").hidden = true; render();
    });
    opts.el.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-bet]");
      if (!b || !opts.bets || b.disabled) return;
      const [a, id, w] = b.dataset.bet.split("|");
      b.disabled = true;
      const r = await (a === "yes" ? opts.bets.answer(+id, true) : a === "no" ? opts.bets.answer(+id, false) : a === "cancel" ? opts.bets.cancel(+id) : opts.bets.settle(+id, w === "" ? null : +w)).catch((err) => ({ error: err.message }));
      if (r && r.error) { U.toast(r.error, true); b.disabled = false; return; }
      U.toast(a === "yes" ? "You're on." : a === "no" ? "Turned down." : a === "cancel" ? "Taken back." : w === "" ? "The call is undone." : "Settled."); render();
    });
    opts.el.addEventListener("change", (e) => { if (e.target.id === "fk-txt") { ui.txt = e.target.value; ui.txlim = 200; render(); } });
    opts.el.addEventListener("change", (e) => { if (e.target.id === "fk-nshow") { ui.newsShow = e.target.value; ui.newsMore = false; render(); return; } if (e.target.id === "fk-pshow") { ui.pshow = e.target.value; ui.plimit = 0; render(); return; } if (e.target.id === "fk-pro") { ui.ppro = e.target.value; ui.plimit = 0; render(); return; } if (e.target.id === "team-pick") { const r = route(); location.hash = `#team/${r.sub || "roster"}/${e.target.value}`; } });
    opts.top.addEventListener("click", (e) => { const t = e.target.closest("[data-trade]"); if (t) { e.preventDefault(); openTrade(null); } });
    window.addEventListener("hashchange", () => { ui.moving = null; render(); window.scrollTo(0, 0); });
    render();
    return { render, refresh: () => { if (dead) return; refresh(); render(); }, stop: () => { dead = true; }, get ctx() { return ctx; }, openTrade };
  }

  FK.ui.leagueApp = leagueApp;
})(this);

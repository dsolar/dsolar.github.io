/* A shared league (play.html?id=<league>): the draft room until the draft is done, then the league pages.
   Everyone runs the same rules on their own page and saves the result with the version they started from
   (fk_save); if someone else saved first, the page takes their copy instead. Unclaimed teams are bots. Time moves
   the season the same way the demo leagues do, on whichever page is open, and each save says who to email. */
(function () {
  "use strict";
  // ESPN market data (ranks, ADP, auction prices) exists for these sports only: tools/market_pull.py
  const MARKET_SPORTS = new Set(["nfl", "nba", "mlb", "nhl"]);
  const { sports: S, value: V, draft: F, league: G, season: Z, ui: U, cloud: C } = window.FK;
  const { esc, $ } = U;
  const theme = U.theme("fk-lab");
  const WEEK = 7 * 864e5;
  const SPORT_CLR = { nba: 4, nfl: 2, mlb: 0, nhl: 7, cbb: 5 };
  const id = new URLSearchParams(location.search).get("id");
  const link = C.fromLink();
  const now = () => C.now();
  const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
  let info = null, D = null, L = null, version = 0, base = null;
  let lineups = null, lineupsAt = 0;
  let data = null, sport = null, players = null, byId = {}, room = null, app = null, mode = null, mine = [], weeks = null, prospects = null, practice = null;
  // a trivia draft's questions, made by whichever page puts the pick on the clock
  // Loaded when needed, not with the page: the trivia bank (only a trivia draft asks questions) and the league pages
  // (not until the draft is over; they load in the background once the room is up). Same version as this file.
  const VER = (() => { try { return new URL(document.currentScript.src).searchParams.get("v") || "1"; } catch (e) { return "1"; } })();
  const loading = {};
  const need = (file) => (loading[file] = loading[file] || new Promise((ok, no) => {
    const el = document.createElement("script"); el.src = `${file}?v=${VER}`; el.onload = ok; el.onerror = () => { delete loading[file]; no(new Error(`Couldn't load ${file}`)); };
    document.head.appendChild(el);
  }));
  const triviaHook = (d, k) => (window.FK.trivia ? window.FK.trivia.make(sport, players, ((d.seed || 1) * 31 + k * 7919) >>> 0, d.trivia.used, (d.trivia.mine || {})[d.order[k]]) : null);
  const hooks = () => ({ real: weeks, prospects, trivia: triviaHook, get lineups() { return lineups; } });
  let rt = null;   // the realtime nudge socket (cloud.listen)
  let inflight = false, dirty = false, lastChange = Date.now(), userAt = 0, pollT = null;

  const fatal = (msg, more = "") => { document.body.classList.remove("fk-room"); $("#top").innerHTML = ""; $("#app").innerHTML = `<div class="wrap page"><div class="banner loss" role="alert"><b>${esc(msg)}</b> ${more}</div><p><a class="btn" href="/fantasy/leagues/">My leagues</a></p></div>`; };
  const seated = () => Object.keys(info.seats || {}).map(Number);
  const canAct = () => info && (info.me != null || info.commish);
  const teamName = (t) => { const doc = L || D; return doc && doc.teams[t] ? doc.teams[t].name : "A team"; };

  function take(v) {
    info = { me: v.me, co: !!v.co, commish: !!v.commish, seats: v.seats || {}, invite: v.invite, notify: v.notify, name: v.name, sport: v.sport, dues: v.dues, club: v.club || null, slug: v.slug || null };
    // the address bar shows the league's own address (davidsolar.dev/fantasy/decathlon-nba), not ?id=<code>
    if (info.slug && /^\/fantasy\/league\/?$/.test(location.pathname) && history.replaceState) {
      const q = new URLSearchParams(location.search); q.delete("id");
      history.replaceState(null, "", `/fantasy/${info.slug}${q.toString() ? "?" + q : ""}${location.hash}`);
    }
    if (v.version != null) version = v.version;
    if ("draft" in v) {
      D = v.draft; L = v.league;
      if (D && D.teams) D.teams.forEach((t, i) => { if (t.color == null) t.color = (i * 5) % 12; });
      base = clone({ draft: D, league: L }); lastChange = Date.now();
    }
  }

  // Files load side by side. The league comes first (it says which sport), with that sport's player file already on
  // its way if this browser has opened the league before. The weekly box scores, the biggest file (1.3 MB for
  // baseball), are only waited for when something needs them now: a league in its season or a best ball draft's
  // values. A draft room opens without them, and the season waits for them before it starts (flush).
  const getJSON = (u) => fetch(u, { cache: "no-cache" }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
  let weeksP = null, weeksReady = null;
  let projP = null, projFileLive = null;   // baseball's projection systems (data/projections-mlb.json), for the rules picker
  // the projection systems file: loaded up front only when the league picked a system (its players are valued on it);
  // otherwise only the commissioner's rules picker reads it, so it loads when that opens (120 KB for baseball)
  const loadProj = () => (projP = projP || getJSON(`data/projections-${info.sport}.json`).catch(() => null).then((x) => (projFileLive = x || null)));
  const loadWeeks = () => (weeksReady = weeksReady || (weeksP || Promise.resolve(null)).then((w) => (weeks = w && data && String(w.season) === String(data.season) ? w : null)));
  async function boot() {
    if (!id) return fatal("This page needs a league link.", `<span class="muted">Open one from My leagues.</span>`);
    const sk = `fk-sport:${id}`, mk = `fk-mode:${id}`;
    let guess = null, wasLeague = false; try { guess = localStorage.getItem(sk); wasLeague = localStorage.getItem(mk) === "league"; } catch (e) { /* private mode */ }
    // the league's pages (league-ui.js, the biggest file) download alongside the league and its players instead of
    // after them: at once when this was a league last time, or as soon as the league says it is one
    const uiEarly = () => { if (!U.leagueApp) need("league-ui.js").catch(() => {}); };
    if (wasLeague) uiEarly();
    const early = Object.hasOwn(S.ALL, guess) ? { k: guess, p: getJSON(`data/${guess}.json`) } : null;
    const v = await C.rpc("fk_view", { p_id: id, p_since: null });
    if (v.error) return fatal(v.error);
    take(v);
    if (L) uiEarly();
    try { localStorage.setItem(sk, info.sport); localStorage.setItem(mk, L ? "league" : "draft"); } catch (e) { /* private mode */ }
    document.title = `${info.name} | Draft Lab`;
    const k = info.sport;
    // a dynasty values players over the next five seasons (value.js), a redraft league this season only
    const dyn = !!((D.season && D.season.dynasty) || (L && L.settings.dynasty));
    // best ball (but not a guillotine, which keeps normal ranks) values upside and depth
    const bb = L ? !!L.settings.bestBall && L.settings.format !== "guillotine" : !!(D.season && D.season.bestBall && D.season.format !== "guillotine");
    let dataP = early && early.k === k ? early.p : getJSON(`data/${k}.json`);
    weeksP = getJSON(`data/weeks-${k}.json`);
    // a Hard Cap league: every player's real contract (data/contracts-<sport>.json)
    const hcP = S.hardCapOf(L) || S.hardCapOf(D) ? getJSON(`data/contracts-${k}.json`).catch(() => null) : null;
    // an IDP league plays defenders too: their players and weekly lines have their own files
    if (k === "nfl" && S.usesIdp(D)) {
      dataP = Promise.all([dataP, getJSON("data/nfl-idp.json").catch(() => null)]).then(([d, x]) => S.addIdp(d, x));
      weeksP = Promise.all([weeksP, getJSON("data/weeks-nfl-idp.json").catch(() => null)]).then(([w, x]) => S.addIdpWeeks(w, x));
    }
    // daily lineups score day by day: the last two weeks' daily box scores ride along with the weeks file
    if (L && L.settings.daily) weeksP = Promise.all([weeksP, getJSON(`data/days-${k}.json`).catch(() => null)]).then(([w, dd]) => { if (w && dd && String(dd.season) === String(w.season)) w.days = dd; return w; });
    const extras = Promise.all([MARKET_SPORTS.has(k) ? getJSON(`data/market-${k}.json`) : null, dyn ? dynastyRanks(k) : null, dyn ? getJSON(`../draft/${k}.json`) : null]);
    // baseball: the projection system this league values players by (sports.js withProjection), if not the default
    const projKey = S.PROJ_SPORTS.has(k) ? (L && L.settings.proj) || (D.season && D.season.proj) || null : null;
    if (projKey && projKey !== "auto") dataP = Promise.all([dataP, loadProj()]).then(([d, x]) => S.withProjection(d, x, projKey));
    data = await dataP;
    if (!data || !Array.isArray(data.players)) return fatal("Couldn't load the players.", `<span class="muted">Reload the page to try again.</span>`);
    sport = S.withScoring(S.attach(Object.assign({}, S[k]), data), D.scoringSpec);   // the league's custom scoring, if it has one
    if ((L && L.settings.confMax) || (D.season && D.season.confMax)) sport.conf = (L && L.settings.confMax) || D.season.confMax;
    // a showdown plays one game: its two teams are the whole player pool
    players = data.players.filter((p) => S.inPool(L || D, p)).map((p) => Object.assign({}, p));
    // a baseball league's own position eligibility thresholds (settings.elig)
    { const el = (L && L.settings.elig) || (D.season && D.season.elig); if (el && k === "mlb") S.applyElig(players, el); }
    // players the feed doesn't carry (a prospect, someone hurt all year) come with the league itself (doc.extraPlayers)
    { const hide = new Set((L && L.hidePlayers) || D.hidePlayers || []); if (hide.size) players = players.filter((p) => !hide.has(p.id)); }
    // Hard Cap: salaries for this season, and a pool of players on real contracts (plus anyone already rostered)
    if (hcP) {
      const hcf = await hcP, hc = S.hardCapOf(L) || S.hardCapOf(D);
      if (!hcf) return fatal("Couldn't load the contracts.", `<span class="muted">Reload the page to try again.</span>`);
      S.addContracts(players, hcf, hc);
      players = S.capPool(players, L ? L.rosters.flat() : F.rosters(D).flat());
    }
    // (prospects too: S.withExtras marks a prospect who's already in the player file instead of adding him twice)
    S.withExtras(players, { extraPlayers: (L && L.extraPlayers) || D.extraPlayers });
    if (L || bb) await loadWeeks();
    else loadWeeks().then((w) => { if (!w) return; if (mode === "league") mount(); livePoll(); });
    const [market, dr, pros] = await extras;
    V.evaluate(sport, players, { teams: D.teams.length, lineup: D.lineup, bench: D.bench, scoring: D.scoring, budget: D.auction ? D.auction.budget : 200, week: S.weekFor(L || D, sport), oneDay: !!S.dayOf(L || D), dynasty: dyn, dynastyRanks: dyn ? dr : null, bestBall: bb, weeks: bb ? weeks : null, market });
    // baseball ranks on next season's projections; last season's real ranks go beside them (p.crank, p.cprank)
    if (k === "mlb" && sport.data && sport.data.lines && sport.data.lines.pbat) {
      const cur = players.map((p) => ({ id: p.id, n: p.n, pos: p.pos, l: p.l, age: p.age }));
      V.evaluate(sport, cur, { teams: D.teams.length, lineup: D.lineup, bench: D.bench, scoring: D.scoring, projections: false });
      const by = Object.fromEntries(cur.map((c) => [c.id, c]));
      for (const p of players) { const c = by[p.id]; if (c && p.l && (p.l.bat || p.l.pit)) { p.crank = c.rank; p.cprank = c.prank; } }
    }
    byId = Object.fromEntries(players.map((p) => [p.id, p]));
    // a dynasty prices its rookie picks from next year's class on the Big Board
    if (dyn) prospects = S.prospectClass(pros, k);
    await Promise.all([D && D.trivia && !window.FK.trivia ? need("trivia.js").catch(() => null) : null, L && !U.leagueApp ? need("league-ui.js") : null]);
    livePoll();
    if (C.user()) C.rpc("fk_mine", {}).then((m) => { if (Array.isArray(m)) { mine = m; if (app) app.render(); } }).catch(() => {});
    mount();
    remoteLoop();
    if (link && link.error) U.toast(`That sign-in link didn't work: ${link.error}`, true);
    if (location.hash === "#invite" && info.invite) { history.replaceState(null, "", location.pathname + location.search); inviteDialog(); }
    schedule();
    // live nudges: another page's or the clock's save, or a chat post, shows up at once instead of at the next poll
    if (C.listen && !rt) rt = C.listen(`fk:${id}`, (ev, x) => {
      if (ev === "save" && (x.v == null || x.v > version)) pull();
      else if (ev === "post") loadPosts();
      else if (ev === "remote") takeRemotes();
    });
    // the league pages come next, so fetch them while the draft runs
    if (!U.leagueApp) setTimeout(() => need("league-ui.js").catch(() => {}), 3000);
  }

  /* ---------- the two views ---------- */
  // before the draft, the league's front page is the lobby on its own page; the draft room is #draft, and everyone goes
  // into it once the draft is ten minutes off or under way
  const homeOk = () => !L && !!D && D.phase === "setup" && !!window.FK.lobby && !Z.sealedKind(D) && !(D.startAt && D.startAt - now() < 10 * 6e4);
  const modeNow = () => (practice ? "practice" : L ? "league" : Z.sealedKind(D) ? "entry" : homeOk() && location.hash !== "#draft" ? "home" : "draft");
  function mount() {
    // a reload on #practice picks the saved practice draft back up
    if (!practice && location.hash === "#practice" && L && seasonOver()) { try { const sv = JSON.parse(localStorage.getItem(PK) || "null"); if (sv && sv.D) practice = sv; } catch (e) { /* no storage */ } }
    // a sport of an all-sport league with one combined draft: it drafts there, not in a room of its own
    if (D && D.viaClub && D.phase === "setup" && !L) return mountViaClub();
    if ((modeNow() === "league" || modeNow() === "home") && !U.leagueApp) { need("league-ui.js").then(mount, (e) => fatal(e.message, `<span class="muted">Reload the page to try again.</span>`)); return; }
    const was = mode;
    mode = modeNow();
    if (room) { room.stop(); room = null; }
    // the league hub's handlers stay with its old page
    if (app) { if (app.stop) app.stop(); const fresh = $("#app").cloneNode(false); $("#app").replaceWith(fresh); app = null; }
    clearInterval(homeT); homeT = null; homeLast = ""; document.body.classList.remove("fk-home");
    if (was && was !== mode) window.scrollTo(0, 0);
    if (mode === "practice") mountPractice(); else if (mode === "home") { if (!mountHub()) mountHome(); } else if (mode === "draft") mountRoom(); else if (mode === "entry") mountEntry(); else { mountLeague(); loadSeries(); }
  }
  function mountViaClub() {
    mode = "via"; document.body.classList.remove("fk-room");
    const c = info.club, href = c ? `/fantasy/club-draft/?club=${encodeURIComponent(c.id)}` : "/fantasy/leagues/";
    $("#top").innerHTML = U.shell({ brand: { name: "Draft Lab", href: "/fantasy/leagues/", mark: `<img src="mark.svg" alt="">` }, title: `<b>${esc(info.name || D.name)}</b>`, right: "" });
    $("#app").innerHTML = `${clubNote()}<div class="wrap page lh"><section class="lh-hero"><div class="lh-id"><h1 class="disp">${esc(info.name || D.name)}</h1>
      <p class="ps">This sport drafts in ${c ? esc(c.name) + "'s" : "the"} combined draft, with every sport's players in one room. Its rosters arrive here when that draft is done.</p></div>
      <div class="lh-go"><a class="btn go" href="${esc(href)}">Go to the combined draft</a></div></section></div>`;
  }
  // a salary cap game or a sealed draft: entries go to the server, hidden until the lock
  function mountEntry() {
    const kind = Z.sealedKind(D);
    $("#top").innerHTML = "";
    $("#app").innerHTML = `<div id="room"></div>${guestNote()}`;
    room = U.entryRoom({
      el: $("#room"), sport, players, draft: () => D, me: () => info.me, now,
      brand: { name: "Draft Lab", mark: `<img src="mark.svg" alt="">` }, exit: { href: "/fantasy/leagues/", label: "My leagues" },
      tools: () => `${info.invite ? `<button class="btn sm" data-live="invite">Invite</button>` : ""}${info.commish && D && D.type !== "auction" && D.phase !== "done" && !L ? `<button class="btn sm ghost" data-live="remotes" title="Each team's own QR code, to draft from a phone">Phone picks</button>` : ""}<button class="btn sm${info.invite ? " ghost" : ""}" data-live="league">League</button>`,
      load: () => C.rpc("fk_seal_get", { p_id: id, p_kind: kind }),
      save: async (entry) => { const r = await C.rpc("fk_seal_set", { p_id: id, p_kind: kind, p_data: entry }); if (r && r.ok) pull(); return r; },
    });
    loadPosts();
    reveal();
  }
  // once entries lock, any manager's page opens them and builds the lineups or runs the draft (the clock does too)
  let revealing = false, revealT = null;
  async function reveal() {
    clearTimeout(revealT);
    const kind = Z.sealedKind(D);
    if (!kind || L) return;
    const wait = Z.sealedDue(D) - now();
    if (wait > 0) { revealT = setTimeout(reveal, Math.min(wait + 1500, 6 * 36e5)); return; }
    if (revealing || !canAct() || !C.user()) return;
    revealing = true;
    const r = await C.rpc("fk_seal_get", { p_id: id, p_kind: kind }).catch(() => null);
    revealing = false;
    if (!r || !r.open || Z.sealedKind(D) !== kind) { revealT = setTimeout(reveal, 5000); return; }
    if (Z.driveDraft(D, F.context(D, players, sport), now(), r.open)) push();
  }
  function refreshView() { if (mode !== modeNow()) mount(); else if (room) { room.refresh(); if (!drawT) watchDraw(); } else if (mode === "home") { if (app) app.refresh(); else paintHome(); if (!drawT) watchDraw(); } else if (app) app.refresh(); }
  const paint = () => { if (room) room.refresh(); else if (mode === "home") { if (app) app.refresh(); else paintHome(); } };

  /* ---------- the league hub before the draft: League, Players, Draft and Commissioner, on a stand-in league built from
     the draft's teams and rules (no rosters but keepers, no schedule that counts). It's never saved. ---------- */
  let preL = null, preKey = "";
  function preLeague() {
    const key = JSON.stringify([info.name, D.teams.map((t) => [t.name, t.abbr, t.owner, t.color]), D.season, D.scoring, D.lineup, D.bench, (D.board || []).filter((x) => x && x.keeper).map((x) => x.pid)]);
    // the stand-in is never scored, but the Rules page should say what the real league will be scored on (the weeks
    // file can arrive after the first paint, so this is set on every call)
    const mark = (x) => { if (x) x.willReal = !!(weeks && Z.realCovers(weeks, x.start)); return x; };
    if (preL && key === preKey) return mark(preL);
    try {
      const D2 = JSON.parse(JSON.stringify(D));
      D2.round1 = D2.round1 || D2.teams.map((t, i) => i); D2.phase = "done"; D2.done = null;
      preL = Z.begin(D2, sport, { name: info.name || D.name, season: data.season, now: now(), real: false });
      preL.tx = [];
    } catch (e) { console.warn("pre-draft hub", e); preL = null; }
    preKey = key;
    return mark(preL);
  }
  const preWhen = () => {
    if (!D.startAt) return "Pre-draft. No draft time set yet";
    return `Draft ${new Date(D.startAt).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).replace(":00", "")}`;
  };
  // the hero over the pre-draft page: the countdown, the date, the settings as chips (lobby.js hero)
  function preHero(kicker) {
    const sc = sport.scorings && sport.scorings[D.scoring], auc = D.type === "auction";
    const clock = D.bank ? "Time bank" : D.clock >= 3600 ? `${D.clock / 3600} hr a pick` : D.clock ? `${D.clock} sec a pick` : "";
    const chips = [sport.name, `${F.FORMATS[F.formatOf(D)] || "Snake"} draft`, `${D.teams.length} teams`, !auc && D.rounds ? `${D.rounds} rounds` : "", auc && D.auction && D.auction.budget ? `$${D.auction.budget} budget` : "", clock, sc ? sc.label : ""].filter(Boolean);
    return window.FK.lobby.hero({ D, now: now(), commish: info.commish, name: info.name || D.name, url: lobbyUrl(), kicker, chips });
  }
  // the front page's modules before the draft: the best players left in this league's pool, your queue, and the
  // roster to fill. Rows carry data-player (the player card) and data-watch (your queue), which league-ui handles.
  function preMods() {
    if (!players || !players.length) return null;
    const sc = sport.scorings && sport.scorings[D.scoring], pts = !(sc && sc.type === "cats");
    // the same number the draft room's value column shows: a one-week game's week projection, else the season pace
    const wk = sport.weekOf != null;
    const kept = new Set((D.board || []).filter((x) => x && x.pid).map((x) => x.pid));
    const q = preQueue(), qs = new Set(q);
    const val = (p) => (!pts || typeof p.v !== "number" || !isFinite(p.v) ? "" : wk ? (p.v / 17).toFixed(1) : p.v.toFixed(0));
    const row = (p, i) => `<li class="lb-p" data-player="${esc(p.id)}"><span class="lb-p-r">${i + 1}</span>${U.playerAv(sport, p, "sm")}<span class="lb-p-n"><b>${esc(p.n)}${U.injTag(p)}</b><small>${U.posChips(sport, p)}<span>${esc(p.t && p.t !== "FA" ? p.t : "FA")}</span><span class="ps">${esc(p.prank || "")}</span></small></span>${pts ? `<span class="lb-p-v">${val(p)}</span>` : ""}<button type="button" class="lb-star${qs.has(p.id) ? " on" : ""}" data-watch="${esc(p.id)}" aria-label="${qs.has(p.id) ? "Take out of your queue" : "Add to your queue"}" title="${qs.has(p.id) ? "In your queue" : "Add to your queue"}">${qs.has(p.id) ? "\u2605" : "\u2606"}</button></li>`;
    const top = players.filter((p) => !kept.has(p.id) && p.rank).sort((a, b) => a.rank - b.rank).slice(0, 12);
    const topHtml = `<section class="lb-card lb-top"><div class="lb-h"><b>Top of the board</b><a class="ps" href="#players">All players &rarr;</a></div>
      <div class="lb-p-hd"><span>Rk</span><span>Player</span>${pts ? `<span title="${wk ? `Projected points in week ${sport.weekOf}` : "Projected points for the season"}">${wk ? `Wk ${sport.weekOf}` : "Proj"}</span>` : ""}<span></span></div>
      <ol class="lb-plist">${top.map(row).join("")}</ol></section>`;
    const qp = q.map((pid) => byId && byId[pid]).filter(Boolean);
    const queueHtml = info.me == null ? "" : `<section class="lb-card lb-queue"><div class="lb-h"><b>Your queue</b><span class="ps">${qp.length ? `${qp.length} player${qp.length > 1 ? "s" : ""}` : "Empty"}</span></div>${qp.length
      ? `<ol class="lb-plist sm">${qp.slice(0, 8).map(row).join("")}</ol>${qp.length > 8 ? `<a class="ps" href="#draft">and ${qp.length - 8} more in the draft room</a>` : ""}`
      : `<p class="ps lb-fine">Star players here or on the Players tab. If you miss your pick, the draft takes the top of your queue.</p>`}</section>`;
    // the roster: each starting slot with how many, then the bench
    const cnt = {}; (D.lineup || []).forEach((x) => { cnt[x] = (cnt[x] || 0) + 1; });
    const slots = Object.entries(cnt).map(([k, n]) => `<li>${U.posChip(sport, k)}${n > 1 ? `<b>&times;${n}</b>` : ""}</li>`).join("") + (D.bench ? `<li class="bn"><span class="pp">BN</span><b>&times;${D.bench}</b></li>` : "");
    const rosterHtml = `<section class="lb-card lb-roster"><div class="lb-h"><b>Roster to fill</b><span class="ps">${(D.lineup || []).length} starters${D.bench ? `, ${D.bench} bench` : ""}</span></div><ul class="lb-slots">${slots}</ul></section>`;
    return { top: topHtml, queue: queueHtml, roster: rosterHtml };
  }
  const preQueue = () => { const t = info.me != null && D.teams[info.me]; return t ? (t.queue = t.queue || []) : []; };
  function mountHub() {
    if (!U.leagueApp || !preLeague()) return false;
    document.body.classList.remove("fk-room");
    const name = () => info.name || D.name;
    app = U.leagueApp({
      club: () => info.club, clubTeam,
      top: $("#top"), el: $("#app"), sport, players, league: () => preLeague() || preL, save: () => push(), me: () => info.me, now, frac: () => 0, hooks: {},
      brand: { name: "Draft Lab", href: "/fantasy/leagues/", mark: `<img src="mark.svg" alt="">` },
      switcher: () => U.switcher({ name: name(), crest: U.leagueCrest(U.leagueBrand(name(), (D.season || {}).brand), "sm") },
        mine.filter((m) => m.id !== id).map((m) => ({ href: m.slug ? `/fantasy/${encodeURIComponent(m.slug)}` : `/fantasy/league/?id=${encodeURIComponent(m.id)}`, name: m.name, sub: S[m.sport].name, crest: U.leagueCrest(U.leagueBrand(m.name, m.brand), "sm") })),
        clubLink() + `<a href="/fantasy/leagues/">My leagues<small>Start or join a league</small></a><a href="/fantasy/">Draft Lab<small>Mock drafts and rankings</small></a>`),
      right: () => `${info.invite && openSeats() ? `<button class="btn sm" data-live="invite">Invite</button>` : ""}<button class="btn sm ghost" data-live="league">League</button>`,
      get commishTools() { return info.commish ? () => "" : null; },
      notice: () => clubNote() + guestNote(),
      get invite() { return info.invite ? openSeats() : null; },
      chat,
      faces: () => faces,
      editProfile: C.user() ? editProfile : null,
      pre: () => ({
        when: preWhen,
        queue: preQueue,
        overview: () => `<div class="wrap page lh">${preHero(D.phase === "setup" ? "Before the draft" : "The draft")}${lobbyHtml("hub")}</div>`,
        commish: () => `<div class="head"><h1 class="disp">Commissioner</h1></div><div class="stack" style="max-width:760px">
          ${window.FK.lobby.html(Object.assign(lobbyOpts(true), { part: "commish" }))}
          <section class="lb-card"><div class="lb-h"><b>League settings</b></div><p class="ps" style="margin:4px 0 10px">Teams, scoring, rosters, the draft and the season's rules. Most can still change after the draft.</p><button type="button" class="btn" data-live="league">Edit league settings</button></section>
          <section class="lb-card"><div class="lb-h"><b>Team names</b></div><p class="ps" style="margin:4px 0 10px">Rename any team before the draft. A manager can also name his team when he joins.</p><button type="button" class="btn" data-cm="dteams">Edit team names</button></section>
          <section class="lb-card"><div class="lb-h"><b>Player list</b></div><p class="ps" style="margin:4px 0 10px">${S.listOf(D) ? esc(S.listLabel(D)) : "Everyone can be drafted"}. Leave players out, or draft only from a list.</p><button type="button" class="btn" data-cm="plist">Edit the player list</button></section>
          <section class="lb-card"><div class="lb-h"><b>Start the draft</b></div><p class="ps" style="margin:4px 0 10px">The Start button is in the draft room's top bar, so nobody starts it from here by accident.</p><a class="btn" href="#draft">Enter the draft room</a></section></div>`,
      }),
    });
    loadPosts(); loadFaces();
    // the countdown, and the move into the draft room ten minutes before it
    homeT = setInterval(() => { if (mode !== modeNow()) mount(); else if (app && !U.dialogOpen()) app.refresh(); }, 30000);
    return true;
  }

  /* ---------- the league's front page before the draft: the lobby, and the way into the draft room ---------- */
  let homeT = null, homeLast = "";
  function mountHome() {
    document.body.classList.remove("fk-room"); document.body.classList.add("fk-home");
    const name = info.name || D.name;
    $("#top").innerHTML = U.shell({
      brand: { name: "Draft Lab", href: "/fantasy/leagues/", mark: `<img src="mark.svg" alt="">` },
      title: U.switcher({ name, crest: U.leagueCrest(U.leagueBrand(name, (D.season || {}).brand), "sm") },
        mine.filter((m) => m.id !== id).map((m) => ({ href: m.slug ? `/fantasy/${encodeURIComponent(m.slug)}` : `/fantasy/league/?id=${encodeURIComponent(m.id)}`, name: m.name, sub: S[m.sport].name, crest: U.leagueCrest(U.leagueBrand(m.name, m.brand), "sm") })),
        clubLink() + `<a href="/fantasy/leagues/">My leagues<small>Start or join a league</small></a><a href="/fantasy/">Draft Lab<small>Mock drafts and rankings</small></a>`),
      right: `${info.invite && openSeats() ? `<button class="btn sm" data-live="invite">Invite</button>` : ""}<button class="btn sm ghost" data-live="league">League</button>`,
    });
    paintHome();
    // the countdown and the switch into the draft room when it's ten minutes off
    homeT = setInterval(() => { if (mode !== modeNow()) mount(); else if (!U.dialogOpen()) paintHome(); }, 20000);
    loadPosts();
  }
  function paintHome() {
    const el = $("#app"); if (!el) return;
    const name = info.name || D.name;
    const html = `${guestNote()}<div class="wrap page lh">${preHero(name)}${lobbyHtml(true)}</div>`;
    if (html === homeLast && el.firstElementChild) return;
    homeLast = html; el.innerHTML = html;
  }

  function mountRoom() {
    document.body.classList.add("fk-room");
    $("#top").innerHTML = "";
    $("#app").innerHTML = `<div id="room"></div>${guestNote()}`;
    room = U.room({
      el: $("#room"), sport, players, draft: () => D, save: () => push(), me: () => info.me, now, hooks: { trivia: triviaHook }, ...roomCols(),
      get commish() { return info.commish; }, get drive() { return driveOk(); },
      // the pick screen's short link, for a TV's browser: davidsolar.dev/tv/<league name> (404.html sends it on)
      get tvLink() { return `${location.origin}/tv/${info.slug || id}`; },
      brand: { name: "Draft Lab", mark: `<img src="mark.svg" alt="">` },
      get exit() { return homeOk() ? { href: "#league", label: "Back to the league" } : info.club ? { href: clubHref(), label: info.club.name } : { href: "/fantasy/leagues/", label: "My leagues" }; },
      lobbyFirst: location.hash !== "#draft",
      tools: () => `${info.invite ? `<button class="btn sm" data-live="invite">Invite</button>` : ""}${info.commish && D && D.type !== "auction" && D.phase !== "done" && !L ? `<button class="btn sm ghost" data-live="remotes" title="Each team's own QR code, to draft from a phone">Phone picks</button>` : ""}<button class="btn sm${info.invite ? " ghost" : ""}" data-live="league">League</button>`,
      // heist moves are sealed on the server until everyone's in or the clock runs out
      heist: {
        lock: async (moves) => { const r = await C.rpc("fk_heist_lock", { p_id: id, p_moves: moves }); if (r && r.ok) pull(); return r; },
        get: () => C.rpc("fk_heist_get", { p_id: id }),
      },
      extra: () => (L ? "" : `<span class="ps">Setting up the season…</span>`),
      lobby: window.FK.lobby && !L ? () => lobbyHtml() : null,
      drawing: () => !!(window.FK.lobby && D && window.FK.lobby.drawing(D, now())),
      chat,
    });
    loadPosts();
    watchDraw();
  }
  /* ---------- the pre-draft lobby (lobby.js): order, who's ready, the time, a practice mock ---------- */
  const lobbyUrl = () => location.href.split("#")[0];
  const canDraw = () => D && D.type !== "auction" && D.type !== "mystery" && !D.carry && !(D.board || []).some((pk) => pk && pk.keeper);
  function lobbyRules() {
    const s = D.season || {}, sc = sport.scorings && sport.scorings[D.scoring], out = [];
    const clock = D.bank ? "a time bank" : D.clock >= 3600 ? `${D.clock / 3600} hours a pick` : D.clock ? `${D.clock} seconds a pick` : "";
    out.push(`${F.FORMATS[F.formatOf(D)] || "Snake"} draft, ${D.teams.length} teams, ${D.rounds} rounds${clock ? `, ${clock}` : ""}`);
    if (sc) out.push(`Scoring: ${sc.label}`);
    if (sc && S.bonusLines) for (const x of S.bonusLines(sc, sport.key)) out.push(x);
    if (D.steals) out.push(`${D.steals.perTeam} steals a team, frozen after ${D.steals.freeze}${F.taxOf && F.taxOf(D) < 1 ? `; a stolen player scores ${Math.round(F.taxOf(D) * 100)}%` : ""}${F.goldenOf && F.goldenOf(D) > 1 ? `, a make-up pick ${Math.round(F.goldenOf(D) * 100)}%` : ""}`);
    if (s.poolOnly && S.POOL_NAMES) out.push({ k: "Player pool", v: `${S.POOL_NAMES[s.poolOnly]}: only those players can be drafted` });
    if (S.listOf && S.listOf(D)) out.push({ k: "Player pool", v: S.listLabel(D), more: s.players.mode === "out" ? (s.players.names || []).slice() : [] });
    if (Array.isArray(s.confs) && s.confs.length) out.push(`Players from ${s.confs.length <= 4 ? s.confs.join(", ") : `${s.confs.length} conferences`} only`);
    if (s.collegeEnd) out.push((D.sport === "cfb" ? { reg: "Ends after rivalry week", conf: "Ends after the conference championships", cfp: "Runs through the bowls and the playoff" }
      : { reg: "Ends before the conference tournaments", conf: "Ends on Selection Sunday: conference tournaments count", ncaa: "Runs through the NCAA tournament" })[s.collegeEnd]);
    if (s.format === "guillotine") out.push("Guillotine: the lowest score each week is cut");
    else if (s.weeks) out.push(`${s.weeks} week${s.weeks === 1 ? "" : "s"}${s.playoffTeams ? `, then ${s.playoffTeams}-team playoffs` : ""}`);
    { const R = F.rentalOf(D); if (R) out.push(`Rental: ${R.tiers.filter((t) => D.type === "auction" || t.round).map((t, i, all) => `${D.type === "auction" ? `$${t.at}+` : `round${(i ? all[i - 1].round + 1 : 1) === t.round ? "" : "s"} ${(i ? all[i - 1].round + 1 : 1) === t.round ? t.round : `${i ? all[i - 1].round + 1 : 1}-${t.round}`}`}: ${F.rentalLabel(t).toLowerCase()}`).join("; ")}; ${D.type === "auction" ? `under $${R.tiers[R.tiers.length - 1].at}` : "later rounds"}: all season${D.type === "auction" ? `. What's left of the $${D.auction.budget} after the draft is your FAAB` : ""}${R.scale !== false ? ". After the draft, prices fall with the season" : ""}${R.shrink ? `${R.scale !== false ? " and" : ". After the draft,"} deals get shorter` : ""}`); }
    if (s.dynasty) out.push(`Dynasty: everyone carries over, ${s.dynasty.rounds}-round rookie draft`);
    else if (s.keepers > 0) out.push(`Keepers: up to ${s.keepers} a team`);
    const tw = [["vampire", "Vampire"], ["robin", "Robin Hood"], ["conquest", "Conquest"], ["crown", "Kingslayer"], ["hangover", "The Hangover"], ["pyo", "Pick your opponent"]].filter(([k]) => s[k]).map(([, n]) => n);
    if (tw.length) out.push(`Twists: ${tw.join(", ")}`);
    return out;
  }
  // a practice mock you left partway, waiting where you left it
  function practiceMid() {
    // the same test practiceOpen uses to pick a saved one back up: before the draft a practice mock (pre), between
    // seasons the keeper practice draft; either counts once a real pick or sale is in
    try { const sv = JSON.parse(localStorage.getItem(PK) || "null"); return !!(sv && sv.D && !!sv.pre === !L && sv.me === practiceMe() && sv.D.phase !== "done" && ((sv.D.board || []).some((pk) => pk && !pk.keeper) || (sv.D.sales || []).length > 0)); } catch (e) { return false; }
  }
  function lobbyHtml(home) { return window.FK.lobby.html(lobbyOpts(home)); }
  function lobbyOpts(home) {
    return ({ D, home, mods: home === "hub" ? preMods() : null, resume: practiceMid(), now: now(), me: info.me, commish: info.commish, seats: info.seats || {}, invite: info.invite, rules: lobbyRules(), teamAv: (t) => U.teamAv(t, "sm"), canDraw: canDraw(), name: info.name || D.name, url: lobbyUrl() });
  }
  // a live draw: every page in the room redraws as the slots come up
  let drawT = null;
  function watchDraw() {
    clearInterval(drawT);
    if (!window.FK.lobby || !D || D.phase !== "setup" || !window.FK.lobby.drawing(D, now())) return;
    drawT = setInterval(() => { paint(); if (!D || !window.FK.lobby.drawing(D, now())) { clearInterval(drawT); drawT = null; paint(); } }, 250);
  }
  // a league's draft room: no auction dollars unless it's an auction (the room shows them then anyway), and no value
  // column in a category league, where it only confuses
  function roomCols(d = D) {
    const sc = d && sport.scorings && sport.scorings[d.scoring];
    return { money: false, value: !(sc && sc.type === "cats") };
  }
  /* ---------- a practice draft: next season's real board, keepers and all, against bots, saved only here ---------- */
  const PK = "fk-practice2:" + id;   // 2: every team keeps someone (boards saved before that left some teams bare)
  const practiceMe = () => (info.me != null ? info.me : 0);
  function practiceBuild() {
    // before the draft: this draft, its rules and your slot, against bots
    if (!L) {
      const D2 = clone(D);
      D2.teams.forEach((t, i) => { t.owner = i === practiceMe() ? "you" : null; t.auto = false; });
      delete D2.startAt; delete D2.reminded; delete D2.ready; delete D2.drawn;
      D2.botDelay = 1; D2.name = "Practice mock";
      return { D: D2, at: now(), me: practiceMe(), pre: true };
    }
    const ctx = lctx(), picks = {};
    // every team keeps someone, so the board is the real one: declared keepers where a manager has picked, and each
    // other team's best values (up to the limit) where nobody has yet
    for (const t of L.teams) { const dec = L.next && L.next.picks && L.next.picks[t.id]; picks[t.id] = dec && dec.length ? dec : Z.autoKeepers(L, ctx, t.id); }
    const D2 = Z.nextDraft(L, ctx, sport, picks, { now: now() });
    // every team but yours is a bot; the clock is short so it moves
    D2.teams.forEach((t, i) => { t.owner = i === practiceMe() ? "you" : null; t.auto = false; });
    D2.botDelay = 1; D2.name = "Practice draft";
    return { D: D2, at: now(), me: practiceMe() };
  }
  function practiceSave() { try { localStorage.setItem(PK, JSON.stringify(practice)); } catch (e) { /* full or private: it lasts until you leave */ } }
  function practiceOpen(fresh) {
    let saved = null;
    if (!fresh) try { saved = JSON.parse(localStorage.getItem(PK) || "null"); } catch (e) { saved = null; }
    practice = saved && saved.D && saved.D.phase !== "done" && saved.me === practiceMe() && !!saved.pre === !L ? saved : practiceBuild();
    practiceSave(); history.replaceState(null, "", location.pathname + location.search + "#practice"); mount();
  }
  // leaving a finished practice draft throws it away, so the next one starts fresh
  function practiceDrop() { if (practice && practice.D && practice.D.phase === "done") try { localStorage.removeItem(PK); } catch (e) { /* no storage */ } practice = null; }
  function mountPractice() {
    document.body.classList.add("fk-room");
    // a fresh #app: the league page's click handlers (its position filters, say) stay with the old one
    if (app) { const fresh = $("#app").cloneNode(false); $("#app").replaceWith(fresh); app = null; }
    $("#top").innerHTML = "";
    $("#app").innerHTML = `<div id="room"></div>`;
    const P = practice;
    room = U.room({
      el: $("#room"), sport, players, draft: () => P.D, save: practiceSave, me: () => P.me, now, commish: true, solo: true, ...roomCols(P.D),
      get drive() { return !document.hidden; },
      brand: { name: "Practice draft", mark: `<img src="mark.svg" alt="">` },
      exit: { href: "#league", label: "Back to the league" },
      tools: () => `<span class="ps">Only you see this. Nothing counts.</span>`,
      extra: () => `<button class="btn sm" data-live="practice-new">Start over</button>`,
    });
  }
  function practiceLine() {
    if (!seasonOver() || L.settings.dynasty || !L.settings.keepers || !L.next) return "";
    return `<p class="small" style="margin:0"><b>Practice draft:</b> next season's board with everyone's keepers in (teams that haven't picked keep their best values), the real draft order and traded picks. Bots draft for everyone else. Only you see it.${practiceMid() ? " Yours is saved where you left off." : ""} <button type="button" class="btn sm" data-live="practice">${practiceMid() ? "Resume the practice draft" : "Practice the draft"}</button></p>`;
  }
  // the managers' photos (fk_faces), for members; your own profile to edit (fk_profile_me, fk_profile_set)
  let faces = {};
  async function loadFaces() {
    if (!C.user()) return;
    const r = await C.rpc("fk_faces", { p_id: id }).catch(() => null);
    if (r && r.ok) { faces = r.faces || {}; if (app) app.refresh(); }
  }
  async function editProfile() {
    const me = await C.rpc("fk_profile_me", {}).catch((e) => ({ error: e.message }));
    if (!me || me.error) { U.toast((me && me.error) || "Couldn't load your profile.", true); return; }
    U.profileDialog(me, async (v) => {
      const r = await C.rpc("fk_profile_set", { p_name: v.name, p_photo: v.photo });
      if (r && r.ok) { await loadFaces(); pull(); }
      return r;
    });
  }
  const oneWeekGame = () => !!(L && L.settings.weeks === 1 && L.draft && L.draft.season && L.draft.season.oneWeek);
  let series = null, seriesAsked = false;
  async function loadSeries() {
    if (seriesAsked || !oneWeekGame() || !C.user()) return;
    seriesAsked = true;
    const r = await C.rpc("fk_series", { p_id: id }).catch(() => null);
    if (r && r.ok) { series = r; if (app) app.refresh(); }
  }
  // someone already ran it back: go straight there; otherwise pick next week's games
  async function rematchGo() {
    const r = series || (await C.rpc("fk_series", { p_id: id }).catch(() => null));
    const weeks = (r && r.weeks) || [], me = weeks.find((w) => w.id === id), next = me && weeks.find((w) => w.n === me.n + 1);
    location.href = next ? `/fantasy/league/?id=${encodeURIComponent(next.id)}` : `/fantasy/leagues/?rematch=${encodeURIComponent(id)}`;
  }
  function mountLeague() {
    document.body.classList.remove("fk-room");
    app = U.leagueApp({
      club: () => info.club, clubTeam,
      top: $("#top"), el: $("#app"), sport, players, league: () => L, save: () => push(), me: () => info.me, now, frac, hooks: hooks(),
      brand: { name: "Draft Lab", href: "/fantasy/leagues/", mark: `<img src="mark.svg" alt="">` },
      switcher: () => U.switcher({ name: L.name, crest: U.leagueCrest(U.leagueBrand(L.name, L.settings.brand), "sm") },
        mine.filter((m) => m.id !== id).map((m) => ({ href: m.slug ? `/fantasy/${encodeURIComponent(m.slug)}` : `/fantasy/league/?id=${encodeURIComponent(m.id)}`, name: m.name, sub: S[m.sport].name, crest: U.leagueCrest(U.leagueBrand(m.name, m.brand), "sm") })),
        clubLink() + `<a href="/fantasy/leagues/">My leagues<small>Start or join a league</small></a><a href="/fantasy/">Draft Lab<small>Mock drafts and rankings</small></a>`),
      right: () => `${info.invite && openSeats() ? `<button class="btn sm" data-live="invite">Invite</button>` : ""}<button class="btn sm ghost" data-live="league">League</button>`,
      get commishTools() { return info.commish ? commishTools : null; },
      notice: () => clubNote() + guestNote() + duesNote() + alertNote() + startNote() + keeperNote() + expansionNote(),
      get dues() { return info.dues !== undefined && (duesOn() || info.commish) ? duesBody : null; },
      // the commissioner's manager emails (fk_contacts), loaded the first time the Managers page asks
      contacts: () => (info.commish && C.user() ? contactsApi() : null),
      // the money on the line for the league's front page: [{ label, team, amount, kind, place }]
      prizes: () => (duesOn() && Array.isArray(dues().prizes) ? dues().prizes.filter((x) => x.kind === "playoff" || x.kind === "season").map((x) => ({ label: prizeLabel(x), team: prizeWinner(x), amount: prizeTotal(x), kind: x.kind, place: x.place })) : null),
      get invite() { return info.invite ? openSeats() : null; },
      chat,
      picks: pickApi,
      bets: betApi,
      history: () => past,
      faces: () => faces,
      editProfile: C.user() ? editProfile : null,
      // one-week games: run it back next week with the same group, and the series so far
      get rematch() { return L && oneWeekGame() && info.me != null ? rematchGo : null; },
      series: () => series,
      // promotion and relegation: this tier, the other one, and who's moving
      pyramid: () => pyramidCard(),
    });
    loadPosts();
    loadPast();
    loadFaces();
    // the hub has just drawn itself with the league as it is; only a catch-up (a week closing, waivers running) needs
    // its numbers worked out and the page drawn again (it used to be drawn twice on every load)
    if (catchUp(app.ctx)) { push(); app.refresh(); }
  }
  // past seasons for the History page, loaded once (a first-season league has none)
  let past = null, pastAsked = false;
  function loadPast() {
    if (pastAsked || !(L && L.draft && L.draft.year > 1)) return;
    pastAsked = true;
    C.rpc("fk_history", { p_id: id }).then((h) => { if (Array.isArray(h)) { past = h; if (app && !U.dialogOpen()) app.refresh(); } }).catch(() => { pastAsked = false; });
  }
  // Outside dynasty rankings (data/dynasty-<sport>.json, rebuilt daily by tools/dynasty_pull.py), when there are any.
  const dynastyRanks = (k) => fetch(`data/dynasty-${k}.json`, { cache: "no-cache" }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
  /* ---------- live box scores: every minute while the page is open and the league plays on real games ---------- */
  let liveT = null, lastLive = null;
  async function livePoll() {
    clearTimeout(liveT);
    if (weeks && !document.hidden && (!L || L.settings.real)) {
      // a one-day league scores its own games: their box scores and whether they're final
      const ids = Z.slateGames && Z.slateGames(L);
      // (a one-day college league skips the weekly feed: 400 games a week, and it only needs its own)
      const lv = ids && info.sport === "cbb" ? null : await C.live(info.sport);
      if (lv) lastLive = lv;
      // this week's kickoff times go with the league, so every page and the clock lock players when their games start
      const kicked = L && canAct() && G.setKicks(L, lv);
      if (kicked) push();
      const gm = ids ? await C.games(info.sport, ids) : null;
      const gch = !!(gm && Z.mergeGames(weeks, gm));
      if (gch && L && canAct() && catchUp()) push();
      if ((Z.mergeLive(weeks, lv) || kicked || gch) && app && !U.dialogOpen()) { app.refresh(); }
    }
    // baseball: who's in today's and tomorrow's lineups (batting order) and the probable starters, every few minutes
    if (info.sport === "mlb" && L && !document.hidden && Date.now() - lineupsAt > 3 * 60e3 && C.lineups) {
      lineupsAt = Date.now();
      const lu = await C.lineups();
      if (lu && lu.days) { lineups = lu; if (app && !U.dialogOpen()) app.refresh(); }
    }
    // every 20 seconds while one of this sport's games is on, a minute otherwise, five when the tab is hidden
    const on = !!(lastLive && lastLive.teams && Object.values(lastLive.teams).some((t) => t && t.live > 0));
    liveT = setTimeout(livePoll, document.hidden ? 5 * 60e3 : on ? 20e3 : 60e3);
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && weeks) livePoll(); });
  /* ---------- league chat: posts load every few seconds while the page is open ---------- */
  let posts = [], postT = null, seen = 0, reacts = [], reactAt = 0, votes = [];
  try { seen = Number(localStorage.getItem("fk-chat-seen:" + id)) || 0; } catch (e) { /* no storage */ }
  const lastId = () => (posts.length ? posts[posts.length - 1].id : 0);
  const chat = {
    posts: () => posts,
    reacts: () => reacts,
    // polls (tools/fantasykit_polls.sql): votes come back with the reactions check
    votes: () => votes,
    async vote(post, opt) {
      const r = await C.rpc("fk_vote", { p_id: id, p_post: post, p_opt: opt });
      if (r && r.ok) { votes = r.votes || []; reactAt = 0; }   // the next check brings the reactions back up to date too
      return r;
    },
    async poll(q, opts, hours) {
      const r = await C.rpc("fk_poll", { p_id: id, p_q: q, p_opts: opts, p_hours: hours });
      if (r && r.post && !posts.some((p) => p.id === r.post.id)) posts.push(r.post);
      if (r && r.ok) chat.seen();
      return r;
    },
    async react(post, emoji) {
      const r = await C.rpc("fk_react", { p_id: id, p_post: post, p_emoji: emoji });
      if (r && r.ok) { reacts = r.list || []; reactAt = r.at || reactAt; }
      return r;
    },
    unread: () => posts.filter((p) => p.id > seen && p.team !== info.me).length,
    seen: () => { const n = lastId(); if (n > seen) { seen = n; try { localStorage.setItem("fk-chat-seen:" + id, String(n)); } catch (e) { /* no storage */ } } },
    async send(body) {
      const r = await C.rpc("fk_post", { p_id: id, p_body: body });
      if (r && r.post && !posts.some((p) => p.id === r.post.id)) posts.push(r.post);
      if (r && r.ok) chat.seen();
      return r;
    },
  };
  // league pick'em (tools/fantasykit_picks.sql): this season's picks, loaded when the page asks and at most once a
  // minute after that; saving brings back the whole list
  let pickList, pickAt = 0, pickBusy = false;
  const pickApi = {
    list() {
      if (!pickBusy && Date.now() - pickAt > 60e3) {
        pickBusy = true; pickAt = Date.now();
        C.rpc("fk_picks", { p_id: id }).then((r) => { if (Array.isArray(r)) { pickList = r; if (app && !U.dialogOpen()) app.refresh(); } }).catch(() => {}).finally(() => { pickBusy = false; });
      }
      return pickList;
    },
    async save(week, picks) {
      const r = await C.rpc("fk_pick", { p_id: id, p_week: week, p_picks: picks });
      if (r && Array.isArray(r.list)) { pickList = r.list; pickAt = Date.now(); }
      return r;
    },
  };
  // side bets (tools/fantasykit_bets.sql): the season's open and live bets, loaded when the page asks and at most once
  // a minute; every change brings back the whole list
  let betList, betAt = 0, betBusy = false;
  const betCall = async (fn, args) => { const r = await C.rpc(fn, Object.assign({ p_id: id }, args)); if (r && Array.isArray(r.list)) { betList = r.list; betAt = Date.now(); } return r; };
  const betApi = {
    list() {
      if (!betBusy && Date.now() - betAt > 60e3) {
        betBusy = true; betAt = Date.now();
        C.rpc("fk_bets", { p_id: id }).then((r) => { if (Array.isArray(r)) { betList = r; if (app && !U.dialogOpen()) app.refresh(); } }).catch(() => {}).finally(() => { betBusy = false; });
      }
      return betList;
    },
    offer: (to, kind, week, terms, amt) => betCall("fk_bet_offer", { p_to: to, p_kind: kind, p_week: week, p_terms: terms, p_amt: amt }),
    answer: (bet, accept) => betCall("fk_bet_answer", { p_bet: bet, p_accept: accept }),
    cancel: (bet) => betCall("fk_bet_cancel", { p_bet: bet }),
    settle: (bet, winner) => betCall("fk_bet_settle", { p_bet: bet, p_winner: winner }),
  };
  async function loadPosts() {
    clearTimeout(postT);
    if (!document.hidden && (L || D)) {
      const [r, rx] = await Promise.all([C.rpc("fk_posts", { p_id: id, p_after: lastId() }).catch(() => null), C.rpc("fk_reacts", { p_id: id, p_since: reactAt }).catch(() => null)]);
      let changed = false;
      if (Array.isArray(r) && r.length) {
        const have = new Set(posts.map((p) => p.id));
        posts = posts.concat(r.filter((p) => !have.has(p.id))).slice(-300);
        changed = true;
      }
      if (rx && Array.isArray(rx.list)) { reacts = rx.list; reactAt = rx.at || 0; changed = true; }
      if (rx && Array.isArray(rx.votes)) votes = rx.votes;
      // a picker left open, or someone typing, isn't thrown away by a redraw
      const busy = document.activeElement && document.activeElement.closest && document.activeElement.closest(".rx");
      if (changed && !U.dialogOpen() && !busy) { if (room) room.render(); else if (app) app.refresh(); }
    }
    clearTimeout(postT);   // a nudge can start a second load while one is out: still one timer
    postT = setTimeout(loadPosts, document.hidden ? 60000 : rt && rt.live() ? 45000 : 10000);
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && (L || D)) loadPosts(); });
  // before week 1: when it starts
  function startNote() {
    if (!L || now() >= L.start) return "";
    // once, where it matters: the overview and your roster (not on every page)
    if (!/^#?(league(\/overview)?|team(\/roster)?)?$/.test(location.hash)) return "";
    const d = new Date(L.start).toLocaleString("en-US", { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
    return `<div class="wrap" style="padding-top:12px"><div class="banner"><b>${esc(FK.experience.weekLabel(sport, 1, L.start, L.settings.slate))} starts ${esc(d)}.</b> <span class="muted">Until then, set your lineup, work the waiver wire and make trades.</span></div></div>`;
  }
  /* ---------- alerts: a one-line nudge on the overview for a manager whose device doesn't get them yet ----------
     "off": one tap turns them on. "install": an iPhone needs the site on the home screen first. "Not now" hides it
     for 30 days on this device. */
  let pushSt = null;
  const NUDGE = "fk-alert-nudge";
  const nudgeHidden = () => { try { return Date.now() - (+localStorage.getItem(NUDGE) || 0) < 30 * 864e5; } catch (e) { return true; } };
  function alertNote() {
    if (info.me == null || !C.user() || !C.push || !L || nudgeHidden() || !app || !/^#?(league(\/overview)?)?$/.test(location.hash)) return "";
    if (pushSt == null) { pushSt = "?"; C.push.state().then((s) => { pushSt = s; if ((s === "off" || s === "install") && app && !U.dialogOpen()) app.render(); }).catch(() => {}); return ""; }
    if (pushSt !== "off" && pushSt !== "install") return "";
    const what = "when a starter is ruled out, a trade offer comes in, your waiver claims run and each week ends";
    const body = pushSt === "off" ? `<b>Get alerts on this device</b> <span class="muted">${esc(what)}.</span> <button class="btn sm go" data-live="alerts-on">Turn on alerts</button>`
      : `<b>Get alerts on this iPhone</b> <span class="muted">${esc(what)}. Tap Share, then Add to Home Screen, then open the David Solar app from your home screen and turn alerts on.</span>`;
    return `<div class="wrap" style="padding-top:12px"><div class="banner">${body} <button class="btn sm ghost" data-live="alerts-later">Not now</button></div></div>`;
  }
  // a league that's one sport of an all-sport league: a way back to the group's hub, on every page and in the menu
  const clubHref = (tab) => (info.club.slug ? `/fantasy/${info.club.slug}${tab && tab !== "home" ? "/" + tab : ""}` : `/fantasy/leagues/?club=${encodeURIComponent(info.club.id)}${tab ? "#" + tab : ""}`);
  // this league's own address: davidsolar.dev/fantasy/yoenis (404.html looks it up), or the long one before it has one
  const homePath = () => (info.slug ? `/fantasy/${info.slug}` : `/fantasy/league/?id=${encodeURIComponent(id)}`);
  const clubLink = () => (info.club ? `<a href="${clubHref()}">${esc(info.club.name)}<small>All-sport league: the overall table</small></a>` : "");
  function clubNote() {
    if (!info.club) return "";
    return `<div class="wrap" style="padding-top:12px"><a class="cl-back" href="${clubHref()}"><span class="cl-back-k">All-sport league</span><b>${esc(info.club.name)}</b><span class="ps">Overall table, your other sports and cross-sport trades</span><span class="cl-back-go" aria-hidden="true">&rarr;</span></a></div>`;
  }
  // Edit team in a league that's part of an all-sport league can save the look in every sport (fk_club_team)
  async function clubTeam(look) {
    const r = await C.rpc("fk_club_team", { p_club: info.club.id, p_team: null, p_look: look }).catch((e) => ({ error: e.message }));
    if (!r || r.error) { U.toast((r && r.error) || "Couldn't save it in the other sports.", true); return false; }
    await pull(); U.toast(`Saved in all ${r.leagues} sports.`); return true;
  }
  function guestNote() {
    if (info.me != null || info.commish) return "";
    const msg = C.user() ? "You don't have a team in this league. Ask the commissioner for the invite link." : "You're looking as a guest.";
    return `<div class="wrap" style="padding-top:12px"><div class="banner"><b>${esc(msg)}</b> ${C.user() ? "" : `<a href="/fantasy/leagues/" data-ds-in>Sign in</a> <span class="muted">to make moves.</span>`}</div></div>`;
  }
  /* ---------- dues: the buy-in, where to pay, the payout plan and who's paid. Money moves outside Draft Lab;
     this is the commissioner's ledger. A manager taps "I sent it", the commissioner confirms. ---------- */
  const PAYOUTS = { wta: ["Winner takes all", [100]], p7030: ["70 / 30", [70, 30]], p603010: ["60 / 30 / 10", [60, 30, 10]], p502030: ["50 / 30 / 20", [50, 30, 20]] };
  const PLACES = ["Champion", "Runner-up", "Third place"];
  const dues = () => info.dues || {};
  const duesOn = () => Number(dues().amount) > 0;
  const docTeams = () => (L || D ? (L || D).teams : []);
  const regWeeks = () => (L ? L.settings.weeks : (D && D.season && D.season.weeks) || 14);
  const handle = (s) => String(s || "").trim().replace(/^@|^\$|^(https?:\/\/)?(www\.)?(paypal\.me|venmo\.com|cash\.app)\/(u\/)?\$?/i, "").replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 40);
  function duesMath() {
    const d = dues(), n = docTeams().length, pot = (Number(d.amount) || 0) * n;
    const high = Math.min(Number(d.high) || 0, Math.floor(pot / Math.max(1, regWeeks()))), highTotal = high * regWeeks();
    const left = pot - highTotal, split = (PAYOUTS[d.payout] || PAYOUTS.p603010)[1];
    // whole $5s, with what's left over going to the champion
    const places = split.map((p) => Math.floor(left * p / 100 / 5) * 5);
    places[0] += left - places.reduce((a, b) => a + b, 0);
    return { pot, high, highTotal, places };
  }
  /* A league's own payouts (dues.prizes): any list of { kind: "playoff" | "season" | "weekly" | "other", place, amount,
     label }. "playoff" pays a place in the final finish (1 the champion), "season" a place in the regular-season
     standings, "weekly" the top score each regular-season week (amount is per week), "other" anything the league names
     (most trades, last place's punishment fund). Without prizes, the preset split (dues.payout) stands. */
  const PRIZE_KINDS = [["playoff", "Playoff finish"], ["season", "Regular-season record"], ["weekly", "Top score each week"], ["other", "Something else"]];
  const placeWord = (n) => (n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`);
  const prizeLabel = (x) => x.kind === "playoff" ? ({ 1: "Champion", 2: "Runner-up", 3: "Third place" }[x.place] || `${placeWord(x.place)} place`) : x.kind === "season" ? `${placeWord(x.place)} best regular-season record` : x.kind === "weekly" ? "Top score each week" : x.label || "Prize";
  const prizeTotal = (x) => (x.kind === "weekly" ? (Number(x.amount) || 0) * regWeeks() : Number(x.amount) || 0);
  // who won a prize, once it's decided (a finished season, or regular-season places once the regular season is over)
  function prizeWinner(x) {
    if (!L) return null;
    try {
      if (x.kind === "playoff" && L.week > G.totalWeeks(L)) { const sm = G.summary(L), r = sm.standings.find((y) => y.place === x.place); return r ? r.team : null; }
      if (x.kind === "season" && L.week > L.settings.weeks) { const st = L.imported && L.imported.regular ? L.imported.regular : G.standings(L); const r = st[x.place - 1]; return r ? r.team : null; }
    } catch (e) { /* not decided */ }
    return null;
  }
  const paidN = () => docTeams().filter((t, i) => (dues().paid || {})[i]).length;
  const duesLine = () => (duesOn() ? `Dues: ${paidN()} of ${docTeams().length} paid` : "Set up dues");
  const statusOfDues = (i) => ((dues().paid || {})[i] ? "paid" : (dues().claimed || {})[i] ? "sent" : "owed");
  function payButtons() {
    const d = dues(), p = d.pay || {}, amt = Number(d.amount) || 0, note = encodeURIComponent(`${info.name} dues`);
    const out = [];
    if (p.venmo) out.push(`<a class="btn go" target="_blank" rel="noopener" href="https://venmo.com/${encodeURIComponent(p.venmo)}?txn=pay&amount=${amt}&note=${note}">Pay $${amt} with Venmo</a>`);
    if (p.paypal) out.push(`<a class="btn${out.length ? "" : " go"}" target="_blank" rel="noopener" href="https://paypal.me/${encodeURIComponent(p.paypal)}/${amt}">PayPal</a>`);
    if (p.cashapp) out.push(`<a class="btn${out.length ? "" : " go"}" target="_blank" rel="noopener" href="https://cash.app/$${encodeURIComponent(p.cashapp)}/${amt}">Cash App</a>`);
    return out.join("");
  }
  // the dues page: shows the same in the League > Dues tab and in a dialog from the draft room
  function duesBody() {
    const d = dues(), teams = docTeams(), m = duesMath(), mine = info.me;
    if (!duesOn()) return info.commish
      ? `<div class="card"><div class="bd stack"><p style="margin:0"><b>No dues yet.</b></p><p class="ps" style="margin:0">Set the buy-in, where to send it and how the pot pays out. Managers see what they owe and tap "I sent it", and you mark who's paid. Money moves through Venmo, PayPal, Cash App or Zelle, not Draft Lab.</p><div><button type="button" class="btn go" data-dues="edit">Set up dues</button></div></div></div>`
      : `<div class="card"><div class="bd"><p class="ps" style="margin:0">This league doesn't have dues set up.</p></div></div>`;
    const p = d.pay || {}, st = mine != null ? statusOfDues(mine) : null, due = d.due ? d.due[0].toLowerCase() + d.due.slice(1) : "";
    const you = mine == null || info.commish ? "" : st === "paid" ? `<div class="dues-you paid"><b>You're paid up.</b><span class="ps">The commissioner marked your $${d.amount} as received.</span></div>`
      : st === "sent" ? `<div class="dues-you sent"><b>You said you sent it.</b><span class="ps">Waiting for the commissioner to confirm.</span><button type="button" class="btn sm ghost" data-dues="unclaim">I haven't sent it</button></div>`
      : `<div class="dues-you owed"><b>You owe $${d.amount}.</b>${due ? `<span class="ps">Due ${esc(due)}.</span>` : ""}<div class="row" style="gap:8px;flex-wrap:wrap">${payButtons()}${p.zelle ? `<button type="button" class="btn" data-dues="zelle">Zelle: ${esc(p.zelle)}</button>` : ""}</div><button type="button" class="btn sm" data-dues="claim">I sent it</button></div>`;
    const rows = teams.map((t, i) => { const s = statusOfDues(i); return `<li>${U.teamAv(t, "sm")}<span class="grow"><b>${esc(t.name)}</b><small>${esc(info.seats[i] || "Open seat")}</small></span>${s === "paid" ? `<span class="tag win">Paid</span>` : s === "sent" ? `<span class="tag gold">Sent</span>` : `<span class="tag">Not yet</span>`}${info.commish ? `<button type="button" class="btn sm ghost" data-dues="mark" data-team="${i}">${s === "paid" ? "Undo" : "Mark paid"}</button>` : ""}</li>`; }).join("");
    const payTo = [p.venmo && `Venmo @${esc(p.venmo)}`, p.paypal && `PayPal paypal.me/${esc(p.paypal)}`, p.cashapp && `Cash App $${esc(p.cashapp)}`, p.zelle && `Zelle ${esc(p.zelle)}`].filter(Boolean);
    return `<div class="dues">
      <div class="card"><div class="mod-h"><h2>$${d.amount} buy-in</h2><span class="ps">$${m.pot} pot, ${paidN()} of ${teams.length} paid</span>${info.commish ? `<button type="button" class="btn sm" data-dues="edit" style="margin-left:auto">Edit dues</button>` : ""}</div>
        <div class="bd stack">${you}
          <dl class="kv">${Array.isArray(d.prizes) && d.prizes.length ? d.prizes.map((x) => { const w = prizeWinner(x); return `<dt>${esc(prizeLabel(x))}</dt><dd class="num">$${Number(x.amount) || 0}${x.kind === "weekly" ? ` a week, $${prizeTotal(x)} in all` : ""}${w != null && teams[w] ? ` <span class="tag win">${esc(teams[w].name)}</span>` : ""}</dd>`; }).join("") + (() => { const tot = d.prizes.reduce((a, x) => a + prizeTotal(x), 0); return tot !== m.pot && info.commish ? `<dt>Check</dt><dd class="loss">Prizes add up to $${tot}, the pot is $${m.pot}</dd>` : ""; })()
            : `${m.places.map((x, i) => `<dt>${PLACES[i]}</dt><dd class="num">$${x}</dd>`).join("")}${m.high ? `<dt>High score each week</dt><dd class="num">$${m.high} a week, $${m.highTotal} in all</dd>` : ""}`}${payTo.length ? `<dt>Send it to</dt><dd>${payTo.join("<br>")}</dd>` : ""}${d.due ? `<dt>Due</dt><dd>${esc(d.due)}</dd>` : ""}${d.note ? `<dt>Notes</dt><dd>${esc(d.note)}</dd>` : ""}</dl>
        </div></div>
      <div class="card"><div class="mod-h"><h2>Who's paid</h2></div><ul class="seatl dues-l">${rows}</ul></div></div>`;
  }
  function duesDialog() { U.dialog(`<h3>Dues</h3><div id="fk-dues">${duesBody()}</div>`, null, { wide: true }); }
  function duesRefresh() { const el = $("#fk-dues"); if (el) el.innerHTML = duesBody(); if (app && !U.dialogOpen()) app.render(); }
  async function duesSave(patch, msg) {
    const r = await C.rpc("fk_dues_set", { p_id: id, p_dues: patch }).catch((e) => ({ error: e.message }));
    if (!r || r.error) { U.toast((r && r.error) || "Couldn't save the dues.", true); return false; }
    info.dues = r.dues; duesRefresh(); if (msg) U.toast(msg); return true;
  }
  function prizeRow(x) {
    const o = (v, label, cur) => `<option value="${v}"${String(cur) === String(v) ? " selected" : ""}>${label}</option>`;
    return `<div class="du-row"><select data-p="kind" aria-label="Prize for">${PRIZE_KINDS.map(([k, lab]) => o(k, lab, x.kind)).join("")}</select>
      <select data-p="place" aria-label="Place"${x.kind === "weekly" || x.kind === "other" ? " hidden" : ""}>${Array.from({ length: Math.max(3, docTeams().length) }, (_, i) => o(i + 1, placeWord(i + 1), x.place || 1)).join("")}</select>
      <input data-p="label" type="text" maxlength="40" placeholder="What it's for" value="${esc(x.label || "")}"${x.kind === "other" ? "" : " hidden"}>
      <span class="row" style="gap:4px">$<input data-p="amount" type="number" min="0" max="100000" step="5" value="${Number(x.amount) || 0}" style="width:6.5em" aria-label="Amount"></span>
      <button type="button" class="btn sm ghost" data-du-del aria-label="Remove this prize">Remove</button></div>`;
  }
  function duesEdit() {
    const d = dues(), p = d.pay || {};
    const o = (v, label, cur) => `<option value="${v}"${String(cur) === String(v) ? " selected" : ""}>${label}</option>`;
    U.dialog(`<h3>Dues</h3><form id="dues-f" class="stack">
      <div class="g2"><div class="field"><label for="du-amt">Buy-in per team</label><div class="row" style="gap:6px"><span>$</span><input id="du-amt" type="number" min="0" max="10000" step="5" value="${Number(d.amount) || 50}" style="flex:1"></div></div>
        <div class="field"><label for="du-due">Due</label><select id="du-due">${["Before the draft", "By week 1", "By week 2", "By week 4"].map((x) => o(x, x, d.due || "Before the draft")).join("")}</select></div></div>
      <div class="g2"><div class="field"><label for="du-pay">The pot pays</label><select id="du-pay">${Object.entries(PAYOUTS).map(([k, [lab]]) => o(k, lab, d.payout || "p603010")).join("")}${o("custom", "My own prizes", Array.isArray(d.prizes) && d.prizes.length ? "custom" : d.payout || "p603010")}</select></div>
        <div class="field du-high-f"><label for="du-high">High score each week</label><select id="du-high">${[0, 5, 10, 20, 25].map((x) => o(x, x ? `$${x} a week, from the pot` : "No weekly prize", d.high || 0)).join("")}</select></div></div>
      <div class="du-prizes stack" style="gap:8px"${Array.isArray(d.prizes) && d.prizes.length ? "" : " hidden"}>
        <div class="du-rows stack" style="gap:6px">${(Array.isArray(d.prizes) && d.prizes.length ? d.prizes : [{ kind: "playoff", place: 1, amount: 0 }]).map(prizeRow).join("")}</div>
        <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><button type="button" class="btn sm" data-du-add>Add a prize</button><span class="ps du-sum"></span></div></div>
      <p class="ps" style="margin:0">Where managers send it. Fill in any you use: each one becomes a pay button with the amount filled in.</p>
      <div class="g2"><div class="field"><label for="du-venmo">Venmo username</label><input id="du-venmo" type="text" maxlength="40" placeholder="@yourname" value="${esc(p.venmo || "")}"></div>
        <div class="field"><label for="du-paypal">PayPal.me name</label><input id="du-paypal" type="text" maxlength="40" placeholder="yourname" value="${esc(p.paypal || "")}"></div></div>
      <div class="g2"><div class="field"><label for="du-cash">Cash App $cashtag</label><input id="du-cash" type="text" maxlength="40" placeholder="$yourname" value="${esc(p.cashapp || "")}"></div>
        <div class="field"><label for="du-zelle">Zelle email or phone</label><input id="du-zelle" type="text" maxlength="60" value="${esc(p.zelle || "")}"></div></div>
      <div class="field"><label for="du-note">Notes</label><input id="du-note" type="text" maxlength="140" placeholder="Optional, like who holds the money" value="${esc(d.note || "")}"></div>
      <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn go" type="submit">Save dues</button>${duesOn() ? `<button type="button" class="btn ghost" data-dues="reset">Clear who's paid</button><button type="button" class="btn ghost warn" data-dues="off">Turn off dues</button>` : ""}</div></form>`, null, { wide: true });
    const f = $("#dues-f");
    const sync = () => {
      const custom = $("#du-pay").value === "custom";
      f.querySelector(".du-prizes").hidden = !custom; f.querySelector(".du-high-f").hidden = custom;
      for (const r of f.querySelectorAll(".du-row")) { const k = r.querySelector("[data-p=kind]").value; r.querySelector("[data-p=place]").hidden = k === "weekly" || k === "other"; r.querySelector("[data-p=label]").hidden = k !== "other"; }
      const pot = (Math.round(Number($("#du-amt").value) || 0)) * docTeams().length;
      const tot = [...f.querySelectorAll(".du-row")].reduce((a, r) => { const amt = Number(r.querySelector("[data-p=amount]").value) || 0; return a + (r.querySelector("[data-p=kind]").value === "weekly" ? amt * regWeeks() : amt); }, 0);
      f.querySelector(".du-sum").innerHTML = tot === pot ? `Adds up to the $${pot} pot.` : `<b class="loss">$${tot} of the $${pot} pot</b>`;
    };
    f.addEventListener("input", sync); f.addEventListener("change", sync);
    f.addEventListener("click", (e) => {
      if (e.target.closest("[data-du-add]")) { f.querySelector(".du-rows").insertAdjacentHTML("beforeend", prizeRow({ kind: "playoff", place: f.querySelectorAll(".du-row").length + 1, amount: 0 })); sync(); }
      const del = e.target.closest("[data-du-del]"); if (del) { del.closest(".du-row").remove(); sync(); }
    });
    sync();
    $("#dues-f").onsubmit = async (e) => {
      e.preventDefault();
      const amount = Math.max(0, Math.min(10000, Math.round(Number($("#du-amt").value) || 0)));
      const zelle = $("#du-zelle").value.replace(/[<>]/g, "").trim().slice(0, 60);
      const custom = $("#du-pay").value === "custom";
      const prizes = custom ? [...document.querySelectorAll("#dues-f .du-row")].map((r) => {
        const v = (k) => r.querySelector(`[data-p=${k}]`).value, kind = v("kind");
        return Object.assign({ kind, amount: Math.max(0, Math.min(100000, Math.round(Number(v("amount")) || 0))) }, kind === "playoff" || kind === "season" ? { place: Number(v("place")) } : {}, kind === "other" ? { label: v("label").replace(/[<>]/g, "").trim().slice(0, 40) } : {});
      }).filter((x) => x.amount > 0) : [];
      const ok = await duesSave({ amount, due: $("#du-due").value, payout: custom ? "custom" : $("#du-pay").value, prizes, high: custom ? 0 : Number($("#du-high").value), note: $("#du-note").value.replace(/[<>]/g, "").trim().slice(0, 140),
        pay: { venmo: handle($("#du-venmo").value), paypal: handle($("#du-paypal").value), cashapp: handle($("#du-cash").value), zelle } }, amount ? "Dues saved. Managers see what they owe." : "Saved.");
      if (ok) duesDialog();
    };
  }
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-dues]");
    if (!b) return;
    const k = b.dataset.dues;
    if (k === "edit" && info.commish) duesEdit();
    else if (k === "mark" && info.commish) {
      const t = b.dataset.team, paid = Object.assign({}, dues().paid || {}), claimed = Object.assign({}, dues().claimed || {});
      if (paid[t]) delete paid[t]; else { paid[t] = Date.now(); delete claimed[t]; }
      duesSave({ paid, claimed });
    } else if (k === "claim" || k === "unclaim") {
      const r = await C.rpc("fk_dues_claim", { p_id: id, p_on: k === "claim" }).catch((err) => ({ error: err.message }));
      if (!r || r.error) U.toast((r && r.error) || "Couldn't save that.", true);
      else { info.dues = r.dues; duesRefresh(); U.toast(k === "claim" ? "Thanks. The commissioner will confirm it." : "Got it."); }
    } else if (k === "zelle") { try { await navigator.clipboard.writeText(dues().pay.zelle); U.toast("Copied. Paste it in Zelle."); } catch (err) { U.toast(dues().pay.zelle); } }
    else if (k === "reset" && info.commish) U.confirm("Clear who's paid?", "Everyone goes back to owing, like the start of a new season.", "Clear it", async () => { if (await duesSave({ paid: {}, claimed: {} }, "Cleared.")) duesDialog(); });
    else if (k === "off" && info.commish) U.confirm("Turn off dues?", "The buy-in and who's paid are cleared for everyone.", "Turn off dues", () => duesSave({ amount: 0, paid: {}, claimed: {} }, "Dues are off."));
  });
  // a reminder for a manager who owes, on the league's overview
  function duesNote() {
    if (!duesOn() || info.me == null || statusOfDues(info.me) !== "owed" || !app || !/^#?(league(\/overview)?)?$/.test(location.hash)) return "";
    return `<div class="wrap" style="padding-top:12px"><div class="banner"><b>You owe $${dues().amount} in dues.</b> <span class="muted">${dues().due ? `Due ${esc(dues().due[0].toLowerCase() + dues().due.slice(1))}.` : ""}</span> <button class="btn sm go" data-live="dues">Pay</button></div></div>`;
  }
  const frac = (w) => Math.max(0, Math.min(1, (now() - G.weekStart(L, w)) / Math.max(36e5, G.weekStart(L, w + 1) - G.weekStart(L, w))));

  // The commissioner's page runs bots and the clock. Anyone else's page steps in when that's five seconds late,
  // so the draft keeps moving when the commissioner's page is closed.
  const phoneSize = () => { try { return matchMedia("(max-width: 700px)").matches; } catch (e) { return false; } };
  function driveOk() {
    // the heist: the commissioner's page settles it, or anyone's once its clock is five seconds past
    if (D && D.phase === "heist" && canAct()) return info.commish || now() > D.heist.ends + 5000 || F.heistFoe(D, info.me) != null && F.heistDue(D, now());
    // a draft set for a time: any manager's page starts it once the time comes
    if (D && D.phase === "setup" && D.startAt && canAct()) return now() >= D.startAt;
    if (!D || D.phase !== "live" || !canAct()) return false;
    if (D.paused) return !!D.hold;                     // a draft held for a trade offer: any page can let it go on
    // the commissioner's page runs the draft, but the commissioner is often signed in on a laptop and a phone at once:
    // the one taking phone picks (or any bigger screen) runs it, and a phone without them steps in only after a beat,
    // like any manager's page, so the two don't race to save every bot pick
    if (info.commish && (remotesOn() || !phoneSize())) return true;
    if (D.type === "auction") return Date.now() - lastChange > (info.commish ? 4000 : 8000);
    const c = F.onClock(D, now());
    if (!c) return false;
    // a bot's pick: any page makes it a moment after it's due (with live nudges, everyone sees it at once, and the save
    // order settles a tie); a manager's expired clock still waits five seconds for the commissioner's page
    const bot = F.isBot(D.teams[c.team]), at = bot ? D.clockStart + D.botDelay : c.deadline;
    return now() > at + (bot && rt && rt.live() ? 1200 : 5000);
  }

  /* ---------- phone pick remotes: each team's own QR code (remote.js, fk_remote_*) ----------
     The commissioner hands every team a code; a manager scans it and picks from their phone without signing in. The
     picks wait on the server until this page (the commissioner's, which runs the draft) takes them: it checks each
     is that team's turn and a legal pick, makes it and saves, or tells the phone why not. */
  const REMOTE_KEY = `fk-remotes:${id}`;
  const remotesOn = () => { try { return localStorage.getItem(REMOTE_KEY) === "1"; } catch (e) { return false; } };
  const remoteUrl = (t, k) => `${location.origin}/fantasy/remote/?id=${encodeURIComponent(id)}&t=${t}&k=${encodeURIComponent(k)}`;
  let qrP = null;
  const qrLib = () => qrP || (qrP = new Promise((res) => { if (window.qrcode) return res(window.qrcode); const sc = document.createElement("script"); sc.src = "/fantasy-kit/vendor/qrcode.min.js"; sc.onload = () => res(window.qrcode); sc.onerror = () => res(null); document.head.appendChild(sc); }));
  const qrSvg = (url) => { try { const qq = window.qrcode(0, "M"); qq.addData(url); qq.make(); return qq.createSvgTag({ cellSize: 4, margin: 1, scalable: true }); } catch (e) { return ""; } };
  async function remoteCodes(renew) {
    const [r] = await Promise.all([C.rpc("fk_remote_codes", { p_id: id, p_renew: renew || null }).catch((e) => ({ error: e.message })), qrLib()]);
    if (!r || r.error) { U.toast((r && r.error) || "Couldn't make the codes.", true); return; }
    try { localStorage.setItem(REMOTE_KEY, "1"); } catch (e) { /* private mode */ }
    const codes = r.codes || {}, teams = D.teams;
    // handing out the codes means people are picking from phones: a team nobody has claimed stops being a bot (it
    // would otherwise pick two seconds into its turn, before the phone's pick arrives). Bot picks can be put back per team.
    let flip = false;
    teams.forEach((t) => { if (!t.owner && t.phone == null) { t.phone = true; flip = true; } });
    if (flip && D.phase !== "done") { room && room.refresh(); push(); }
    const who = (i) => (info.seats[i] != null ? info.seats[i] : teams[i].owner || "");
    const botBtn = (t, i) => (t.owner ? "" : `<button type="button" class="btn xs ${t.phone ? "go" : "ghost"}" data-rmbot="${i}" aria-pressed="${!!t.phone}" title="${t.phone ? "Someone picks for this team from a phone: it gets the full clock" : "Nobody picks for this team: its bot picks right away"}">${t.phone ? "Picks on a phone" : "Bot picks"}</button>`);
    const card = (t, i) => { const url = remoteUrl(i, codes[i]); return `<div class="rmc">${U.teamAv(t, "sm")}<b>${esc(t.name)}</b>${who(i) ? `<small>${esc(who(i))}</small>` : ""}${botBtn(t, i)}<div class="q">${qrSvg(url)}</div><div class="row"><button type="button" class="btn sm" data-rmcopy="${esc(url)}">Copy link</button>${navigator.share ? `<button type="button" class="btn sm ghost" data-rmshare="${i}">Share</button>` : ""}<button type="button" class="btn sm ghost" data-rmnew="${i}">New code</button></div></div>`; };
    const dlg = U.dialog(`<h3>Phone picks</h3><p class="ps" style="margin:0 0 10px">Each team gets its own code. A manager scans theirs with a phone camera and drafts from the phone, no sign-in needed. A team nobody has claimed waits for its phone pick; switch it to Bot picks if no one's picking for it. Keep this draft room open: it's the page that puts the picks in. Hand each code only to its team: anyone with it can pick for that team. A new code retires the old one.</p>
      <div class="rmc-grid">${teams.map(card).join("")}</div><div class="acts"><button type="button" class="btn" data-rmprint>Print the codes</button><button type="button" class="btn go" data-close>Done</button></div>`, null, { wide: true });
    dlg.onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.rmcopy) (navigator.clipboard ? navigator.clipboard.writeText(b.dataset.rmcopy) : Promise.reject()).then(() => U.toast("Link copied. Text it to that team's manager."), () => U.toast(b.dataset.rmcopy));
      else if (b.dataset.rmshare != null) { const i = +b.dataset.rmshare; navigator.share({ title: `${teams[i].name}: your pick code`, text: `Your pick code for ${info.name || D.name}: open it on your phone to draft for ${teams[i].name}.`, url: remoteUrl(i, codes[i]) }).catch(() => {}); }
      else if (b.dataset.rmnew != null) U.confirm(`New code for ${teams[+b.dataset.rmnew].name}?`, "The old code stops working right away. Hand the new one to that team.", "Make a new code", () => remoteCodes([+b.dataset.rmnew]));
      else if (b.hasAttribute("data-rmprint")) remotePrint(codes);
      else if (b.dataset.rmbot != null) {
        const i = +b.dataset.rmbot, t = teams[i]; t.phone = !t.phone;
        b.outerHTML = botBtn(t, i); if (room) room.refresh(); push();
      }
    };
    remoteLoop();
  }
  // a page of cut-out cards, one per team, to set on the table
  function remotePrint(codes) {
    const w = window.open("", "_blank"); if (!w) { U.toast("Allow pop-ups to print the codes.", true); return; }
    const cards = D.teams.map((t, i) => `<div class="c"><div class="q">${qrSvg(remoteUrl(i, codes[i]))}</div><b>${esc(t.name)}</b><span>${esc(info.seats[i] != null ? info.seats[i] : t.owner || "")}</span><small>Scan to make your picks</small></div>`).join("");
    w.document.write(`<!doctype html><title>Pick codes</title><style>body{font-family:system-ui,sans-serif;margin:20px}h1{font-size:18px;margin:0 0 4px}p{margin:0 0 14px;color:#555;font-size:13px}.g{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}.c{border:2px dashed #bbb;border-radius:12px;padding:14px;text-align:center;break-inside:avoid;display:grid;gap:4px;justify-items:center}.q{width:170px;height:170px}.q svg{width:100%;height:100%}b{font-size:17px}span{color:#444}small{color:#777}</style><h1>${esc(info.name || D.name || "Draft")}: pick codes</h1><p>Cut these out and set each one in front of its team. Each code drafts for that team only.</p><div class="g">${cards}</div><script>setTimeout(function(){print()},300)<\/script>`);
    w.document.close();
  }
  // taking the phones' picks: on a nudge, and every few seconds while the draft is live
  let remoteBusy = false, remoteT = null;
  async function takeRemotes() {
    if (remoteBusy || !info.commish || !room || !D || D.phase !== "live" || L || !canAct()) return;
    remoteBusy = true;
    try {
      const qs = await C.rpc("fk_remote_queue", { p_id: id }).catch(() => []);
      for (const r of Array.isArray(qs) ? qs : []) {
        const ctx = room.ctx, c = F.onClock(D, now()), p = ctx && ctx.byId[r.pid];
        let why = null;
        if (!c || c.team !== r.team) why = "It isn't your pick right now.";
        else if (r.k != null && r.k !== c.index) why = "That pick already went by.";
        else if (!p || !ctx.available.some((x) => x.id === r.pid)) why = "He's already been drafted.";
        else { const ok = F.canAdd(D, ctx, r.team, p); if (!ok.ok) why = ok.why || "He doesn't fit your roster."; }
        if (!why) {
          const res = F.pick(D, ctx, r.team, r.pid, now());
          if (res && res.ok === false) why = res.why || "That pick didn't go through.";
          else { room.refresh(); push(); }
        }
        await C.rpc("fk_remote_done", { p_id: id, p_rid: r.id, p_ok: !why, p_why: why }).catch(() => null);
      }
    } finally { remoteBusy = false; }
  }
  function remoteLoop() {
    clearInterval(remoteT);
    if (!remotesOn() || !info.commish) return;
    remoteT = setInterval(() => { if (D && D.phase === "live" && !L) takeRemotes(); else if (L || (D && D.phase === "done")) clearInterval(remoteT); }, 3000);
  }
  /* ---------- the season (season.js) ---------- */
  // a season in progress is scored on real box scores; out of season it's simulated
  function beginSeason() { L = Z.begin(D, sport, { name: info.name, season: data.season, now: now(), real: weeks || false }); }
  // (at mount the hub's own numbers, just worked out from this same league, stand in for a fresh set)
  const catchUp = (ctx0) => (L ? Z.catchUp(L, ctx0 || G.context(L, players, sport, hooks()), now()) : false);
  const events = (b, c) => Z.events(b, c, { name: info.name, url: location.origin + homePath(), seats: info.seats, me: info.me, byId, now: now() });

  /* ---------- saving ---------- */
  ["pointerdown", "keydown"].forEach((ev) => document.addEventListener(ev, () => (userAt = Date.now()), true));
  function push() {
    if (!canAct()) return;
    dirty = true; lastChange = Date.now();
    if (!inflight) flush();
  }
  async function flush() {
    if (!dirty) return;
    dirty = false; inflight = true;
    if (D && D.phase === "done" && !L) { await loadWeeks(); if (!L) beginSeason(); }
    const mineMove = Date.now() - userAt < 2500;
    const cur = { draft: D, league: L }, sent = clone(cur);
    let r;
    try {
      r = await C.rpc("fk_save", { p_id: id, p_version: version, p_draft: base && base.league ? null : D, p_league: L, p_events: events(base, cur) });
    } catch (e) {
      inflight = false; dirty = true;
      U.toast(`Couldn't save: ${e.message}. Trying again.`, true);
      setTimeout(flush, 5000);
      return;
    }
    inflight = false;
    if (r.ok) {
      version = r.version; base = sent;
      if (dirty) flush(); else if (mode !== modeNow()) mount();
      return;
    }
    if (r.error === "stale") {
      const local = clone(D), was = base && base.draft;
      D = r.draft; L = r.league; version = r.version; base = clone({ draft: D, league: L }); dirty = false; lastChange = Date.now();
      // someone else saved first (often just a star on their watch list): carry over what only this manager changes,
      // his own watch list and a pick he just made that still stands, and save again on top of their copy
      const re = rebase(local, was, D);
      if (re.changed) push();
      refreshView();
      if (re.lost) U.toast(re.lost, true);
      return;
    }
    U.toast(r.error, true);
    // A rejected game-time move must not remain visible or be retried with a later save.
    if (base) { D = clone(base.draft); L = clone(base.league); }
    dirty = false; version = -1; refreshView();
    pull();
  }
  // A save that lost the race: re-apply this manager's own moves to the copy that won. His watch list is his alone, so
  // it carries over as it was; a pick he made carries over if he's still on the clock there and the player is still
  // there. Auctions and pack drafts move too fast to replay, so those take the other copy as it is.
  function rebase(local, was, srv) {
    const out = { changed: false, lost: "" }, m = info.me;
    if (m == null || !local || !srv || !srv.teams || !srv.teams[m] || !local.teams || !local.teams[m]) return out;
    const mineQ = local.teams[m].queue || [], baseQ = was && was.teams && was.teams[m] ? was.teams[m].queue || [] : null;
    if (baseQ && JSON.stringify(mineQ) !== JSON.stringify(baseQ)) {
      const owned = new Set((srv.board || []).filter(Boolean).map((e) => e.pid));
      srv.teams[m].queue = mineQ.filter((x) => !owned.has(x)); out.changed = true;
    }
    if (srv.phase !== "live" || srv.packs || srv.type === "auction" || srv.type === "dutch" || !was || !local.board) return out;
    const fresh = local.board.filter((e, i) => e && e.team === m && !(was.board || [])[i] && !e.auto);
    for (const e of fresh) {
      if ((srv.board || []).some((x) => x && x.pid === e.pid)) { if (!(srv.board || []).some((x) => x && x.pid === e.pid && x.team === m)) out.lost = `${(byId[e.pid] || {}).n || "That player"} went to another team first. Pick again.`; continue; }
      const res = F.pick(srv, F.context(srv, players, sport, hooks()), m, e.pid, now());
      if (res.ok) { out.changed = true; continue; }
      // the usual reason: the clock ran out a moment before the pick landed and the autopick went in for him
      const auto = (srv.board || []).find((x, i) => x && x.team === m && x.auto && !(was.board || [])[i]);
      out.lost = auto ? `Your clock ran out just before that pick landed, so the autopick took ${(byId[auto.pid] || {}).n || "a player"}.` : `Your pick didn't go through: ${res.why.toLowerCase()}. Check the board and try again.`;
    }
    return out;
  }
  async function pull() {
    if (inflight || dirty) return;
    let v;
    try { v = await C.rpc("fk_view", { p_id: id, p_since: version }); } catch (e) { return; }
    if (!v || v.error || inflight || dirty) return;
    // info is null until the first view loads (a check can land before it)
    const wasMe = info ? info.me : undefined, wasCommish = info ? info.commish : undefined;
    const before = { offers: myOffers(), week: L ? L.week : 0, phase: D && D.phase };
    take(v);
    refreshInvite();
    if ("draft" in v) {
      refreshView();
      if (L && myOffers().some((t) => !before.offers.includes(t))) U.toast("You have a new trade offer. It's at the top of the page.");
      else if (L && before.week && L.week !== before.week) U.toast(`On to week ${Math.min(L.week, G.totalWeeks(L))}.`);
      else if (D && before.phase === "setup" && D.phase === "live") U.toast("The draft started.");
    } else if (wasMe !== info.me || wasCommish !== info.commish) refreshView();
    if (L && catchUp()) { push(); if (app) app.refresh(); }
  }
  const myOffers = () => (L && info && info.me != null ? L.trades.filter((t) => t.status === "pending" && t.to === info.me).map((t) => t.id) : []);
  function schedule() {
    clearTimeout(pollT);
    const live = D && D.phase === "live" && !L;
    // with live nudges coming in, polling is only a backstop
    const rtOn = rt && rt.live();
    const ms = document.hidden ? 30000 : live ? (rtOn ? 12000 : 2500) : !L ? (rtOn ? 20000 : 6000) : rtOn ? 60000 : 20000;
    pollT = setTimeout(async () => {
      const busy = U.dialogOpen() || document.querySelector("details[open]") || (document.activeElement && /^(fk-q|INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.id || document.activeElement.tagName));
      if (!busy || (live && !L) || $("#lv-seats")) await pull();
      if (mode === "entry") reveal();
      schedule();
    }, ms);
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { pull(); schedule(); } });

  /* ---------- the league dialog: invite link, managers, email alerts ---------- */
  function inviteUrl() { return info.slug ? `${location.origin}/fantasy/${info.slug}/join/${encodeURIComponent(info.invite || "")}` : `${location.origin}/fantasy/leagues/?join=${encodeURIComponent(id)}&code=${encodeURIComponent(info.invite || "")}`; }
  function seatList() {
    const doc = L || D;
    return `<ul class="seatl" id="lv-seats">${doc.teams.map((t, i) => `<li>${U.teamAv(t, "sm")}<span class="grow"><b>${esc(t.name)}</b><small>${info.seats[i] != null ? esc(info.seats[i]) : L || (D && D.phase !== "setup") ? "Open: a bot runs it until someone joins" : "Open: a bot drafts it if no one joins"}</small></span>${info.commish && info.seats[i] != null && i !== info.me ? `<button type="button" class="btn sm ghost" data-free="${i}">Free this team</button>` : ""}${info.commish && i === info.me && !info.co ? `<button type="button" class="btn sm ghost" data-free="${i}" title="You stay commissioner">Give up my team</button>` : ""}${info.commish && info.seats[i] == null && !L && D && D.phase === "setup" && doc.teams.length > 2 ? `<button type="button" class="btn sm ghost" data-lv="rmteam" data-team="${i}" title="The league drops to ${doc.teams.length - 1} teams">Remove team</button>` : ""}</li>`).join("")}</ul>`;
  }
  const openSeats = () => { const doc = L || D; return doc ? doc.teams.filter((t, i) => info.seats[i] == null).length : 0; };
  const inviteMsg = () => { const n = openSeats(); return `Join ${info.name}, my ${S[info.sport].name.toLowerCase()} league on Draft Lab.${n ? ` ${n} team${n > 1 ? "s" : ""} left.` : ""} ${inviteUrl()}`; };
  function inviteHead() {
    const doc = L || D, n = openSeats();
    return `<p class="muted" id="lv-open" style="margin:0 0 10px">${n ? `<b>${n} of ${doc.teams.length} teams are open.</b> ` : `<b>Every team has a manager.</b> `}Anyone with the link signs in with their email, picks an open team and names it${L ? ", even mid-season" : ""}.</p>`;
  }
  // inviting: one tap to text, email or share the link; the seats below fill in as people join
  function inviteDialog() {
    if (!info.invite) { leagueDialog(); return; }
    const share = typeof navigator.share === "function";
    U.dialog(`<h3>Invite managers to ${esc(info.name)}</h3>
      ${inviteHead()}
      <div class="inv-share">${share ? `<button type="button" class="btn go" data-lv="share">Share the invite</button>` : ""}<a class="btn${share ? "" : " go"}" href="sms:?&body=${encodeURIComponent(inviteMsg())}">Text it</a><a class="btn" href="mailto:?subject=${encodeURIComponent(`Join ${info.name} on Draft Lab`)}&body=${encodeURIComponent(inviteMsg())}">Email it</a><button type="button" class="btn" data-lv="copy">Copy the link</button></div>
      <input type="text" readonly value="${esc(inviteUrl())}" id="lv-link" class="inv-link" aria-label="Invite link">
      <h4 style="margin:14px 0 6px">Teams</h4>
      ${seatList()}
      ${info.commish && D && !L && D.phase === "setup" ? `<div class="row" style="margin-top:8px;flex-wrap:wrap;gap:8px"><span class="ps">Teams can change until the draft starts.</span><span class="grow"></span>${D.type !== "auction" && D.type !== "mystery" && !D.carry && !(D.board || []).some((pk) => pk && pk.keeper) ? `<button type="button" class="btn sm" data-lv="order">Draft order</button>` : ""}${D.teams.length < 20 ? `<button type="button" class="btn sm" data-lv="addteam">Add a team</button>` : ""}</div>` : ""}`, null, { wide: true });
    dialogClicks($("#fk-dlg"));
  }
  function refreshInvite() {
    const ls = $("#lv-seats"), oh = $("#lv-open");
    if (ls) ls.outerHTML = seatList();
    if (oh) oh.outerHTML = inviteHead();
  }
  function leagueDialog() {
    const u = C.user();
    U.dialog(`<h3>${esc(info.name)}</h3>
      ${info.invite ? `<div class="row" style="gap:8px;flex-wrap:wrap;margin:0 0 6px"><button type="button" class="btn sm" data-lv="invite">Invite managers${openSeats() ? ` (${openSeats()} open)` : ""}</button>${info.dues !== undefined ? `<button type="button" class="btn sm" data-lv="dues">${duesLine()}</button>` : ""}</div>` : ""}
      ${info.commish && D && !L && D.phase === "setup" ? `<div class="field" style="margin-top:4px"><label for="lv-dt">Draft time</label><div class="row" style="gap:8px;flex-wrap:wrap"><input id="lv-dt" type="datetime-local" value="${D.startAt ? new Date(D.startAt - new Date(D.startAt).getTimezoneOffset() * 6e4).toISOString().slice(0, 16) : ""}" style="flex:1 1 200px"><button type="button" class="btn sm" data-lv="dt">${D.startAt ? "Change it" : "Set it"}</button>${D.startAt ? `<button type="button" class="btn sm ghost" data-lv="dt-off">I'll start it</button>` : ""}</div><p class="ps" style="margin:4px 0 0">${D.startAt ? "It starts on its own then, with an email to everyone an hour before." : "Set a time and it starts on its own, with an email to everyone an hour before."}</p></div>` : ""}
      ${info.commish && D && !L && D.phase !== "done" && D.trading ? `<div class="field" style="margin-top:10px"><label for="lv-oh">A trade offer stops the clock</label><select id="lv-oh">${opt("clock", "When it's to the team on the clock", D.offerHold || "clock")}${opt("all", "For any manager, up to 90 seconds", D.offerHold || "clock")}${opt("off", "Never: the draft keeps going", D.offerHold || "clock")}</select></div>` : ""}
      ${info.slug ? `<div class="lv-short"><span class="ps">Link</span><a href="${esc(homePath())}">${esc(location.host + homePath())}</a><button type="button" class="btn sm" data-lv="copyhome">Copy</button>${info.commish && !info.club ? `<button type="button" class="btn sm" data-lv="slug">Change</button>` : ""}</div>` : ""}
      <div id="lv-past"></div>
      ${info.me != null && C.user() ? `<div id="lv-push" style="margin-top:12px"></div>` : ""}
      ${(info.me != null || info.commish) && C.user() ? `<div id="lv-co" style="margin-top:12px"></div>` : ""}
      <p class="ps" style="margin:14px 0 0">Something broken? <a href="/status/?from=${encodeURIComponent(location.pathname)}#report">Report a problem</a> or <a href="/status/">check the site's status</a>.</p>
      ${info.me != null ? `<label class="check" style="margin-top:10px"><input type="checkbox" id="lv-mail"${info.notify !== false ? " checked" : ""}> Email me about trade offers, waiver results, starters ruled out${D && D.clock >= 3600 ? ", my turn in the draft" : ""} and weekly results</label>` : ""}
      <div class="row ps" style="margin:12px 0 0;gap:6px 16px;flex-wrap:wrap"><span>${u ? `Signed in as ${esc(u.email)}` : `<a href="/fantasy/leagues/" data-ds-in>Sign in</a> to make moves`}</span><span class="grow"></span>${info.commish && !L ? `<button type="button" class="btn sm ghost warn" data-lv="delete">Delete league</button>` : ""}${u ? `<button type="button" class="btn sm ghost" data-lv="out">Sign out</button>` : ""}<button type="button" class="btn sm ghost" data-lv="theme">${theme.dark() ? "Light mode" : "Dark mode"}</button></div>`, null, { wide: true });
    const dlg = $("#fk-dlg");
    dialogClicks(dlg);
    U.pushBox($("#lv-push"), true);
    coBox();
    // past seasons, newest first; most leagues have none yet, so this stays empty until there are
    if ((D && D.year > 1) || (L && L.draft && L.draft.year > 1)) C.rpc("fk_history", { p_id: id }).then((h) => {
      const el = $("#lv-past"); if (!el || !Array.isArray(h) || !h.length) return;
      el.innerHTML = `<h4 style="margin:14px 0 6px">Past seasons</h4><ul class="seatl">${h.slice().reverse().map((x) => `<li><span class="grow"><b>Year ${esc(x.year)}${x.season ? `, ${esc(x.season)}` : ""}</b><small>${x.champion ? `Champion: ${esc(x.champion.name)}${x.champion.owner ? ` (${esc(x.champion.owner)})` : ""}` : "No champion"}</small></span></li>`).join("")}</ul>`;
    }).catch(() => {});
    dlg.onchange = async (e) => {
      if (e.target.id === "lv-oh") { D.offerHold = e.target.value; push(); U.toast("Saved."); return; }
      if (e.target.id !== "lv-mail") return;
      const on = e.target.checked;
      const r = await C.rpc("fk_notify", { p_id: id, p_on: on }).catch((err) => ({ error: err.message }));
      if (r.error) { U.toast(r.error, true); e.target.checked = !on; } else { info.notify = on; U.toast(on ? "Email alerts are on." : "Email alerts are off."); }
    };
  }
  /* ---------- co-managers: share your team with a friend (fk_co_*). The team's manager invites with a link and can
     remove a co-manager; a co-manager can leave; the commissioner sees and can remove every team's. ---------- */
  let coLink = null;
  const coUrl = (code) => `${location.origin}/fantasy/leagues/?join=${encodeURIComponent(id)}&co=${encodeURIComponent(code)}`;
  async function coBox() {
    const el = $("#lv-co"); if (!el) return;
    const r = await C.rpc("fk_co_list", { p_id: id }).catch((e) => ({ error: e.message }));
    if (!el.isConnected || !r || r.error) { el.innerHTML = ""; return; }
    const doc = L || D, rows = r.seats || [], mine = rows.filter((x) => x.team === info.me), own = mine.some((x) => x.me && !x.co);
    const cos = mine.filter((x) => x.co), others = rows.filter((x) => x.team !== info.me && x.co);
    if (r.invite && !coLink) coLink = r.invite;
    if (info.me == null && !(info.commish && others.length)) { el.innerHTML = ""; return; }
    const li = (x, label) => `<li><span class="grow"><b>${esc(x.name)}${x.me ? " (you)" : ""}</b><small>${esc(label)}</small></span>${x.co && x.me ? `<button type="button" class="btn xs ghost" data-lv="co-rm" data-u="${esc(x.id)}" data-n="${esc(x.name)}">Leave</button>` : x.co && (own || info.commish) ? `<button type="button" class="btn xs ghost" data-lv="co-rm" data-u="${esc(x.id)}" data-n="${esc(x.name)}">Remove</button>` : ""}</li>`;
    const tn = (t) => (doc && doc.teams[t] ? doc.teams[t].name : "A team");
    const share = typeof navigator.share === "function";
    const link = own && coLink && cos.length < 2 ? `<div class="inv-share" style="margin-top:8px">${share ? `<button type="button" class="btn sm go" data-lv="co-share">Share the link</button>` : ""}<a class="btn sm${share ? "" : " go"}" href="sms:?&body=${encodeURIComponent(`Co-manage ${tn(info.me)} with me in ${info.name} on Draft Lab: ${coUrl(coLink)}`)}">Text it</a><button type="button" class="btn sm" data-lv="co-copy">Copy</button><button type="button" class="btn sm ghost" data-lv="co-new">New link</button></div>
      <input type="text" readonly value="${esc(coUrl(coLink))}" id="lv-colink" class="inv-link" aria-label="Co-manager link"><p class="ps" style="margin:4px 0 0">Anyone with this link can join your team until two have. New link turns this one off.</p>` : "";
    el.innerHTML = `<h4 style="margin:0 0 4px">Co-managers</h4>
      ${info.me != null ? `<p class="ps" style="margin:0 0 6px">${cos.length ? "Everyone here can set the lineup, make trades and claim players, and gets the team's alerts." : "Share your team with a friend. A co-manager can set the lineup, make trades and claim players, and gets the team's alerts."}</p>` : ""}
      ${info.me != null && (cos.length || info.co) ? `<ul class="seatl">${mine.map((x) => li(x, x.co ? "Co-manager" : "Manager")).join("")}</ul>` : ""}
      ${own && !coLink && cos.length < 2 ? `<button type="button" class="btn sm" data-lv="co-invite">Invite a co-manager</button>` : link}
      ${info.commish && others.length ? `<p class="ps" style="margin:10px 0 4px">Other teams' co-managers</p><ul class="seatl">${others.map((x) => li(x, `Co-manager, ${tn(x.team)}`)).join("")}</ul>` : ""}`;
  }
  async function coAct(b) {
    const k = b.dataset.lv;
    if (k === "co-invite" || k === "co-new") {
      b.disabled = true;
      const r = await C.rpc("fk_co_invite", { p_id: id, p_new: k === "co-new" }).catch((e) => ({ error: e.message }));
      if (r.error) { U.toast(r.error, true); b.disabled = false; return; }
      coLink = r.code; if (k === "co-new") U.toast("New link made. The old one no longer works.");
      coBox();
    } else if (k === "co-copy") {
      try { await navigator.clipboard.writeText(coUrl(coLink)); } catch (err) { const el = $("#lv-colink"); if (el) { el.select(); document.execCommand("copy"); } }
      U.toast("Link copied");
    } else if (k === "co-share") {
      try { await navigator.share({ title: `Co-manage my team in ${info.name}`, url: coUrl(coLink) }); } catch (err) { /* closed the share sheet */ }
    } else if (k === "co-rm") {
      const self = b.textContent === "Leave", who = b.dataset.n, u = b.dataset.u, dlg = $("#fk-dlg");
      if (dlg) dlg.close();
      U.confirm(self ? "Leave this team?" : `Remove ${who}?`, self ? "You stop managing it and its alerts stop. Only a new link from its manager brings you back." : `${esc(who)} stops co-managing the team and its alerts stop.`, self ? "Leave the team" : "Remove", async () => {
        const r = await C.rpc("fk_co_remove", { p_id: id, p_user: u }).catch((e) => ({ error: e.message }));
        if (r.error) { U.toast(r.error, true); return; }
        if (self) { location.reload(); return; }
        U.toast(`${who} was removed.`); version = -1; pull();
      });
    }
  }
  function dialogClicks(dlg) {
    dlg.onclick = async (e) => {
      const b = e.target.closest("[data-lv],[data-free]");
      if (!b) return;
      if (/^co-/.test(b.dataset.lv || "")) { coAct(b); return; }
      if (b.dataset.lv === "copy") { try { await navigator.clipboard.writeText(inviteUrl()); } catch (err) { const el = $("#lv-link"); if (el) { el.select(); document.execCommand("copy"); } } U.toast("Invite link copied"); }
      else if (b.dataset.lv === "share") { try { await navigator.share({ title: `Join ${info.name}`, text: inviteMsg().replace(inviteUrl(), "").trim(), url: inviteUrl() }); } catch (err) { /* closed the share sheet */ } }
      else if (b.dataset.lv === "invite") { dlg.close(); inviteDialog(); }
      else if (b.dataset.lv === "copyhome") { try { await navigator.clipboard.writeText(location.origin + homePath()); U.toast("Link copied"); } catch (err) { U.toast(location.host + homePath()); } }
      else if (b.dataset.lv === "slug" && info.commish) {
        dlg.close();
        U.dialog(`<h3>The league's link</h3><form class="stack"><div class="field"><label for="lv-sl">${esc(location.host)}/fantasy/</label><input id="lv-sl" name="slug" type="text" maxlength="40" required pattern="[A-Za-z0-9-]{3,40}" value="${esc(info.slug || "")}" autocomplete="off" spellcheck="false"></div>
          <p class="muted" style="margin:0">Letters, numbers and dashes. The old link stops working.</p>
          <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Save the link</button></div></form>`, (fd) => {
          const slug = String(fd.get("slug") || "").trim().toLowerCase();
          if (slug && slug !== info.slug) setTimeout(async () => { const r = await C.rpc("fk_set_slug", { p_kind: "league", p_id: id, p_slug: slug }).catch((err) => ({ error: err.message })); if (!r || r.error) { U.toast((r && r.error) || "Couldn't change it.", true); return; } info.slug = r.slug; U.toast(`The link is ${location.host}/fantasy/${r.slug} now.`); }, 0);
        });
      }
      else if (b.dataset.lv === "dt" && info.commish && D && D.phase === "setup") {
        const t = new Date(($("#lv-dt") || {}).value || "").getTime();
        if (!Number.isFinite(t) || t < now() + 2 * 6e4) { U.toast("Pick a time that's still to come.", true); return; }
        const sl = D.season && (D.season.slate || D.season.showdown), first = sl ? sl.first || sl.at : null;
        if (first && t >= first) { U.toast("The draft has to start before the first kickoff.", true); return; }
        D.startAt = t; delete D.reminded; push(); dlg.close(); U.toast(`The draft starts ${new Date(t).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })}. Everyone gets an email.`); refreshView();
      }
      else if (b.dataset.lv === "dt-off" && info.commish && D && D.phase === "setup") { delete D.startAt; delete D.reminded; push(); dlg.close(); U.toast("You'll start the draft from the room."); }
      else if (b.dataset.lv === "dues") { dlg.close(); duesDialog(); }
      else if (b.dataset.lv === "out") { await C.signOut(); location.reload(); }
      else if (b.dataset.lv === "theme") { theme.toggle(); b.textContent = theme.dark() ? "Light mode" : "Dark mode"; if (app) app.render(); }
      else if (b.dataset.lv === "addteam") { dlg.close(); resizeTeams(null); }
      else if (b.dataset.lv === "order") { dlg.close(); orderDialog(); }
      else if (b.dataset.lv === "rmteam") { const t = Number(b.dataset.team); dlg.close(); U.confirm(`Remove ${teamName(t)}?`, "The league drops to one fewer team. You can add one back until the draft starts.", "Remove the team", () => resizeTeams(t)); }
      else if (b.dataset.lv === "delete") { dlg.close(); deleteDialog(); }
      else if (b.dataset.free != null) {
        const t = Number(b.dataset.free);
        dlg.close();
        (t === info.me ? (q, b, ok, fn) => U.confirm("Give up your team?", `You stay commissioner with every commissioner tool, but ${esc(teamName(t))} opens up for someone else to claim with the invite link${L ? ", and a bot runs it until then" : ", and a bot drafts it if no one does"}.`, "Give up my team", fn) : U.confirm)(`Free ${teamName(t)}?`, `${esc(info.seats[t])} ${String(info.seats[t]).includes(" & ") ? "lose" : "loses"} the team, and a bot runs it until someone else claims it with the invite link.`, "Free the team", async () => {
          const r = await C.rpc("fk_leave", { p_id: id, p_team: t }).catch((err) => ({ error: err.message }));
          if (r.error) U.toast(r.error, true); else { U.toast(t === info.me ? "Done. You're commissioner only now, and the team is open." : "Done. The team is open."); version = -1; pull(); }
        });
      }
    };
  }
  let contacts = null, contactsAsked = false;
  function contactsApi() {
    const reload = async () => { const r = await C.rpc("fk_contacts", { p_id: id }).catch((e) => ({ error: e.message })); contacts = r && r.ok ? r.teams || {} : {}; };
    if (!contactsAsked) { contactsAsked = true; reload().then(() => app && app.refresh()); }
    return contacts == null ? { loading: true } : {
      teams: contacts, reload,
      claimed: (t) => info.seats[t] != null,
      set: (t, email, name) => C.rpc("fk_contact_set", { p_id: id, p_team: t, p_email: email, p_name: name }).catch((e) => ({ error: e.message })),
      invite: (t) => C.rpc("fk_invite_send", { p_id: id, p_team: t, p_note: null }).catch((e) => ({ error: e.message })),
    };
  }
  /* ---------- the next season: keepers, then a new draft ---------- */
  const seasonOver = () => L && L.week > G.totalWeeks(L);
  // a split season between its halves: what comes next is the redraft and the second half, not a new season
  const midSeason = () => !!(L && L.settings.halves && L.settings.halves.half !== 2);
  const nextName = () => (midSeason() ? "the second half" : "next season");
  const lctx = () => G.context(L, players, sport, hooks());
  // keeper picks: open until L.next.due, then locked for managers (the commissioner can still set anyone's)
  const keepDue = () => (L && L.next && L.next.due) || null;
  const keepLocked = () => !!keepDue() && now() >= keepDue();
  const whenTxt = (t) => new Date(t).toLocaleString("en-US", { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  function keeperNote() {
    if (!seasonOver() || !L.next || info.me == null || !L.settings.keepers) return "";
    const mine = L.next.picks && L.next.picks[info.me], lock = keepLocked();
    const left = keepDue() && !lock ? keepDue() - now() : 0, soon = left && left < 2 * 864e5 ? ` That's ${left < 36e5 ? "less than an hour" : `${Math.round(left / 36e5)} hours`} from now.` : "";
    return `<div class="wrap" style="padding-top:12px"><div class="banner${lock ? "" : " go"}"><b>${lock ? (mine ? `Keepers are locked. You kept ${mine.length}.` : "Keepers are locked.") : mine ? `You're keeping ${mine.length} for ${nextName()}.` : `Pick your keepers for ${nextName()}.`}</b> <span class="muted">${lock ? `The deadline was ${esc(whenTxt(keepDue()))}.` : `Up to ${L.settings.keepers}${keepDue() ? `, by ${esc(whenTxt(keepDue()))}.${soon}` : "."}`}</span> <button class="btn sm${lock ? "" : " go"}" data-live="keepers">${lock ? "See your keepers" : mine ? "Change keepers" : "Pick keepers"}</button> <button class="btn sm ghost" data-live="practice">${practiceMid() ? "Resume the practice draft" : "Practice the draft"}</button></div></div>`;
  }
  // a team's keepers: every player with his cost (or why he can't be kept), and where the picks land in the draft
  function keeperDialog(teamId = info.me) {
    const asCommish = teamId !== info.me || (info.commish && keepLocked()), ro = keepLocked() && !info.commish;
    const ctx = lctx(), opts = Z.keeperOptions(L, ctx, teamId), max = L.settings.keepers, t = L.teams[teamId];
    const cur = (L.next.picks && L.next.picks[teamId]) || (ro ? Z.keepersOf(L, ctx, teamId) : []);
    const ok = opts.filter((o) => !o.no), no = opts.filter((o) => o.no);
    const auction = L.draft && L.draft.type === "auction";
    // each player: his season in a few categories, his rank and the round that rank goes in, what he'd cost, and the
    // bargain: how many rounds earlier he'd go than he costs
    const n = L.teams.length, yr = (data && data.season) || L.season || "";
    const keyCats = { bat: ["r", "hr", "rbi", "sb", "avg"], pit: ["w", "k", "sv", "era", "whip"] };
    const statsOf = (p) => {
      const g = p.l && p.l.pit && !(p.l && p.l.bat) ? "pit" : p.l && p.l.bat ? "bat" : null;
      if (!g || !sport.cols || !sport.cols[g]) return "";
      return keyCats[g].filter((c) => sport.cols[g][c] != null).map((c) => { const v = S.stat(sport, p, g, c); const f = /^(avg|obp|ops)$/.test(c) ? S.fmt.r3 : /^(era|whip)$/.test(c) ? S.fmt.f2 : S.fmt.f0; return `<span><small>${c.toUpperCase()}</small>${v == null ? "-" : f(v)}</span>`; }).join("");
    };
    const row = (o) => {
      const p = ctx.byId[o.pid] || {}, vr = p.rank ? Math.ceil(p.rank / n) : null, gain = !o.no && o.cost.round != null && vr != null ? o.cost.round - vr : null;
      return `<li class="kp-r${o.no ? " kp-no" : ""}"><label class="check kp-who"><input type="checkbox" name="k" value="${esc(o.pid)}"${cur.includes(o.pid) ? " checked" : ""}${o.no || ro ? " disabled" : ""}><span class="ell"><b>${esc(o.n)}</b><small>${esc(S.positions(p).join(", ") || o.pos)} ${esc(p.t || "")}</small></span></label>
        <span class="kp-st" aria-label="${esc(yr)} stats">${statsOf(p)}</span>
        <span class="kp-rk" title="Rank in this league's categories, and the round a player at that rank goes in">${p.rank ? `#${p.rank}<small>plays like Rd ${vr}</small>` : ""}</span>
        <span class="kp-cost">${o.no ? `<small>${esc(o.cost.label)}</small>` : `<b>${o.cost.round != null ? `Round ${o.cost.round}${o.cost.year ? ` <em>year ${o.cost.year}</em>` : ""}` : esc(o.cost.label)}</b>${gain != null ? `<small class="${gain > 0 ? "win" : gain < 0 ? "loss" : ""}">${gain > 0 ? `${gain} round${gain === 1 ? "" : "s"} of value` : gain < 0 ? `${-gain} round${gain === -1 ? "" : "s"} over` : "about even"}</small>` : ""}`}</span>
        <span class="kp-at" data-kp="${esc(o.pid)}"></span></li>`;
    };
    U.dialog(`<h3>${teamId === info.me ? "Your keepers" : `Keepers for ${esc(t.name)}`}</h3>
      <p class="muted" style="margin:0 0 10px">${ro ? `The deadline passed ${esc(whenTxt(keepDue()))}, so these are set.` : `Keep up to ${max}. Each costs ${auction ? "the price shown, out of next year's budget" : "the pick shown in next year's draft"}.${L.settings.keeperRule ? " A second keeper in a round you have one pick in moves up a round." : ""}${keepDue() ? ` Picks lock ${esc(whenTxt(keepDue()))}.` : ""}`}${asCommish && !ro ? " You're setting these as the commissioner." : ""}</p>
      <form class="kp-f"><div class="kp-hd" aria-hidden="true"><span>Player</span><span>${esc(String(yr))} stats</span><span>Rank</span><span>Cost</span><span></span></div><ul class="seatl kp">${ok.map(row).join("")}</ul>
      ${no.length ? `<details class="kp-nos"><summary>${no.length} can't be kept</summary><ul class="seatl kp">${no.map(row).join("")}</ul></details>` : ""}
      <p class="kp-why" role="status"></p>
      <div class="acts">${ro ? `<button type="button" class="btn" data-close>Close</button>` : `${asCommish ? `<button type="button" class="btn ghost" data-kp-clear>Clear (use the deadline rule)</button><span class="grow"></span>` : ""}<button type="button" class="btn" data-close>Cancel</button><button class="btn go">Save keepers</button>`}</div></form>`, ro ? null : (fd) => {
      const ks = fd.getAll("k"), plan = Z.keeperPlan(L, teamId, ks);
      if (!plan.ok) { U.toast(plan.why, true); return false; }
      L.next.picks = Object.assign({}, L.next.picks, { [teamId]: ks });
      // a readable copy for the league's keeper sheet: name, the round he lands in, year kept, and whether the
      // commissioner set it (the sheet marks those with an asterisk, as it always has)
      L.next.list = Object.assign({}, L.next.list, { [teamId]: plan.rows.map((x) => [(ctx.byId[x.pid] || {}).n || x.pid, x.round, x.cost.year || null, teamId !== info.me]) });
      push(); setTimeout(() => app.refresh(), 0);
      U.toast(`${teamId === info.me ? "" : `${t.name}: `}${ks.length ? `keeping ${ks.length}.` : "keeping nobody."}`.replace(/^k/, "K"));
    }, { wide: true });
    const f = $(".kp-f"); if (!f) return;
    // the rounds as they'd land, and anything that breaks the rules, as boxes are checked
    const draw = () => {
      const ks = [...f.querySelectorAll("input[name=k]:checked")].map((x) => x.value), plan = Z.keeperPlan(L, teamId, ks);
      f.querySelectorAll("[data-kp]").forEach((el) => { const r = plan.rows.find((x) => x.pid === el.dataset.kp); el.innerHTML = r && r.round != null ? `<span class="tag${r.moved ? " loss" : " win"}">${auction ? `$${r.cost.price}` : `Rd ${r.round}`}</span>` : ""; el.title = r && r.moved ? `Moves up from round ${r.cost.round}` : ""; });
      const moved = plan.rows.filter((x) => x.moved);
      $(".kp-why", f).innerHTML = !plan.ok ? `<b class="loss">${esc(plan.why)}.</b>` : `${ks.length} of ${max} keepers.${moved.length ? ` ${moved.map((x) => `${esc((lctx().byId[x.pid] || {}).n || "")} ${x.round < x.cost.round ? "moves up" : "slides"} to round ${x.round}${x.round < x.cost.round ? " (another keeper has his round)" : ""}`).join("; ")}.` : ""}`;
      const go = f.querySelector(".btn.go"); if (go) go.disabled = !plan.ok;
    };
    f.addEventListener("change", draw); draw();
    const clr = f.querySelector("[data-kp-clear]");
    if (clr) clr.addEventListener("click", () => { const p = Object.assign({}, L.next.picks); delete p[teamId]; L.next.picks = p; if (L.next.list) { const q = Object.assign({}, L.next.list); delete q[teamId]; L.next.list = q; } push(); app.refresh(); U.dialogClose && U.dialogClose(); const dl = $("#fk-dlg"); if (dl) dl.close(); U.toast(`${t.name} goes back to the deadline rule.`); });
  }
  // the commissioner opens keeper picks with a deadline, and what happens to a team that misses it
  function keeperOpenDialog() {
    const due = keepDue() || (() => { const d = new Date(now() + 7 * 864e5); d.setHours(23, 59, 0, 0); return d.getTime(); })();
    const local = (t) => { const d = new Date(t), z = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`; };
    U.dialog(`<h3>${L.next ? "Keeper deadline" : "Open keeper picks"}</h3><form class="stack">
      <label class="cm-l"><span>Keepers lock at</span><input type="datetime-local" name="due" value="${local(due)}" required></label>
      <fieldset class="kp-miss"><legend>A team that misses the deadline</legend>
        <label class="check"><input type="radio" name="missed" value="none"${(L.next && L.next.missed) !== "auto" ? " checked" : ""}> Keeps nobody</label>
        <label class="check"><input type="radio" name="missed" value="auto"${L.next && L.next.missed === "auto" ? " checked" : ""}> Keeps its best values</label></fieldset>
      <p class="small muted" style="margin:0">${L.next ? "Changing the deadline reopens picks if it moves later." : "Every manager gets an email and a phone alert to pick up to " + L.settings.keepers + "."} You can set any team's keepers yourself, before or after.</p>
      <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">${L.next ? "Save the deadline" : "Open keeper picks"}</button></div></form>`, (fd) => {
      const t = new Date(fd.get("due")).getTime();
      if (!Number.isFinite(t)) { U.toast("Pick a date and time.", true); return false; }
      const opening = !L.next;
      L.next = Object.assign({ opened: now(), picks: {} }, L.next || {}, { due: t, missed: fd.get("missed") === "auto" ? "auto" : "none" });
      push(); setTimeout(() => app.refresh(), 0);
      U.toast(opening ? "Keeper picks are open. Everyone gets an email." : `Keepers lock ${whenTxt(t)}.`);
    });
  }
  // next season's draft order, set by the commissioner (after a lottery, say); without it, worst to first
  function orderDialog() {
    const n = L.teams.length, cur = L.nextOrder && L.nextOrder.length === n ? L.nextOrder : G.standings(L).map((r) => r.team).reverse();
    U.dialog(`<h3>Next season's draft order</h3><form class="stack ord-f">
      <p class="small muted" style="margin:0">Round 1, first pick to last. Later rounds snake from it${L.picks && Object.keys(L.picks).length ? ", and traded picks go to the teams that hold them" : ""}.</p>
      <ol class="ord-l">${cur.map((t, i) => `<li><label class="sr" for="ord-${i}">Pick ${i + 1}</label><span class="num">${i + 1}</span><select id="ord-${i}" name="p${i}">${L.teams.map((x) => `<option value="${x.id}"${x.id === t ? " selected" : ""}>${esc(x.name)}</option>`).join("")}</select></li>`).join("")}</ol>
      <p class="ord-why loss" role="status"></p>
      <div class="acts">${L.nextOrder ? `<button type="button" class="btn ghost" data-ord-clear>Use worst to first</button><span class="grow"></span>` : ""}<button type="button" class="btn" data-close>Cancel</button><button class="btn go">Save the order</button></div></form>`, (fd) => {
      const order = Array.from({ length: n }, (_, i) => Number(fd.get("p" + i)));
      if (new Set(order).size !== n) { U.toast("Each team picks once in round 1.", true); return false; }
      L.nextOrder = order; push(); setTimeout(() => app.refresh(), 0);
      U.toast(`${L.teams[order[0]].name} picks first.`);
    });
    const f = $(".ord-f"); if (!f) return;
    f.addEventListener("change", () => {
      const v = [...f.querySelectorAll("select")].map((x) => x.value), dup = v.filter((x, i) => v.indexOf(x) !== i);
      $(".ord-why", f).textContent = dup.length ? `${[...new Set(dup)].map((x) => L.teams[+x].name).join(", ")} ${dup.length > 1 ? "are" : "is"} in there twice.` : "";
    });
    const clr = f.querySelector("[data-ord-clear]");
    if (clr) clr.addEventListener("click", () => { delete L.nextOrder; push(); const dl = $("#fk-dlg"); if (dl) dl.close(); setTimeout(() => app.refresh(), 0); U.toast("Back to worst to first."); });
  }
  /* ---------- promotion and relegation (pyramid.js) ---------- */
  // the other tier, loaded once with fk_view (anyone can read a league), played up to now on this page
  let pyr2 = null, pyr2Asked = false;
  const pyrOn = () => !!(L && L.settings.pyramid && window.FK.pyramid);
  const ordN = (n) => n + (["th", "st", "nd", "rd"][(n % 100 > 10 && n % 100 < 14) || n % 10 > 3 ? 0 : n % 10] || "th");
  async function loadPyr2(force) {
    if (!pyrOn() || (pyr2Asked && !force)) return pyr2;
    pyr2Asked = true;
    const p = L.settings.pyramid;
    if (!p.other) return null;
    const r = await C.rpc("fk_view", { p_id: p.other, p_since: null }).catch(() => null);
    if (!r || r.error) return null;
    const L2 = r.league || null, ctx2 = L2 ? G.context(L2, players, sport, hooks()) : null;
    if (L2) Z.catchUp(L2, ctx2, now());
    pyr2 = { id: p.other, name: r.name, version: r.version, L: L2, D: r.draft, ctx: ctx2 };
    if (app) app.refresh();
    return pyr2;
  }
  // both tiers in order: top first, each { L, ctx, id, version, name }
  function pyrTiers() {
    if (!pyr2 || !pyr2.L) return null;
    const me = { L, ctx: lctx(), id, version, name: info.name || L.name }, other = { L: pyr2.L, ctx: pyr2.ctx, id: pyr2.id, version: pyr2.version, name: pyr2.name };
    return L.settings.pyramid.tier === 1 ? [me, other] : [other, me];
  }
  const fm1 = (x) => (Math.round((x || 0) * 10) / 10).toFixed(1);
  // what the card says: this tier's rule, who's in the zones now (or who moved, once both seasons are over), last season
  function pyramidBody() {
    if (!pyr2Asked) loadPyr2();
    const PY = window.FK.pyramid, p = L.settings.pyramid, r = PY.rules(p), top = p.tier === 1, names = r.names, otherName = names[top ? 1 : 0];
    const z = PY.zones(L), who = (kind) => Object.keys(z).filter((t) => z[t] === kind).map((t) => esc(L.teams[t].name)).join(" and ");
    const rule = top ? `The bottom ${r.k} go down to the ${esc(names[1])}.` : `The top ${r.k} go up to the ${esc(names[0])}.`;
    const po = r.mode !== "playoff" ? "" : top ? ` The ${ordN(r.k + 1)}-to-last team plays the ${esc(names[1])}'s ${ordN(r.k + 1)}-place team for one more place, the week after the regular season.`
      : ` The ${ordN(r.k + 1)}-place team plays the ${esc(names[0])}'s ${ordN(r.k + 1)}-to-last team for one more place, the week after the regular season.`;
    const over = seasonOver(), now1 = top ? who("down") : who("up"), pz = who("playoff");
    let res = "";
    const tiers = over ? pyrTiers() : null;
    if (tiers && PY.over(tiers[0].L) && PY.over(tiers[1].L)) {
      const x = PY.result(tiers[0].L, tiers[0].ctx, tiers[1].L, tiers[1].ctx), T1 = tiers[0].L.teams, T2 = tiers[1].L.teams;
      res = `<p class="small" style="margin:0"><b>Going down:</b> ${x.down.map((t) => esc(T1[t].name)).join(", ")}. <b>Coming up:</b> ${x.up.map((t) => esc(T2[t].name)).join(", ")}.</p>`
        + (x.playoff ? `<p class="small" style="margin:0"><b>Playoff, week ${x.playoff.week}:</b> ${esc(T1[x.playoff.top].name)} ${fm1(x.playoff.topPts)}, ${esc(T2[x.playoff.bot].name)} ${fm1(x.playoff.botPts)}. ${x.playoff.winner === "bot" ? "Promoted" : "Stays up"}.</p>` : "");
    } else if (over && tiers) res = `<p class="small" style="margin:0">The ${esc(otherName)} is still playing. Promotion and relegation happen once both seasons are over.</p>`;
    const last = p.last ? `<p class="small" style="margin:0"><b>Last season:</b> ${p.last.down.map(esc).join(" and ")} went down, ${p.last.up.map(esc).join(" and ")} came up.</p>` : "";
    return `<p class="small" style="margin:0">${top ? "The top tier" : "The lower tier"} of two, with promotion and relegation. ${rule}${po}</p>
      ${res || (now1 ? `<p class="small" style="margin:0"><b>${top ? "In the drop zone" : "In the promotion places"}:</b> ${now1}${pz ? `. <b>Playoff spot:</b> ${pz}` : ""}.</p>` : "")}
      ${last}`;
  }
  function pyramidCard() {
    if (!pyrOn()) return "";
    const p = L.settings.pyramid, names = window.FK.pyramid.rules(p).names;
    return `<div class="card pyr-c"><div class="mod-h"><h2>${esc(names[p.tier === 1 ? 0 : 1])}</h2><a href="/fantasy/league/?id=${encodeURIComponent(p.other || "")}">The ${esc(names[p.tier === 1 ? 1 : 0])}</a></div><div class="bd stack">${pyramidBody()}</div></div>`;
  }
  function pyramidNextCard() {
    const PY = window.FK.pyramid, p = L.settings.pyramid, r = PY.rules(p), otherName = r.names[p.tier === 1 ? 1 : 0];
    if (!pyr2Asked) loadPyr2();
    const tiers = pyrTiers(), ready = tiers && PY.over(tiers[0].L) && PY.over(tiers[1].L);
    const body = !pyr2 ? "Loading the other tier…" : !ready ? `The ${esc(otherName)} season isn't over yet. Both tiers start next season together, once promotion and relegation are settled.`
      : "The season is over in both tiers. Starting next season saves both to their history, moves the managers going up and down (each with his team name), and opens a fresh draft in both leagues. The newcomers take the relegated teams' spots, so they pick first.";
    return `<div class="card"><div class="mod-h"><h2>Next season</h2></div><div class="bd stack"><p class="small" style="margin:0">${body}</p>${pyramidBody()}
      ${ready ? `<div><button class="btn go" data-live="new-season">Start next season in both tiers</button></div>` : ""}</div></div>`;
  }
  async function pyramidNewSeason() {
    const o = await loadPyr2(true), tiers = pyrTiers(), PY = window.FK.pyramid, p = L.settings.pyramid;
    if (!o || !tiers) { U.toast("Couldn't load the other tier. Try again.", true); return; }
    if (!PY.over(tiers[0].L) || !PY.over(tiers[1].L)) { U.toast("Both tiers have to finish their seasons first.", true); return; }
    const [top, bot] = tiers, nx = PY.nextDrafts(top.L, top.ctx, bot.L, bot.ctx, sport, { now: now() });
    const r = await C.rpc("fk_pyramid_new_season", { p_pyramid: p.id, p_top_version: top.version, p_top_draft: nx.top, p_top_summary: Z.summary(top.L), p_bot_version: bot.version, p_bot_draft: nx.bot, p_bot_summary: Z.summary(bot.L),
      p_pairs: nx.result.pairs, p_events: PY.events(nx.result, top.L, bot.L), p_record: Object.assign({ at: now() }, nx.top.season.pyramid.last) }).catch((e) => ({ error: e.message }));
    if (r.error === "stale") { U.toast("One of the leagues changed. Try again.", true); version = -1; pyr2Asked = false; pull(); return; }
    if (r.error) { U.toast(r.error, true); return; }
    pyr2 = null; pyr2Asked = false; version = -1; L = null; app = null;
    U.toast("Next season's draft rooms are open in both tiers.");
    pull();
  }
  /* ---------- the expansion draft (season.js expansion*): keeper and dynasty leagues add teams between seasons ---------- */
  const expE = () => (L && L.expansion) || null;
  const expTeamName = (k) => { const E = expE(); return E && E.teams[k] ? E.teams[k].name : "New team"; };
  // every manager: protect your players while it's open, then see what you lost
  function expansionNote() {
    const E = expE();
    if (!seasonOver() || !E || info.me == null) return "";
    if (E.result) {
      const lost = E.result.picks.filter((x) => x.from === info.me), ctx = lctx();
      return `<div class="wrap" style="padding-top:12px"><div class="banner"><b>The expansion draft is done.</b> <span class="muted">${lost.length ? `You lost ${lost.map((x) => esc((ctx.byId[x.pid] || {}).n || x.pid)).join(" and ")}.` : "You didn't lose anyone."}</span> <button class="btn sm" data-live="exp-results">See every pick</button></div></div>`;
    }
    const mine = E.protects && E.protects[info.me];
    return `<div class="wrap" style="padding-top:12px"><div class="banner go"><b>The league is adding ${E.teams.length === 1 ? `a team, ${esc(E.teams[0].name)}` : `${E.teams.length} teams`}.</b> <span class="muted">Protect up to ${E.protect} player${E.protect === 1 ? "" : "s"}. Each team can lose up to ${E.lose}.${mine ? ` You've protected ${mine.length}.` : " Until you pick, your most valuable players are protected."}</span> <button class="btn sm go" data-live="exp-protect">${mine ? "Change protections" : "Protect players"}</button></div></div>`;
  }
  // the commissioner's card on the Season page
  function expansionCard() {
    if (!seasonOver() || !info.commish || midSeason()) return "";
    const why = Z.expansionWhyNot(L), E = expE();
    if (!E) return why ? "" : `<div class="card"><div class="mod-h"><h2>Expansion draft</h2></div><div class="bd stack"><p class="small" style="margin:0">Add up to ${Z.EXP_MAX} teams before next season. Every team protects a set number of players, the new teams take theirs from the rest, and they pick first in next season's draft.</p><div><button class="btn" data-live="exp-setup">Add teams</button></div></div></div>`;
    const names = E.teams.map((t) => `<b>${esc(t.name)}</b>`).join(", ");
    const rules = `${E.teams.length === 1 ? "The new team takes" : "Each new team takes"} ${E.take}, every team protects up to ${E.protect} and can lose up to ${E.lose}.`;
    if (E.result) {
      return `<div class="card"><div class="mod-h"><h2>Expansion draft</h2><span class="grow"></span><button type="button" class="btn sm ghost" data-live="exp-undo">Undo it</button></div><div class="bd stack">
        <p class="small" style="margin:0">Ran ${esc(U.ago(E.result.at, now()).replace(/^J/, "j"))}: ${names} ${E.teams.length > 1 ? "join" : "joins"} next season and ${E.teams.length > 1 ? "pick" : "picks"} first. ${rules}</p>${expansionResults()}</div></div>`;
    }
    const inN = L.teams.filter((t) => E.protects && E.protects[t.id]).length;
    return `<div class="card"><div class="mod-h"><h2>Expansion draft</h2><span class="grow"></span><button type="button" class="btn sm ghost" data-live="exp-setup">Change</button></div><div class="bd stack">
      <p class="small" style="margin:0">Adding ${names}. ${rules}</p>
      <p class="small" style="margin:0"><b>Protections: ${inN} of ${L.teams.length} teams in.</b> A team that hasn't picked protects its most valuable players. You can set any team's.</p>
      <div class="stack" style="gap:6px"><p class="small" style="margin:0"><b>Wish lists.</b> Rank the players a new team wants most. At each pick it takes the highest one still there; past its list, or with no list, it takes the best player left.</p>
        <div class="acts">${E.teams.map((t, k) => { const n = ((E.lists || {})[k] || []).length; return `<button type="button" class="btn sm" data-live="exp-list" data-k="${k}">${esc(t.name)}: ${n ? `${n} ranked` : "no list"}</button>`; }).join("")}</div></div>
      <div class="acts"><select class="exp-who" aria-label="Team to protect for">${L.teams.map((t) => `<option value="${t.id}">${esc(t.name)}${E.protects && E.protects[t.id] ? " (in)" : ""}</option>`).join("")}</select><button type="button" class="btn sm" data-live="exp-protect-for">Set protections</button><span class="grow"></span><button class="btn go" data-live="exp-run">Run the expansion draft</button></div></div></div>`;
  }
  function expansionResults() {
    const E = expE(), ctx = lctx();
    if (!E || !E.result) return "";
    return `<div class="g2">${E.result.order.map((k) => `<div><h3 class="small" style="margin:0 0 4px">${esc(E.teams[k].name)}</h3><ol class="small" style="margin:0;padding-left:18px">${E.result.picks.filter((x) => x.team === k).map((x) => { const p = ctx.byId[x.pid] || {}; return `<li><b>${esc(p.n || x.pid)}</b> <span class="ps">${esc(S.positions(p)[0] || "")}, from ${esc(L.teams[x.from].name)}${x.list ? ", off the wish list" : ""}</span></li>`; }).join("")}</ol></div>`).join("")}</div>`;
  }
  function expansionSetupDialog() {
    const E = expE(), spots = (L.settings.lineup || []).length + (L.settings.bench || 0), cap = L.settings.dynasty ? spots : L.settings.keepers;
    const cur = E || { teams: [{ name: "" }], take: Math.min(cap, L.settings.dynasty ? 5 : cap), protect: Math.min(spots, L.settings.dynasty ? Math.round(spots / 2) : cap * 2), lose: 1 };
    const opts = (lo, hi, v) => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).map((x) => `<option value="${x}"${x === v ? " selected" : ""}>${x}</option>`).join("");
    const maxNew = Math.min(Z.EXP_MAX, 20 - L.teams.length);
    U.dialog(`<h3>${E ? "Change the expansion draft" : "Add teams"}</h3><form class="stack exp-f">
      <label class="cm-l"><span>New teams</span><select name="n">${opts(1, maxNew, cur.teams.length)}</select></label>
      <div class="exp-names stack" style="gap:6px">${Array.from({ length: maxNew }, (_, i) => `<label class="cm-l exp-nm" data-i="${i}"${i < cur.teams.length ? "" : ' style="display:none"'}><span>Team ${i + 1} name</span><input name="t${i}" maxlength="28" value="${esc((cur.teams[i] || {}).name || "")}" placeholder="Expansion team ${i + 1}"></label>`).join("")}</div>
      <div class="g3"><label class="cm-l"><span>Each new team takes</span><select name="take">${opts(1, cap, cur.take)}</select></label>
        <label class="cm-l"><span>Every team protects</span><select name="protect">${opts(0, spots, cur.protect)}</select></label>
        <label class="cm-l"><span>A team can lose</span><select name="lose">${opts(1, Math.max(1, cap * maxNew), cur.lose)}</select></label></div>
      <p class="small muted" style="margin:0">${L.settings.dynasty ? "Anyone can be taken who isn't protected." : `Only players who could be kept are in play, and each new team keeps what it takes at what he'd have cost his old team. A new team takes up to the keeper limit (${cap}).`} New teams pick first in next season's draft. Invite managers for them once next season's draft room is open; until then they draft as bots.</p>
      <div class="acts">${E ? `<button type="button" class="btn ghost" data-exp-cancel>Cancel the expansion</button><span class="grow"></span>` : ""}<button type="button" class="btn" data-close>Close</button><button class="btn go">${E ? "Save" : "Add them"}</button></div></form>`, (fd) => {
      const n = +fd.get("n"), teams = Array.from({ length: n }, (_, i) => ({ name: String(fd.get(`t${i}`) || "").trim() || `Expansion team ${i + 1}` }));
      const r = Z.expansionSetup(L, { teams, take: +fd.get("take"), protect: +fd.get("protect"), lose: +fd.get("lose") });
      if (!r.ok) { U.toast(r.why, true); return false; }
      push(); setTimeout(() => app.refresh(), 0);
      U.toast(E ? "Saved." : `Every manager can protect up to ${+fd.get("protect")} players now.`);
    });
    const f = $(".exp-f"); if (!f) return;
    const sel = f.querySelector("select[name=n]");
    sel.addEventListener("change", () => f.querySelectorAll(".exp-nm").forEach((el) => (el.style.display = +el.dataset.i >= +sel.value ? "none" : "")));
    const cx = f.querySelector("[data-exp-cancel]");
    if (cx) cx.addEventListener("click", () => { Z.expansionCancel(L); push(); app.refresh(); U.dialogClose && U.dialogClose(); const dl = $("#fk-dlg"); if (dl) dl.close(); U.toast("The expansion is canceled."); });
  }
  function expansionProtectDialog(teamId = info.me) {
    const E = expE(); if (!E || E.result) return;
    const ctx = lctx(), t = L.teams[teamId], cur = new Set(Z.expansionProtected(L, ctx, teamId)), own = E.protects && E.protects[teamId];
    const pool = L.rosters[teamId].map((pid) => ctx.byId[pid]).filter(Boolean).sort((a, b) => (a.rank || 9999) - (b.rank || 9999));
    const ok = new Set(L.rosters[teamId].filter((pid) => L.settings.dynasty || !Z.keeperCost(L, pid).no));
    U.dialog(`<h3>${teamId === info.me ? "Protect your players" : `Protections for ${esc(t.name)}`}</h3>
      <p class="muted" style="margin:0 0 10px">Protect up to ${E.protect}. ${t.name === (L.teams[info.me] || {}).name ? "You" : esc(t.name)} can lose up to ${E.lose} of the rest.${own ? "" : " These are the most valuable players, protected until a choice is made."}${L.settings.dynasty ? "" : " Players who can't be kept can't be taken either."}</p>
      <form class="exp-pf"><ul class="seatl kp">${pool.map((p) => `<li class="kp-r${ok.has(p.id) ? "" : " kp-no"}"><label class="check kp-who"><input type="checkbox" name="p" value="${esc(p.id)}"${cur.has(p.id) ? " checked" : ""}${ok.has(p.id) ? "" : " disabled"}><span class="ell"><b>${esc(p.n)}</b><small>${esc(S.positions(p)[0] || "")} ${esc(p.t || "")}${p.rank ? `, #${p.rank}` : ""}</small></span></label></li>`).join("")}</ul>
      <p class="kp-why" role="status"></p><div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Save</button></div></form>`, (fd) => {
      const r = Z.expansionProtect(L, teamId, fd.getAll("p"));
      if (!r.ok) { U.toast(r.why, true); return false; }
      push(); setTimeout(() => app.refresh(), 0);
      U.toast(`${teamId === info.me ? "Protected" : `${t.name}: protected`} ${fd.getAll("p").length}.`);
    }, { wide: true });
    const f = $(".exp-pf"); if (!f) return;
    const draw = () => { const n = f.querySelectorAll("input[name=p]:checked").length; $(".kp-why", f).innerHTML = n > E.protect ? `<b class="loss">That's ${n}. Protect up to ${E.protect}.</b>` : `${n} of ${E.protect} protected.`; const go = f.querySelector(".btn.go"); if (go) go.disabled = n > E.protect; };
    f.addEventListener("change", draw); draw();
  }
  // a new team's wish list: the pool on the left (tap to add), the ranked list on the right (move up, down, out)
  function expansionListDialog(k) {
    const E = expE(); if (!E || E.result || !E.teams[k]) return;
    const ctx = lctx(), pool = Z.expansionPool(L, ctx), byId = new Map(pool.map((x) => [x.pid, x]));
    // anyone on the list who's protected now is kept on it (protections can change before the run) but flagged
    let list = ((E.lists || {})[k] || []).slice(), q = "";
    const who = (pid) => { const p = ctx.byId[pid] || {}, x = byId.get(pid), own = x ? x.from : L.rosters.findIndex((r) => r.includes(pid)); return { n: p.n || pid, pos: S.positions(p)[0] || "", rank: p.rank, from: own >= 0 ? L.teams[own].name : "", out: !x }; };
    U.dialog(`<h3>Wish list: ${esc(E.teams[k].name)}</h3>
      <p class="muted" style="margin:0 0 10px">${E.teams[k].name} takes ${E.take}. At each of its picks it takes the highest player on this list who's still there and whose team can still lose one. Past the list, it takes the best player left.</p>
      <div class="exp-wl"><div class="exp-wl-c"><label class="sr" for="exp-q">Find a player</label><input id="exp-q" type="search" placeholder="Find a player or team" autocomplete="off"><ul class="seatl exp-pool"></ul></div>
        <div class="exp-wl-c"><b class="small">Ranked</b><ol class="seatl exp-rank"></ol><p class="ps exp-none">Nobody yet. Tap a player to add him.</p></div></div>
      <form class="acts exp-lf"><button type="button" class="btn ghost" data-wl-clear>Clear</button><span class="grow"></span><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Save</button></form>`, () => {
      const r = Z.expansionList(L, k, list);
      if (!r.ok) { U.toast(r.why, true); return false; }
      push(); setTimeout(() => app && app.refresh(), 0);
      U.toast(list.length ? `${E.teams[k].name}: ${list.length} ranked.` : `${E.teams[k].name} takes the best player left.`);
    }, { wide: true });
    const box = $(".exp-wl"); if (!box) return;
    const line = (pid) => { const w = who(pid); return `<span class="ell"><b>${esc(w.n)}</b><small>${esc(w.pos)}${w.rank ? ` #${w.rank}` : ""}${w.from ? `, ${esc(w.from)}` : ""}${w.out ? ` <span class="tag loss">Protected now</span>` : ""}</small></span>`; };
    const draw = () => {
      const on = new Set(list), qq = q.toLowerCase();
      const avail = pool.filter((x) => !on.has(x.pid)).filter((x) => { if (!qq) return true; const w = who(x.pid); return w.n.toLowerCase().includes(qq) || w.from.toLowerCase().includes(qq) || w.pos.toLowerCase() === qq; }).slice(0, 80);
      $(".exp-pool", box).innerHTML = avail.map((x) => `<li><button type="button" class="btn sm ghost exp-add" data-wl-add="${esc(x.pid)}" aria-label="Add ${esc(who(x.pid).n)}">+</button>${line(x.pid)}</li>`).join("") || `<li class="ps">No players match.</li>`;
      $(".exp-rank", box).innerHTML = list.map((pid, i) => `<li><span class="num">${i + 1}</span>${line(pid)}<span class="exp-mv"><button type="button" class="btn sm ghost" data-wl-up="${i}" aria-label="Move up"${i ? "" : " disabled"}>&uarr;</button><button type="button" class="btn sm ghost" data-wl-down="${i}" aria-label="Move down"${i < list.length - 1 ? "" : " disabled"}>&darr;</button><button type="button" class="btn sm ghost" data-wl-rm="${i}" aria-label="Remove">&times;</button></span></li>`).join("");
      $(".exp-none", box).style.display = list.length ? "none" : "";
    };
    box.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      const d = b.dataset;
      if (d.wlAdd) list.push(d.wlAdd);
      else if (d.wlUp) { const i = +d.wlUp; [list[i - 1], list[i]] = [list[i], list[i - 1]]; }
      else if (d.wlDown) { const i = +d.wlDown; [list[i + 1], list[i]] = [list[i], list[i + 1]]; }
      else if (d.wlRm) list.splice(+d.wlRm, 1);
      else return;
      draw();
    });
    $("#exp-q", box).addEventListener("input", (e) => { q = e.target.value.trim(); draw(); });
    const clr = document.querySelector(".exp-lf [data-wl-clear]");
    if (clr) clr.addEventListener("click", () => { list = []; draw(); });
    draw();
  }
  function expansionRun() {
    const E = expE(); if (!E) return;
    const missing = L.teams.filter((t) => !(E.protects && E.protects[t.id])).length;
    U.confirm("Run the expansion draft?", `The new teams take ${E.take * E.teams.length} players in a snake order drawn at random.${missing ? ` ${missing} team${missing > 1 ? "s haven't" : " hasn't"} set protections, so ${missing > 1 ? "their" : "its"} most valuable players are protected.` : ""} You can undo it until next season starts.`, "Run it", () => {
      const r = Z.expansionRun(L, lctx(), Math.floor(Math.random() * 2 ** 31) || 1, now());
      if (!r.ok) { U.toast(r.why, true); return; }
      push(); setTimeout(() => app && app.refresh(), 0);
      U.toast(`Done. ${E.teams.map((t) => t.name).join(" and ")} ${E.teams.length > 1 ? "have" : "has"} ${E.take} player${E.take > 1 ? "s" : ""}${E.teams.length > 1 ? " each" : ""}.`);
    });
  }
  function nextSeasonCard() { return expansionCard() + nextSeasonCard0(); }
  function nextSeasonCard0() {
    if (!seasonOver()) return "";
    if (pyrOn()) return pyramidNextCard();
    const k = L.settings.keepers || 0;
    if (k && !L.next) return `<div class="card"><div class="mod-h"><h2>${midSeason() ? "The redraft" : "Next season"}</h2></div><div class="bd stack"><p class="small" style="margin:0">${midSeason() ? `The first half is over${L.halves && L.halves.champ != null ? `, and ${esc(L.teams[L.halves.champ].name)} won it` : ""}. Open keeper picks with a deadline: every manager gets an email and picks up to ${k} to carry through the redraft.` : `The season is over. Open keeper picks with a deadline: every manager gets an email and picks up to ${k}.`}</p><div><button class="btn go" data-live="open-keepers">Open keeper picks</button></div></div></div>`;
    return `${k && L.next ? keeperTracker() : ""}<div class="card"><div class="mod-h"><h2>${midSeason() ? "The redraft" : "Next season"}</h2></div><div class="bd stack">
      <p class="small" style="margin:0">${L.settings.dynasty ? `The season is over. Starting next season saves this one to the league's history. Every roster carries over, and a ${L.settings.dynasty.rounds}-round rookie and free agent draft opens, worst team first${G.pickRounds(L) ? ", with traded picks going to the teams that hold them" : ""}. Until then, trades stay open.` : midSeason() ? `The first half is over${L.halves && L.halves.champ != null ? `: ${esc(L.teams[L.halves.champ].name)} won it and has a place in the final` : ""}. Starting the redraft saves the first half to the league's history and opens a new draft room${k ? " with the keepers on the board" : ""}, worst team first. The second half starts the week the draft ends.` : `The season is over. Starting next season saves this one to the league's history and opens a new draft room${k ? " with the keepers on the board" : ""}.`}</p>
      ${expiringHtml()}
      ${L.settings.dynasty ? "" : L.settings.draftOrder === "lottery" ? lotteryLine() : `<p class="small" style="margin:0"><b>Draft order:</b> ${L.nextOrder ? `set by you, ${esc(L.teams[L.nextOrder[0]].name)} first` : "worst to first, unless you set it"}. <button type="button" class="btn sm ghost" data-live="draft-order">${L.nextOrder ? "Change" : "Set the order"}</button></p>`}
      ${practiceLine()}
      <div><button class="btn go" data-live="new-season">${midSeason() ? "Start the redraft" : "Start next season's draft"}</button></div></div></div>`;
  }
  /* The commissioner's keeper tracker: the clock to the deadline, who's in and who isn't, each team's keepers with the
     round each lands in (and the year he's being kept), anything that breaks the rules, what the deadline rule would
     keep for a team that misses it, and a copy for the league's keeper sheet. */
  function keeperRows() {
    const ctx = lctx(), picks = (L.next && L.next.picks) || {}, list = (L.next && L.next.list) || {}, auto = L.next && L.next.missed === "auto";
    return L.teams.map((t) => {
      const ks = picks[t.id], seat = info.seats[t.id];
      const state = ks ? "in" : seat == null ? "open" : keepLocked() ? "missed" : "waiting";
      // a team with no picks: its best values, as the deadline rule would keep them or as a starting point for you
      const pids = ks || Z.autoKeepers(L, ctx, t.id);
      const plan = Z.keeperPlan(L, t.id, pids);
      const bySelf = new Set((list[t.id] || []).filter((r) => r[3]).map((r) => r[0]));
      const rows = (plan.rows || []).map((r) => ({ pid: r.pid, n: (ctx.byId[r.pid] || {}).n || r.pid, round: r.round != null ? r.round : r.cost.round, moved: !!r.moved, year: r.cost.year || null, label: r.cost.label, star: bySelf.has((ctx.byId[r.pid] || {}).n) }))
        .sort((a, b) => (a.round == null ? 99 : a.round) - (b.round == null ? 99 : b.round));
      return { t, seat, state, ks: !!ks, rows, why: ks && !plan.ok ? plan.why : "", auto };
    });
  }
  // Teams that haven't picked keepers, and what happens to them when next season starts (season.js keepersOf): they
  // keep nobody, or their best values when the league says so (L.next.missed "auto", or picks never opened)
  function keeperGapNote() {
    const n = L.teams.length, picked = L.teams.filter((t) => L.next && L.next.picks && L.next.picks[t.id] != null).length, miss = n - picked;
    if (!miss) return "";
    const auto = !L.next || L.next.missed !== "none", due = keepDue();
    const when = due ? new Date(due).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";
    return ` ${miss === n ? "No team has" : `${miss} of ${n} teams haven't`} picked keepers${due && keepLocked() ? ` (picks closed ${when})` : ""}, so ${miss === 1 ? "that team keeps" : "they keep"} ${auto ? `${miss === 1 ? "its" : "their"} best values automatically` : "nobody"}.${auto ? "" : " To give them time, move the keeper deadline later first (Deadline, on the Keeper tracker)."}`;
  }
  function keeperTracker() {
    const k = L.settings.keepers, rs = keeperRows(), due = keepDue(), lock = keepLocked();
    const inN = rs.filter((r) => r.state === "in").length, waiting = rs.filter((r) => r.state === "waiting"), bad = rs.filter((r) => r.why), open = rs.filter((r) => r.state === "open");
    const left = due && !lock ? due - now() : 0;
    const span = left >= 864e5 ? `${Math.floor(left / 864e5)} day${left >= 2 * 864e5 ? "s" : ""}${Math.floor((left % 864e5) / 36e5) ? `, ${Math.floor((left % 864e5) / 36e5)} hr` : ""}` : left >= 36e5 ? `${Math.floor(left / 36e5)} hr ${Math.floor((left % 36e5) / 6e4)} min` : `${Math.max(1, Math.floor(left / 6e4))} min`;
    const tag = (r) => r.state === "in" ? `<span class="tag win">In${r.rows.length < k ? `, ${r.rows.length} of ${k}` : ""}</span>` : r.state === "open" ? `<span class="tag">Open seat</span>` : r.state === "missed" ? `<span class="tag loss">Missed it</span>` : `<span class="tag gold">Not in yet</span>`;
    const chip = (x, ghost) => `<span class="kt-k${ghost ? " gh" : ""}${x.moved ? " mv" : ""}" title="${esc(x.moved ? `Moved up a round by the same-round rule` : x.label || "")}">${esc(x.n)}${x.star ? "*" : ""} <b>${x.round != null ? `Rd ${x.round}` : esc(x.label)}</b>${x.year > 1 ? `<em>yr ${x.year}</em>` : ""}</span>`;
    const keepCell = (r) => r.state === "in" ? (r.rows.length ? r.rows.map((x) => chip(x)).join("") : `<span class="ps">Keeping nobody</span>`)
      : `<span class="ps kt-if">${r.auto ? (r.state === "waiting" ? "If they miss it, keeps:" : "Keeps:") : r.state === "open" ? "Best values:" : r.state === "missed" ? "Keeps nobody. Best values were:" : "Misses it, keeps nobody. Best values:"}</span>${r.rows.map((x) => chip(x, true)).join("") || `<span class="ps">none worth keeping</span>`}`;
    const row = (r) => `<tr class="${r.state}"><td class="kt-team">${U.teamAv(r.t, "sm")}<span><b>${esc(r.t.name)}</b><small class="ps">${r.seat != null ? esc(r.seat) : "No manager"}</small></span></td><td>${tag(r)}</td><td class="kt-ks">${keepCell(r)}${r.why ? `<div class="kt-why"><b>Breaks the rules:</b> ${esc(r.why)}.</div>` : ""}</td><td class="r"><button type="button" class="btn sm ghost" data-kp-team="${r.t.id}">${r.ks ? "Change" : "Set"}</button></td></tr>`;
    const order = { waiting: 0, missed: 1, in: 2, open: 3 };
    const sorted = rs.slice().sort((a, b) => (b.why ? 1 : 0) - (a.why ? 1 : 0) || order[a.state] - order[b.state] || a.t.name.localeCompare(b.t.name));
    return `<div class="card kt"><div class="mod-h"><h2>Keeper tracker</h2><span class="grow"></span><button type="button" class="btn sm" data-live="keeper-copy">Copy for the keeper sheet</button><button type="button" class="btn sm" data-live="open-keepers">Deadline</button></div><div class="bd stack">
      <div class="kt-top"><div class="kt-clock${lock ? " done" : left < 864e5 ? " hot" : ""}"><small>${lock ? "Locked" : "Keepers lock"}</small><b>${due ? esc(whenTxt(due)) : "No deadline"}</b>${due && !lock ? `<span>${span} from now</span>` : ""}</div>
        <div class="kt-prog"><small>Teams in</small><b>${inN} of ${rs.length}</b><i style="--w:${Math.round((inN / rs.length) * 100)}%"></i></div></div>
      ${waiting.length && !lock ? `<p class="small" style="margin:0"><b>Still to pick:</b> ${waiting.map((r) => esc(r.t.name)).join(", ")}. ${L.next.reminded ? "They got a reminder a day out." : "They get an email reminder a day before it locks."}</p>` : ""}
      ${open.length && !lock ? `<p class="small" style="margin:0"><b>${open.length} team${open.length > 1 ? "s have" : " has"} no manager</b>, so nobody will pick for ${open.length > 1 ? "them" : "it"}. Set ${open.length > 1 ? "their" : "its"} keepers yourself${L.next.missed === "auto" ? ", or the deadline rule keeps the best values" : " before the deadline, or they keep nobody"}.</p>` : ""}
      ${bad.length ? `<p class="small kt-bad" style="margin:0"><b>${bad.length} team${bad.length > 1 ? "s break" : " breaks"} the rules</b> and need${bad.length > 1 ? "" : "s"} a fix before the draft.</p>` : ""}
      <div class="table-wrap"><table class="t kt-t"><thead><tr><th>Team</th><th>Status</th><th>Keepers, by the round each lands in</th><th></th></tr></thead><tbody>${sorted.map(row).join("")}</tbody></table></div>
      <p class="ps" style="margin:0">* set by you. A red round moved up under the same-round rule. ${L.next.missed === "auto" ? "Faded keepers are what the deadline rule keeps for a team that misses it." : "Faded keepers are each team's best values, a starting point when you set them; a team without picks at the deadline keeps nobody."}</p></div></div>`;
  }
  // the keepers as rows for the league's Google sheet: team, player, round, year kept, and * when the commissioner set it
  function keeperSheet() {
    const lines = [["Team", "Player", "Round", "Year", "Set by commissioner"].join("\t")];
    for (const r of keeperRows()) {
      if (r.state !== "in" && (!r.auto || r.state === "waiting")) { lines.push([r.t.name, r.state === "open" ? "(no manager, not set)" : r.state === "missed" ? "(missed the deadline)" : "(not in yet)", "", "", ""].join("\t")); continue; }
      for (const x of r.rows) lines.push([r.t.name, x.n, x.round != null ? x.round : x.label, x.year || "", x.star ? "*" : ""].join("\t"));
    }
    return lines.join("\n");
  }
  async function copyKeepers() {
    const txt = keeperSheet();
    try { await navigator.clipboard.writeText(txt); U.toast("Copied. Paste it into the keeper sheet."); }
    catch (e) { U.dialog(`<h3>Keepers for the sheet</h3><p class="small muted" style="margin:0 0 8px">Copy this and paste it into the sheet: it splits into columns.</p><textarea rows="14" style="width:100%;font:12px ui-monospace,monospace" readonly>${esc(txt)}</textarea><div class="acts"><button type="button" class="btn" data-close>Close</button></div>`); }
  }
  // Hard Cap dynasty: contracts that run out this season. Each one is re-signed (his rights held into next season,
  // at his new real deal, the minimum until it's out) unless his manager lets him go into the rookie and free agent
  // draft. Managers set their own; the commissioner can set anyone's. Bots let go of anyone they wouldn't roster.
  function expiringHtml() {
    if (!L.settings.hardCap || !L.settings.dynasty) return "";
    const ctx = lctx(), go = new Set(((L.next && L.next.letGo) || []).map(String));
    const mineOnly = !info.commish;
    const teams = L.teams.filter((t) => !mineOnly || t.id === info.me);
    const rows = teams.flatMap((t) => L.rosters[t.id].map((pid) => ctx.byId[pid]).filter((p) => S.expiring(p)).map((p) => [t, p]));
    if (!rows.length) return `<p class="small" style="margin:0"><b>Contracts:</b> ${mineOnly ? "none of yours run out" : "nobody's contract runs out"} this season.</p>`;
    const can = (t) => info.commish || t.id === info.me;
    return `<div class="stack" style="gap:6px"><p class="small" style="margin:0"><b>Expiring contracts.</b> Checked players are re-signed at their new real deal (the ${S.money(L.settings.hardCap.min)} minimum until it's out). Uncheck to let one go into the draft.</p>
      <ul class="seatl hc-exp">${rows.map(([t, p]) => `<li><label class="check grow"><input type="checkbox" data-hc-keep="${esc(p.id)}"${go.has(String(p.id)) ? "" : " checked"}${can(t) ? "" : " disabled"}><span><b>${esc(p.n)}</b><small>${esc(t.name)} · ${S.money(p.sal)} this season${p.rank ? ` · #${p.rank}` : ""}</small></span></label></li>`).join("")}</ul></div>`;
  }
  // before the draw: each lottery team's chance at the first pick, worst record first
  function lotteryOdds() {
    try {
      const sm = G.summary(L), po = Math.min(L.settings.playoffTeams || 0, L.teams.length);
      const pool = sm.standings.slice().sort((a, b) => a.place - b.place).map((r) => r.team).slice(po).reverse();
      const w = pool.map((t, i) => (L.settings.lotteryOdds === "equal" ? 1 : pool.length - i)), tot = w.reduce((a, b) => a + b, 0);
      return `<ol class="lot-o">${pool.map((t, i) => `<li>${U.teamAv(L.teams[t], "sm")}<span>${esc(L.teams[t].name)}</span><small>${Math.round((w[i] / tot) * 1000) / 10}% for the 1st pick</small></li>`).join("")}</ol>`;
    } catch (e) { return ""; }
  }
  // settings.draftOrder "lottery": the commissioner runs the draw once, and everyone sees how it came out
  function lotteryLine() {
    const lt = L.lottery;
    if (!lt || !L.nextOrder) return lotteryOdds() + `<p class="small" style="margin:0"><b>Draft order:</b> a lottery for the ${L.teams.length - Math.min(L.settings.playoffTeams || 0, L.teams.length)} teams that missed the playoffs (${L.settings.lotteryOdds !== "equal" ? "weighted toward the worst records" : "equal odds"}), then the playoff teams in reverse order of finish. <button type="button" class="btn sm go" data-live="lottery">Run the lottery</button></p>`;
    return `<div class="stack" style="gap:6px"><p class="small" style="margin:0"><b>Draft order:</b> set by the lottery ${esc(U.ago(lt.at, now()))}. <button type="button" class="btn sm ghost" data-live="draft-order">Adjust</button></p><ol class="lot-o">${L.nextOrder.map((t, i) => `<li${i < lt.drawn.length ? ` class="lot"` : ""}>${U.teamAv(L.teams[t], "sm")}<span>${esc(L.teams[t].name)}</span>${i < lt.drawn.length ? `<small>Lottery</small>` : ""}</li>`).join("")}</ol></div>`;
  }
  function runLottery() {
    U.confirm("Run the draft lottery?", "It draws the order for every team that missed the playoffs, saves it for the whole league and shows how it came out. You can still adjust the order after.", "Run it", () => {
      const r = G.draftLottery(L, Math.random, now());
      if (!r.ok) { U.toast(r.why, true); return; }
      push(); if (app) app.refresh();
      U.toast(`${L.teams[r.order[0]].name} picks first.`);
    });
  }
  async function newSeason() {
    if (pyrOn()) return pyramidNewSeason();
    // a league with a prospect pool gets this year's board, keeping last year's prospects who are still on a roster
    let extra = null;
    if (L.settings.prospects || (L.extraPlayers || []).some((x) => x.pro)) {
      const get = (u) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      const fresh = await S.prospectPool(info.sport, (L.settings.prospects || {}).pool, V, get).catch(() => []);
      if (fresh.length) extra = S.refreshProspects(fresh, L.extraPlayers || D.extraPlayers || [], new Set(L.rosters.flat()));
    }
    const D2 = Z.nextDraft(L, lctx(), sport, (L.next && L.next.picks) || {}, { now: now(), extraPlayers: extra });
    // part of an all-sport league: the next draft waits for the sport's next real season, as the first one did
    // (fantasy-kit/multi.js plan); the commissioner can still move it on the all-sport league's Schedule tab
    if (info.club && window.FK.multi) {
      const p = window.FK.multi.plan(info.sport, D2.season, now());
      if (p.wait && p.draftAt) { D2.season = Object.assign({}, D2.season || {}, { weeks: p.weeks, deadline: p.deadline, waitFor: p.label }); D2.startAt = p.draftAt; }
    }
    const evs = events(clone({ draft: D, league: L }), { draft: D2, league: null });
    const r = await C.rpc("fk_new_season", { p_id: id, p_version: version, p_draft: D2, p_summary: Z.summary(L), p_events: evs }).catch((e) => ({ error: e.message }));
    if (r.error === "stale") { U.toast("Someone else saved first. Try again.", true); version = -1; pull(); return; }
    if (r.error) { U.toast(r.error, true); return; }
    version = r.version; D = D2; L = null; base = clone({ draft: D, league: null });
    app = null; mount();
    U.toast(D2.half === 2 ? "The redraft room is open." : "Next season's draft room is open.");
  }
  /* ---------- commissioner tools ---------- */
  const opt = (v, l, cur) => `<option value="${esc(v)}"${String(v) === String(cur) ? " selected" : ""}>${esc(l)}</option>`;
  /* The commissioner's tools in five sections (the league app's sub-nav): an overview with what needs doing and every
     tool a click away, then the season, the managers, the rules and look, and rosters and trades.
     x.contacts(): the league app's manager emails card, shown under Managers. */
  function commishTools(sub, x = {}) {
    const card = (title, body, btn, cls = "") => `<div class="card${cls ? " " + cls : ""}"><div class="mod-h"><h2>${title}</h2></div><div class="bd stack">${body}${btn ? `<div class="row" style="flex-wrap:wrap">${btn}</div>` : ""}</div></div>`;
    const s = L ? L.settings : {};
    const trades = L ? L.trades.filter((t) => t.status === "accepted").slice(-12).reverse() : [];
    const sec = ["home", "season", "managers", "rules", "rosters"].includes(sub) ? sub : "home";
    const head = (t, sub2) => `<div class="head"><h1 class="disp">${t}</h1><span class="ps">${sub2}</span></div>`;
    const noteCard = L ? card("Note to the league", `<p class="small" style="margin:0">Pinned at the top of the league's front page for everyone: a deadline, a rule change, a reminder.${(L.notes || []).length ? ` The current note went up ${esc(U.ago(L.notes[L.notes.length - 1].at, now()))}.` : ""}</p>`, `<button class="btn" data-cm="note">${(L.notes || []).length ? "Change the note" : "Post a note"}</button>${(L.notes || []).length ? `<button class="btn ghost" data-cm="unnote">Take it down</button>` : ""}`) : "";
    const inviteCard = card("Invite and dues", `<p class="small" style="margin:0">${openSeats() ? `${openSeats()} team${openSeats() > 1 ? "s are" : " is"} open. ` : "Every team has a manager. "}Anyone with the invite link can sign in and take an open team, even mid-season.${duesOn() ? ` Dues: ${paidN()} of ${docTeams().length} paid.` : ""}</p>`, `<button class="btn go" data-live="invite">Invite managers</button><button class="btn" data-live="dues">${duesOn() ? "Dues" : "Set up dues"}</button>`);
    const rulesCard = L ? card("League rules", `<dl class="kv"><dt>Waivers</dt><dd>${s.waivers === "rolling" ? "Rolling priority" : `FAAB, $${s.faab}`}, ${G.waiverDays(L)} business day${G.waiverDays(L) === 1 ? "" : "s"}${G.gameLockOn(L) ? ", locked once his game starts" : ""}</dd><dt>Trades</dt><dd>${s.trades === false ? "Off" : `${s.deadline ? `Deadline after week ${s.deadline}` : "No deadline"}, ${{ none: "no review", counter: `${s.reviewHours}-hour counter window`, commish: "commissioner review", vote: "league vote" }[s.tradeReview] || "league review"}${s.tradeMax ? `, ${s.tradeMax}-for-${s.tradeMax} at most` : ""}${s.keepers || s.dynasty ? `, picks ${s.pickTrades === "always" || s.pickTrades === true ? "any time" : s.pickTrades ? "in the offseason" : "never"}` : ""}${s.waivers === "faab" ? `, FAAB ${s.faabTrades === false ? "can't" : "can"} be traded` : ""}`}</dd><dt>Playoffs</dt><dd>${s.playoffTeams ? `${s.playoffTeams} teams${s.reseed ? ", reseeded" : ""}` : "None"}</dd><dt>Rosters</dt><dd>${s.bench} bench, ${s.ir || 0} IR${s.maxAdds ? `, ${s.maxAdds} pickups a week` : ""}${s.minIP ? `, ${s.minIP} innings a week` : ""}${s.minGoalieGames ? `, ${s.minGoalieGames} goalie appearances a week` : ""}${s.daily ? ", daily lineups" : ""}</dd>${s.keepers ? `<dt>Keepers</dt><dd>Up to ${s.keepers}</dd>` : ""}${s.keepers || s.dynasty ? `<dt>Draft order</dt><dd>${s.draftOrder === "lottery" ? `Lottery for non-playoff teams${s.lotteryOdds === "equal" ? ", equal odds" : ", weighted"}` : "Worst to first"}</dd>` : ""}</dl>`, `<button class="btn" data-cm="rules">Edit rules</button>`) : "";
    const lookCard = L ? card("League look", `<div class="row" style="gap:14px;align-items:center">${U.leagueCrest(U.leagueBrand(L.name, s.brand), "lg")}<p class="small" style="margin:0">The league's colors and the letters on its banner, at the top of the league's front page and in everyone's list of leagues.</p></div>`, `<button class="btn" data-cm="look">Change the look</button>`) : "";
    const teamsCard = L ? card("Teams", `<p class="small" style="margin:0">Rename teams, set FAAB and the waiver order${L.divs ? ", and rename or rearrange the divisions" : ""}.</p>`, `<button class="btn" data-cm="teams">Edit teams</button>`) : "";
    const movesCard = L ? card("Move a player", `<p class="small" style="margin:0">Move any player to another team or to free agency. Roster limits don't stop you; a team left over the limit has to cut.</p>`, `<button class="btn" data-cm="move">Move a player</button>`) : "";
    const tradesCard = L ? card("Reverse a trade", trades.length ? `<ul class="seatl">${trades.map((t) => `<li><span class="grow"><b>${esc(teamName(t.from))} &#8644; ${esc(teamName(t.to))}</b><small>${esc([].concat(t.get, t.give).map((x2) => (byId[x2] ? byId[x2].n : "?")).join(", "))}${(t.pickGive || []).length + (t.pickGet || []).length ? ", plus picks" : ""}, ${esc(U.ago(t.done || t.at, now()))}</small></span><button type="button" class="btn sm ghost" data-cm-rev="${t.id}">Reverse</button></li>`).join("")}</ul>` : `<p class="small" style="margin:0">No trades yet. When one goes through, you can reverse it here if every player is still where it sent him.</p>`) : "";
    const danger = `<div class="card danger"><div class="mod-h"><h2>Delete the league</h2></div><div class="bd stack"><p class="small" style="margin:0">Deletes the league for everyone: teams, history and chat. You can't undo it.</p><div><button class="btn warn" data-cm="delete">Delete the league</button></div></div></div>`;
    if (sec === "season") return head("Season", seasonOver() ? (midSeason() ? "The first half is over: keepers, the redraft order and the redraft." : "The season is over: keepers, next season's draft order and the draft.") : `Week ${L ? L.week : 1}${L ? ` of ${G.totalWeeks(L)}` : ""}.`) + `<div class="stack">${nextSeasonCard() || (L ? card("This season", `<p class="small" style="margin:0">The season is on. Once the final is played, keeper picks, the draft order and next season's draft open here.</p>`) : "")}${noteCard}</div>`;
    if (sec === "managers") return head("Managers", `${docTeams().length - openSeats()} of ${docTeams().length} teams have a manager.`) + `<div class="cols2">${inviteCard}<div class="card"><div class="mod-h"><h2>Who has each team</h2></div><div class="bd">${seatList()}</div></div></div>${x.contacts ? x.contacts() : ""}`;
    if (sec === "rules") return head("Rules and look", "How the league runs, and how it looks.") + `<div class="cols2">${rulesCard}<div class="stack">${lookCard}${teamsCard}</div></div>${danger}`;
    if (sec === "rosters") return head("Rosters and trades", "Fix a roster or undo a trade. Every change shows up in the transactions.") + `<div class="cols2">${movesCard}${tradesCard}</div>`;
    // the overview: what needs doing now, then every tool
    const todo = [];
    if (L && seasonOver() && (s.keepers || 0) && !L.next) todo.push(["Open keeper picks", "Every manager gets an email and picks their keepers by a deadline.", `<a class="btn sm go" href="#commish/season">Open</a>`]);
    if (L && seasonOver() && L.next && !keepLocked()) { const picks = L.next.picks || {}, done = Object.keys(picks).length; todo.push([`Keepers: ${done} of ${L.teams.length} in`, L.next.due ? `They lock ${new Date(L.next.due).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.${done < L.teams.length ? ` Waiting on ${L.teams.length - done}.` : ""}` : "No deadline set yet.", `<a class="btn sm go" href="#commish/season">Keeper tracker</a>`]); }
    if (L && seasonOver() && s.draftOrder === "lottery" && !L.lottery && (!(s.keepers || 0) || L.next)) todo.push(["Run the draft lottery", "It sets next season's order for the teams that missed the playoffs.", `<a class="btn sm" href="#commish/season">Go</a>`]);
    if (openSeats()) todo.push([`${openSeats()} team${openSeats() > 1 ? "s" : ""} without a manager`, "Send the invite link, or email each manager his team.", `<a class="btn sm go" href="#commish/managers">Invite</a>`]);
    if (duesOn() && paidN() < docTeams().length) todo.push([`Dues: ${docTeams().length - paidN()} still to pay`, `${paidN()} of ${docTeams().length} paid.`, `<button class="btn sm" data-live="dues">Dues</button>`]);
    if (L) { const rv = L.trades.filter((t) => t.status === "review").length; if (rv) todo.push([`${rv} trade${rv > 1 ? "s" : ""} under review`, s.tradeReview === "commish" ? "You decide: let it through or veto it." : "The league is reviewing it.", `<a class="btn sm" href="#team/trades/all">Review</a>`]); }
    const tile = (t, d, act) => `<div class="cm-tile"><b>${t}</b><small>${d}</small>${act}</div>`;
    const tiles = [
      tile("League name", esc(info.name || ""), `<button class="btn sm" data-cm="name">Rename</button>`),
      tile("Note to the league", "Pin a message on the front page", `<button class="btn sm" data-cm="note">${(L && (L.notes || []).length) ? "Change" : "Post"}</button>`),
      tile("Invite managers", openSeats() ? `${openSeats()} open team${openSeats() > 1 ? "s" : ""}` : "Every team is taken", `<button class="btn sm" data-live="invite">Invite</button>`),
      tile("Dues", duesOn() ? `${paidN()} of ${docTeams().length} paid` : "Not set up", `<button class="btn sm" data-live="dues">${duesOn() ? "Open" : "Set up"}</button>`),
      L ? tile("Rules", "Waivers, trades, playoffs, rosters", `<button class="btn sm" data-cm="rules">Edit</button>`) : "",
      L ? tile("League look", "Colors and banner letters", `<button class="btn sm" data-cm="look">Change</button>`) : "",
      L ? tile("Teams", "Names, FAAB, waiver order", `<button class="btn sm" data-cm="teams">Edit</button>`) : tile("Team names", "Rename any team before the draft", `<button class="btn sm" data-cm="dteams">Edit</button>`),
      tile("Player list", S.listOf(L || D) ? esc(S.listLabel(L || D)) : "Everyone can be drafted", `<button class="btn sm" data-cm="plist">Edit</button>`),
      L ? tile("Move a player", "To another team or free agency", `<button class="btn sm" data-cm="move">Move</button>`) : "",
      L ? tile("Reverse a trade", trades.length ? `${trades.length} recent` : "None yet", `<a class="btn sm" href="#commish/rosters">Open</a>`) : "",
      L && seasonOver() ? tile(midSeason() ? "The redraft" : "Next season", "Keepers, draft order, the draft", `<a class="btn sm" href="#commish/season">Open</a>`) : "",
    ].join("");
    return head("Commissioner", "Every change here saves for the whole league and shows up in its transactions.") + `<div class="stack">
      ${todo.length ? `<div class="card cm-todo"><div class="mod-h"><h2>Needs you</h2><span class="ps">${todo.length} thing${todo.length > 1 ? "s" : ""}</span></div><ul class="seatl">${todo.map(([t, d, a2]) => `<li><span class="grow"><b>${esc(t)}</b><small>${esc(d)}</small></span>${a2}</li>`).join("")}</ul></div>` : `<div class="card cm-todo"><div class="bd"><p class="small" style="margin:0"><b>Nothing needs you right now.</b> Everything is in hand.</p></div></div>`}
      <div class="cm-tiles">${tiles}</div></div>`;
  }
  // commissioner changes save like any other move, as the commissioner
  const commishSave = (r, msg) => { if (!r || r.ok === false) { U.toast((r && r.why) || "That didn't work", true); return false; } push(); if (app) app.refresh(); if (msg) U.toast(msg); return true; };
  // the commissioner renames the league, before or after the draft: the name on the league list (fk_rename) and in the
  // league's own documents
  function nameDialog() {
    U.dialog(`<h3>Rename the league</h3><form class="stack"><div class="field"><label for="fk-lname">League name</label><input id="fk-lname" name="name" type="text" maxlength="40" required value="${esc(info.name || "")}" autocomplete="off"></div>
      <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Save the name</button></div></form>`, (fd) => {
      const name = String(fd.get("name") || "").trim().slice(0, 40);
      if (!name || name === info.name) return name ? undefined : false;
      setTimeout(async () => {
        const r = await C.rpc("fk_rename", { p_id: id, p_name: name }).catch((e) => ({ error: e.message }));
        if (!r || r.error) { U.toast((r && r.error) || "That didn't work", true); return; }
        info.name = r.name || name; if (D) D.name = info.name; if (L) L.name = info.name;
        document.title = `${info.name} | Draft Lab`;
        commishSave({ ok: true }, `The league is ${info.name} now.`);
      }, 0);
    });
  }
  // the commissioner's note: one pinned message on the front page (the last few are kept)
  function noteDialog() {
    const cur = (L.notes || [])[(L.notes || []).length - 1];
    U.dialog(`<h3>Note to the league</h3><form class="stack"><div class="field"><label for="fk-note">Everyone sees this at the top of the league's front page</label><textarea id="fk-note" name="note" rows="4" maxlength="600" required>${esc(cur ? cur.text : "")}</textarea></div><div class="acts"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn go">Post it</button></div></form>`, (fd) => {
      const text = String(fd.get("note") || "").trim().slice(0, 600);
      if (!text) return false;
      L.notes = (L.notes || []).concat([{ at: now(), text }]).slice(-5);
      commishSave({ ok: true }, "Posted for the league.");
    });
  }
  function rulesDialog() {
    const s = L.settings, started = now() >= L.start || L.week > 1, inPlayoffs = L.week > s.weeks, gl = G.isGuillotine(L);
    const medianOk = s.format === "h2h" && (s.tally || "game") === "game";
    const sel = (id, label, opts, cur) => `<div class="field"><label for="${id}">${label}</label><select id="${id}" name="${id}">${opts.map(([v, l]) => opt(v, l, cur)).join("")}</select></div>`;
    const n = L.teams.length;
    U.dialog(`<h3>League rules</h3><form class="stack">
      <div class="row3">
        ${gl ? "" : sel("waivers", "Waivers", [["faab", "FAAB bids"], ["rolling", "Rolling priority"]], s.waivers)}
        ${sel("waiverDays", "Dropped players clear after", [[0, "Right away"], [1, "1 business day"], [2, "2 business days"], [3, "3 business days"]], G.waiverDays(L))}
        ${sel("gameLock", "After a player's game starts", [["week", "Locked until next week"], ["off", "Free to add"]], G.gameLockOn(L) ? "week" : "off")}
        ${sel("maxAdds", "Pickups a week", [0, 1, 2, 3, 4, 5, 7, 10].map((x) => [x, x ? `Up to ${x}` : "No limit"]), s.maxAdds || 0)}
      </div>
      <div class="row3">
        ${sel("maxAddsSeason", "Pickups a season", [0, 10, 15, 20, 25, 30, 40, 50].map((x) => [x, x ? `Up to ${x}` : "No limit"]), s.maxAddsSeason || 0)}
        ${gl || s.waivers === "faab" ? sel("minBid", "Lowest bid", [[0, "$0 bids allowed"], [1, "$1"]], s.minBid || 0) : ""}
        ${gl || s.waivers === "faab" ? sel("waiverPrice", "The winner pays", [["first", "Their own bid"], ["second", "Second-highest bid + $1"]], s.waiverPrice || "first") : ""}
        ${gl ? "" : sel("waiverOrder", "Waiver order", [["rolling", "Rolling"], ["standings", "Reverse standings, weekly"]], s.waiverOrder || "rolling")}
      </div>
      <div class="row3">
        ${sel("bench", "Bench spots", [2, 3, 4, 5, 6, 7, 8, 10, 12].map((x) => [x, x]), s.bench)}
        ${sel("ir", "IR spots", [0, 1, 2, 3, 4, 5, 6].map((x) => [x, x || "None"]), s.ir || 0)}
        ${s.dynasty ? sel("taxi", "Taxi squad", [0, 1, 2, 3, 4, 5].map((x) => [x, x ? `${x} spot${x > 1 ? "s" : ""}` : "None"]), s.taxi || 0) : ""}
        ${gl ? "" : sel("trades", "Trades", [[1, "On"], [0, "Off"]], s.trades === false ? 0 : 1)}
      </div>
      ${gl ? "" : `<div class="row3">
        ${sel("deadline", "Trade deadline", [[0, "None"]].concat(Array.from({ length: Math.max(0, s.weeks - 1) }, (_, i) => [i + 1, `After week ${i + 1}`])), s.deadline || 0)}
        ${sel("tradeReview", "Trade review", [["vote", "The league votes"], ["commish", "The commissioner reviews"], ["counter", "Counter window: rival bids, no vetoes"], ["none", "None: trades go through"]], s.tradeReview)}
        ${sel("reviewHours", "Review lasts", [12, 24, 48, 72].map((x) => [x, `${x} hours`]), s.reviewHours || 24)}
      </div>
      <div class="row3">
        ${sel("tradeMax", "Trade size", [[0, "No limit"], [1, "1-for-1 at most"], [2, "2-for-2 at most"], [3, "3-for-3 at most"], [4, "4-for-4 at most"]], s.tradeMax || 0)}
        ${s.tradeReview === "vote" ? sel("vetoShare", "Votes to veto", [[0.34, "A third"], [0.5, "Half"], [0.67, "Two thirds"]], s.vetoShare || 0.5) : ""}
        ${s.keepers || s.dynasty ? sel("pickTrades", "Trade draft picks", [["offseason", "In the offseason only"], ["always", "Any time"], ["off", "Never"]], s.pickTrades === "always" || s.pickTrades === true ? "always" : s.pickTrades ? "offseason" : "off") : ""}
        ${s.waivers === "faab" ? sel("faabTrades", "Trade FAAB", [[1, "Yes, as part of a trade"], [0, "No"]], s.faabTrades === false ? 0 : 1) : ""}
      </div>
      ${s.tradeReview === "counter" ? `<p class="ps" style="margin:0">In the counter window any other team can bid for the same players, offering no more than the deal does. The selling team can take a bid; if it doesn't, the trade goes through when the window closes.</p>` : ""}`}
      ${gl ? "" : `<div class="row3">
        ${projFileLive && S.projOptions(projFileLive).length > 1 ? sel("proj", "Projections", [["auto", `${(S.projOptions(projFileLive).find((x) => x[0] === projFileLive.default) || [, "Default"])[1]} (default)`]].concat(S.projOptions(projFileLive).filter((x) => x[0] !== projFileLive.default)), s.proj || "auto") : ""}
        ${sport.key === "mlb" ? sel("elig", "Position eligibility", Object.entries(S.ELIG_PRESETS).map(([k2, [lab]]) => [k2, lab]), Object.keys(S.ELIG_PRESETS).find((k2) => JSON.stringify(S.ELIG_PRESETS[k2][1]) === JSON.stringify(s.elig || S.ELIG)) || "yahoo") : ""}
        ${sport.key === "mlb" && G.scoring(L, lctx()).type !== "points" ? sel("minIP", "Innings a week", [0, 10, 15, 20, 25, 30, 35, 40, 50].map((x) => [x, x ? `At least ${x}, or lose ERA and WHIP` : "No minimum"]), s.minIP || 0) : ""}
        ${sport.key === "nhl" && s.format !== "roto" && G.scoring(L, lctx()).type !== "points" ? sel("minGoalieGames", "Goalie appearances a week", [0, 1, 2, 3, 4, 5].map((x) => [x, x ? `At least ${x}, or lose goalie categories` : "No minimum"]), s.minGoalieGames || 0) : ""}
        ${L.settings.real || L.sport === "mlb" || L.sport === "nba" ? sel("daily", "Lineups", [["0", "Weekly: set once a week"], ["1", "Daily: set every day, each player locks at his game"]], s.daily ? "1" : "0") : ""}
        ${s.waivers === "faab" ? sel("showBids", "After waivers run, show", [["all", "Every bid on each player"], ["won", "Only the winning bid"]], s.showBids || "all") : ""}
        ${sel("draftOrder", "Next season's draft order", [["worst", "Worst to first"], ["lottery", "A lottery for non-playoff teams"]], s.draftOrder || "worst")}
        ${s.draftOrder === "lottery" ? sel("lotteryOdds", "Lottery odds", [["weighted", "Weighted toward the worst records"], ["equal", "Equal for every team"]], s.lotteryOdds || "weighted") : ""}
      </div>
      <div class="row3">
        ${medianOk ? sel("median", "Median game", [[0, "Off"], [1, "On"]], s.median ? 1 : 0) : ""}
        ${sel("bestBall", "Lineups", [[0, "Set each week"], [1, "Best ball"]], s.bestBall ? 1 : 0)}
        ${started || s.format === "roto" || s.format === "total" ? "" : sel("weeks", "Regular season", [6, 8, 10, 12, 13, 14, 15, 16, 17].concat(sport.key === "mlb" || sport.key === "nba" || sport.key === "nhl" ? [18, 19, 20, 21, 22, 23, 24] : []).map((x) => [x, `${x} weeks`]), s.weeks)}
      </div>
      ${inPlayoffs || s.format === "roto" || s.format === "total" ? `<p class="ps" style="margin:0">${s.format === "roto" || s.format === "total" ? "" : "The playoffs have started, so their rules are set."}</p>` : `<div class="row3">
        ${sel("playoffTeams", "Playoff teams", [0, 2, 3, 4, 6, 8, 10, 12, 16].filter((x) => x <= n).map((x) => [x, x ? `${x} teams` : "No playoffs"]), s.playoffTeams)}
        ${sel("playoffLegs", "Playoff rounds", [["1", "One week each"], ["final2", "Two-week final"], ["all2", "Two weeks each"]], s.playoffLegs || "1")}
        ${sel("consolation", "Also play", [["none", "Nothing else"], ["third", "A third-place game"], ["bracket", "A consolation bracket"]], s.consolation || "none")}
      </div>
      <div class="row3">${s.playoffTeams > 2 ? sel("reseed", "Each round", [[0, "A fixed bracket"], [1, "Reseed: best seed left plays the worst"]], s.reseed ? 1 : 0) : ""}
        ${s.playoffTeams >= 4 && G.scoring(L, lctx()).type === "points" ? sel("playoffFinal", "The final", [["game", "Head to head"], ["chase", "The chase: the last four, highest total wins"]], s.playoffFinal === "chase" ? "chase" : "game")
          + sel("chaseWeeks", "The chase lasts", [[1, "One week"], [2, "Two weeks"], [3, "Three weeks"]], s.chaseWeeks || 2) : ""}</div>`}`}
      <div class="row3">
        ${sel("bots", "Teams without a manager", [[1, "Bots run them"], [0, "Wait for their manager"]], s.bots === false ? 0 : 1)}
        <div class="field" style="grid-column:span 2"><label for="historyUrl">The league's own record book (optional)</label><input id="historyUrl" name="historyUrl" type="url" maxlength="200" placeholder="https://..." value="${esc(s.historyUrl || "")}"></div>
      </div>
      <p class="ps" style="margin:0">${started ? "The season has started, so its length and schedule are set. " : ""}Changes apply from now on; finished weeks keep their results${medianOk ? ", except that turning the median game on or off recounts every record" : ""}.</p>
      <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Save rules</button></div></form>`, (fd) => {
      const patch = {};
      for (const [k, v] of fd.entries()) if (k === "elig") patch[k] = (S.ELIG_PRESETS[v] || S.ELIG_PRESETS.yahoo)[1]; else patch[k] = ["trades", "median", "bestBall", "reseed", "bots", "daily", "faabTrades"].includes(k) ? v === "1" : k === "historyUrl" ? String(v).trim() : ["waivers", "tradeReview", "playoffLegs", "consolation", "waiverOrder", "waiverPrice", "gameLock", "draftOrder", "lotteryOdds", "showBids", "pickTrades", "proj"].includes(k) ? v : Number(v);
      const was = (k) => (k === "elig" ? s.elig || S.ELIG : k === "bots" ? s.bots !== false : k === "daily" ? !!s.daily : k === "historyUrl" ? s.historyUrl || "" : k === "trades" ? s.trades !== false : ["median", "bestBall", "reseed"].includes(k) ? !!s[k] : k === "draftOrder" ? s[k] || "worst" : k === "waiverPrice" ? s[k] || "first" : k === "waiverOrder" ? s[k] || "rolling" : k === "maxAddsSeason" ? s[k] || 0 : k === "lotteryOdds" ? s[k] || "weighted" : k === "showBids" ? s[k] || "all" : k === "proj" ? s[k] || "auto" : k === "pickTrades" ? (s[k] === "always" || s[k] === true ? "always" : s[k] ? "offseason" : "off") : k === "faabTrades" ? s[k] !== false : ["tradeMax", "minIP", "minGoalieGames"].includes(k) ? s[k] || 0 : s[k]);
      for (const k of Object.keys(patch)) if (JSON.stringify(patch[k]) === JSON.stringify(was(k))) delete patch[k];
      if (!Object.keys(patch).length) return;
      const r = G.setRules(L, patch, now());
      if (!commishSave(r, "Rules saved.")) return false;
    }, { wide: true });
  }
  // the league's own look: a color from the team palette and up to three letters for its banner crest
  function lookDialog() {
    const cur = U.leagueBrand(L.name, L.settings.brand), names = ["Blue", "Red", "Green", "Purple", "Orange", "Teal", "Pink", "Lime", "Slate", "Brown", "Pine", "Indigo"];
    U.dialog(`<h3>League look</h3><form class="stack lk-f">
      <div class="lk-prev" aria-hidden="true">${U.leagueCrest(cur, "lg")}</div>
      <fieldset class="lk-sw"><legend>Color</legend>${names.map((nm, i) => `<label class="lk-c" style="--c:var(--t${i})"><input type="radio" name="color" value="${i}"${i === cur.color ? " checked" : ""}><span title="${nm}"></span><b class="sr">${nm}</b></label>`).join("")}</fieldset>
      <label class="cm-l"><span>Letters on the banner (up to 3)</span><input type="text" name="letters" value="${esc(cur.letters)}" maxlength="3" autocomplete="off" style="text-transform:uppercase;width:8em"></label>
      <fieldset class="lk-own"><legend>Your own colors <span class="ps">(optional, these win over the swatch)</span></legend>
        <label class="lk-pick"><input type="checkbox" name="ownOn"${cur.hex || cur.bg ? " checked" : ""}> Use my own colors</label>
        <label class="lk-pick"><span>Banner and accent</span><input type="color" name="hex" value="${esc(cur.hex || "#1F7A3D")}"></label>
        <label class="lk-pick"><span>Masthead background</span><input type="color" name="bg" value="${esc(cur.bg || "#0F2A1B")}"></label></fieldset>
      <div class="acts"><button type="button" class="btn ghost" data-lk-reset>Use the default</button><span class="grow"></span><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Save the look</button></div></form>`, (fd) => {
      const letters = String(fd.get("letters") || "").replace(/[^A-Za-z0-9&]/g, "").slice(0, 3).toUpperCase();
      const auto = U.leagueBrand(L.name, null);
      const brand = { color: Number(fd.get("color")) };
      if (letters && letters !== auto.letters) brand.letters = letters;
      if (fd.get("ownOn")) { const hx = (v) => (/^#[0-9a-f]{6}$/i.test(v || "") ? v : null); if (hx(fd.get("hex"))) brand.hex = fd.get("hex"); if (hx(fd.get("bg"))) brand.bg = fd.get("bg"); }
      if (brand.color === auto.color && !brand.letters && !brand.hex && !brand.bg) delete L.settings.brand; else L.settings.brand = brand;
      setTimeout(() => commishSave({ ok: true }, "The league has its new look."), 0);
    });
    const f = $(".lk-f"); if (!f) return;
    const draw = () => { const own = f.ownOn.checked, b = { color: Number((f.querySelector("input[name=color]:checked") || {}).value || 0), letters: f.letters.value, hex: own ? f.hex.value : null, bg: own ? f.bg.value : null }; $(".lk-prev", f).innerHTML = U.leagueCrest(U.leagueBrand(L.name, b), "lg"); $(".lk-prev", f).style.background = b.bg || ""; };
    f.addEventListener("input", draw);
    f.querySelector("[data-lk-reset]").addEventListener("click", () => { const a = U.leagueBrand(L.name, null); f.letters.value = a.letters; const r = f.querySelector(`input[name=color][value="${a.color}"]`); if (r) r.checked = true; draw(); });
  }
  // before the draft: team names (a manager can also name his team when he joins)
  function draftTeamsDialog() {
    U.dialog(`<h3>Team names</h3><form class="stack"><div class="cm-teams">${D.teams.map((t, i) => `<div class="cm-team">${U.teamAv(t, "sm")}
        <label class="cm-l nm"><span>Team name</span><input type="text" name="n${i}" value="${esc(t.name)}" maxlength="28" required></label>
        <label class="cm-l"><span>Short</span><input type="text" name="a${i}" value="${esc(t.abbr || "")}" maxlength="4" class="ab"></label></div>`).join("")}</div>
      <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Save names</button></div></form>`, (fd) => {
      let changed = 0;
      D.teams.forEach((t, i) => {
        const nm = String(fd.get(`n${i}`) || "").trim().slice(0, 28), ab = String(fd.get(`a${i}`) || "").trim().toUpperCase().slice(0, 4);
        if (nm && nm !== t.name) { t.name = nm; changed++; }
        if (ab && ab !== t.abbr) { t.abbr = ab; changed++; }
      });
      if (changed) commishSave({ ok: true }, "Team names saved.");
    });
  }
  /* The player list (sports.js listOf): only these players, or everyone but them. The commissioner can change it any
     time; before the draft it rides on the draft (D.season.players), after it on the league (L.settings.players).
     A player already on a roster stays playable. The page reloads after the save so the pool is rebuilt. */
  function listDialog() {
    const cur = S.listOf(L || D), full = data.players, byIdAll = new Map(full.map((p) => [String(p.id), p]));
    const names = cur ? cur.ids.map((x) => byIdAll.get(String(x))).filter(Boolean).map((p) => p.n) : [];
    U.dialog(`<h3>Player list</h3><form class="stack">
      <div class="field"><label for="fk-plm">Who can be ${L ? "added" : "drafted"}</label><select id="fk-plm" name="mode">${[["", "Everyone"], ["out", "Everyone but these players"], ["only", "Only these players"]].map(([v, l]) => opt(v, l, cur ? cur.mode : "")).join("")}</select></div>
      <div class="field"><label for="fk-pln">Players, one a line (or paste a players page from Yahoo, ESPN or Sleeper)</label><textarea id="fk-pln" name="names" rows="10">${esc(names.join("\n"))}</textarea></div>
      <div class="field"><label for="fk-pll">List name (optional)</label><input id="fk-pll" name="label" type="text" maxlength="60" value="${esc((cur && cur.label) || "")}"></div>
      <p class="ps" style="margin:0">${L ? "Players already on a roster stay where they are." : "Changes show up in the draft room right away."}</p>
      <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Save the list</button></div></form>`, (fd) => {
      const mode = String(fd.get("mode") || ""), label = String(fd.get("label") || "").trim().slice(0, 60);
      const r = S.matchNames(full, String(fd.get("names") || ""));
      if (mode && r.missed.length) { U.toast(`Not found: ${r.missed.slice(0, 6).join(", ")}${r.missed.length > 6 ? "…" : ""}. Fix the spelling or take them out.`, true); return false; }
      const list = mode && r.ids.length ? { mode, ids: r.ids.map(String), label, names: r.ids.length <= 80 ? r.found.map((f) => f.n) : [], at: now() } : null;
      if (L) { if (list) L.settings.players = list; else delete L.settings.players; }
      if (D && D.season) { if (list) D.season.players = list; else delete D.season.players; }
      commishSave({ ok: true }, list ? `Saved: ${S.listLabel({ settings: { players: list } })}.` : "Everyone can be drafted now.");
      const wait = () => (dirty || inflight ? setTimeout(wait, 300) : location.reload());
      setTimeout(wait, 600);
    });
  }
  function teamsDialog() {
    const order = L.teams.slice().sort((a, b) => a.priority - b.priority).map((t) => t.id), n = L.teams.length;
    U.dialog(`<h3>Teams</h3><form class="stack">
      <div class="cm-teams">${L.teams.map((t) => `<div class="cm-team">${U.teamAv(t, "sm")}
        <label class="cm-l nm"><span>Team name</span><input type="text" name="n${t.id}" value="${esc(t.name)}" maxlength="28"></label>
        <label class="cm-l"><span>Short</span><input type="text" name="a${t.id}" value="${esc(t.abbr)}" maxlength="4" class="ab"></label>
        <label class="cm-l"><span>FAAB</span><input type="number" name="f${t.id}" value="${t.faab}" min="0" max="100000"></label>
        <label class="cm-l"><span>Waiver #</span><select name="w${t.id}">${Array.from({ length: n }, (_, i) => opt(i + 1, i + 1, order.indexOf(t.id) + 1)).join("")}</select></label>
        ${L.divs ? `<label class="cm-l"><span>Division</span><select name="d${t.id}">${L.divNames.map((nm, k) => opt(k, nm, L.divs[t.id])).join("")}</select></label>` : ""}</div>`).join("")}</div>
      ${L.divs ? `<div class="row" style="flex-wrap:wrap;gap:8px">${L.divNames.map((nm, k) => `<label class="cm-l"><span>Division ${k + 1}</span><input type="text" name="dn${k}" value="${esc(nm)}" maxlength="24"></label>`).join("")}</div>` : ""}
      <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Save teams</button></div></form>`, (fd) => {
      const at = now();
      for (const t of L.teams) {
        const patch = {};
        if (fd.get("n" + t.id) !== t.name) patch.name = fd.get("n" + t.id);
        if (fd.get("a" + t.id) !== t.abbr) patch.abbr = fd.get("a" + t.id);
        if (Number(fd.get("f" + t.id)) !== t.faab) patch.faab = Number(fd.get("f" + t.id));
        if (L.divs && Number(fd.get("d" + t.id)) !== L.divs[t.id]) patch.div = Number(fd.get("d" + t.id));
        if (Object.keys(patch).length) { const r = G.editTeam(L, t.id, patch, at); if (!r.ok) { U.toast(`${t.name}: ${r.why}`, true); return false; } }
      }
      const wo = L.teams.map((t) => [Number(fd.get("w" + t.id)), t.id]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
      if (wo.join() !== order.join()) { const r = G.setWaiverOrder(L, wo, at); if (!r.ok) { U.toast(r.why, true); return false; } }
      if (L.divs) { const names = L.divNames.map((_, k) => fd.get("dn" + k)); if (names.join("|") !== L.divNames.join("|")) { const r = G.setDivisions(L, names, at); if (!r.ok) { U.toast(r.why, true); return false; } } }
      commishSave({ ok: true }, "Teams saved.");
    }, { wide: true });
  }
  function moveDialog() {
    const ctx = lctx();
    U.dialog(`<h3>Move a player</h3><div class="stack"><label class="sr" for="cm-q">Find a player</label><input type="search" id="cm-q" placeholder="Find a player" autocomplete="off"><ul class="seatl" id="cm-res"></ul>
      <div class="acts"><button type="button" class="btn" data-close>Done</button></div></div>`, null, { wide: true });
    const dlg = $("#fk-dlg"), box = $("#cm-res", dlg);
    const draw = (q) => {
      q = q.trim().toLowerCase();
      const hits = q.length < 2 ? [] : players.filter((p) => p.n.toLowerCase().includes(q)).sort((a, b) => a.rank - b.rank).slice(0, 8);
      box.innerHTML = hits.length ? hits.map((p) => { const own = ctx.own[p.id]; return `<li><span class="grow"><b>${esc(p.n)}</b><small>${esc(S.positions(p).join(", "))} ${esc(p.t)}, ${own != null ? `on ${esc(teamName(own))}` : "free agent"}</small></span>
        <label class="sr" for="cm-to-${esc(p.id)}">Move to</label><select id="cm-to-${esc(p.id)}" data-cm-to="${esc(p.id)}">${L.teams.map((t) => opt(t.id, t.name, own)).join("")}${opt("", "Free agents", own == null ? "" : "x")}</select><button type="button" class="btn sm" data-cm-move="${esc(p.id)}">Move</button></li>`; }).join("")
        : `<li class="ps" style="padding:8px 0">${q.length < 2 ? "Type at least two letters of a name." : "Nobody by that name."}</li>`;
    };
    draw("");
    $("#cm-q", dlg).addEventListener("input", (e) => draw(e.target.value));
    $("#cm-q", dlg).focus();
    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-cm-move]"); if (!b) return;
      const pid = b.dataset.cmMove, v = $(`[data-cm-to="${CSS.escape(pid)}"]`, box).value, to = v === "" ? null : Number(v);
      if (commishSave(G.commishMove(L, lctx(), pid, to, now()), `${byId[pid].n} moved ${to == null ? "to free agency" : `to ${teamName(to)}`}.`)) draw($("#cm-q", dlg).value);
    });
  }
  function deleteDialog() {
    const name = info.name;
    U.dialog(`<h3>Delete ${esc(name)}?</h3><form class="stack"><p class="muted" style="margin:0">This deletes the league for everyone: every team, the season, its history and the chat. You can't undo it.</p>
      <div class="field"><label for="cm-del">Type the league's name to confirm</label><input id="cm-del" name="name" autocomplete="off" placeholder="${esc(name)}"></div>
      <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn warn">Delete the league</button></div></form>`, async (fd) => {
      if (String(fd.get("name") || "").trim() !== name) { U.toast("Type the name exactly as it is.", true); return false; }
      const r = await C.rpc("fk_delete", { p_id: id, p_name: name }).catch((e) => ({ error: e.message }));
      if (r.error) { U.toast(r.error, true); return false; }
      location.href = "/fantasy/leagues/";
    });
  }
  // before the draft: add a team, or remove one nobody has claimed
  // the commissioner sets the first-round order by hand or shuffles it, any time before the draft starts
  function orderDialog() {
    let list = D.round1.slice();
    const rows = () => list.map((t, i) => `<li class="ord-row"><span class="ord-n">${i + 1}</span>${U.teamAv(D.teams[t], "sm")}<b class="grow">${esc(D.teams[t].name)}</b>
      <button type="button" class="btn sm ghost" data-up="${i}" aria-label="Move ${esc(D.teams[t].name)} up"${i ? "" : " disabled"}>Up</button><button type="button" class="btn sm ghost" data-dn="${i}" aria-label="Move ${esc(D.teams[t].name)} down"${i < list.length - 1 ? "" : " disabled"}>Down</button></li>`).join("");
    U.dialog(`<h3>Draft order</h3><p class="muted" style="margin:0 0 8px">The first round's order. ${D.type === "linear" ? "Every round goes in this order." : D.type === "3rr" ? "Round two snakes back and round three reverses again." : "Later rounds snake back."}</p>
      <form class="stack"><ol class="ord" id="ord-l">${rows()}</ol>
      <div class="acts"><button type="button" class="btn ghost" data-shuf>Shuffle</button><span class="grow"></span><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Save order</button></div></form>`, () => {
      const r = F.setOrder(D, list);
      if (!r.ok) { U.toast(r.why, true); return false; }
      push(); mount(); U.toast("Draft order saved.");
    });
    const dlg = $("#fk-dlg");
    dlg.onclick = (e) => {
      const b = e.target.closest("[data-up],[data-dn],[data-shuf]"); if (!b) return;
      if (b.hasAttribute("data-shuf")) { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } }
      else { const i = +(b.dataset.up ?? b.dataset.dn), j = b.dataset.up != null ? i - 1 : i + 1; [list[i], list[j]] = [list[j], list[i]]; }
      $("#ord-l").innerHTML = rows();
    };
  }
  async function resizeTeams(remove) {
    const keep = D.teams.filter((t) => t.id !== remove);
    const list = keep.map((t) => ({ name: t.name, abbr: t.abbr, owner: t.owner, color: t.color }));
    if (remove == null) { const used = new Set(D.teams.map((t) => t.name)); const nm = ["Night Shift", "Bench Mob", "Waiver Wire", "Late Scratch", "Deep Sleepers", "Box Score", "Hot Corner", "Full Count", "Red Zone", "Fast Break", "Two Minute", "Garbage Time", "Pick Six", "Rain Delay", "Shot Clock", "Trade Deadline", "Home Stand", "Overtime", "Sixth Man", "Bye Week"].find((x) => !used.has(x)) || `Team ${D.teams.length + 1}`; list.push({ name: nm, abbr: nm.split(" ").map((w) => w[0]).join("").slice(0, 3).toUpperCase(), color: (D.teams.length * 5) % 12 }); }
    const r = F.resize(D, sport, list, players);
    if (!r.ok) { U.toast(r.why, true); return; }
    const map = {}; keep.forEach((t, i) => (map[t.id] = i));
    const res = await C.rpc("fk_resize", { p_id: id, p_version: version, p_draft: r.draft, p_map: map }).catch((e) => ({ error: e.message }));
    if (res.error === "stale") { U.toast("Someone else saved first. Try again.", true); version = -1; pull(); return; }
    if (res.error) { U.toast(res.error, true); return; }
    D = r.draft; version = res.version; base = clone({ draft: D, league: null });
    const s2 = {}; for (const [old, nw] of Object.entries(map)) if (info.seats[old] != null) s2[nw] = info.seats[old];
    info.seats = s2; if (info.me != null) info.me = map[info.me];
    mount(); U.toast(remove == null ? "Added a team." : "Removed the team.");
  }
  document.addEventListener("click", (e) => {
    const lv = e.target.closest("[data-live]"), th = e.target.closest("button[data-theme]");
    if (th) { theme.toggle(); if (app) app.render(); return; }
    if (lv && lv.dataset.live === "league") { e.preventDefault(); leagueDialog(); }
    if (lv && lv.dataset.live === "ready" && D && D.phase === "setup" && info.me != null) {
      D.ready = Object.assign({}, D.ready || {}); if (D.ready[info.me]) delete D.ready[info.me]; else D.ready[info.me] = now();
      push(); paint();
    }
    if (lv && lv.dataset.live === "draw" && info.commish && D && D.phase === "setup") {
      U.confirm("Draw the order live?", "The first round's order is shuffled, and everyone in the lobby watches it come up, last pick first.", "Draw it", () => {
        const r = F.drawOrder(D, now());
        if (!r.ok) { U.toast(r.why, true); return; }
        push(); watchDraw(); paint();
      });
    }
    if (lv && lv.dataset.live === "ics" && D && D.startAt && window.FK.lobby) {
      const blob = new Blob([window.FK.lobby.ics(D, info.name || D.name, lobbyUrl())], { type: "text/calendar" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${(info.name || "draft").replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-draft.ics`;
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }
    if (lv && lv.dataset.live === "invite") { e.preventDefault(); inviteDialog(); }
    if (lv && lv.dataset.live === "remotes" && info.commish) { e.preventDefault(); remoteCodes(); }
    if (lv && lv.dataset.live === "dues") { e.preventDefault(); duesDialog(); }
    if (lv && lv.dataset.live === "alerts-later") { try { localStorage.setItem(NUDGE, String(Date.now())); } catch (er) { /* private mode */ } if (app) app.render(); }
    if (lv && lv.dataset.live === "alerts-on") {
      lv.disabled = true;
      C.push.on().then(() => { pushSt = "on"; U.toast("Alerts are on for this device."); }).catch((er) => { U.toast(er.message, true); return C.push.state().then((s2) => { pushSt = s2; }); }).finally(() => { if (app) app.render(); });
    }
    if (lv && lv.dataset.live === "keepers") keeperDialog();
    if (lv && lv.dataset.live === "exp-setup" && info.commish) expansionSetupDialog();
    if (lv && lv.dataset.live === "exp-protect") expansionProtectDialog(info.me);
    if (lv && lv.dataset.live === "exp-protect-for" && info.commish) { const sel = lv.parentNode.querySelector(".exp-who"); expansionProtectDialog(sel ? +sel.value : 0); }
    if (lv && lv.dataset.live === "exp-run" && info.commish) expansionRun();
    if (lv && lv.dataset.live === "exp-list" && info.commish) expansionListDialog(+lv.dataset.k);
    if (lv && lv.dataset.live === "exp-results") U.dialog(`<h3>The expansion draft</h3>${expansionResults()}<div class="acts"><button type="button" class="btn" data-close>Close</button></div>`);
    if (lv && lv.dataset.live === "exp-undo" && info.commish) U.confirm("Undo the expansion draft?", "Every player goes back to his old team, and you can run it again.", "Undo it", () => { delete expE().result; push(); setTimeout(() => app && app.refresh(), 0); U.toast("Undone."); });
    if (lv && lv.dataset.live === "open-keepers" && info.commish) keeperOpenDialog();
    if (lv && lv.dataset.live === "keeper-copy" && info.commish) copyKeepers();
    if (lv && lv.dataset.live === "draft-order" && info.commish) orderDialog();
    if (lv && lv.dataset.live === "lottery" && info.commish) runLottery();
    if (lv && lv.dataset.live === "practice") { e.preventDefault(); practiceOpen(false); }
    if (lv && lv.dataset.live === "practice-new") { e.preventDefault(); U.confirm("Start the practice draft over?", "It rebuilds the board from the league's keepers and draft order as they stand now.", "Start over", () => practiceOpen(true)); }
    const hk = e.target.closest("[data-hc-keep]");
    if (hk && L && seasonOver()) {
      const pid = hk.dataset.hcKeep, go = new Set(((L.next && L.next.letGo) || []).map(String));
      if (hk.checked) go.delete(pid); else go.add(pid);
      L.next = Object.assign({ opened: now(), picks: {} }, L.next || {}, { letGo: [...go] });
      push();
    }
    const kt = e.target.closest("[data-kp-team]");
    if (kt && info.commish) keeperDialog(+kt.dataset.kpTeam);
    const cm = e.target.closest("[data-cm]");
    if (cm && info.commish) { const k = cm.dataset.cm; if (k === "rules") { if (S.PROJ_SPORTS.has(info.sport) && !projFileLive) loadProj().then(rulesDialog); else rulesDialog(); } else if (k === "name") nameDialog(); else if (k === "look") lookDialog(); else if (k === "teams") teamsDialog(); else if (k === "dteams") draftTeamsDialog(); else if (k === "plist") listDialog(); else if (k === "move") moveDialog(); else if (k === "delete") deleteDialog(); else if (k === "note") noteDialog(); else if (k === "unnote") { L.notes = []; commishSave({ ok: true }, "The note is down."); } }
    const rv = e.target.closest("[data-cm-rev]");
    if (rv && info.commish) { const tid = Number(rv.dataset.cmRev); U.confirm("Reverse this trade?", "Every player, pick and FAAB dollar goes back to the team that sent it.", "Reverse the trade", () => commishSave(G.reverseTrade(L, lctx(), tid, now()), "Trade reversed.")); }
    // open trades (an offer waiting, or one in league review) don't carry into the new draft room: say so first
    const openTr = lv && lv.dataset.live === "new-season" && L ? (L.trades || []).filter((t) => t.status === "pending" || t.status === "review").length : 0;
    const trNote = openTr ? ` ${openTr === 1 ? "One trade is" : `${openTr} trades are`} still open (waiting for an answer or in league review) and will be dropped: let ${openTr === 1 ? "it" : "them"} finish first if ${openTr === 1 ? "it moves" : "they move"} draft picks.` : "";
    // keepers not picked: say who keeps nobody (or gets their best values automatically) before the board is built,
    // so a deadline that passed long ago (a window opened to try it, say) can't quietly cost every team its keepers
    const kpNote = lv && lv.dataset.live === "new-season" && L && L.settings.keepers && !L.settings.dynasty ? keeperGapNote() : "";
    // a lottery league whose draw hasn't been run would quietly draft worst to first
    const ltNote = lv && lv.dataset.live === "new-season" && L && !midSeason() && !L.settings.dynasty && L.settings.draftOrder === "lottery" && !L.nextOrder ? " The draft lottery hasn't been run, so the order goes worst to first. To use the lottery, run it first (Run the lottery, on this page)." : "";
    if (lv && lv.dataset.live === "new-season") U.confirm(midSeason() ? "Start the redraft?" : "Start next season?", (midSeason() ? "The first half goes into the league's history, and the league opens a new draft room for the second half. You can't undo it." : "This season goes into the league's history, and the league opens a new draft room. You can't undo it.") + trNote + ltNote + kpNote,midSeason() ? "Start the redraft" : "Start next season", newSeason);
    const fr = e.target.closest("#app [data-free]");
    if (fr) { const t = Number(fr.dataset.free); (t === info.me ? (q, b, ok, fn) => U.confirm("Give up your team?", `You stay commissioner with every commissioner tool, but ${esc(teamName(t))} opens up for someone else to claim with the invite link${L ? ", and a bot runs it until then" : ", and a bot drafts it if no one does"}.`, "Give up my team", fn) : U.confirm)(`Free ${teamName(t)}?`, `${esc(info.seats[t])} ${String(info.seats[t]).includes(" & ") ? "lose" : "loses"} the team, and a bot runs it until someone else claims it with the invite link.`, "Free the team", async () => {
      const r = await C.rpc("fk_leave", { p_id: id, p_team: t }).catch((err) => ({ error: err.message }));
      if (r.error) U.toast(r.error, true); else { U.toast(t === info.me ? "Done. You're commissioner only now, and the team is open." : "Done. The team is open."); version = -1; pull(); }
    }); }
  });

  window.addEventListener("hashchange", () => {
    if (practice && location.hash !== "#practice") { practiceDrop(); mount(); }
    else if (!practice && mode && D && mode !== modeNow()) mount();
  });
  window.addEventListener("hashchange", () => { if (/access_token=/.test(location.hash) && C.fromLink()) location.reload(); });
  boot().catch((e) => { console.error(e); fatal("Couldn't load the league.", `<span class="muted">${esc(e.message)}</span>`); });
})();

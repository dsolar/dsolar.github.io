/* My leagues: sign in with an emailed link, see the shared leagues you're in, start one, or join from an invite
   link (leagues.html?join=<id>&code=<invite>). The leagues themselves open in play.html. */
(function () {
  "use strict";
  const { sports: S, value: V, draft: F, ui: U, cloud: C } = window.FK;
  const E = window.FK.experience, templates = U.store("fk-templates");
  let templateNote = "", templateError = "", presetChoice = "classic";
  const { esc, $ } = U;
  const N = window.FK.nav;   // Draft Lab's one navigation (nav.js)
  const theme = U.theme("fk-lab");
  const params = new URLSearchParams(location.search);
  const joinId = params.get("join"), joinCode = params.get("code") || "", coCode = params.get("co") || "";
  const clubId = params.get("club");            // an all-sport league's page (and, with &code=, its invite)
  const top = $("#top"), app = $("#app");
  const link = C.fromLink();
  const SPORT_CLR = { nba: 4, nfl: 2, mlb: 0, nhl: 7, cbb: 5 };
  const BLURB = { nba: "Points or categories", nfl: "PPR, half or standard", mlb: "Roto or points", nhl: "Points, 10-cat or hits + blocks", cbb: "One-day games, DraftKings scoring" };
  let sent = null, busy = false, view = "list";
  // signing in: siMode is "password" (username or email and a password), "signup", "forgot" or "link" (an emailed
  // link). confirmTo: a new account waiting on its confirmation email; resetTo: a reset link was asked for.
  // recovery: a reset link brought you back signed in, so the page asks for a new password first.
  let provs = null;
  let siMode = "password", confirmTo = null, resetTo = null, recovery = !!(link && link.recovery), guestErr = null, keepSent = null;
  // someone opening an invite who has never signed in here starts on "Create account", not "Sign in"
  if ((joinId || (clubId && joinCode)) && !C.lastEmail() && !C.user()) siMode = "signup";
  // a showdown's games: this week's, from the live feed, loaded when the format is picked (null until then)
  // one-week football: this week's and next week's games (the live feed), and the slate the form has picked
  const SL = window.FK.slates;
  // one-day basketball: today's and tomorrow's games, each day shaped like a week with a day (slates.js reads both)
  const slatesFor = {}, slatesAsked = {};
  const slData = () => slatesFor[form.sport] || null;
  function loadSlates() {
    const k = form.sport;
    if (slatesAsked[k] || !SLATE_SPORTS.includes(k)) return;
    slatesAsked[k] = true;
    // a feed that couldn't be reached ({ error }) is asked again from Try again (data-a="slates-retry")
    C.slates(k).then((d) => { slatesFor[k] = d && Array.isArray(d.weeks) ? d : { weeks: [], error: true }; render(); });
  }
  const SLATE_SPORTS = ["nfl", "cfb", "nba", "cbb", "nhl"];
  // how many players each pro team has (data/<sport>.json), so a slate offers only the team counts its players can
  // fill: one football game's two teams have 30 or so, enough for five teams of six but not six
  const proCounts = {}, proAsked = {}, proTeams = {};
  function loadPros() {
    const k = form.sport;
    if (proAsked[k]) return;
    proAsked[k] = true;
    // college: the small teams file (each school's conference and player count, data/teams-<sport>.json) instead of
    // the whole player pool, which is a megabyte; the pool itself is only fetched when the league is made
    const small = S[k] && S[k].college ? fetch(`data/teams-${k}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null) : Promise.resolve(null);
    small.then((t) => (t && t.teams && t.counts ? { teams: t.teams, counts: t.counts } : fetch(`data/${k}.json`, { cache: "no-cache" }).then((r) => r.json()))).then((d) => { const c = d.counts || {}; if (!d.counts) for (const p of d.players || []) c[p.t] = (c[p.t] || 0) + 1; proCounts[k] = c; if (d.teams && !Array.isArray(d.teams)) proTeams[k] = d.teams; render(); }).catch(() => {});
  }
  // the players a slate drafts from, and the most teams that can each fill a roster from them (null: no limit known)
  function slateRoom() {
    const sl = slateOn() && !capOn() ? curSlate() : null;
    if (!sl) return null;
    loadPros();
    const proCount = proCounts[form.sport];
    if (!proCount) return null;
    const sp = S[form.sport], players = sl.teams.reduce((a, t) => a + (proCount[t] || 0), 0), per = lineupOf(sp).length + benchOf(sp);
    return { players, per, games: sl.games.length, max: Math.max(2, Math.floor(players / Math.max(1, per))) };
  }
  // the moment a slate is cut from: the draft time (or when sealed lists lock) when one is set, else now. A noon draft
  // offers the 1 PM games and leaves out a morning game that will have kicked off by then, however early it's set up.
  const slRef = () => { const t = capOn() ? null : sealedOn() ? form.lkAt : form.dtMode === "at" ? form.dtAt : null; return t && t > Date.now() ? t : Date.now(); };
  const slWeeks = () => ((slData() && slData().weeks) || []).filter((w) => SL.list(w, slRef()).length);
  const slWeek = () => SL.resolvePeriod(slWeeks(), form.slPeriod, form.slWeek);
  const slateOn = () => oneWeek() && SLATE_SPORTS.includes(form.sport);
  // one-day games: basketball's (daily sports) and hockey's one-night slates
  const oneDay = (k) => S.daily(k) || k === "nhl";
  const dayOn = () => slateOn() && oneDay(form.sport);
  const startWord = () => (form.sport === "nhl" ? "puck drop" : dayOn() ? "tip" : "kickoff");
  function curSlate() {
    const w = slWeek(); if (!w) return null;
    const kind = form.slKind || "full";
    const ref = slRef(), open = SL.open(w, ref);
    if (kind === "one") return SL.pick(w, "one", [form.slOne || (open[0] || {}).id], ref);
    if (kind === "custom") return (form.slGames || []).length ? SL.pick(w, "custom", form.slGames, ref) : null;
    return SL.pick(w, kind, null, ref) || SL.pick(w, "full", null, ref);
  }
  // one game: a showdown, with its own lineup and budget
  // (a basketball game is a day slate of one: its captain comes from the slate's lineup, not a football showdown)
  const sdGame = () => { const sl = slateOn() ? curSlate() : null; return form.sport === "nfl" && sl && sl.games.length === 1 && !sl.day ? { id: sl.games[0].id, at: Date.parse(sl.games[0].at), home: sl.games[0].home, away: sl.games[0].away, week: sl.week } : null; };
  const kickLabel = (t) => new Date(t).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" }).replace(":00", "");
  const form = { sport: S.inSeason(), teams: 10, type: "snake", clock: 90, season: "h2h", weeks: 14, trades: 1, scoring: "",
    lineup: "", bench: null, playoffs: 4, deadline: null, review: "vote", faab: null, waiverDays: 2, gameLock: null,
    weights: null, cats: null, waivers: "faab", ir: 1, maxAdds: 0, posMax: {}, keepers: 0, keeperCost: "round", kStay: "", kRaise: 0, kPct: 0, kYears: 0, kCon: 0, kConMax: 3, kClimb: 0, kMaxY: 0, kCut: "", legs: "1", cons: "none", median: 0, bestball: 0, cOnly: 0, divs: 0, rookie: 3, fpicks: 1, taxi: 2, ohold: "clock", tep: 0, ptd: 4, b100r: 0, b100c: 0, b300p: 0, vamp: "off", vlike: 0, vdouble: 0,
    reviewHours: 24, vetoShare: 0.5, waiverOrder: "rolling", minBid: 0, waiverPrice: "first", maxAddsSeason: 0,
    open: {}, dealOn: 0, dealMax: 2, ladOn: 0, ladReach: 2, splitAfter: 0, halfOn: 0, halfAfter: 0, halfKeep: 2, dWave: 0, dPace: "std", dWindow: 48, pyrOn: 0, pyrTeams: 8, pyrMode: "swap", pyrK: 2, pyrTop: "Premier", pyrBot: "Championship", capBudget: 50000, capBonus: 1, hcOn: 0, hcScale: "auto", confOn: 0, reseed: 0, confs: [], cbbEnd: "conf", cfbEnd: "conf", tvOn: 0, pyoOn: 0, robinOn: 0, robinP: 2, conqOn: 0, conqP: 3, conqLike: 0, crownOn: 0, crownStep: 10, crownKeep: 5, hangOn: 0, tbOn: 0, tbAmt: 25, reveal: "start", kind: "redraft", when: "now", rlOn: 0, rlRound: 0, respins: 1, hzOn: 0, hzShields: 3, hzSteals: 1, hzJinxes: 1, hzClock: 60, keepN: 3, tepOn: 0, tepAmt: 0.5, b100rOn: 0, b100rAmt: 3, b100cOn: 0, b100cAmt: 3, b300pOn: 0, b300pAmt: 3, vampOn: 0, vampWho: "random", rentOn: 0, rentPreset: "softer", rentT: null, rentN: 3, rentRebid: 0, rentScale: 1, rentShrink: 1, rentPlayoffs: "run", poolOnly: "", plMode: "", plText: "", plIds: [], plFound: [], plMissed: [], plLabel: "", proRounds: 0, proRule: "strict", proPool: "class", ...window.FK.setup.ELEPHANT_DEF };
  const FORM_DEFAULTS = JSON.parse(JSON.stringify(form));
  // a rental league (draft.js rentalRules, league.js leaseWeek): the price sets how long a player stays. Head to head,
  // one season, lineups set by hand, FAAB waivers. The deal table's lines are dollars of the budget they're bid from:
  // the auction's (the draft and the season share it) or, in a draft taken in turn, the FAAB budget
  const rentOk = () => !oneWeek() && ["h2h", "h2hcats"].includes(form.season) && form.kind === "redraft" && !(vampOk() && form.vampOn) && !form.bestball && !hcOn() && !capOn() && !heist() && !halfOn();
  const rentOn = () => rentOk() && !!form.rentOn;
  const rentBase = () => (auction() ? aucBudget() : form.faab == null ? 100 : form.faab);
  const RENT_PRESETS = Object.assign({}, F.RENTAL_PRESETS, { custom: { label: "My own" } });
  // a vampire league: football, head to head on points, and a draft where one team can simply sit out
  const vampOk = () => form.sport === "nfl" && form.season === "h2h" && ["snake", "linear", "3rr"].includes(form.type);
  // scoring: a preset key, or "cp" (custom points) / "cc" (custom categories)
  const isCustom = () => form.scoring === "cp" || form.scoring === "cc";
  // scoring v2's extras (position points, multipliers, game bonuses) and which options go together
  const SX = window.FK.scoringUI, RL = window.FK.rules;
  const sxOf = () => form.sx || (form.sx = SX.fromLegacy(form));
  const scoringType = (sp) => (form.scoring === "cp" ? "points" : form.scoring === "cc" ? "cats" : (sp.scorings[form.scoring] || Object.values(sp.scorings)[0]).type);
  // season: how a week is decided. Category leagues can count each category, or go rotisserie; points leagues can add all-play.
  const SEASONS = { cats: [["h2h", "Head to head: most categories wins the week"], ["h2hcats", "Head to head: each category is a win or loss"], ["roto", "Rotisserie: season totals"], ["guillotine", "Guillotine"]],
    points: [["h2h", "Head to head"], ["allplay", "All-play: your score against every team"], ["total", "Total points: season totals"], ["guillotine", "Guillotine"]] };
  const h2hLike = () => form.season === "h2h" || form.season === "h2hcats" || form.season === "allplay";
  // the sport's standard lineup, without slots its player pool can't fill
  // one-week football starts eight, no kicker or defense; a heist has no bench at all
  const ONE_WEEK_NFL = ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX"];
  // a heist needs the full one-week lineup, so a slate of eight games or more
  const heist = () => !!form.hzOn && form.type !== "cap" && slateOn() && form.sport === "nfl" && form.season === "h2h" && !!curSlate() && curSlate().games.length >= 8;
  // a salary cap game (one-week football, points): no draft, a lineup under a budget, players on any number of teams.
  // A sealed draft: everyone ranks players in private and the draft runs itself when the lists lock.
  const capOn = () => form.type === "cap" && slateOn();
  // Hard Cap: real contracts under a salary line (sports.js). NBA and NHL season leagues, drafted in turn
  const hcOk = () => S.hardCapOk(form.sport) && !oneWeek() && form.season !== "guillotine";
  const hcOn = () => hcOk() && !!form.hcOn;
  const HC_TYPES = ["snake", "linear", "3rr"];
  const hcFiles = {};
  function hcFile(k) {
    if (!(k in hcFiles)) { hcFiles[k] = null; fetch(`data/contracts-${k}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => { hcFiles[k] = j || false; if (form.hcOn && view === "new") render(); }); }
    return hcFiles[k] || null;
  }
  // baseball's projection systems (data/projections-mlb.json): which one values the pool (D.season.proj, then L.settings.proj)
  const projFs = {};
  function projFileL(k) {
    if (!S.PROJ_SPORTS.has(k)) return null;
    if (!(k in projFs)) { projFs[k] = null; fetch(`data/projections-${k}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => { projFs[k] = j || false; if (j && view === "new" && form.sport === k) render(); }); }
    return projFs[k] || null;
  }
  function hcHtml(sp) {
    const f = hcFile(sp.key), cap = f && f.cap;
    const at = (x) => (cap ? ` (${S.money(Math.round((cap * x) / 5e5) * 5e5)})` : "");
    const scales = [["auto", "Suggested"], ["1", `1x the cap${at(1)}`], ["1.25", `1.25x${at(1.25)}`], ["1.5", `1.5x${at(1.5)}`], ["1.75", `1.75x${at(1.75)}`], ["2", `2x${at(2)}`]];
    return `<div class="g2">${fld("Salary line", seg("hcScale", scales, String(form.hcScale || "auto"), "Salary line", { wrap: true }), form.hcScale === "auto" || !form.hcScale ? "Set when the league is made: what the players your league will roster are paid, shared out evenly, so every team has choices to make." : `A multiple of the real ${sp.league} cap${cap ? ` (${S.money(cap)})` : ""}.`)}</div>
      <p class="ps" style="margin:6px 0 0">Every player carries his real ${sp.league} salary${f ? ` (${Object.keys(f.players).length} contracts, ${esc(f.season)})` : ""}. Draft, add and trade under the line, and keep room to fill the roster at the ${f ? S.money(f.min) : "league"} minimum.${form.kind === "dynasty" ? " Contracts carry over: one that runs out is re-signed at the player's new real deal or let go into the rookie and free agent draft." : " In a dynasty, contracts carry from year to year."}</p>`;
  }
  // promotion and relegation: a second, lower league made with this one (pyramid.js). Redraft season leagues only:
  // managers move between the tiers, rosters don't
  const P = window.FK.pyramid;
  const pyrOk = () => !!P && form.kind === "redraft" && form.season !== "guillotine" && !(vampOk() && form.vampOn) && !capOn() && !heist();
  const pyrOn = () => pyrOk() && !!form.pyrOn;
  // the ladder: standings are a ladder, and each week you challenge a team above you (league.js)
  const ladOk = () => !oneWeek() && ["h2h", "h2hcats"].includes(form.season) && !(vampOk() && form.vampOn) && !capOn() && !heist() && form.teams >= 3;
  const ladOn = () => ladOk() && !!form.ladOn;
  // a split season: two halves, a redraft between them, and a final (league.js create)
  const halfOk = () => form.kind === "redraft" && ["h2h", "h2hcats"].includes(form.season) && !ladOn() && !pyrOn() && !(vampOk() && form.vampOn) && form.teams >= 4 && form.weeks >= 4;
  const halfOn = () => halfOk() && !!form.halfOn;
  const halfAfter = () => (form.halfAfter >= 2 && form.halfAfter <= form.weeks - 2 ? form.halfAfter : Math.floor(form.weeks / 2));
  const pyrK = () => Math.min(Math.max(1, form.pyrK || 2), Math.max(1, P ? P.maxK(form.teams, form.pyrTeams, form.pyrMode) : 1));
  const sealedOn = () => form.type === "sealed";
  const noRoom = () => capOn() || sealedOn();
  const draftType = () => (form.type === "cap" || form.type === "sealed" ? "snake" : form.type);
  // with no draft, every team can start the slate's quarterbacks, so it's never a superflex
  // a slate of eight or more games can take any lineup: the slate's own is the default until the Roster row changes it
  const bigSlate = () => { const sl = slateOn() && !heist() && !capOn() ? curSlate() : null; return !!(sl && sl.games.length >= 8); };
  const slateLU = () => { const sl = slateOn() && !heist() ? curSlate() : null; if (sl && bigSlate() && form.lineup) return null; return sl ? SL.lineup(sl.games.length, capOn() ? 2 : form.teams, form.sport) : null; };
  const lineupOf = (sp) => (heist() ? ONE_WEEK_NFL.slice() : slateLU() ? slateLU().lineup.slice() : form.lineup ? form.lineup.split(" ") : oneWeek() && S.football(sp) ? ONE_WEEK_NFL.slice() : sp.lineup.slice()).filter((x) => sp.slots[x] && x !== "BN");
  const benchOf = (sp) => (heist() || capOn() ? 0 : slateLU() ? slateLU().bench : form.bench != null ? form.bench : oneWeek() && S.football(sp) ? 2 : oneWeek() && sp.oneDayBench != null ? sp.oneDayBench : sp.bench);
  if (S.ALL[params.get("s")]) { form.sport = params.get("s"); view = "new"; }
  if (params.get("new")) view = params.get("new") === "all" ? "club" : "new";     // ?new=all opens on All sports
  // leagues.html?rematch=<id>: run a one-week game back, next week, with the same managers in the same seats
  const rematchId = params.get("rematch");
  let rematch = null, rematchErr = "";
  async function loadRematch() {
    const v = await C.rpc("fk_view", { p_id: rematchId, p_since: null }).catch((e) => ({ error: e.message }));
    if (!v || v.error || !v.draft) { rematchErr = (v && v.error) || "Couldn't load that game."; return; }
    const D0 = v.draft, s0 = D0.season || {}, doc = v.league || D0;
    rematch = { id: rematchId, name: v.name, n: D0.teams.length, teams: doc.teams.map((t) => ({ name: t.name, abbr: t.abbr, color: t.color, shape: t.shape, glyph: t.glyph, img: t.img })) };
    const kind = s0.slate ? s0.slate.kind : s0.showdown ? "one" : "full";
    form.me = form.me || (prof && prof.name) || (v.me != null && v.seats ? v.seats[v.me] : "") || "Me";
    Object.assign(form, { kind: "week", wkSet: 1, sport: v.sport, teams: D0.teams.length, name: v.name, type: F.formatOf(D0) || "snake", clock: D0.clock || 30,
      season: s0.tally === "allplay" ? "allplay" : s0.tally === "cats" ? "h2hcats" : "h2h", slKind: kind === "custom" ? "full" : kind, slWeek: 0, hzOn: s0.heist ? 1 : 0, bestball: s0.bestBall ? 1 : 0 });
    if (D0.scoring && S[v.sport] && S[v.sport].scorings[D0.scoring]) form.scoring = D0.scoring;
    if (D0.cap) Object.assign(form, { type: "cap", capBudget: D0.cap.budget, capBonus: D0.cap.bonus ? 1 : 0 });
    else if (D0.sealed) form.type = "sealed";
    if (s0.confMax) form.confOn = 1;
    if (D0.trivia) form.tvOn = 1;
    form.dtMode = "at"; form.dtAt = null;
    view = "new"; loadSlates();
  }
  // leagues.html?hardcap=1: a Hard Cap league (the old Hard Cap app sends people here), basketball dynasty by default
  if (params.get("hardcap")) { form.hcOn = 1; if (!S.hardCapOk(form.sport)) form.sport = "nba"; if (!params.get("s")) form.sport = "nba"; form.kind = "dynasty"; form.open = { carry: 1 }; view = "new"; }
  // leagues.html?rental=1: a rental league (the price sets how long a player stays), as an auction out of one $1,000 budget
  if (params.get("rental")) { Object.assign(form, { rentOn: 1, kind: "redraft", type: "auction", aBudget: 1000, season: "h2h", bestball: 0, customize: true, open: { rental: 1 } }); view = "new"; }
  // leagues.html?w=1: start a one-week game (from the One week page, or a slate picked there)
  if (params.get("w")) {
    form.kind = "week"; if (!S.ALL[params.get("s")]) form.sport = "nfl"; view = "new"; oneWeekDefaults();
    if (["full", "sunday", "saturday", "friday", "midweek", "prime", "early", "late", "one", "custom"].includes(params.get("slate"))) form.slKind = params.get("slate");
    if (params.get("game")) { form.slKind = "one"; form.slOne = params.get("game"); }
    if (params.get("wk") === "1") form.slWeek = 1;
    loadSlates();
  }
  try {
    const notes = E.applyQuery(form, params, S);
    templateNote = notes.join(" ");
    if (params.has("rules") || params.has("catset") || params.has("scoring")) { view = "new"; presetChoice = "custom"; }
    if (params.has("rules")) templateNote = "Rules loaded. Review the setup, add your names, then create a fresh league.";
    if (params.get("quick") === "1" && params.has("rules")) {
      form.customize = params.get("custom") === "1";
      presetChoice = ({ snake: "classic", sealed: "sealed", cap: "cap" })[form.type] || "custom";
      templateNote = "Your quick-game choices are loaded. Add your names, or change any rule before creating the game.";
    }
    if (form.kind === "week" && SLATE_SPORTS.includes(form.sport)) loadSlates();
  } catch (err) { templateError = err.message; view = "new"; form.customize = true; }
  if (params.has("hardcap")) form.customize = true;
  if (params.get("custom") === "1") form.customize = true;

  function header() {
    top.innerHTML = U.shell({ brand: { name: "Draft Lab", href: N.HOME, mark: `<img src="mark.svg" alt="">` },
      tabs: N.TABS, inline: true, find: N.findHtml(""), tab: view === "new" && oneWeek() ? "week" : "leagues",
      right: `<button class="btn sm ghost" data-theme>${theme.dark() ? "Light" : "Dark"}</button>`,
      hrefOf: (t) => N.href(t, { sport: view === "new" ? form.sport : "" }) });
  }
  const page = (html) => { app.innerHTML = `<div class="wrap page">${html}</div>`; U.pushBox($("#lg-push")); };
  const fail = (msg) => `<div class="banner loss" role="alert"><b>${esc(msg)}</b></div>`;
  const back = () => location.origin + location.pathname + location.search;

  // your profile: one name and photo for every league (fk_profile_me), loaded once you're signed in
  let prof = null;
  async function loadProfile() {
    if (!C.user()) { prof = null; return; }
    const r = await C.rpc("fk_profile_me", {}).catch(() => null);
    prof = r && r.ok ? r : null;
    if (prof && prof.name && !(form.me || "").trim()) form.me = prof.name;
    // the site's account button (assets/account.js) shows this name too, not the email's first half
    try { const me = C.user(); if (prof && me && (prof.name || prof.username)) localStorage.setItem("ds-acct:name", JSON.stringify({ id: me.id, name: prof.name || prof.username })); } catch (e) { /* private mode */ }
  }
  const profChip = () => prof ? `<button type="button" class="pf-chip" data-a="profile">${U.faceAv(prof, prof.name, "md")}<span>${esc(prof.name || "Add your name")}<small style="display:block">${prof.saved ? "Edit your profile" : "Set up your profile"}</small></span></button>` : "";
  // a league set up while signed out, saved when "Make the league" asks you to sign in
  const PENDING = "fk-pending-league";
  let waiting = false;   // the sign-in card is up because a league is waiting on it
  function savePending() { try { localStorage.setItem(PENDING, JSON.stringify({ at: Date.now(), form })); } catch (e) { /* private mode: the form stays in this tab */ } }
  function takePending() {
    let p = null;
    try { p = JSON.parse(localStorage.getItem(PENDING) || "null"); localStorage.removeItem(PENDING); } catch (e) { p = null; }
    if (!p || !p.form || Date.now() - p.at > 864e5) { if (waiting) { waiting = false; return true; } return false; }
    Object.assign(form, p.form); waiting = false; return true;
  }
  // a guest (joined from an invite with just a name): add an email to keep the account, and its teams, past this device
  function keepCard() {
    if (keepSent) return `<div class="card lg-keep"><div class="bd"><p style="margin:0"><b>Check ${esc(keepSent)}.</b> Tap the link in the email from Draft Lab and your team is yours on any phone or computer, signed in with that email or with Google.</p></div></div>`;
    return `<form class="card lg-keep" id="keep-team"><div class="bd stack"><p style="margin:0"><b>You're playing as a guest on this device.</b> Add your email to keep your team if you switch phones or clear your browser.</p>
      <div class="si-row"><label class="sr" for="keep-email">Email</label><input id="keep-email" type="email" autocomplete="email" required placeholder="you@example.com"><button class="btn go" type="submit">Keep my team</button></div></div></form>`;
  }
  async function render() {
    header();
    const u = C.user();
    if (u && !prof) await loadProfile();
    const err = (link && link.error ? fail(`That sign-in link didn't work: ${link.error}. Send yourself a new one.`) : "") + (guestErr ? fail(guestErr) : "") + (u && u.guest && !joinId && !(clubId && joinCode) ? keepCard() : "");
    guestErr = null;
    let invite = "";
    if (joinId && coCode) {
      const v = await C.rpc("fk_co_peek", { p_id: joinId, p_code: coCode }).catch((e) => ({ error: e.message }));
      if (!v.error) v.coTeam = v.teamName || "a team";
      invite = v.error ? fail(v.error) : u ? coCard(v) : "";
      if (!u && !v.error) return page(`${err}${signInCard(v)}`);
    } else if (joinId) {
      const v = await C.rpc("fk_view", { p_id: joinId, p_since: null }).catch((e) => ({ error: e.message }));
      invite = v.error ? fail(v.error) : u ? joinCard(v) : "";
      if (!u && !v.error) return page(`${err}${signInCard(v)}`);
    }
    // an all-sport league's page, or its invite
    if (clubId) {
      const v = await C.rpc("fk_club", { p_id: clubId }).catch((e) => ({ error: e.message }));
      if (v.error) return page(`${err}${fail(v.error)}${u ? "" : signInCard()}`);
      const invited = !!joinCode && (v.in || []).length < (v.sports || []).length;
      if (!u) return page(`${err}${signInCard({ name: v.name, sport: (v.sports || [])[0], club: (v.sports || []).filter((k) => S.ALL[k]).map(sportShort).join(", ") })}`);
      if (invited) return page(`${err}${clubJoinCard(v)}`);
      if (!v.member) return page(`${err}${fail(`You're not in ${v.name}. Ask its commissioner for the invite link.`)}`);
      return page(`${err}${clubPage(v)}`);
    }
    // a league set up before signing in: once signed in, it's made right away (that's what the button said)
    if (u && takePending()) { view = "new"; return makeLeague(); }
    if (!u && view === "new" && !waiting) return page(newForm());
    if (!u) return page(`${err}${invite}${signInCard()}`);
    if (rematchId && !rematch && !rematchErr) await loadRematch();
    if (rematchErr) return page(fail(rematchErr));
    if (recovery) return page(newPasswordCard());
    if (view === "new") return page(newForm());
    if (view === "club") return page(clubNewForm());
    const mine = await C.rpc("fk_mine", {}).catch((e) => ({ error: e.message }));
    // on an invite, the join form is the page; your other leagues, if any, follow it quietly
    if (joinId) return page(`${err}${invite}${Array.isArray(mine) && mine.length ? `<div class="head" style="margin-top:8px"><h2 style="margin:0">My other leagues</h2></div><div class="lgl">${mine.map(card).join("")}</div>` : ""}`);
    page(`${err}${invite}
      <div class="su"><div class="nl-band lg-band dl-band"><div class="nl-bi"><span class="dl-eyebrow">Draft Lab</span><h1 class="disp">My leagues</h1><p class="dl-lede">${esc(shownSummary(mine))}</p>
        <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn go" data-a="new">Start a league</button><a class="btn" href="/fantasy/quick/">Quick game</a></div></div>
        <div class="dl-me">${profChip()}<button type="button" class="si-link" data-a="account">${prof && prof.username ? `Signed in as ${esc(prof.username)} · sign-in settings` : "Set a username and password"}</button></div></div>
      <div id="lg-push"></div>
      ${Array.isArray(mine) ? clubStrip(mine) : ""}
      ${mine.error ? fail(mine.error) : mine.length ? (mine.some((l) => !l.club) ? leagueList(mine.filter((l) => !l.club)) : "") : joinId ? "" : `<div class="card"><div class="bd stack"><p style="margin:0"><b>No leagues yet.</b></p><p class="ps" style="margin:0">Start one and send your friends the invite link, or open the invite link your commissioner sent you.</p><div><button class="btn go" data-a="new">Start a league</button></div></div>`}</div>`);
  }
  // The line under "My leagues": how many, and what's happening in them now
  // the summary counts the leagues on the page, not the hidden ones
  function shownSummary(mine) {
    if (!Array.isArray(mine)) return leagueSummary(mine);
    // an all-sport league counts once, as the furthest along of its sports
    const rank = { live: 0, season: 1, done: 2 }, seen = {};
    mine = mine.filter((l) => { if (!l.club) return true; const c = seen[l.club]; if (!c) { seen[l.club] = l; return true; } if ((rank[l.phase] ?? 3) < (rank[c.phase] ?? 3)) { Object.assign(c, { phase: l.phase, card: l.card }); } return false; }).map((l) => (l.club ? Object.assign({}, l, { id: "club:" + l.club }) : l));
    const shown = mine.filter((l) => !hiddenSet()[l.id]);
    return mine.length && !shown.length ? `${mine.length} hidden league${mine.length === 1 ? "" : "s"}` : leagueSummary(shown) + (shown.length < mine.length ? ` · ${mine.length - shown.length} hidden` : "");
  }
  function leagueSummary(mine) {
    if (!Array.isArray(mine) || !mine.length) return "Start a league and send the invite link, or open the link your commissioner sent you.";
    const n = (k) => mine.filter((l) => l.phase === k).length, parts = [`${mine.length} league${mine.length === 1 ? "" : "s"}`];
    if (n("live")) parts.push(`${n("live")} drafting now`);
    const on = mine.filter((l) => l.phase === "season" && !(l.card && l.card.weeks != null && l.card.week > l.card.weeks + (l.card.playoffWeeks || 0))).length;
    if (on) parts.push(`${on} in season`);
    const open = mine.filter((l) => !["season", "live", "done"].includes(l.phase)).length;
    if (open) parts.push(`${open} with the draft room open`);
    return parts.join(" · ");
  }
  // Your leagues by sport: chips for each sport you play (with counts) once there's more than one, and under All the
  // leagues grouped by sport, the one in season first. The chip you picked sticks in this browser.
  const LG_SPORT_KEY = "fk-lgsport";
  // Leagues you've hidden: a finished season you don't want leading your pages any more. Kept in this browser
  // ("ds-hidden", which the "Your leagues, right now" strip reads too: fantasy-kit/home.js) and, signed in, sent to
  // your account with the site's other saves (assets/account.js), so it holds on every device. A hidden league is
  // still yours and still opens from the Hidden list at the bottom of this page.
  const HID_KEY = "ds-hidden";
  const hiddenSet = () => { try { return (JSON.parse(localStorage.getItem(HID_KEY) || "null") || {}).leagues || {}; } catch (e) { return {}; } };
  const setHidden = (id, on) => { try { const all = JSON.parse(localStorage.getItem(HID_KEY) || "null") || {}; all.leagues = all.leagues || {}; if (on) all.leagues[id] = 1; else delete all.leagues[id]; localStorage.setItem(HID_KEY, JSON.stringify(all)); } catch (e) { /* no storage */ } };
  function leagueList(all) {
    const hid = hiddenSet(), mine = all.filter((l) => !hid[l.id]), put = all.filter((l) => hid[l.id]);
    const row = (l, on) => `<li><a href="${esc(lgUrl(l))}">${esc(l.name)}</a><button type="button" class="btn sm" data-lghide="${esc(l.id)}" data-on="${on ? 1 : 0}">${on ? "Show" : "Hide"}</button></li>`;
    const manage = `<details class="lg-manage"${put.length ? " open" : ""}><summary>${put.length ? `Hidden leagues (${put.length})` : "Hide a league"}</summary>
      <p class="ps">A hidden league stays yours. It just stops showing here and in "Your leagues, right now", on every device you're signed in on.</p>
      <ul>${put.map((l) => row(l, true)).join("")}${mine.map((l) => row(l, false)).join("")}</ul></details>`;
    if (!mine.length) return `<div class="card"><div class="bd"><p style="margin:0"><b>Every league is hidden.</b> <span class="ps">Show one from the list below.</span></p></div></div>` + manage;
    return leagueShown(mine) + manage;
  }
  function leagueShown(mine) {
    const counts = {};
    for (const l of mine) counts[l.sport] = (counts[l.sport] || 0) + 1;
    const sports = Object.keys(counts).filter((k) => S.ALL[k]).sort((a, b) => (a === S.inSeason() ? -1 : b === S.inSeason() ? 1 : 0) || S.ALL[a].name.localeCompare(S.ALL[b].name));
    if (sports.length < 2) return `<div class="lgl">${mine.map(card).join("")}</div>`;
    let cur = ""; try { cur = localStorage.getItem(LG_SPORT_KEY) || ""; } catch (e) { /* no storage */ }
    if (cur && !counts[cur]) cur = "";
    const chips = `<div class="chips lg-sports" role="group" aria-label="Sport">${[["", "All sports", mine.length]].concat(sports.map((k) => [k, S.ALL[k].short || S.ALL[k].name, counts[k]])).map(([k, n, c]) => `<button type="button" data-lgsport="${k}" aria-pressed="${k === cur}">${esc(n)} <span class="ps">${c}</span></button>`).join("")}</div>`;
    const body = cur ? `<div class="lgl">${mine.filter((l) => l.sport === cur).map(card).join("")}</div>`
      : sports.map((k) => `<h2 class="lg-grp">${icon(k)}<span>${esc(S.ALL[k].short || S.ALL[k].name)}</span></h2><div class="lgl">${mine.filter((l) => l.sport === k).map(card).join("")}</div>`).join("");
    return chips + body;
  }
  // One league in the list, in its own colors: the crest, the league and your team, where the season is, and the
  // numbers that matter right now (your finish or standing and your record; the draft's progress before that)
  function card(l) {
    const c = l.card || {}, when = (t) => new Date(t).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
    const total = c.weeks != null ? c.weeks + (c.playoffWeeks || 0) : null, over = l.phase === "season" && total != null && c.week > total;
    const br = U.leagueBrand(l.name, l.brand), col = U.brandC(br);
    let status = "", tone = "", stats = [], bar = null;
    if (l.phase === "season") {
      if (c.start && Date.now() < c.start) status = `Week 1 starts ${when(c.start)}`;
      else if (over) status = `${c.season ? c.season + " season" : "Season"} over`;
      else if (c.week != null) { status = c.weeks != null && c.week > c.weeks ? `Playoffs, week ${c.week}` : `Week ${c.week}${c.weeks ? ` of ${c.weeks}` : ""}`; tone = "on"; }
      if (c.format === "guillotine") stats.push([c.alive === false ? "Out" : "Alive", c.alive === false ? "Chopped" : "Still standing"]);
      else if (l.team != null) {
        if (over && c.place) stats.push([U.ord(c.place), "Finish"]);
        else if (c.rank && (c.w || c.l || c.t || c.cw)) stats.push([U.ord(c.rank), over ? "Regular season" : "Standing"]);
        if (c.format !== "roto") {
          if (c.cats && (c.cw || c.cl || c.ct)) stats.push([`${c.cw}-${c.cl}-${c.ct}`, "Categories"]);
          else if (c.w || c.l || c.t) stats.push([`${c.w}-${c.l}${c.t ? "-" + c.t : ""}`, "Record"]);
        }
      }
    } else if (l.phase === "live") { status = "Drafting now"; tone = "live"; if (c.total) { bar = c.picks / c.total; stats.push([`${c.picks}`, `of ${c.total} picks`]); } }
    else if (l.phase === "done") status = "Draft done, the season starts soon";
    else { status = "Draft room open"; tone = "on"; if (c.teams) stats.push([`${c.claimed}/${c.teams}`, "teams claimed"]); }
    const facts = [esc(S[l.sport].name), c.teams ? `${c.teams} teams` : ""].filter(Boolean).join(", ");
    const chips = `${c.teamName ? `<span class="lgc-team">${esc(c.teamName)}</span>` : ""}<span class="lgc-st ${tone}">${esc(status)}</span>${l.commish ? `<span class="lgc-cm">Commissioner</span>` : ""}`;
    return `<a class="card lgc" href="${esc(lgUrl(l))}" style="--lc:${col}">${l.phase === "season" || l.brand ? `<span class="lg-cr">${U.leagueCrest(br)}</span>` : `<span class="lg-sp sp-${esc(l.sport)}">${icon(l.sport)}</span>`}
      <span class="lgc-m"><b class="lgc-n">${esc(l.name)}</b><small>${facts}</small><span class="lgc-chips">${chips}</span>${bar != null ? `<span class="lgbar" role="img" aria-label="${Math.round(bar * 100)}% of picks in"><i style="width:${(bar * 100).toFixed(1)}%"></i></span>` : ""}</span>
      ${stats.length ? `<span class="lgc-stats">${stats.map(([big, small], i) => `<span class="lgstat${tone === "live" ? " live" : ""}${i ? " sec" : ""}"><b>${esc(big)}</b><small>${esc(small)}</small></span>`).join("")}</span>` : ""}<span class="lgc-go" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span></a>`;
  }

  function signInCard(inv) {
    const k0 = inv && S[inv.sport] ? inv.sport : S.inSeason();
    const band = (title, body) => (inv ? `<div class="su sp-${k0}"><div class="nl-band si-band">${FIELD[k0]}<div class="nl-bi"><h1 class="disp">${title}</h1>${body}</div></div></div>`
      : `<div class="su"><div class="nl-band si-band dl-band"><div class="nl-bi"><span class="dl-eyebrow">Draft Lab</span><h1 class="disp">${title}</h1>${body}</div></div></div>`);
    if (sent) return band("Check your email", `<p>We sent a sign-in link to <b style="color:#fff;overflow-wrap:anywhere">${esc(sent)}</b>.</p>
        <div class="si-card">
          <ol class="si-steps"><li>Open the email from Draft Lab on the phone or computer you want to play on.</li><li>Tap <b>Sign in</b>. The link works once and expires in an hour.</li><li>You land back here, signed in.</li></ol>
          <p class="ps">Nothing there after a minute? Check spam, or send it again.</p>
          <div class="si-row"><button class="btn go" data-a="resend">Send it again</button><button class="btn" data-a="again">Use a different email</button></div></div>`);
    if (confirmTo) return band("Confirm your email", `<p>Your account is made. We sent a confirmation link to <b style="color:#fff;overflow-wrap:anywhere">${esc(confirmTo)}</b>.</p>
        <div class="si-card">
          <ol class="si-steps"><li>Open the email from Draft Lab.</li><li>Tap <b>Confirm</b>. You land back here, signed in.</li><li>After that, sign in any time with your username and password.</li></ol>
          <p class="ps">Nothing there after a minute? Check spam.</p>
          <div class="si-row"><button class="btn" data-a="si-mode" data-m="password">Back to sign in</button></div></div>`);
    if (resetTo) return band("Check your email", `<p>If <b style="color:#fff;overflow-wrap:anywhere">${esc(resetTo)}</b> has an account, we sent it a link to reset the password.</p>
        <div class="si-card"><ol class="si-steps"><li>Open the email and tap the reset link.</li><li>You land back here and pick a new password.</li></ol>
          <div class="si-row"><button class="btn" data-a="si-mode" data-m="password">Back to sign in</button></div></div>`);
    const guestOk = oneWeek() && provs && provs.anonymous;
    const lead = !inv && waiting ? `<h1 class="disp">${guestOk ? "Start" : "Sign in to make"} ${esc(form.name || (guestOk ? "your game" : "your league"))}</h1>
        <p>Your settings are saved. ${guestOk ? "Start as a guest, or sign in, and the game is made right away." : "Sign in or make an account and the league is made right away."} <button type="button" class="si-link" data-a="new" style="color:#fff">Back to the settings</button></p>`
      : inv ? `<p class="jn-kick">${icon(k0, "sp-ic")}You're invited</p><h1 class="disp">${esc(inv.name)}</h1>
        <p>${inv.coTeam != null ? `Co-manage ${esc(inv.coTeam)}${inv.manager ? ` with ${esc(inv.manager)}` : ""}. Sign in or make an account to join.` : inv.club ? `An all-sport league: ${esc(inv.club)}. Sign in or make an account and you have a team in each.` : `A ${esc(S[k0].name.toLowerCase())} league with ${inv.draft.teams.length} teams. Sign in or make an account, then pick your team.`}</p>` : `<h1 class="disp">Draft with your friends.</h1>
        <p>Start a league, send the invite link and draft live. Every move saves for the whole league, and you can get an email when a trade offer or a waiver result needs you.</p>
        <div class="lg-cta"><button type="button" class="btn go" data-a="new">Set up a league</button><span>No account needed until you make it.</span></div>`;
    const tabs = `<div class="si-tabs" role="tablist" aria-label="Sign in or make an account">${[["password", "Sign in"], ["signup", "Create account"]].map(([m, n]) => `<button type="button" role="tab" aria-selected="${siMode === m || (m === "password" && (siMode === "forgot" || siMode === "link"))}" data-a="si-mode" data-m="${m}">${n}</button>`).join("")}</div>`;
    const pwField = (id, auto, label) => `<label for="${id}">${label}</label><div class="si-pw"><input id="${id}" type="password" autocomplete="${auto}" required minlength="${auto === "new-password" ? 8 : 1}"><button type="button" class="si-show" data-a="si-show" data-for="${id}" aria-label="Show password">Show</button></div>`;
    const alt = (items) => `<div class="si-alt">${items.map(([m, n]) => `<button type="button" class="si-link" data-a="si-mode" data-m="${m}">${n}</button>`).join("")}</div>`;
    const go = (label) => `<button class="btn go si-go" type="submit"${busy ? " disabled" : ""}>${busy ? "One moment…" : label}</button>`;
    // Google (or Apple), once it's switched on in Supabase
    if (!provs) C.providers().then((p) => { provs = p; if (p.google || p.apple || p.anonymous) render(); });
    // an invite, with guest accounts on: join with just a name, no email or password (an email comes later, to keep the team)
    const guestJoin = inv && provs && provs.anonymous && !sent && !confirmTo && !resetTo ? `<div class="si-card si-guest"><button type="button" class="btn go si-go" data-a="guest"${busy ? " disabled" : ""}>${busy ? "One moment…" : "Join with just your name"}</button><p class="ps">No account needed: pick your team on the next screen. Add your email any time to keep it on another phone or computer.</p><p class="ps si-or">or sign in</p></div>` : "";
    // a quick game (one week, one night) waiting on sign-in: make it as a guest, same as joining one
    const guestMake = !inv && waiting && oneWeek() && provs && provs.anonymous && !sent && !confirmTo && !resetTo ? `<div class="si-card si-guest"><button type="button" class="btn go si-go" data-a="guest"${busy ? " disabled" : ""}>${busy ? "One moment…" : "Start it as a guest"}</button><p class="ps">No account needed: the game is made right away and you send your friends the link. Add your email any time to keep it on another phone or computer.</p><p class="ps si-or">or sign in</p></div>` : "";
    const outside = provs && (provs.google || provs.apple) ? `<div class="si-oauth">${provs.google ? `<button type="button" class="btn si-oa" data-a="oauth" data-p="google">Continue with Google</button>` : ""}${provs.apple ? `<button type="button" class="btn si-oa" data-a="oauth" data-p="apple">Continue with Apple</button>` : ""}<p class="ps si-or">or</p></div>` : "";
    const forms = {
      password: `<form class="si-card" id="pw-in">${tabs}${outside}
          <label for="pi-login">Username or email</label><input id="pi-login" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" required value="${esc(C.lastEmail())}">
          ${pwField("pi-pw", "current-password", "Password")}${go("Sign in")}
          ${alt([["forgot", "Forgot your password?"], ["link", "Email me a sign-in link instead"]])}
          <p class="ps">Signed in with an emailed link before? Use a link once more, then set a username and password from your profile.</p></form>`,
      signup: `<form class="si-card" id="pw-up">${tabs}${outside}
          <label for="pu-user">Username</label><input id="pu-user" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" required maxlength="20" pattern="[A-Za-z0-9_.\\x2D]{3,20}" aria-describedby="pu-user-h"><p class="ps" id="pu-user-h">3 to 20 letters, numbers, dots, dashes or underscores. It's how you sign in.</p>
          <label for="pu-email">Email</label><input id="pu-email" type="email" autocomplete="email" required value="${esc(C.lastEmail())}" aria-describedby="pu-email-h"><p class="ps" id="pu-email-h">For league alerts and resetting your password. Other managers never see it.</p>
          ${pwField("pu-pw", "new-password", "Password")}<p class="ps">At least 8 characters.</p>${go("Create account")}</form>`,
      forgot: `<form class="si-card" id="pw-forgot">${tabs}
          <p class="si-note">Enter your username or email. We'll email you a link to pick a new password.</p>
          <label for="pf-login">Username or email</label><input id="pf-login" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" required value="${esc(C.lastEmail())}">
          ${go("Email me a reset link")}${alt([["password", "Back to sign in"]])}</form>`,
      link: `<form class="si-card" id="signin">${tabs}
          <label for="si-email">Email</label>
          <div class="si-row"><input id="si-email" type="email" autocomplete="email" required value="${esc(C.lastEmail())}" placeholder="you@example.com"><button class="btn go" type="submit"${busy ? " disabled" : ""}>Email me a sign-in link</button></div>
          <p class="ps">No password needed: the link signs you in.</p>${alt([["password", "Use a password instead"]])}</form>`,
    };
    return inv ? `<div class="su sp-${k0}"><div class="nl-band si-band">${FIELD[k0]}<div class="nl-bi">${lead}${guestJoin}${forms[siMode] || forms.password}</div></div>`
      : `<div class="su"><div class="nl-band si-band dl-band"><div class="nl-bi"><span class="dl-eyebrow">Draft Lab</span>${lead}${guestMake ? `<div class="si-stack">${guestMake}${forms[siMode] || forms.password}</div>` : forms[siMode] || forms.password}</div></div>
      <div class="mk-how" style="margin-top:14px">
        <div class="mk-tip"><b>Draft live or slow</b><p>Snake, auction, mystery packages or white elephant, with a pick clock from 30 seconds to 8 hours.</p></div>
        <div class="mk-tip"><b>A whole season</b><p>Lineups, waivers, trades and playoffs, scored from real games. Redraft, keeper or dynasty.</p></div>
        <div class="mk-tip"><b>Your formats</b><p>Guillotine, vampire, pick your opponent, Robin Hood, Conquest, Kingslayer, best ball and more.</p></div>
      </div></div>`;
  }
  // after a reset link: pick the new password before anything else
  const newPasswordCard = () => `<div class="card" style="max-width:520px;margin:0 auto 16px"><div class="mod-h"><h2>Pick a new password</h2></div><form class="bd stack" id="pw-new">
      <div class="field"><label for="pn-pw">New password</label><div class="si-pw"><input id="pn-pw" type="password" autocomplete="new-password" required minlength="8"><button type="button" class="si-show" data-a="si-show" data-for="pn-pw" aria-label="Show password">Show</button></div><p class="ps" style="margin:4px 0 0">At least 8 characters.</p></div>
      <div class="row" style="gap:8px"><button class="btn go" type="submit">Save the password</button><button type="button" class="btn ghost" data-a="pw-skip">Not now</button></div></form></div>`;
  // username and password for a signed-in account (people who signed up with an emailed link have neither)
  function accountDialog() {
    const u = C.user(), un = prof && prof.username;
    U.dialog(`<h3>Username and password</h3><p class="ps" style="margin:0 0 12px">Signed in as ${esc(u ? u.email : "")}. Sign in with your username or this email, and your password.</p>
      <form id="acct-user" class="stack" style="gap:6px"><label for="ac-user">Username</label><div class="si-row"><input id="ac-user" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="20" required value="${esc(un || "")}" placeholder="Pick one"><button class="btn" type="submit">${un ? "Change it" : "Save it"}</button></div><p class="ps" style="margin:0">3 to 20 letters, numbers, dots, dashes or underscores.</p></form>
      <form id="acct-pw" class="stack" style="gap:6px;margin-top:16px"><label for="ac-pw">${prof && prof.hasPassword === false ? "Set a password" : "New password"}</label><div class="si-row"><div class="si-pw" style="flex:1 1 220px"><input id="ac-pw" type="password" autocomplete="new-password" minlength="8" required><button type="button" class="si-show" data-a="si-show" data-for="ac-pw" aria-label="Show password">Show</button></div><button class="btn" type="submit">Save the password</button></div><p class="ps" style="margin:0">At least 8 characters.</p></form>`, null, { wide: true });
    const D = $("#fk-dlg");
    D.querySelector("#acct-user").onsubmit = async (e) => {
      e.preventDefault();
      const r = await C.rpc("fk_username_set", { p_username: $("#ac-user").value.trim() }).catch((err) => ({ error: err.message }));
      if (!r || r.error) { U.toast((r && r.error) || "Couldn't save that.", true); return; }
      prof = Object.assign({}, prof, { username: r.username }); U.toast(`Your username is ${r.username}.`); D.close(); render();
    };
    D.querySelector("#acct-pw").onsubmit = async (e) => {
      e.preventDefault();
      try { await C.setPassword($("#ac-pw").value); U.toast("Password saved."); D.close(); } catch (err) { U.toast(err.message, true); }
    };
  }
  function joinCard(v) {
    const teams = v.draft.teams, seats = v.seats || {};
    if (v.me != null) return `<div class="banner"><b>You're already in ${esc(v.name)}.</b> <a href="/fantasy/league/?id=${esc(joinId)}">Open the league</a></div>`;
    const open = teams.map((t, i) => [t, i]).filter(([, i]) => seats[i] == null);
    if (!open.length) return fail(`Every team in ${v.name} has a manager.`);
    // an invite emailed for one team (&team=) picks that team, when it's still open
    const want = Number(params.get("team")), pickI = Number.isInteger(want) && open.some(([, i]) => i === want) ? want : open[0][1];
    const u = C.user(), guess = (prof && prof.name) || (u.email.split("@")[0] || "").replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 24);
    const k = v.sport;
    return `<div class="su sp-${k}"><form id="join"><div class="nl-band si-band jn-band">${FIELD[k] || ""}<div class="nl-bi">
        <p class="jn-kick">${icon(k, "sp-ic")}You're invited</p>
        <h1 class="disp">${esc(v.name)}</h1>
        <p>${esc(S[k].name)}, ${teams.length} teams, ${open.length} open${v.draft.phase !== "setup" ? ". The draft has started, so you take over that team's picks." : ". Pick a team and you're in."}</p>
      </div></div>
      <div class="nl-ess jn-body">
        <div class="fl"><div class="fl-l">Pick your team</div><fieldset class="seats"><legend class="sr">Pick a team</legend>${teams.map((t, i) => `<label class="${seats[i] != null ? "taken" : ""}"><input type="radio" name="team" value="${i}"${seats[i] != null ? " disabled" : pickI === i ? " checked" : ""}>${U.teamAv(t, "sm")}<span><b>${esc(t.name)}</b><small>${seats[i] != null ? esc(seats[i]) : "Open"}</small></span></label>`).join("")}</fieldset></div>
        <div class="g2"><div class="fl"><div class="fl-l"><label for="j-name">Your name</label></div><input id="j-name" type="text" maxlength="24" required value="${esc(guess)}" autocomplete="name"></div><div class="fl"><div class="fl-l"><label for="j-team">Your team's name</label></div><input id="j-team" type="text" maxlength="28" placeholder="Leave blank to keep it" autocomplete="off"></div></div>
        <div><button class="btn go" type="submit">Join the league</button></div>
      </div></form></div>`;
  }

  // a co-manager link (?join=<id>&co=<code>): one team, already picked, and your name
  function coCard(v) {
    if (v.me != null) return `<div class="banner"><b>You're already in ${esc(v.name)}.</b> <a href="/fantasy/league/?id=${esc(joinId)}">Open the league</a></div>`;
    if (v.count >= 2) return fail(`${v.teamName || "That team"} already has two co-managers.`);
    const u = C.user(), guess = (prof && prof.name) || (u.email.split("@")[0] || "").replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 24);
    const k = S[v.sport] ? v.sport : "nfl";
    return `<div class="su sp-${k}"><form id="cojoin"><div class="nl-band si-band jn-band">${FIELD[k] || ""}<div class="nl-bi">
        <p class="jn-kick">${icon(k, "sp-ic")}You're invited to co-manage</p>
        <h1 class="disp">${esc(v.teamName || "A team")}</h1>
        <p>${esc(v.name)}${v.manager ? `, with ${esc(v.manager)}` : ""}. Co-managers share the team: either of you can set the lineup, make trades and claim players, and you both get its alerts.</p>
      </div></div>
      <div class="nl-ess jn-body">
        <div class="fl"><div class="fl-l"><label for="cj-name">Your name</label></div><input id="cj-name" type="text" maxlength="24" required value="${esc(guess)}" autocomplete="name"></div>
        <div><button class="btn go" type="submit">Join as co-manager</button></div>
      </div></form></div>`;
  }

  /* ---------- start a league: six steps, one at a time, with a live summary beside them ---------- */
  const { ICON, icon, DRAFTS, RANGE_FMT, opt, fid, seg, cards, stepper, toggle, range, numIn, fld, group, art, pickCards, FIELD } = window.FK.setup;
  const SEASON_SUB = { h2h: "Play one team a week", h2hcats: "Every category is its own win or loss", roto: "Rank in each category over the whole season", allplay: "Your score against every team, every week", total: "Every point all season adds up. No matchups", guillotine: "The lowest score is cut each week" };
  const BONUS = { tep: 0.5, b100r: 3, b100c: 3, b300p: 3 };
  const noLimit = (x) => (x ? `${x}` : "No limit");

  // the league's style: one card that sets the few choices that define it
  // two choices define a league: what carries over to next season, and how a season is played
  // first, a season or one week; then for a season, what carries over to the next one
  const MODES = [["season", "A season", "Lineups, waivers, trades and playoffs, all season long"], ["week", "Quick game", "Draft, play one real night or week, crown a winner"]];
  // the mode card's name for basketball, where a one-week game is one night
  const modeName = (k) => (k === "week" && oneDay(form.sport) ? ["One day", "Draft tonight's games, crown a winner by midnight"] : null);
  // Keeper mode is one card: how many stay (a few up to everyone, which is dynasty) and every cost rule live inside it
  const KINDS = [["redraft", "Redraft", "A fresh draft every season"], ["keeper", "Keeper", "Keep players year to year, a few or everyone"]];
  // college rosters turn over every year (graduation, the draft, the portal), so a college league is a fresh draft
  // each season: no keepers, no dynasty
  const collegeOnly = () => !!(S[form.sport] && S[form.sport].college);
  // best ball counts each week's best scores, which only adds up in points: a category week has no single best lineup
  const bbOn = (sp) => !!form.bestball && scoringType(sp) === "points";
  // a one-week league: head to head only, and it plays the week that's on or the next one
  const oneWeek = () => form.kind === "week";
  const WEEK_OK = ["h2h", "h2hcats", "allplay"];
  // the formats a league type can use: one week is head to head; a guillotine or vampire is a single season
  const formatFits = (k) => (oneWeek() ? WEEK_OK.includes(k) : (k !== "guillotine" && k !== "vampire" && k !== "rental") || form.kind === "redraft") && k !== "showdown" || (k === "showdown" && oneWeek());
  // the week that's on (its start, the latest Monday 13:00 UTC, Tuesday for football) and the next, as dates to show
  function weekChoices(sp) {
    const DAY = 864e5, want = sp.key === "nfl" ? 2 : 1, now = Date.now(), d = new Date(now);
    d.setUTCHours(13, 0, 0, 0);
    let back = (d.getUTCDay() - want + 7) % 7; if (back === 0 && d.getTime() > now) back = 7;
    const cur = d.getTime() - back * DAY, next = cur + 7 * DAY;
    const day = (t) => new Date(t).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
    // the week ends the morning after its last day of games
    return { cur, next, left: next - now, curLabel: `${day(cur)} to ${day(next - DAY)}`, nextLabel: `${day(next)} to ${day(next + 6 * DAY)}` };
  }
  const FORMATS = { h2h: ["Head to head", "Play one team a week"], h2hcats: ["Head to head, each category", "Every category is its own win or loss"], roto: ["Rotisserie", "Season totals, ranked category by category"],
    allplay: ["All-play", "Your score against every team, every week"], total: ["Total points", "Every point all season adds up. No matchups"], showdown: ["Showdown", "One game: a captain at 1.5x and five flex"], guillotine: ["Guillotine", "The lowest score is cut every week"], vampire: ["Vampire", "One team skips the draft and steals"], rental: ["Rental", "The more you pay, the shorter you keep him"] };
  const formatOf = () => (form.rentOn && !oneWeek() && form.kind === "redraft" ? "rental" : vampOk() && form.vampOn ? "vampire" : form.season);
  function teamsHint() {
    const n = form.teams;
    const room = oneWeek() ? slateRoom() : null, all = showdown() && !capOn() ? 6 : form.season === "allplay" ? 16 : 20;
    const cap = room && room.max < all ? ` ${room.games === 1 ? "This game has" : "These games have"} ${room.players} players, enough for ${Math.max(...teamVals())} teams of ${room.per}.` : "";
    if (oneWeek()) return (form.season === "allplay" ? (n === 2 ? "Just the two of you: the higher score wins." : `Everyone is ranked 1 to ${n} on points. The top score wins.`) : n === 2 ? "Just you and one other team, head to head." : `${n / 2} games: everyone is paired off.`) + cap;
    if (form.season === "guillotine") return `${n - 1} weeks: one team is chopped each week until one is left.`;
    if (form.season === "roto" || form.season === "allplay" || form.season === "total") return "Everyone is ranked against everyone, so any number works.";
    return n % 2 ? `With an odd number, one team has a bye each week.` : "";
  }
  const formatsFor = (sp) => seasonsFor(sp).map(([k]) => k).concat(sp.key === "nfl" && scoringType(sp) === "points" && !oneWeek() ? ["vampire"] : [], !oneWeek() ? ["rental"] : []);
  const showdown = () => slateOn() && !!sdGame();
  function pickFormat(k) {
    form.vampOn = 0; form.rentOn = 0;
    if (k === "vampire") { RL.turnOn(form, "vampOn"); form.season = "h2h"; if (!["snake", "linear", "3rr"].includes(form.type)) form.type = "snake"; }
    else if (k === "rental") { form.rentOn = 1; if (!(form.aBudget >= 10)) form.aBudget = 1000; if (!["h2h", "h2hcats"].includes(form.season)) form.season = "h2h"; form.bestball = 0; form.halfOn = 0; form.hcOn = 0; if (form.type !== "dutch") form.type = "auction"; form.open = { rental: 1 }; }
    else form.season = k;
    if (k === "guillotine" || k === "vampire" || k === "rental") form.kind = "redraft";
    if (oneWeek() && !WEEK_OK.includes(k)) form.kind = "redraft";
    form.faab = null;
  }
  const { SC_SUB } = window.FK.setup;
  const DRAFT_SHORT = { cap: "Salary cap", sealed: "Sealed", snake: "Snake", auction: "Auction", dutch: "Dutch auction", linear: "Linear", "3rr": "Third-round reversal", mystery: "Mystery packages", elephant: "White elephant", pack: "Pack" };
  function startingPoints(sp) {
    const presets = oneWeek() && SLATE_SPORTS.includes(sp.key) ? [["classic", "Live draft", "A quick snake draft"], ["sealed", "Sealed lists", "Rank privately, draft together"], ["cap", "Salary cap", "Build a lineup under a budget"]]
      : [["classic", "Classic", "Standard scoring and a snake draft"], ["auction", "Auction", "$200 budgets and live bidding"], ["guillotine", "Guillotine", "The lowest score is chopped"], sp.college ? ["bestball", "Best ball", "Your best scores count"] : ["dynasty", "Dynasty", "Keep your roster year to year"]];
    const saved = templates.get("all", []).filter((t) => t.rules && t.rules.sport === sp.key);
    return `<section class="nl-sec nl-start"><div class="nl-start-head"><div><h2 class="nl-h">Choose a starting point</h2><p class="nl-sub">Use a template, then change any rule in Full customization.</p></div><button class="btn sm" type="button" data-full-custom>Build your own</button></div>
      <div class="nl-presets" role="group" aria-label="Starting templates">${presets.map(([k, name, sub]) => `<button type="button" data-launch-template="${k}" aria-pressed="${presetChoice === k}"><b>${esc(name)}</b><small>${esc(sub)}</small></button>`).join("")}</div>
      <div class="nl-template-tools">${saved.length ? `<label>Saved rule sets <select id="saved-rules"><option value="">Choose a saved setup</option>${saved.map((t, i) => `<option value="${i}">${esc(t.name)}</option>`).join("")}</select></label>` : ""}<button type="button" class="btn sm" data-import-league>Import from Sleeper, ESPN or Yahoo</button><button type="button" class="btn sm ghost" data-save-rules>Save these rules</button><button type="button" class="btn sm ghost" data-share-rules>Copy setup link</button><span class="ps">Names and account details stay out of templates.</span></div></section>`;
  }
  // ---------- import a league's settings (fantasy-kit/import.js) ----------
  let imported = null;
  const IM = () => window.FK.importer;
  function importReport() {
    if (!imported) return "";
    const r = imported, n = r.notes, u = r.unmapped;
    return `<div class="banner nl-imported" role="status"><b>Imported from ${esc(r.source)}${r.name ? `: ${esc(r.name)}` : ""}.</b> <span>Teams, lineup, bench, scoring, draft, waivers and playoffs are set from it. Check them in Full customization, then add your names.</span>
      ${n.length ? `<p class="imp-h">Check these</p><ul>${n.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
      ${u.length ? `<p class="imp-h">Not carried over</p><p class="imp-u">${u.map(esc).join(", ")}</p>` : ""}
      <button type="button" class="btn sm ghost" data-import-clear>Dismiss</button></div>`;
  }
  function applyImport(r) {
    grab();
    const keep = { me: form.me, team: form.team };
    for (const key of Object.keys(form)) delete form[key];
    Object.assign(form, JSON.parse(JSON.stringify(FORM_DEFAULTS)), keep, r.form);
    if (!form.name) form.name = r.name || "";
    delete form.sx;
    form.customize = true; presetChoice = "custom"; templateNote = ""; templateError = "";
    imported = r;
    derive();
  }
  function importDialog() {
    const sports = [["nfl", "Football"], ["nba", "Basketball"], ["mlb", "Baseball"], ["nhl", "Hockey"]];
    const D = U.dialog(`<h3>Import a league's settings</h3>
      <p class="ps">Paste your league's link. Draft Lab copies the teams, lineup, scoring, draft, waivers and playoffs so you can set up the same league here, then shows anything that didn't carry over.</p>
      <form class="imp-f"><label for="imp-link">League link (Sleeper, ESPN or Yahoo)</label><input id="imp-link" name="link" type="text" autocomplete="off" placeholder="Paste the link from your league's page">
      <div class="imp-espn"><label for="imp-sport">ESPN sport, for an ID without a link</label><select id="imp-sport" name="sport">${sports.map(([k, l]) => `<option value="${k}"${k === form.sport ? " selected" : ""}>${l}</option>`).join("")}</select></div>
      <details class="imp-yahoo"><summary>Private Yahoo league?</summary><p class="ps">Yahoo only shares a private league with its members, so copy the settings instead: open your league, go to <b>League</b> &gt; <b>Settings</b>, select the whole page (Ctrl+A or Cmd+A), copy it and paste it here.</p>
        <label for="imp-text" class="sr-only">Yahoo settings page</label><textarea id="imp-text" name="text" rows="6" placeholder="Paste the whole Settings page"></textarea></details>
      <p class="imp-why" id="imp-why" role="alert"></p>
      <div class="row" style="gap:10px;justify-content:flex-end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn go" type="submit" id="imp-go">Import</button></div></form>`,
    (fd, f) => { runImport(String(fd.get("link") || ""), String(fd.get("text") || ""), String(fd.get("sport") || "nfl"), f); return false; });
    setTimeout(() => { const i = D.querySelector("#imp-link"); if (i) i.focus(); }, 30);
  }
  async function runImport(link, text, sportPick, f) {
    const why = (m) => { const el = f.querySelector("#imp-why"); if (el) el.textContent = m; };
    const go = f.querySelector("#imp-go");
    const I = IM();
    if (!I) return why("The importer didn't load. Refresh the page and try again.");
    const inp = text.trim() ? { source: "yahoo", text } : I.parseInput(link);
    if (!inp) return why("Paste a Sleeper or ESPN league link, or a Yahoo settings page.");
    if (inp.source === "yahoo-link" && !inp.id) return why("Paste the league's link (it has the league number in it), or open \"Private Yahoo league?\" below and paste the Settings page.");
    go.disabled = true; go.textContent = "Importing…"; why("");
    try {
      let r;
      if (inp.source === "sleeper") {
        const lg = await fetch(`https://api.sleeper.app/v1/league/${inp.id}`).then((x) => (x.ok ? x.json() : null));
        if (!lg) throw new Error("Sleeper couldn't find that league. Check the link.");
        const dr = lg.draft_id ? await fetch(`https://api.sleeper.app/v1/draft/${lg.draft_id}`).then((x) => (x.ok ? x.json() : null)).catch(() => null) : null;
        r = I.fromSleeper(lg, dr, S);
      } else if (inp.source === "espn") {
        const sport = inp.sport || sportPick;
        const j = await C.importEspn(sport, inp.id, inp.season);
        if (!j || j.error === "private") throw new Error("That ESPN league is private. The commissioner can turn on League Settings > Basic Settings > \"Make league viewable to public\", import, then turn it back off. Or copy the settings by hand." + (C.user() ? "" : " (Linked it through the site's ESPN connector? Sign in first.)"));
        if (j.error === "not_found") throw new Error(`ESPN has no ${sport === "nfl" ? "football" : sport === "nba" ? "basketball" : sport === "mlb" ? "baseball" : "hockey"} league with that ID. Check the link, or pick the right sport.`);
        if (j.error) throw new Error("ESPN didn't answer. Try again in a minute.");
        r = I.fromEspn(j, sport, S);
        if (j.via === "connector") r.notes.unshift(`This private league was read from the ESPN connector's last sync${j.synced ? ` (${new Date(j.synced).toLocaleDateString("en-US", { month: "short", day: "numeric" })})` : ""}`);
      } else if (inp.source === "yahoo-link") {
        const j = await C.importYahoo(inp.sport, inp.id);
        if (!j || j.error === "private") throw new Error("That Yahoo league isn't public, so Yahoo won't share it. Open \"Private Yahoo league?\" below and paste its Settings page instead.");
        if (j.error === "not_found") throw new Error("Yahoo has no league with that link. Check it, or paste the Settings page below.");
        if (j.error) throw new Error("Yahoo didn't answer. Try again in a minute, or paste the Settings page below.");
        r = I.fromYahooText(j.text, S);
      } else r = I.fromYahooText(inp.text, S);
      applyImport(r);
      document.getElementById("fk-dlg").close();
      await render();
      const b = $(".nl-imported"); if (b) b.scrollIntoView({ block: "center", behavior: "smooth" });
    } catch (err) {
      why(err.message || "Couldn't import that league.");
    } finally { go.disabled = false; go.textContent = "Import"; }
  }

  function usePreset(k) {
    const keep = { sport: form.sport, teams: form.teams, name: form.name, me: form.me, team: form.team, kind: oneWeek() ? "week" : "redraft" };
    if (oneWeek()) for (const field of ["slPeriod", "slWeek", "slKind", "slOne", "slGames", "scoring"]) if (form[field] != null) keep[field] = form[field];
    for (const key of Object.keys(form)) delete form[key];
    Object.assign(form, JSON.parse(JSON.stringify(FORM_DEFAULTS)), keep);
    if (k === "dynasty") form.kind = "dynasty";
    if (["auction", "sealed", "cap"].includes(k)) form.type = k;
    if (k === "guillotine") form.season = "guillotine";
    if (k === "bestball") { form.bestball = 1; form.scoring = Object.keys(S[form.sport].scorings).find((x) => S[form.sport].scorings[x].type === "points") || "cp"; }
    if (form.kind === "week") oneWeekDefaults();
    form.customize = false; presetChoice = k; templateNote = ""; templateError = ""; imported = null;
    derive();
  }
  // a field drawn behind the header, one for each sport
  // The sport row at the top of Start a league: each sport, and (for a season, not a quick game) "All sports", which
  // swaps in the all-sport form: one group of managers, a league in each sport they pick, and one overall table.
  const ALL_ICON = `<svg class="sp-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7.5" cy="7.5" r="3.2"/><circle cx="16.5" cy="7.5" r="3.2"/><circle cx="7.5" cy="16.5" r="3.2"/><circle cx="16.5" cy="16.5" r="3.2"/></svg>`;
  function sportRow(cur) {
    const quick = cur !== "all" && oneWeek();
    return `<div class="nl-sports" role="radiogroup" aria-label="Sport">${(quick ? Object.values(S.ALL) : S.SEASON_SPORTS).map((s) => `<label class="nl-sp"><input type="radio" name="sport" value="${s.key}"${s.key === cur ? " checked" : ""}>${icon(s.key)}<span class="sp-l">${esc(s.short || s.name)}</span><span class="sp-a">${esc(s.short || s.key.toUpperCase())}</span></label>`).join("")}${
      quick ? "" : `<label class="nl-sp nl-all"><input type="radio" name="sport" value="all"${cur === "all" ? " checked" : ""}>${ALL_ICON}<span class="sp-l">All sports</span><span class="sp-a">All</span></label>`}</div>`;
  }
  // a new sport starts from its own lineup, scoring and slate
  function sportReset() { form.lineup = ""; form.bench = null; form.scoring = ""; form.weights = null; form.cats = null; form.posMax = {}; form.sx = SX.empty(); form.poolOnly = ""; form.plMode = ""; form.plText = ""; form.plIds = []; form.plFound = []; form.plMissed = []; form.plLabel = ""; form.confs = []; form.slPeriod = ""; form.slWeek = 0; form.slOne = ""; form.slGames = []; }
  function newForm() {
    derive();
    schedulePreview();
    const sp = S[form.sport];
    if (sp.key === "nhl" && !Object.hasOwn(form.posMax, "G")) form.posMax.G = 4;
    if (!(sp.scorings[form.scoring] || isCustom())) form.scoring = Object.keys(sp.scorings)[0];
    if (form.type === "cap" && !draftTypes(sp).includes("cap")) form.type = "snake";
    const dutch = form.type === "dutch", auction = form.type === "auction" || dutch;
    const seasons = SEASONS[scoringType(sp)];
    if (!seasons.some(([k]) => k === form.season)) form.season = "h2h";
    if (form.season === "guillotine" && form.kind === "dynasty") form.kind = "redraft";
    if (hcOn() && !HC_TYPES.includes(form.type)) form.type = "snake";
    // a Dutch auction's clock is how long prices fall: 30 seconds unless the commissioner picks another
    const clocksFor = dutch ? "dutch" : auction;
    if (!form.clocks || form.clocks !== clocksFor) { const was = form.clocks; form.clocks = clocksFor; const ok = auction ? [15, 30, 60] : [30, 60, 90, 120, 3600, 14400, 28800, 0]; if (!ok.includes(form.clock)) form.clock = dutch ? 30 : auction ? 15 : 90; else if (dutch && was !== undefined) form.clock = 30; else if (auction && was === "dutch") form.clock = 15; }
    const V = values(sp), fmt = formatOf(), gl = form.season === "guillotine";
    // a guillotine empties chopped rosters and a vampire's steals would pile up year after year, so both are redraft only
    const oneYear = gl ? "guillotine" : fmt === "vampire" ? "vampire" : null;
    // every league type can be picked: one that a format doesn't allow switches the format instead (below, on click)
    const modes = pickCards("mode", MODES.map((m) => (modeName(m[0]) ? [m[0]].concat(modeName(m[0])) : m)), oneWeek() ? "week" : "season", oneDay(form.sport) ? "A season or one day" : "A season or one week");
    if (collegeOnly() && (form.kind === "keeper" || form.kind === "dynasty")) form.kind = "redraft";
    const kinds = oneWeek() || collegeOnly() ? "" : pickCards("kind", KINDS, form.kind === "dynasty" ? "keeper" : form.kind, "League type");
    // a one-week league plays the week that's on, or the next one when too little of this week is left (or for
    // baseball, whose stats can't be split midweek)
    const wc = weekChoices(sp), tooLate = wc.left < 30 * 36e5;
    form.when = tooLate || sp.key === "mlb" || sp.key === "nhl" ? "next" : "now";
    const sdHtml = "";
    const slateHtml = slateOn() ? slateSection() : "";
    const whenHtml = slateOn() || !oneWeek() ? "" : `<p class="nl-when ps">${form.when === "now" ? `Plays this week, ${esc(wc.curLabel)}. It starts when the draft ends, and games played before then don't count.` : `Plays next week, ${esc(wc.nextLabel)}${sp.key === "nhl" ? ": hockey plays a full Monday–Sunday scoring week" : sp.key === "mlb" ? ": baseball can't split a week midway" : ": too little of this week is left"}.`}</p>`;
    const cats = scoringType(sp) === "cats";
    const label = (k) => (oneWeek() && k === "allplay" ? ["Everyone vs. everyone", "Top score wins. Everyone is ranked"] : oneWeek() && k === "h2h" && !cats ? ["Head to head", "Beat the team you're paired with"]
      : cats && k === "h2h" ? ["Most categories", "Head to head: win more categories, win the week"] : cats && k === "h2hcats" ? ["Each category", "Head to head: a 6-4 week counts as 6 wins"] : FORMATS[k]);
    const formats = pickCards("format", formatsFor(sp).filter(formatFits).map((k) => [k, label(k)[0], label(k)[1]]), fmt, "Format");
    const presets = Object.entries(sp.scorings).map(([k, x]) => [k, x.label === "Points" ? "Standard points" : x.label.replace(/ \(.*\)$/, ""), SC_SUB[k] || ""]).concat([["cp", "Custom points", "Set the points for every stat"]]);
    const live = auction ? [[15, "15 sec"], [30, "30 sec"], [60, "1 min"]] : [[30, "30 sec"], [60, "1 min"], [90, "90 sec"], [120, "2 min"], [3600, "1 hr"], [14400, "4 hr"], [28800, "8 hr"], [0, "No clock"]];
    const rows = ROWS(sp).map(([k, title, sub, value, body]) => {
      const open = !!form.open[k];
      return `<div class="nr${open ? " open" : ""}"><button type="button" class="nr-h" data-row="${k}" aria-expanded="${open}" aria-controls="nr-${k}"><span class="nr-t"><b>${esc(title)}</b><small>${esc(sub)}</small></span><span class="nr-v">${esc(value)}</span><span class="chev" aria-hidden="true"></span></button>${open ? `<div class="nr-b" id="nr-${k}">${body()}</div>` : ""}</div>`;
    }).join("");
    return `<div class="su sp-${sp.key}">
      <div class="nl-band">${FIELD[sp.key]}<div class="nl-bi">
        ${sportRow(form.sport)}
        <h1 class="disp">${dayOn() ? `Start a one-day ${form.sport === "cbb" ? "college basketball" : form.sport === "nhl" ? "hockey" : "basketball"} game` : oneWeek() ? `Start a ${form.sport === "cfb" ? "quick" : "one-week"} ${esc(sp.name.toLowerCase())} game` : `Start a ${esc(sp.name.toLowerCase())} league`}</h1>
        <p>${dayOn() ? "Pick tonight's games, draft with your group, and know the winner when the last game ends. Run it back tomorrow with the same people." : oneWeek() && form.sport === "cfb" ? "Pick one night, your Saturday, or a full FBS week. Play only the selected games and crown a winner when they finish. Run it back with the same people." : oneWeek() ? "Pick the games, draft with your group, play one real week and crown a winner. Run it back next week with the same people." : "Pick a league type and a format, give it a name, and you can send the invite link in a minute. Every rule has a default, and most can change after the draft."}</p>
      </div></div>
      <form class="nl-body" id="new" novalidate>
        ${templateError ? `<div class="banner loss" role="alert">${esc(templateError)} Use a starting point below to begin a new setup.</div>` : ""}
        ${templateNote ? `<div class="banner" role="status">${esc(templateNote)}</div>` : ""}
        ${importReport()}
        ${!C.user() ? `<div class="banner nl-out" style="margin:0 0 4px"><b>Set it up now, sign in at the end.</b> <span class="muted">Everything here is kept.</span></div>` : ""}
        ${rematch ? `<div class="banner" style="margin:0 0 4px"><b>Running it back: ${esc(rematch.name)}, the same ${rematch.n} teams and managers.</b> <span class="muted">Pick next week's games and go. Everyone in this week's game is in the new one.</span></div>` : ""}
        ${startingPoints(sp)}
        <section class="nl-sec nl-ess"><h2 class="nl-h">The basics</h2>
          <div class="nl-name"><label for="n-name">League name</label><input id="n-name" type="text" maxlength="40" required value="${esc(form.name || "")}" placeholder="Name your league" autocomplete="off"></div>
          <div class="g2">${fld("Your name", `<input id="n-me" type="text" maxlength="24" required value="${esc(form.me || "")}" autocomplete="name">`, "", "n-me")}${form.cOnly ? "" : fld("Your team's name", `<input id="n-team" type="text" maxlength="28" value="${esc(form.team || "")}" placeholder="Optional">`, "", "n-team")}</div>
          ${rematch || pyrOn() ? "" : `<div style="margin:4px 0 8px">${toggle("cOnly", "Commissioner only", form.cOnly ? "You run the league without a team: every team goes to a manager you invite. You keep every commissioner tool." : "Run the league without a team of your own", form.cOnly)}</div>`}
          ${fld("Teams", stepper("teams", teamVals(), form.teams, (x) => `${x} teams`, "Teams"), teamsHint())}
        </section>
        ${slateHtml}
        <section class="nl-sec nl-rules-preview"><span class="eyebrow">Your setup</span><p>${esc(V.line)}</p><div class="row" style="gap:20px;flex-wrap:wrap"><span>${esc(V.roster)}</span><span>${esc(V.season)}</span><span>${esc(V.draft)}</span></div></section>
        <details class="nl-full" id="nl-custom"${form.customize ? " open" : ""}><summary><span><b>Full customization</b><small>Every scoring option, draft format, roster rule, and twist</small></span><span class="chev" aria-hidden="true"></span></summary>
        <section class="nl-sec"><h2 class="nl-h">What are you starting?</h2>${modes}${kinds ? `<div style="margin-top:12px">${kinds}</div>` : ""}${whenHtml}</section>
        <section class="nl-sec"><h2 class="nl-h">Format</h2>${formats}${sdHtml}
          ${showdown() || capOn() || scoringType(sp) !== "points" ? "" : `<div class="nl-bb">${toggle("bestball", gl ? "Best ball guillotine" : "Best ball", gl ? "Your best lineup counts each week, so nobody gets chopped for a bad lineup" : "Lineups set themselves: your best scores count each week", form.bestball)}${slateOn() && form.season === "h2h" && scoringType(sp) === "points" && curSlate() && curSlate().games.length >= 8 ? toggle("hzOn", "Heist", "Right after the draft, everyone secretly shields their own starters and steals or jinxes the other team's", form.hzOn) : ""}${form.season === "h2h" && !form.vampOn && !heist() && scoringType(sp) === "points" ? toggle("median", "Median game", "Also play the league median, for a second win or loss each week", form.median) : ""}</div>`}</section>
        ${hcOk() ? `<section class="nl-sec" style="padding-top:0"><div class="nl-bb" style="margin-top:0">${toggle("hcOn", "Hard Cap", `Real ${sp.league} contracts under a salary line: draft the player, carry the contract`, !!form.hcOn, hcOn() ? hcHtml(sp) : "")}</div></section>` : ""}
        ${form.sport === "nfl" ? `<section class="nl-sec" style="padding-top:0"><div class="nl-bb" style="margin-top:0">${toggle("confOn", "Conference limit", "No more than two starters from one FBS college conference, like the SEC or the Mountain West", form.confOn)}</div></section>` : ""}
        ${ladOk() ? `<section class="nl-sec" style="padding-top:0"><div class="nl-bb" style="margin-top:0">${toggle("ladOn", "Ladder", "No schedule: each week you challenge a team above you, and if you win you swap places. The ladder is the standings.", !!form.ladOn,
          `<div class="g2">${fld("Starting order", seg("ladSeed", [[2, "2 seeding weeks"], [1, "1 week"], [3, "3 weeks"], [0, "Draft order"]], ladSeed(), "Starting order", { wrap: true }), ladSeed() ? `The first ${ladSeed() > 1 ? `${ladSeed()} weeks are` : "week is"} a free-for-all with no challenges: everyone plays for total ${scoringType(S[form.sport]) === "points" ? "points" : "roto points (each category ranked across the league)"}, and the total sets the ladder.` : auction() ? "An auction has no draft order, so the ladder starts in a random order." : "Whoever picks first starts at the bottom.")}
          ${fld("Challenge up to", seg("ladReach", [[1, "1 rung up"], [2, "2 rungs up"], [3, "3 rungs up"]], form.ladReach || 2, "Challenge up to"), "Challenges close at each week's first game; anyone without a match is paired from the bottom up.")}</div>`)}</div></section>` : ""}
        ${pyrOk() ? `<section class="nl-sec" style="padding-top:0"><div class="nl-bb" style="margin-top:0">${pyramidBody()}</div></section>` : ""}
        <section class="nl-sec"><h2 class="nl-h">Scoring</h2>
          ${fld("", cards("stype", [["cats", "Categories", "Pick the categories one by one, or start from a set"], ["points", "Points", "Every stat is worth points: start from a common system or set each value"]], scoringType(sp), "Scoring", 2))}
          ${scoringType(sp) === "cats" ? catsPicker(sp) : fld("", cards("scoring", presets.filter(([k]) => k === "cp" || (sp.scorings[k] && sp.scorings[k].type === "points")), form.scoring, "Points scoring", 3))}
        </section>
        <section class="nl-sec"><h2 class="nl-h">The draft</h2>
          <div class="nl-dr">${pickCards("type", draftTypes(sp).map((k) => [k, DRAFT_SHORT[k] || F.FORMATS[k], DRAFTS[k] || ""]), form.type, "Draft format")}
          ${triviaOk() ? toggle("tvOn", "Trivia draft", `On the clock, answer an easy ${{ nfl: "football", nba: "basketball", mlb: "baseball", cbb: "college basketball", cfb: "college football" }[sp.key] || "sports"} question first: four choices, 15 seconds. Miss it and your pick moves to the end of the round`, form.tvOn) : ""}
          ${!rlOk() && rlPick() && collegeOnly() ? `<p class="fl-h">Team roulette needs ${RL_SCHOOLS} schools or fewer. ${slateOn() ? "Pick fewer games" : "Narrow the player pool to a conference or two in Fine-tune"} to turn it on.</p>` : ""}
          ${rlOk() ? toggle("rlOn", "Team roulette", `Each pick, a wheel picks the ${sp.college ? "school" : `${sp.league} team`} you have to draft from`, form.rlOn,
            `<div class="g2">${fld("The wheel spins", seg("rlRound", [[0, "Every pick"], [1, "Once a round, same team for all"]], form.rlRound, "The wheel spins", { wrap: true }))}${fld("Re-spins a team", seg("respins", [[0, "None"], [1, "1"], [2, "2"], [3, "3"]], form.respins, "Re-spins a team"))}</div>`) : ""}
          ${noRoom() ? "" : dutch ? (() => { const k = dripOn() ? "drip" : F.DUTCH_PACES[form.dPace] ? form.dPace : "std", P = F.DUTCH_PACES[k], opts = Object.entries(F.DUTCH_PACES).map(([v, x]) => [v, x.label]).concat([["drip", "One big sale"]]);
            if (!P) return fld("Pace", seg("dPace", opts, k, "Pace", { wrap: true }), "No draft night. Every player goes on sale at once and every price falls until someone claims him. Managers check in when they can: claim a player at the price showing, or leave a price and he's theirs when he gets there. Open spots at the end are filled from who's left for $1.") + fld("The sale runs", seg("dWindow", [[24, "24 hours"], [48, "48 hours"], [72, "72 hours"]], [24, 48, 72].includes(form.dWindow) ? form.dWindow : 48, "The sale runs"), "Stars start going about an eighth of the way in. The server keeps it moving with nobody's page open.");
            return fld("Pace", seg("dPace", opts, k, "Pace", { wrap: true }), `Nobody bids. Every player in a wave opens above his value and falls to $1, and the first claim wins at the price showing. The clock fits the players: about ${Math.round(P.k * 9.5)} seconds for a wave of stars, ${Math.round(P.k * 5.5)} in the middle rounds, ${P.min} for the last $1 waves.`); })() : fld(auction ? "Bid clock" : "Pick clock", seg("clock", live, form.clock, auction ? "Bid clock" : "Pick clock", { wrap: true }), auction ? "Every bid resets the clock." : !form.clock ? "Nobody is rushed: the draft moves when each pick is made. For a draft in one room, the commissioner can also enter every pick from the draft room's More menu." : form.clock >= 3600 ? "A slow draft: managers with email alerts get one when they're up." : "When a clock runs out, the best player left is taken.")}
          ${dutch && !noRoom() && !dripOn() ? (() => { const auto = F.dutchSize(form.teams), cur = form.dWave || auto; return fld("Players a wave", stepper("dWave", [...new Set([1, 2, 3, 4, 5, 6, 8, cur])].sort((x, y) => x - y), cur, (x) => `${x} player${x === 1 ? "" : "s"}`, "Players a wave"), "How many come up at once. Fewer is easier to follow, especially on a phone, and makes a longer draft. Claimed players stay on the board, greyed out, until the wave ends."); })() : ""}</div>
          ${capOn() ? capHtml() : sealedOn() ? lockHtml() : draftTimeHtml()}
        </section>
        ${twistsHtml()}
        <section class="nl-sec"><h2 class="nl-h">Fine-tune</h2><p class="nl-sub">Every rule and what it's set to. Open one to change it.</p><div class="nr-l">${rows}</div></section>
        </details>
        ${(() => { const checks = RL.check(form); return checks.errors.concat(checks.warnings).map((x) => `<p class="banner${checks.errors.includes(x) ? " loss" : ""}" role="status">${esc(x.msg)}</p>`).join(""); })()}
        <div class="nl-bar"><div class="nl-sum">${icon(sp.key, "nl-sum-ic")}<span><b id="tk-name">${esc(form.name || "Your league")}</b><small>${esc(V.line)}</small></span></div>
          <p id="n-why" role="alert"></p><span class="grow"></span><button type="button" class="btn ghost" data-a="list">Cancel</button><button type="submit" class="btn go"${busy ? " disabled" : ""}>${busy ? (rematch ? "Setting it up…" : "Making the league…") : rematch ? "Run it back" : oneWeek() ? "Make the game" : "Make the league"}</button></div>
      </form></div>`;
  }
  // plain-English values for the summary bar and the fine-tune rows
  function values(sp) {
    const gl = form.season === "guillotine", n = form.teams, lu = lineupOf(sp), po = Math.min(form.playoffs, n);
    const sc0 = sp.scorings[form.scoring] || Object.values(sp.scorings)[0];
    const sc = form.scoring === "cp" ? "Custom points" : scoringType(sp) === "cats" ? `${catsOn(sp).length} categories` : sc0.label === "Points" ? "Standard points" : sc0.label.replace(/ \(.*\)$/, "");
    const bon = [];
    if (scoringType(sp) === "points") {
      if (S.football(sp) && form.scoring !== "cp" && form.scoring !== "cc" && form.ptd !== 4) bon.push(`${form.ptd}-pt pass TD`);
      const sm = SX.summary(sxOf(), sp.key); if (sm) bon.push(sm);
    }
    const clock = !form.clock ? "no clock" : form.clock >= 3600 ? `${form.clock / 3600} hr` : form.clock >= 60 ? `${form.clock === 90 ? "90 sec" : form.clock / 60 + " min"}` : `${form.clock} sec`;
    const faab = form.faab == null ? (gl ? 1000 : 100) : form.faab;
    const dl = form.deadline == null ? Math.max(1, form.weeks - 3) : form.deadline;
    const seasonName = (seasonsFor(sp).find(([x]) => x === form.season) || [, ""])[1].split(":")[0];
    const slt = slateOn() ? curSlate() : null;
    const fmtName = oneWeek() && formatOf() === "allplay" ? "everyone vs. everyone" : scoringType(sp) === "cats" && formatOf() === "h2h" ? "head to head, most categories" : scoringType(sp) === "cats" && formatOf() === "h2hcats" ? "head to head, each category" : FORMATS[formatOf()] ? FORMATS[formatOf()][0].toLowerCase() : "";
    const style = oneWeek() ? `${slt && slt.day ? "One day" : form.sport === "cfb" ? "Quick game" : "One week"}${slt ? `: ${slt.label}, ${slt.day ? SL.dayName(slt.day).toLowerCase() : `week ${slt.week}`}` : slateOn() ? "" : ` (${form.when === "now" ? "this week" : "next week"})`}${showdown() ? ", captain at 1.5x" : ""}, ${fmtName}${form.bestball ? ", best ball" : ""}`
      : `${(KINDS.find(([k]) => k === form.kind) || [, "Redraft"])[1]}, ${fmtName}${bbOn(sp) ? ", best ball" : gl ? ", set lineups" : ""}`;
    return {
      line: `${sp.name}, ${n} teams, ${sc}, ${hcOn() ? "Hard Cap, " : ""}${capOn() ? `${F.capMoney(form.capBudget)} salary cap, no draft` : `${DRAFT_SHORT[form.type]} draft`}${rlOk() && form.rlOn ? " with team roulette" : ""}${ladOn() ? ", ladder" : ""}${pyrOn() ? `, plus ${[8, 11, 18].includes(form.pyrTeams) ? "an" : "a"} ${form.pyrTeams}-team lower tier with promotion and relegation` : ""}${heist() ? " and a heist" : ""}${trivia() ? ", trivia to pick" : ""}${sp.key === "nfl" && form.confOn ? ", two starters a conference" : ""}. ${style}`,
      scoring: bon.length ? bon.join(", ") : form.scoring === "cp" ? "Custom points" : "No bonuses",
      draft: capOn() ? "Submit lineups before the first game" : sealedOn() ? "Private lists, automatic draft" : `${form.type === "elephant" ? window.FK.setup.elephantLine(form, scoringType(sp) === "points") + ", " : ""}${rlOk() && form.rlOn ? `Team roulette${form.rlRound ? " by round" : ""}, ` : ""}${auction() ? `$${aucBudget()} budgets, ` : ""}${dripOn() ? `one big sale over ${[24, 48, 72].includes(form.dWindow) ? form.dWindow : 48} hours` : form.type === "dutch" ? `${(F.DUTCH_PACES[form.dPace] || F.DUTCH_PACES.std).label.toLowerCase()} pace` : `${clock} a ${auction() ? "bid" : "pick"}`}${form.type === "mystery" ? `, packages open ${{ now: "now", start: "at the start", own: "as picks come up" }[form.reveal || "start"]}` : ""}${!auction() && form.type !== "elephant" ? (form.trades ? ", trades on" : ", no trades") : ""}`,
      roster: capOn() ? `${lu.length} starters, no bench` : showdown() ? "Captain and 5 flex, no bench" : heist() ? "8 starters, no bench" : `${lu.length} starters, ${benchOf(sp)} bench${form.ir ? `, ${form.ir} IR` : ""}`,
      heist: `${form.hzShields} shield${form.hzShields === 1 ? "" : "s"}, ${form.hzSteals} steal${form.hzSteals === 1 ? "" : "s"}, ${form.hzJinxes} jinx${form.hzJinxes === 1 ? "" : "es"}, ${form.hzClock} sec`,
      season: oneWeek() ? slt && slt.games.length === 1 ? "One real game" : dayOn() || form.sport === "cfb" ? "Final after the selected games" : "One scoring week" : `${gl ? `${n - 1} weeks` : `${form.weeks} week${form.weeks === 1 ? "" : "s"}`}${form.divs && !gl && form.season !== "roto" && form.season !== "total" ? `, ${form.divs} divisions` : ""}${!gl && !form.divs && ["h2h", "h2hcats"].includes(form.season) && form.splitAfter >= 2 && form.splitAfter <= form.weeks - 2 ? `, splits after week ${form.splitAfter}` : ""}${halfOn() ? `, split season (redraft after week ${halfAfter()})` : ""}`,
      playoffs: po ? `${po} teams, ${playoffWeeks(po)} week${playoffWeeks(po) === 1 ? "" : "s"}${chaseOn() ? ", the chase" : ""}${reseedOk() && form.reseed ? ", reseeded" : ""}` : "None",
      waivers: rentOn() && auction() ? `One $${aucBudget()} budget for the draft and the season, ${form.waiverDays}-day waivers` : gl ? `$${faab} FAAB` : form.waivers === "faab" ? `$${faab} FAAB, ${form.waiverDays}-day waivers` : `Rolling, ${form.waiverDays}-day waivers`,
      trades: `${oneWeek() ? "" : dl ? `Deadline week ${dl}, ` : "No deadline, "}${form.review === "vote" ? "league vote" : form.review === "commish" ? "commissioner" : "no review"}`,
      carry: (form.kind === "dynasty" ? `Dynasty, ${form.rookie}-round rookie draft` : form.kind === "keeper" ? keepSummary() : "Redraft") + (form.kind !== "redraft" && form.proRounds > 0 ? `, ${form.proRounds} prospect round${form.proRounds > 1 ? "s" : ""}` : ""),
      pool: sp.college ? confLabel() : form.poolOnly && poolHalves(sp).includes(form.poolOnly) ? S.POOL_NAMES[form.poolOnly] : "Every team",
      players: !form.plMode ? "Everyone" : !form.plIds.length ? (form.plMode === "only" ? "Only a list (none yet)" : "Leave out a list (none yet)") : `${form.plMode === "only" ? "Only" : "All but"} ${form.plIds.length} player${form.plIds.length === 1 ? "" : "s"}`,
      vampire: form.vampOn ? (form.vampWho === "me" ? "You're the vampire" : "A random team") : "Off",
      rental: rentOn() ? `${RENT_PRESETS[form.rentPreset].label} table, ${form.rentT.length} tier${form.rentT.length === 1 ? "" : "s"}${auction() ? ", one budget" : ""}` : "Off",
    };
  }
  // twists a season-long league can add on top of its format: head to head ones, and a guillotine's top-score bonus
  const twistOk = () => !oneWeek() && ["h2h", "h2hcats"].includes(form.season);
  // a twist the rules list rules out for this league: shown, switched off, with the reason
  const blocked = (id) => { const why = RL.blockedWhy(form, id); if (!why) return ""; form[id] = 0; return `<div class="tg-w tg-off"><div class="tg-t pl"><b>${esc(RL.label(id))}</b><small>${esc(why)}</small></div></div>`; };
  function twistsHtml() {
    const gl = form.season === "guillotine";
    if (oneWeek() || (!twistOk() && !gl)) return "";
    const on = [form.pyoOn, form.robinOn, form.conqOn, form.crownOn, form.hangOn].filter(Boolean).length + (gl && form.tbOn ? 1 : 0) + (form.dealOn ? 1 : 0);
    const deal = blocked("dealOn") || toggle("dealOn", "Deal or No Deal", "Every week the banker offers a guaranteed score, a little under your projection. Take it before the first game, or play it out", form.dealOn,
      fld("Deals a season", seg("dealMax", [[1, "1"], [2, "2"], [3, "3"], [0, "No limit"]], form.dealMax, "Deals a season"), "The offer is new every day and ends at the week's first game (Thursday night in football). Regular season only."));
    const odd = form.teams % 2 === 1, faab = form.waivers === "faab";
    const body = gl ? toggle("tbOn", "Top-score bonus", "The week's top scorer gets extra FAAB: a reason to spend early instead of hoarding", form.tbOn,
        fld("Bonus", seg("tbAmt", [[10, "$10"], [25, "$25"], [50, "$50"], [100, "$100"]], form.tbAmt, "Top-score bonus"))) + deal
      : `${toggle("pyoOn", "Pick your opponent", odd ? "Needs an even number of teams" : "Every week, worst record first, each team picks who it plays the next week", form.pyoOn && !odd, `<p class="fl-h">Each team gets 12 hours on its turn. Week 1 is drawn; no divisions.</p>`)}
        ${blocked("robinOn") || toggle("robinOn", "Robin Hood", "The week's lowest scorer takes a player from the top scorer and gives one back", form.robinOn,
          fld("The top scorer keeps his best", seg("robinP", [[0, "None"], [1, "1"], [2, "2"], [3, "3"], [4, "4"]], form.robinP, "Protected players"), "Protected, by value. Robin takes from the rest."))}
        ${blocked("conqOn") || toggle("conqOn", "Conquest", "Win your matchup and take a player from the team you beat, giving one back", form.conqOn,
          `<div class="g2">${fld("The loser keeps his best", seg("conqP", [[1, "1"], [2, "2"], [3, "3"], [4, "4"], [5, "5"]], form.conqP, "Protected players"))}${fld("Swaps", seg("conqLike", [[0, "Any player"], [1, "Same position"]], form.conqLike, "Swaps"))}</div>`)}
        ${toggle("crownOn", "Kingslayer", faab ? "One team wears the crown. Beat the king to take it and the bounty, which grows every week he holds it" : "Needs FAAB waivers: the bounty is paid in FAAB", form.crownOn && faab,
          `<div class="g2">${fld("Bounty grows", seg("crownStep", [[5, "$5"], [10, "$10"], [20, "$20"]], form.crownStep, "Bounty grows"), "A week, while the king holds the crown. Week 1's top scorer is the first king.")}${fld("The king earns", seg("crownKeep", [[0, "$0"], [5, "$5"], [10, "$10"]], form.crownKeep, "The king earns"), "For each week he survives.")}</div>`)}
        ${toggle("hangOn", "The Hangover", "Last week's winners can't add free agents or put in claims this week", form.hangOn)}
        ${deal}`;
    // what the rules list says about this mix: a clash it couldn't switch off, or a heads-up
    const ck = RL.check(form), notes = ck.errors.concat(ck.warnings).map((x) => `<p class="fl-h tw-note">${esc(x.msg)}</p>`).join("");
    // folded until you want them; open on its own once one is on
    const open = on || form.twOpen;
    return `<section class="nl-sec"><details class="nl-tw" id="nl-tw"${open ? " open" : ""}><summary><span style="display:grid;gap:2px"><b>Twists${on ? ` <span class="tag info">${on} on</span>` : ""}</b><small>${gl ? "An optional extra rule on top of the guillotine." : "Optional extra rules on top of the format: Robin Hood, Kingslayer and more."}</small></span><span class="chev" aria-hidden="true"></span></summary>${gl || form.kind === "dynasty" ? "" : `<div class="tw-pack"><button type="button" class="btn sm" data-pack="chaos">Chaos pack</button><small class="ps">Robin Hood, Kingslayer and a mystery packages draft, in one tap</small></div>`}<div class="stack tw-l nl-bb">${body}</div>${notes}</details></section>`;
  }
  // the games a one-week football game plays: this week or next, a slate, and for one game or your own pick, the games
  function slateSection() {
    loadSlates();
    if (!slData()) return `<section class="nl-sec"><h2 class="nl-h">The games</h2><p class="ps">Loading the schedule…</p></section>`;
    if (slData().error) return `<section class="nl-sec" role="alert"><h2 class="nl-h">The games</h2><p class="ps">Couldn't load the schedule. Check your connection and try again.</p><button type="button" class="btn" data-a="slates-retry">Try again</button></section>`;
    const ws = slWeeks();
    if (!ws.length) return `<section class="nl-sec"><h2 class="nl-h">The games</h2><p class="ps">${dayOn() ? "There are no games left tonight or tomorrow to draft." : "There are no games left on the schedule to draft. Try again when the next week's games are out."}</p></section>`;
    const w = slWeek(), day = (iso) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
    if (!w) return `<section class="nl-sec"><h2 class="nl-h">The games</h2><p class="fl-h" role="alert">Your selected game window is no longer available. Choose another date to continue.</p>${seg("slWeek", ws.map((x, i) => [i, x.day ? `${SL.dayName(x.day)}, ${day(x.day)}` : `Week ${x.week}`]), -1, "Choose a new game window", { wrap: true })}</section>`;
    form.slWeek = ws.indexOf(w);
    const list = SL.list(w, slRef());
    if (!list.some((x) => x.kind === form.slKind)) form.slKind = "full";
    const wkName = (x) => (x.day ? `${SL.dayName(x.day)}, ${day(x.day)}` : `${x.name || "Week " + x.week}, ${day(x.start)} to ${day(x.end)}`);
    const weekSeg = w.day ? (ws.length > 1 ? `<div style="margin-bottom:12px">${seg("slWeek", ws.map((x, i) => [i, wkName(x)]), Math.min(form.slWeek || 0, ws.length - 1), "Which night", { wrap: true })}</div>` : `<p class="ps" style="margin:0 0 10px">${esc(wkName(w))}</p>`)
      : ws.length > 1 ? `<div style="margin-bottom:12px">${seg("slWeek", ws.map((x, i) => [i, wkName(x)]), Math.min(form.slWeek || 0, ws.length - 1), "Which week", { wrap: true })}</div>` : `<p class="ps" style="margin:0 0 10px">Week ${w.week}, ${day(w.start)} to ${day(w.end)}</p>`;
    const cardsHtml = pickCards("slkind", list.map((x) => [x.kind, x.label, x.sub]), form.slKind, "The games");
    const games = SL.open(w, slRef());
    const chip = (g, on, attr) => `<button type="button" class="slg${on ? " on" : ""}" ${attr} aria-pressed="${on}"><b>${esc(g.away)} @ ${esc(g.home)}</b><small>${esc(SL.kick(g.at))}</small></button>`;
    const pickOne = form.slKind === "one" ? `<div class="slg-l">${games.map((g) => chip(g, (form.slOne || games[0].id) === g.id, `data-slone="${esc(g.id)}"`)).join("")}</div>` : "";
    const pickMany = form.slKind === "custom" ? `<div class="slg-l">${games.map((g) => chip(g, (form.slGames || []).includes(g.id), `data-slg="${esc(g.id)}"`)).join("")}</div>` : "";
    const sl = curSlate(), lu = sl ? (heist() || (bigSlate() && form.lineup) ? null : SL.lineup(sl.games.length, capOn() ? 2 : form.teams, form.sport)) : null, kw = SL.word(form.sport);
    const lineupNote = lu ? capOn() ? lu.note.replace(/(?:,| and) (?:one|two) bench spots?$/, ", no bench") : lu.note : "";
    const ref = slRef(), later = ref > Date.now() + 6e4;
    const early = sl && sl.first - ref < 36 * 36e5 ? ` The first game ${kw} ${esc(SL.kick(sl.games[0].at))}: ${capOn() ? "submit your lineup" : sealedOn() ? "lock the lists" : "finish the draft"} before then.` : "";
    const cut = later && w.games && SL.open(w).length > SL.open(w, ref).length ? ` Games that ${kw === "tips off" ? "tip off" : "kick off"} before the ${sealedOn() ? "lists lock" : "draft"} (${esc(SL.kick(new Date(ref).toISOString()))}) are left out.` : "";
    const dayNote = sl && (sl.day || form.sport === "cfb") ? " It's scored on the selected games' box scores and wraps up when the last game ends." : "";
    const sum = sl ? `<p class="fl-h slsum"><b>${esc(sl.label)}: ${sl.games.length} game${sl.games.length === 1 ? "" : "s"}, ${sl.teams.length} teams' players.</b> ${heist() ? "The heist lineup: QB, 2 RB, 3 WR, TE and a flex, no bench." : esc(lineupNote) + "."} Each player locks when his game ${kw}.${dayNote}${cut}${early}</p>`
      : `<p class="fl-h slsum">Pick at least one game.</p>`;
    return `<section class="nl-sec"><h2 class="nl-h">The games</h2>${weekSeg}${cardsHtml}${pickOne}${pickMany}${sum}</section>`;
  }
  // when the draft starts: when you start it, or on its own at a time (with a reminder an hour before). A one-week
  // game's time has to come before its first kickoff.
  const localInput = (ms) => { const d = new Date(ms - new Date(ms).getTimezoneOffset() * 6e4); return d.toISOString().slice(0, 16); };
  function draftTimeDefault() {
    const sl = slateOn() ? curSlate() : null, H = 36e5, now = Date.now();
    let t = sl ? sl.first - H : now + 24 * H;
    t = Math.floor(t / H) * H;
    return Math.max(t, Math.ceil((now + 15 * 6e4) / (15 * 6e4)) * 15 * 6e4);
  }
  function draftTimeHtml() {
    const at = form.dtMode === "at";
    if (at && !form.dtAt) form.dtAt = draftTimeDefault();
    return fld("Draft time", `${seg("dtMode", [["self", "I'll start it"], ["at", "Set a time"]], at ? "at" : "self", "Draft time")}${at ? `<div style="margin-top:8px"><input id="n-dt" type="datetime-local" value="${esc(localInput(form.dtAt))}" min="${esc(localInput(Date.now() + 5 * 6e4))}" aria-label="When the draft starts"></div>` : ""}`,
      at ? "It starts on its own, with an email an hour before. Anyone who isn't there gets picks from their queue, or the best player left." : "Start it from the draft room when everyone's in.");
  }
  const auction = () => form.type === "auction" || form.type === "dutch";
  const dripOn = () => form.type === "dutch" && form.dPace === "drip";
  // the draft types a league can pick: every live format, a sealed draft, and for one-week football on points, a
  // salary cap game with no draft at all
  const draftTypes = (sp) => (hcOn() ? HC_TYPES.slice() : Object.keys(F.FORMATS).concat(["sealed"], slateOn() && scoringType(sp) === "points" ? ["cap"] : []));
  function capHtml() {
    const sl = curSlate();
    return `<div class="g2">${fld("Budget", seg("capBudget", [[50000, "$50,000"], [100, "$100"], [200, "$200"]], form.capBudget, "Budget"), "Stars cost about twice an even share, so you can't have them all.")}
      ${fld("Unique picks", toggle("capBonus", "1.25x for a player nobody else has", "Fading the obvious picks pays", form.capBonus))}</div>
      <p class="fl-h">No draft: everyone builds one lineup under the budget, and anyone can pick the same players. Lineups stay hidden and lock at the first ${startWord()}${sl ? `, ${esc(SL.kick(sl.games[0].at))}` : ""}. Anyone who doesn't set one gets a bot's.</p>`;
  }
  // a sealed draft: the time the lists lock, when the draft runs itself (before the first kickoff, for a slate)
  function lockHtml() {
    if (!form.lkAt) form.lkAt = draftTimeDefault();
    return fld("Lists lock", `<input id="n-lk" type="datetime-local" value="${esc(localInput(form.lkAt))}" min="${esc(localInput(Date.now() + 5 * 6e4))}" aria-label="When the lists lock">`,
      "Everyone ranks players in private until then. Then the draft runs itself in a snake order: each pick is the highest player left on that team's list.");
  }
  // team roulette works with drafts that go pick by pick (not a showdown: two teams make a dull wheel)
  // College: only with a pool of 40 schools or fewer (a conference or two, or a small slate). The wheel deals every
  // school once before any repeats, so across all of D1 most picks would land on a school with nobody worth drafting.
  const RL_SCHOOLS = 40;
  const rlSchools = () => { if (slateOn()) { const sl = curSlate(); return sl ? sl.teams.length : Infinity; } const t = confTeams(); return t ? t.length : Infinity; };
  const rlPick = () => ["snake", "linear", "3rr"].includes(form.type) && !showdown();
  const rlOk = () => rlPick() && (!collegeOnly() || rlSchools() <= RL_SCHOOLS);
  // a trivia draft: a draft that goes pick by pick, in a sport with a question bank (every sport but hockey)
  const triviaOk = () => ["nfl", "nba", "mlb", "cbb", "cfb"].includes(form.sport) && ["snake", "linear", "3rr"].includes(form.type);
  const trivia = () => triviaOk() && !!form.tvOn;
  const seasonsFor = (sp) => SEASONS[scoringType(sp)];
  // the fine-tune list: [key, title, what it covers, current value, body]
  function ROWS(sp) {
    const V = values(sp), gl = form.season === "guillotine", rows = [];
    if (form.kind !== "redraft" && !oneWeek()) rows.push(["carry", "Keeper rules", form.kind === "dynasty" ? "Everyone stays: rookie draft, taxi squad, future picks" : conOn() ? "Contracts, raises and how long players stay" : "How many, what they cost, and for how long", V.carry, () => carryBody()]);
    if (vampOk() && form.vampOn) rows.push(["vampire", "Vampire", "Who it is and how it bites", V.vampire, () => vampireBody()]);
    if (rentOn()) rows.push(["rental", "Rental deals", "What each price buys, and how players come back", V.rental, () => rentalBody()]);
    if (scoringType(sp) !== "cats") rows.push(["scoring", "Scoring details", S.football(sp) && form.scoring !== "cc" ? "Bonuses, TE premium, custom points" : form.scoring === "cp" ? "Points for each stat" : "Categories and custom scoring", V.scoring, () => scoringBody(sp)]);
    if (heist()) rows.push(["heist", "Heist", "Shields, steals, jinxes and its clock", V.heist, () => heistBody()]);
    if ((!slateOn() || bigSlate()) && !heist()) rows.push(["roster", "Roster", "Starting lineup, bench, IR, position limits", V.roster, () => rosterStep(sp)]);
    if (!oneWeek()) rows.push(["pool", "Player pool", sp.college ? "Every school, or the conferences you pick" : `Every team, or ${{ mlb: "AL or NL", nfl: "AFC or NFC", nba: "East or West", nhl: "East or West" }[sp.key]} only`, V.pool, () => (sp.college ? confBody(sp) : poolBody(sp))]);
    rows.push(["players", "Player list", "Draft only from a list, or leave players out", V.players, () => playersBody(sp)]);
    if (!noRoom()) rows.push(["draft", "Draft room", form.type === "mystery" ? "When packages open, trades during the draft" : form.type === "elephant" ? "Steals, the steal tax, the golden pick" : auction() ? "Each team's budget" : "Trades during the draft", V.draft, () => draftBody()]);
    if (!oneWeek()) rows.push(["season", "Season", form.season === "guillotine" ? "Length" : "Length and divisions", V.season, () => seasonBody(sp)]);
    if (h2hLike() && !oneWeek()) rows.push(["playoffs", "Playoffs", "Teams, rounds, consolation", V.playoffs, () => playoffsBody()]);
    if (!showdown() && !heist() && !capOn()) rows.push(["waivers", "Waivers", "FAAB, clear times, pickup limits", V.waivers, () => waiversBody()]);
    if (!gl && !oneWeek()) rows.push(["trades", "Trades", "Deadline and review", V.trades, () => tradesBody()]);
    return rows;
  }
  // prospect rounds at the end of the draft, straight to the taxi squad (keeper and dynasty leagues)
  const PRO_SRC = { mlb: "FanGraphs' top prospects", nfl: "next year's class on the Big Board", nba: "next year's class on the Big Board" };
  function prospectFields() {
    const sp = S[form.sport], on = form.proRounds > 0;
    if (sp.key === "nhl" || sp.college) return "";
    const strict = { mlb: "Never played in the majors", nfl: "College players only", nba: "College and international players only" }[sp.key];
    const loose = { mlb: "Rookie-eligible: under 130 at-bats or 50 innings", nfl: "Prospects plus this season's rookies", nba: "Prospects plus this season's rookies" }[sp.key];
    return `<div class="g2" style="margin-top:12px">${fld("Prospect rounds", stepper("proRounds", [0, 1, 2, 3, 4, 5, 6], form.proRounds, (x) => (x ? `${x} round${x > 1 ? "s" : ""}` : "None"), "Prospect rounds"), on ? `After the main draft, from ${form.proPool === "devy" && (sp.key === "nba" || sp.key === "nfl") ? `every ${sp.key === "nba" ? "college basketball" : "college football"} player` : PRO_SRC[sp.key]}. Every pick goes to the taxi squad, which gets at least ${form.proRounds} spot${form.proRounds > 1 ? "s" : ""}.` : "Add rounds after the main draft for prospects only, straight to the taxi squad.")}
      ${on ? fld("Who counts as a prospect", seg("proRule", [["strict", strict], ["loose", loose]], form.proRule, "Who counts as a prospect", { wrap: true }), "A prospect who graduates (plays his way past the line) has two weeks on the taxi squad, then he's promoted.") : ""}</div>
      ${on && (sp.key === "nba" || sp.key === "nfl") ? `<div class="g2">${fld("Prospects from", seg("proPool", [["class", "Next year's draft class"], ["devy", "Every college player (devy)"]], form.proPool === "devy" ? "devy" : "class", "Prospects from", { wrap: true }), form.proPool === "devy" ? `Any ${sp.key === "nba" ? "college basketball" : "college football"} player at a fantasy position, freshmen up, with the Big Board's top prospects first${sp.key === "nba" ? " (this class and next)" : ""}. Stash one for years: once he's drafted into the ${sp.league}, he becomes his pro self and his stats count.` : `${PRO_SRC[sp.key]}.`)}</div>` : ""}`;
  }
  // Keeper mode: who stays, then what keeping costs. Snake: a round, climbing each year kept, with a limit on years
  // and a late-add cutoff (season.js keeperRule). Auction: his price plus a yearly raise, a limit on years, or
  // contracts the winner picks the length of (season.js auctionKeep).
  const CUTS = [["", "No cutoff"], ["06-01", "Jun 1"], ["07-01", "Jul 1"], ["08-01", "Aug 1"], ["09-01", "Sep 1"], ["10-01", "Oct 1"], ["11-01", "Nov 1"], ["12-01", "Dec 1"], ["01-01", "Jan 1"], ["02-01", "Feb 1"]];
  const devyOn = () => form.proPool === "devy" && +form.proRounds > 0 && (form.sport === "nba" || form.sport === "nfl");
  const conOn = () => auction() && form.kind === "keeper" && !!form.kCon && form.season !== "guillotine";
  function carryBody() {
    const dyn = form.kind === "dynasty", auc = auction(), con = conOn();
    const stay = fld("Who stays", seg("kStay", [["some", "Some players"], ["all", "Everyone (dynasty)"]], dyn ? "all" : "some", "Who stays"), dyn ? "Every roster carries over, and a short rookie and free agent draft fills it out each year." : "Each team keeps up to a set number, at a cost. Worst team picks first.");
    if (dyn) return `<div class="g2">${stay}</div><div class="g3">${fld("Rookie draft", stepper("rookie", [2, 3, 4, 5], form.rookie, (x) => `${x} rounds`, "Rookie draft rounds"), "Worst team picks first.")}
        ${fld("Taxi squad", stepper("taxi", devyOn() ? [0, 1, 2, 3, 4, 5, 6, 8, 10] : [0, 1, 2, 3, 4, 5], form.taxi, (x) => (x ? `${x} spot${x > 1 ? "s" : ""}` : "None"), "Taxi squad spots"), devyOn() ? "Stash rookies and college players off the roster. Devy leagues usually hold 6 to 8." : "Stash rookies off the roster.")}
        ${fld("Future picks", toggle("fpicks", "Tradeable", "Next season's picks", form.fpicks))}</div>${prospectFields()}`;
    const yrs = (x) => (x ? `${x} year${x > 1 ? "s" : ""}` : "No limit");
    const count = con ? "" : fld("Keepers a team", stepper("keepN", [1, 2, 3, 4, 5, 6, 8, 10, 12, 15], form.keepN, String, "Keepers a team"));
    if (auc) {
      const conT = toggle("kCon", "Contracts", "The winner of each player picks how long he signs for, and he stays until the deal runs out", form.kCon,
        fld("Longest deal", stepper("kConMax", [2, 3, 4, 5], form.kConMax || 3, (x) => `${x} years`, "Longest deal")));
      const raise = `<div class="g3">${fld("Raise each year", stepper("kRaise", [0, 1, 2, 3, 5, 10], form.kRaise || 0, (x) => (x ? `+$${x}` : "None"), "Dollar raise each year"), "Added to his price every season he stays.")}
        ${fld("Or a percent", stepper("kPct", [0, 5, 10, 15, 20, 25, 50], form.kPct || 0, (x) => (x ? `+${x}%` : "None"), "Percent raise each year"), "On top of the dollar raise, rounded up.")}
        ${con ? "" : fld("Keep one player", stepper("kYears", [0, 1, 2, 3, 4, 5], form.kYears || 0, yrs, "Most years one player can be kept"), "Then he goes back in the auction.")}</div>`;
      return `<div class="g2">${stay}${count}</div>${conT}${raise}<p class="fl-h">A keeper costs what he went for${(form.kRaise || form.kPct) ? ", plus the raise" : ""}. A player picked up in season costs $5${con ? " on a 1-year deal" : ""}.</p>${prospectFields()}`;
    }
    const cost = fld("A keeper costs", seg("keeperCost", [["round", "His round"], ["round1", "A round earlier"], ["free", "A last-round pick"]], kc(), "A keeper costs", { wrap: true }), `Players picked up in season cost the last round.`);
    const climb = fld("Each year he's kept", stepper("kClimb", [0, 1, 2, 3], form.kClimb || 0, (x) => (x ? `${x} round${x > 1 ? "s" : ""} earlier` : "Same cost"), "Cost change each year kept"), "His cost moves up the draft every season he stays.");
    const cap = fld("Keep one player", stepper("kMaxY", [0, 1, 2, 3, 4, 5], form.kMaxY || 0, yrs, "Most years one player can be kept"), "Then he goes back in the draft.");
    const cut = fld("Late pickups", seg("kCut", CUTS, form.kCut || "", "No keeping players added after", { wrap: true }), form.kCut ? "Players a team added after this date can't be kept. Trades don't count." : "Anyone on a roster can be kept.");
    return `<div class="g2">${stay}${count}</div><div class="g3">${cost}${climb}${cap}</div>${cut}${prospectFields()}`;
  }
  // one line for the summary: "Up to 3 keepers, +$5 a year", "Contracts up to 3 years", "Up to 2 keepers, 1 round earlier each year, 3 years max"
  function keepSummary() {
    if (conOn()) return `Contracts up to ${form.kConMax || 3} years${form.kRaise ? `, +$${form.kRaise} a year` : ""}${form.kPct ? `, +${form.kPct}% a year` : ""}`;
    const bits = [`Up to ${form.keepN} keeper${form.keepN > 1 ? "s" : ""}`];
    if (auction()) { if (form.kRaise) bits.push(`+$${form.kRaise} a year`); if (form.kPct) bits.push(`+${form.kPct}% a year`); if (form.kYears) bits.push(`${form.kYears} year${form.kYears > 1 ? "s" : ""} max`); }
    else { if (form.kClimb) bits.push(`${form.kClimb} round${form.kClimb > 1 ? "s" : ""} earlier each year`); if (form.kMaxY) bits.push(`${form.kMaxY} year${form.kMaxY > 1 ? "s" : ""} max`); }
    return bits.join(", ");
  }
  // the climbing rule the form builds (season.js keeperRule), or null for a flat cost
  function keepRule() {
    const climb = form.kClimb | 0, cap = form.kMaxY | 0, cut = /^\d\d-\d\d$/.test(form.kCut || "") ? form.kCut : "";
    if (!climb && !cap && !cut) return null;
    const off = kc() === "round1" ? 1 : 0, n = cap || 12;
    const r = { steps: Array.from({ length: n }, (_, y) => off + y * climb) };
    if (kc() === "free") r.base = "free";
    if (cut) r.cutoff = cut;
    return r;
  }
  function vampireBody() {
    return `<div class="g2">${fld("The vampire is", seg("vampWho", [["random", "A random team"], ["me", "Me"]], form.vampWho, "The vampire is"))}${fld("Swaps", seg("vlike", [[0, "Any position"], [1, "Same position"]], form.vlike, "The vampire swaps"))}</div>
      ${toggle("vdouble", "Bite the low scorer too", "Each week, also take from the league's lowest score", form.vdouble)}
      <p class="fl-h">The vampire skips the draft and builds from free agents, with the first waiver claim every week. Each regular-season week it wins, it takes a player from the team it beat and gives one back.</p>`;
  }
  // the deal table: a preset scaled to the budget, or the commissioner's own (any cell edited)
  function rentalBody() {
    const auc = auction(), b = rentBase(), T = form.rentT, money = (x) => `$${Number(x).toLocaleString("en-US")}`;
    const cell = (i, f, v, o) => numIn(`rt_${i}_${f}`, v, o);
    const rows = T.map((t, i) => `<tr><th scope="row">${i === 0 ? "Top" : `Tier ${i + 1}`}</th>
      <td>${cell(i, "at", t.at, { pre: "$", min: 1, max: 100000, label: `Tier ${i + 1}: lowest price` })}<small>and up</small></td>
      <td>${cell(i, "starts", t.starts, { min: 1, max: 40, label: `Tier ${i + 1}: starts` })}</td>
      <td>${cell(i, "weeks", t.weeks, { min: 0, max: 60, label: `Tier ${i + 1}: clock in weeks (0 for none)` })}</td>
      ${auc ? "" : `<td>${cell(i, "round", t.round, { min: 0, max: 40, label: `Tier ${i + 1}: snake rounds up to` })}</td>`}</tr>`).join("");
    const low = T.length ? T[T.length - 1].at : 0, R = rentRules();
    const say = R ? R.tiers.map((t) => `${money(t.at)} or more: ${F.rentalLabel(t)}${t.weeks ? "" : ", no clock"}`).join(". ") + `. Under ${money(low)}: all season.` : "";
    return `${fld("Start from", seg("rentPreset", Object.entries(RENT_PRESETS).map(([k, x]) => [k, x.label]), form.rentPreset, "Start from", { wrap: true }), form.rentPreset === "custom" ? "Your own numbers. Pick a preset to start over." : `Lines scaled to the ${money(b)} ${auc ? "budget" : "FAAB budget"}. Change any number to make it your own.`)}
      <div class="rt-wrap"><table class="rt"><thead><tr><th scope="col"><span class="sr">Tier</span></th><th scope="col">Price</th><th scope="col">Starts</th><th scope="col">Clock (weeks)</th>${auc ? "" : `<th scope="col">Snake rounds</th>`}</tr></thead><tbody>${rows}</tbody></table></div>
      ${fld("Tiers", stepper("rentN", [1, 2, 3, 4, 5].slice(0, F.RENTAL_MAX_TIERS), T.length, (x) => `${x} tier${x === 1 ? "" : "s"}`, "Tiers"))}
      <p class="fl-h">${esc(say)} A deal ends when its starts are used or its clock runs out, whichever comes first.${auc ? "" : " In the draft, a pick in a tier's rounds or earlier gets its deal; in-season claims go by price."}</p>
      ${toggle("rentScale", "Prices fall as the season goes", (() => { const R = rentRules(), at = (w) => (R ? F.rentalAt(R, w, 16).tiers.map((t) => money(t.at)).join(" / ") : ""); return `After the draft every line shrinks with the share of the season left, so a late claim buys what it's worth: in a 16-week season, ${at(1)} on draft day, ${at(9)} at the halfway point, ${at(13)} with a month left`; })(), form.rentScale !== 0)}
      ${toggle("rentShrink", "Deals get shorter as the season goes", (() => { const R = rentRules(), top = (w) => { const t = R && F.rentalAt(Object.assign({}, R, { shrink: true }), w, 16).tiers[0]; return t ? F.rentalLabel(t).toLowerCase() : ""; }; return `Every line's starts and clock shrink with the share of the season left, so a late claim is still a short rental and the market stays busy into the playoffs. The top line in a 16-week season: ${top(1)} on draft day, ${top(9)} at the halfway point, ${top(13)} with a month left. Off, a deal can't outlast the season, so late in the year every line buys the rest of it.`; })(), !!form.rentShrink)}
      ${fld("In the playoffs", seg("rentPlayoffs", [["run", "Clocks keep running"], ["stop", "Clocks stop"]], form.rentPlayoffs === "stop" ? "stop" : "run", "In the playoffs"), form.rentPlayoffs === "stop" ? "A deal still running when the regular season ends lasts through the playoffs, until its starts run out: you play the playoffs with the team you built." : "Clocks run to the end: a deal can expire mid-playoffs, so a star bought late can win you a title and the market stays alive.")}
      ${toggle("rentRebid", "Let a team bid on its own player when his deal ends", "Off: he has to go through one waiver run without his old team", form.rentRebid)}
      <p class="fl-h">${auc ? `One budget: the ${money(b)} a team doesn't spend on draft day is its FAAB for the season. ` : ""}A start is a week in your starting lineup when the week ends (a bye doesn't count). When a deal ends he goes on waivers, and from then on he comes back only through a claim of $1 or more, never a free pickup. A trade moves the deal with him; a drop ends it. Not with best ball, keepers or dynasty.</p>`;
  }
  function scoringBody(sp) {
    const cur = sp.scorings[form.scoring];
    const cats = scoringType(sp) === "cats" ? `<p class="fl-h">Pick the categories in the Scoring section above.</p>` : "";
    const ed = pointsEditor(sp) + (form.scoring !== "cc" ? extrasFields(sp) : "");
    return cats + ed || `<p class="fl-h">${esc(cur ? cur.label : "")}. Pick Custom points above to set every stat.</p>`;
  }
  // an auction's budget: any amount, $200 by default ($50 for a one-game showdown)
  const aucBudget = () => (form.aBudget >= 10 ? Math.round(form.aBudget) : showdown() ? 50 : 200);
  // the ladder's seeding weeks: 2 unless set (0 starts from the draft order)
  const ladSeed = () => (form.ladSeed == null ? 2 : Math.max(0, Math.min(3, form.ladSeed)));
  function budgetField() {
    if (!auction()) return "";
    const b = aucBudget();
    return fld("Each team's budget", `<div class="row" style="flex-wrap:wrap">${numIn("aBudget", b, { pre: "$", min: 10, max: 100000, label: "Auction budget" })}<span class="qk">${(showdown() ? [25, 50, 100] : [100, 200, 260, 1000]).map((x) => `<button type="button" data-set="aBudget" data-v="${x}" aria-pressed="${x === b}">$${x}</button>`).join("")}</span></div>`, "Every team gets the same amount. Players need at least $1 each.");
  }
  function draftBody() {
    // trading in the draft room: not in an auction, a white elephant (steals take its place) or a pack draft
    const tradesOk = !["auction", "dutch", "elephant", "pack", "cap", "sealed"].includes(form.type) && !trivia();
    const reveal = form.type === "mystery" ? fld("Packages open", seg("reveal", [["now", "Right away"], ["start", "When the draft starts"], ["own", "Yours first, the rest as they come up"]], form.reveal || "start", "Packages open", { wrap: true }),
      form.reveal === "own" ? "Other teams' picks stay hidden until they're on the clock, so a trade for one is a blind deal." : form.reveal === "now" ? "Everyone sees every package now, and teams can trade before the draft starts." : "Everyone sees every package once the draft starts, so trades show exactly which picks move.") : "";
    if (form.type === "elephant") return window.FK.setup.elephantFields(form, scoringType(S[form.sport]) === "points");
    if (auction()) return budgetField() + `<p class="fl-h">An auction doesn't allow trades during the draft.${oneWeek() ? "" : " Teams can trade once the season starts."}</p>`;
    if (form.type === "mystery") return reveal + toggle("trades", "Trade picks and players", "Deals happen right in the draft room", form.trades);
    return tradesOk ? toggle("trades", "Trade picks and players", "Deals happen right in the draft room", form.trades,
      fld("A trade offer stops the clock", seg("ohold", [["clock", "For the team on the clock"], ["all", "For anyone, up to 90 seconds"], ["off", "Never"]], form.ohold, "A trade offer stops the clock", { wrap: true })))
      : `<p class="fl-h">${auction() ? "An auction" : form.type === "pack" ? "A pack draft" : trivia() ? "A trivia draft" : "This draft format"} doesn't allow trades during the draft.${oneWeek() ? "" : " Teams can trade once the season starts."}</p>`;
  }
  // The extras on any points scoring, as the spec sports.js reads: the editor's rows plus football's passing TD control
  function scoringExtras(sp) {
    if (scoringType(sp) !== "points") return null;
    const ptd = S.football(sp) && form.scoring !== "cp" && form.scoring !== "cc" && form.ptd && form.ptd !== 4 ? { "*": { pass_td: form.ptd - 4 } } : null;
    return SX.toSpec(sxOf(), sp.key, ptd);
  }
  function extrasFields(sp) {
    if (scoringType(sp) !== "points") return "";
    const ptd = S.football(sp) && form.scoring !== "cp" && form.scoring !== "cc" ? group("Passing touchdowns", `<div class="tg-x" style="padding:0">${seg("ptd", [[4, "4 pts"], [5, "5 pts"], [6, "6 pts"]], form.ptd, "Passing touchdown points")}</div>`, "Four points is standard.") : "";
    return ptd + SX.html(sp, sxOf(), window.FK.setup);
  }
  // Who moves under the extras: worked out after the form draws, from the sport's player file
  const prevData = {};
  let prevTimer = null;
  function schedulePreview() { clearTimeout(prevTimer); prevTimer = setTimeout(runPreview, 120); }
  async function runPreview() {
    const el = $("#sx-prev");
    if (!el) return;
    const k = form.sport, sp = S[k];
    if (!prevData[k]) { el.innerHTML = `<p class="fl-h">Working out the ranks…</p>`; try { prevData[k] = await fetch(`data/${k}.json`).then((r) => r.json()); } catch (e) { el.innerHTML = ""; return; } }
    const box = $("#sx-prev"); if (!box || form.sport !== k) return;
    const data = form.proj && form.proj !== "auto" && projFs[k] ? S.withProjection(prevData[k], projFs[k], form.proj) : prevData[k], sport = S.attach(Object.assign({}, sp), data);
    const extras = scoringExtras(sp);
    const baseSpec = form.scoring === "cp" ? { type: "points", weights: Object.fromEntries(Object.entries(form.weights || S.POINT_DEFAULTS[k]).filter(([, v]) => v)) } : null;
    const baseKey = form.scoring === "cp" ? "custom" : sp.scorings[form.scoring] ? form.scoring : Object.keys(sp.scorings)[0];
    const spec = extras ? Object.assign(baseSpec ? Object.assign({}, baseSpec) : { type: "points", base: baseKey }, extras) : baseSpec;
    try {
      const r = SX.preview(window.FK.value, { sport, players: data.players, baseSpec, baseKey, spec, teams: form.teams, lineup: lineupOf(sport) });
      box.innerHTML = SX.previewHtml(r, k, !!extras);
    } catch (e) { box.innerHTML = ""; }
  }
  // The sport's own category sets by a plain name; the categories themselves show on each card.
  const CAT_SET_NAME = { cats9: "Standard", roto5: "Classic 5x5", yoenis: "Expanded", cats10: "Standard", bangers: "Bangers" };
  // the categories picked now: a ready-made set's until one is changed, then the league's own list
  function catsOn(sp) {
    if (form.scoring === "cc") return form.cats || (form.cats = S.football(sp) ? ["pass_yd", "pass_td", "pass_int", "rush_yd", "rush_td", "rec", "rec_yd", "rec_td"]
      : (Object.values(sp.scorings).find((x) => x.type === "cats") || { cats: [] }).cats.map((c) => c.k));
    const cur = sp.scorings[form.scoring];
    return cur && cur.type === "cats" ? cur.cats.map((c) => c.k) : [];
  }
  function catsPicker(sp) {
    const on = catsOn(sp), all0 = S.catCatalog(sp, { all: true });
    const can = S.catCatalog(sp), all = can.concat(all0.filter((c) => on.includes(c.k) && !can.includes(c)));
    const lab = (k) => { const c = all0.find((x) => x.k === k); return c ? c.label : k; };
    const chip = (c) => `<button type="button" data-cat="${esc(c.k)}" aria-pressed="${on.includes(c.k)}"${c.title ? ` title="${esc(c.title)}"` : ""}>${esc(c.label)}</button>`;
    const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
    const own = Object.entries(sp.scorings).filter(([, x]) => x.type === "cats").map(([k, x]) => `<button type="button" class="cset" data-scset="${esc(k)}" aria-pressed="${form.scoring === k || (form.scoring === "cc" && same(on, x.cats.map((c) => c.k)))}"><b>${esc(CAT_SET_NAME[k] || x.label.replace(/ \(.*\)$/, ""))}</b><span>${esc(x.cats.map((c) => c.label).join(", "))}</span></button>`);
    const adv = (S.CAT_PRESETS[sp.key] || []).map((p) => `<button type="button" class="cset" data-catset="${esc(p.k)}" aria-pressed="${form.scoring === "cc" && same(on, p.cats)}"><b>${esc(p.name)}</b><span>${esc(p.cats.map(lab).join(", "))}</span></button>`);
    const grp = (title, list, note) => list.length ? `<p class="ps" style="margin:12px 0 6px"><b>${title}</b>${note ? `: ${note}` : ""}</p><div class="chips presets" role="group" aria-label="${esc(title)}">${list.map(chip).join("")}</div>` : "";
    const single = all.filter((c) => !c.adv && !c.combo), combo = all.filter((c) => c.combo && !c.adv), advc = all.filter((c) => c.adv);
    return group("Start from", `<div class="csets" role="group" aria-label="Category sets">${own.concat(adv).join("")}</div>`, "One click picks a set. Change any category below.")
      + group(`Your categories (${on.length})`, grp("Stats", single) + grp("Combos", combo, "two or more stats added together") + grp("Advanced", advc, "rates and formulas that add up week by week, like the rest"),
        `Pick at least two. Hover one for what it counts.${all.some((c) => c.low) ? " Some, like turnovers, ERA and FIP, are better low." : ""}`);
  }
  function pointsEditor(sp) {
    if (form.scoring === "cp") {
      const w = form.weights || (form.weights = Object.assign({}, S.POINT_DEFAULTS[sp.key]));
      return group("Points for each stat", `<div class="wts">${S.POINT_STATS[sp.key].map(([key, l]) => `<label class="wt"><span>${esc(l)}</span><input type="number" step="0.01" data-w="${esc(key)}" value="${w[key] != null ? w[key] : 0}" aria-label="Points for ${esc(l)}"></label>`).join("")}</div>`,
        S.football(sp) ? "Per yard, catch, touchdown and so on. Points allowed counts each point a defense gives up, so use a small negative number." : sp.key === "mlb" ? "Hitting and pitching stats from each player's line. Total bases count singles 1, doubles 2, triples 3 and homers 4." : "Per stat, per game.");
    }
    return "";
  }

  // a conference-only pool: AL or NL baseball, AFC or NFC football, East or West basketball
  const poolHalves = (sp) => Object.keys((S.POOL_SETS || {})[sp.key] || {});
  function poolBody(sp) {
    const halves = poolHalves(sp), cur = halves.includes(form.poolOnly) ? form.poolOnly : "";
    const n = form.teams, deep = n * 2;
    const hint = cur ? `Only ${esc(cur)} players can be drafted or added: ${n} teams drafting from half the ${esc(sp.league)} is about as deep as a ${deep}-team league with every team.${deep > 24 ? " <b>Very deep:</b> close to everyone with a regular role gets drafted, and the waiver wire will be thin." : ""} A player traded to the other ${sp.key === "mlb" ? "league" : "conference"} stays on his roster but stops scoring, and anyone traded in joins the free agents.` : "";
    return fld("Players from", seg("poolOnly", [["", "Every team"]].concat(halves.map((h) => [h, S.POOL_NAMES[h]])), cur, "Player pool", { wrap: true }), hint);
  }
  /* The player list: draft and add from only the players on a list (a league's free agents), or leave some out (players
     kept elsewhere, a finalist's roster). Names are pasted, one a line or a whole players page copied from Yahoo, ESPN or
     Sleeper, and matched to this sport's pool with S.matchNames. Saved on the league as settings.players. */
  const plData = {};
  async function plPool(k) { if (!plData[k]) plData[k] = await fetch(`data/${k}.json`, { cache: "no-cache" }).then((r) => r.json()); return plData[k].players || []; }
  function playersBody(sp) {
    const m = form.plMode, n = form.plIds.length;
    const modeHtml = fld("Who can be drafted", seg("plMode", [["", "Everyone"], ["only", "Only these players"], ["out", "Leave these out"]], m, "Player list", { wrap: true }),
      m === "only" ? "Only players on the list can be drafted or picked up all season. Good for drafting from another league's free agents." : m === "out" ? "Players on the list can't be drafted or picked up. Good for keepers held somewhere else or a roster that's off limits." : "Every player in the pool can be drafted.");
    if (!m) return modeHtml;
    const found = form.plFound || [], miss = form.plMissed || [];
    const chips = found.length ? `<div class="pl-chips" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;max-height:220px;overflow:auto">${found.map((f) => `<button type="button" class="chip" data-plx="${esc(f.id)}" title="Take ${esc(f.n)} off the list" aria-label="Take ${esc(f.n)} off the list">${esc(f.n)}${f.t ? ` <span class="ps">${esc(f.t)}</span>` : ""} ×</button>`).join("")}</div>` : "";
    const missHtml = miss.length ? `<p class="fl-h"><b>Not found (${miss.length}):</b> ${esc(miss.slice(0, 12).join(", "))}${miss.length > 12 ? "…" : ""}. Check the spelling, or the player may not be in the ${esc(sp.short || sp.name)} pool.</p>` : "";
    return modeHtml + fld("Players", `<textarea id="n-pl" rows="6" style="width:100%" placeholder="One name a line, or copy a whole players page from Yahoo, ESPN or Sleeper and paste it here">${esc(form.plText || "")}</textarea>
      <div style="display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap"><button type="button" class="btn" data-plmatch>Match names</button>${n ? `<button type="button" class="btn ghost" data-plclear>Clear list</button><span class="ps">${n} player${n === 1 ? "" : "s"} on the list</span>` : ""}</div>${chips}${missHtml}`,
      "Matching adds to the list, so you can paste more than once. Tap a name to take him off.") +
      fld("List name", `<input id="n-pll" type="text" maxlength="60" value="${esc(form.plLabel || "")}" placeholder="Optional, like Bastille Day free agents">`, "Shown on the league's rules page.");
  }
  // college: the conferences a league drafts from (form.confs; none picked is every school). The pool file's teams
  // carry each school's conference. The power conferences first, then the rest A to Z.
  const POWERS = { cbb: ["ACC", "Big Ten", "Big 12", "SEC", "Big East"], cfb: ["SEC", "Big Ten", "Big 12", "ACC"] };
  const powerOf = () => POWERS[form.sport] || [];
  function confMap() {
    loadPros();
    const teams = proTeams[form.sport]; if (!teams) return null;
    const m = {};
    for (const [abbr, t] of Object.entries(teams)) if (t && t.conf) (m[t.conf] = m[t.conf] || []).push(abbr);
    return m;
  }
  const confNames = (m) => Object.keys(m).sort((a, b) => ((powerOf().indexOf(a) + 1 || 99) - (powerOf().indexOf(b) + 1 || 99)) || a.localeCompare(b));
  const confsOn = () => { const m = S[form.sport] && S[form.sport].college && !oneWeek() ? confMap() : null; return m ? (form.confs || []).filter((c) => m[c]) : []; };
  const confTeams = () => { const m = confMap(), on = confsOn(); return m && on.length ? on.flatMap((c) => m[c]) : null; };
  const isPower = (on) => { const P = powerOf(); return P.length && on.length === P.length && P.every((c) => on.includes(c)); };
  const confLabel = () => { const on = confsOn(); return !on.length ? "Every school" : isPower(on) ? `Power ${powerOf().length === 4 ? "four" : "five"}` : on.length <= 3 ? on.join(", ") : `${on.length} conferences`; };
  function confBody(sp) {
    const m = confMap();
    if (!m) return `<p class="fl-h">Loading the conferences…</p>`;
    const on = confsOn(), names = confNames(m), counts = proCounts[form.sport] || {}, teams = proTeams[form.sport];
    const players = (on.length ? on.flatMap((c) => m[c]) : Object.keys(teams)).reduce((a, t) => a + (counts[t] || 0), 0);
    const need = form.teams * (lineupOf(sp).length + benchOf(sp));
    const P = powerOf(), power = P.every((c) => m[c]) && isPower(on);
    const chip = (k, label, pressed, n, logo) => `<button type="button" data-conf="${esc(k)}" aria-pressed="${pressed}">${logo || ""}${esc(label)}${n != null ? ` <span class="ct">${n}</span>` : ""}</button>`;
    const quick = `<div class="chips confs">${chip("", "Every school", !on.length)}${P.length ? chip("@power", `Power ${P.length === 4 ? "four" : "five"}`, power) : ""}</div>`;
    const clogo = (c) => { const src = S.confLogo && S.confLogo(c); return src ? `<img class="cf-logo" src="${src}" alt="" loading="lazy" onerror="this.remove()">` : ""; };
    const list = `<div class="chips confs" role="group" aria-label="Conferences">${names.map((c) => chip(c, c, on.includes(c), m[c].length, clogo(c))).join("")}</div>`;
    const deep = players && need > players * 0.6;
    const all = Object.keys(teams).length, level = sp.key === "cfb" ? "FBS" : "Division I";
    const hint = on.length
      ? `Only players from ${on.length === 1 ? esc(on[0]) : `these ${on.length} conferences`} can be drafted or added: ${on.flatMap((c) => m[c]).length} schools, about ${players} players for ${need} roster spots.${need > players ? ` <b>Not enough players:</b> pick more conferences, fewer teams or a smaller roster.` : deep ? " <b>Deep:</b> most regulars get drafted, so the waiver wire will be thin." : ""}`
      : `All ${all} ${level} schools. Pick one conference or several to keep the pool to the teams you follow.`;
    return fld("Players from", quick + list, hint);
  }
  function rosterStep(sp) {
    const bench = benchOf(sp);
    const pm = (POS_MAIN[sp.key] || []).map((ps) => `<div class="pm"><span class="pm-l">${esc(ps)}</span>${stepper("pm_" + ps, [0, 1, 2, 3, 4, 5, 6, 8], form.posMax[ps] || 0, (x) => (x ? `Up to ${x}` : "Any"), `Most ${ps} on a roster`)}</div>`).join("");
    return group("Starting lineup", U.lineupBuilder(sp, lineupOf(sp)))
      + group("Reserves", `<div class="g3">${fld("Bench spots", stepper("bench", [2, 3, 4, 5, 6, 7, 8, 10, 12], bench, String, "Bench spots"))}
        ${fld("IR spots", stepper("ir", [0, 1, 2, 3, 4], form.ir, (x) => (x ? String(x) : "None"), "IR spots"), "For players listed as out.")}</div>`)
      + group("Position limits", `<div class="pml">${pm}</div>`, "The most of one position a team can roster.")
      + ((() => { const pf = projFileL(sp.key), o = S.projOptions(pf); return o.length > 1 ? group("Projections", fld("Value players by", seg("proj", [["auto", `${(o.find((x) => x[0] === pf.default) || [, "Default"])[1]} (default)`]].concat(o.filter((x) => x[0] !== pf.default)), form.proj && o.some((x) => x[0] === form.proj) ? form.proj : "auto", "Value players by", { wrap: true }), "The projections behind rankings, auction values and the bots' picks. The commissioner can change it later.")) : ""; })())
      + (sp.key === "nhl" ? group("Hockey lineups", fld("Set your starters", seg("nhlDaily", [[0, "Weekly"], [1, "Daily"]], form.nhlDaily == null ? 1 : form.nhlDaily, "Set your starters"), "Daily starters lock at their own game time. Weekly starters lock at their first game of the week.")
        + (scoringType(sp) === "cats" && form.season !== "roto" ? fld("Goalie appearances a week", seg("minGoalieGames", [0, 1, 2, 3, 4, 5].map((x) => [x, x ? String(x) : "No minimum"]), form.minGoalieGames == null ? 3 : form.minGoalieGames, "Goalie appearances a week", { wrap: true }), "A team below the minimum loses the goalie categories. Both teams below it tie those categories.") : "")) : "");
  }
  function seasonBody(sp) {
    const gl = form.season === "guillotine", n = form.teams, po = Math.min(form.playoffs, n);
    const left = oneWeek() ? null : weeksLeft(), pw = h2hLike() && po ? playoffWeeks(po) : 0, maxReg = left == null ? 16 : Math.max(1, Math.min(16, left - pw));
    const capNote = left != null && left < 16 + pw ? `<p class="fl-h">The ${esc(S[form.sport].name.toLowerCase())} season has ${left} weeks left${pw ? `, and the playoffs take ${pw}` : ""}, so the regular season can run ${maxReg} at most. It ends by ${endLabel()}.</p>` : "";
    const length = gl ? `<p class="fl-h">${n - 1} weeks: one team is cut each week until one is left.${left != null && n - 1 > left ? ` <b>Only ${left} weeks are left in the season</b>, so the last ${n - 1 - left} would have no games. Pick ${left + 1} teams or fewer.` : ""}</p>`
      : range("weeks", Math.min(8, maxReg), maxReg, Math.min(form.weeks, maxReg), (x) => `${x} week${x === 1 ? "" : "s"}`, halfOn() ? "Weeks across both halves" : h2hLike() && po ? "Weeks before the playoffs" : "Season length") + capNote;
    const divs = !gl && form.season !== "roto" && form.season !== "total" && n >= 4 && !ladOn() ? fld("Divisions", seg("divs", [0, 2, 3, 4].filter((d) => !d || n >= 2 * d).map((d) => [d, d ? `${d}` : "None"]), form.divs, "Divisions"), form.divs ? "Division winners make the playoffs, and the schedule plays your division more." : "") : "";
    // the split: after a week the table splits in half and each half plays only itself (league.js applySplit)
    const hA = halfAfter();
    const halves = halfOk() ? toggle("halfOn", "Split season", "Two halves, a full redraft between them, and a final", form.halfOn,
      `<div class="g2">${fld("Redraft after", stepper("halfAfter", Array.from({ length: Math.max(1, form.weeks - 3) }, (_, i) => i + 2), hA, (x) => `Week ${x}`, "Redraft after"), `A ${hA}-week first half and a ${form.weeks - hA}-week second half.`)}
        ${fld("Keepers through the redraft", stepper("halfKeep", [0, 1, 2, 3, 4, 5], Math.max(0, Math.min(5, form.halfKeep)), (x) => (x ? String(x) : "None"), "Keepers through the redraft"), form.halfKeep ? `Each one costs ${auction() ? "what he went for" : "the round he went in"}, so a breakout isn't free.` : "Everyone goes back in the pool.")}</div>
      <p class="fl-h">Each half's table decides its champion, so the playoff settings don't apply. After week ${hA} the commissioner opens keeper picks and the redraft, worst team first; the second half starts the week the draft ends. The two half winners play a one-week final. Win both halves and you're the champion with no final.</p>`) : "";
    const splitFits = !halfOn() && ["h2h", "h2hcats"].includes(form.season) && !gl && !form.divs && !form.pyoOn && !ladOn() && n >= 4 && form.weeks >= 4;
    const after = Math.min(form.splitAfter || 0, form.weeks - 2);
    const split = splitFits ? fld("The split", stepper("splitAfter", [0].concat(Array.from({ length: Math.max(0, form.weeks - 3) }, (_, i) => i + 2)), after, (x) => (x ? `After week ${x}` : "No split"), "The split"),
      after ? `After week ${after} the table splits in half. The top ${Math.ceil(n / 2)} play only each other for the title${po ? `, and the playoffs come from them${po > Math.ceil(n / 2) ? ` (${Math.ceil(n / 2)} playoff teams, not ${po})` : ""}` : ""}; the bottom ${Math.floor(n / 2)} play only each other and can't finish above them. Records carry over.` : "Like Scotland's league: partway through, the top half and bottom half each play only themselves.") : "";
    const cend = sp.key === "cbb" ? fld("Season ends", seg("cbbEnd", [["reg", "Before conference tournaments"], ["conf", "After conference tournaments"], ["ncaa", "After the NCAA tournament"]], form.cbbEnd || "conf", "Season ends", { wrap: true }),
      form.cbbEnd === "ncaa" ? "March Madness counts: a player scores only while his team is still in, so a deep run is worth a lot and a first-round exit leaves him with nothing." : form.cbbEnd === "reg" ? `The last week ends ${endLabel()}, the weekend before most conference tournaments.` : `The last week ends on Selection Sunday, ${endLabel()}: conference tournaments count, the NCAA tournament doesn't.`) : "";
    const fend = sp.key === "cfb" ? fld("Season ends", seg("cfbEnd", [["reg", "After rivalry week"], ["conf", "After conference championships"], ["cfp", "After the national title game"]], form.cfbEnd || "conf", "Season ends", { wrap: true }),
      form.cfbEnd === "cfp" ? "Bowls and the playoff count: a player scores only while his team is still playing, so a deep playoff run is worth a lot and most rosters thin out in December." : form.cfbEnd === "reg" ? `The last week ends ${endLabel()}, after rivalry week: no conference championships.` : `The last week ends ${endLabel()}, after the conference championships. Bowls and the playoff don't count.`) : "";
    return cend + fend + length + divs + split + halves;
  }
  function pyramidBody() {
    const n = form.teams, n2 = form.pyrTeams, mode = form.pyrMode === "playoff" ? "playoff" : "swap", mk = P.maxK(n, n2, mode), k = pyrK();
    const top = esc((form.pyrTop || "").trim() || "Premier"), bot = esc((form.pyrBot || "").trim() || "Championship");
    const how = !mk ? `<p class="fl-h"><b>Too small for anyone to move.</b> Give each tier at least ${mode === "playoff" ? 4 : 2} teams.</p>`
      : `<p class="fl-h">Each season the bottom ${k} in the ${top} swap with the top ${k} in the ${bot}${mode === "playoff" ? `, and the ${top}'s ${k + 1 === 2 ? "second" : k + 1 === 3 ? "third" : "fourth"}-to-last team plays the ${bot}'s next team for one more place the week after the regular season` : ""}. Managers move with their team names; rosters don't, and both leagues draft fresh every season.</p>`;
    const extra = `<div class="g3">${fld("Teams in the lower tier", stepper("pyrTeams", [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16], n2, String, "Teams in the lower tier"), "It can be smaller than this one.")}
      ${fld("Going up and down", seg("pyrMode", [["swap", "Straight swap"], ["playoff", "Swap plus playoff"]], mode, "Going up and down", { wrap: true }))}
      ${fld("Teams that move each way", seg("pyrK", [1, 2, 3].map((x) => [x, String(x), x > mk]), k, "Teams that move each way"))}</div>
      <div class="g2">${fld("Top tier", `<input id="n-pyrTop" type="text" maxlength="16" data-f="pyrTop" value="${top}">`, "", "n-pyrTop")}${fld("Lower tier", `<input id="n-pyrBot" type="text" maxlength="16" data-f="pyrBot" value="${bot}">`, "", "n-pyrBot")}</div>${how}`;
    return toggle("pyrOn", "Promotion and relegation", "A second league under this one. Each season the worst teams here go down and the best there come up.", !!form.pyrOn, extra);
  }
  function playoffsBody() {
    const n = form.teams, po = Math.min(form.playoffs, n);
    const poOpts = [0, 2, 3, 4, 6, 8, 10, 12].filter((x) => x <= n).map((x) => [x, x ? `${x}` : "None"]);
    const byes = po ? 2 ** Math.ceil(Math.log2(Math.max(2, po))) - po : 0;
    return `${fld("Playoff teams", seg("playoffs", poOpts, po, "Playoff teams", { wrap: true }), po ? `${byes ? `The top ${byes} get a bye. ` : ""}${playoffWeeks(po)} playoff weeks after week ${form.weeks}, so the season runs ${form.weeks + playoffWeeks(po)} weeks.` : "")}
        ${chaseOk() ? `<div class="g2">${fld("The final", seg("pfinal", [["game", "Head to head"], ["chase", "The chase"]], chaseOn() ? "chase" : "game", "The final", { wrap: true }), chaseOn() ? `The last four race for the highest total, no matchups${po > 4 ? `: the rounds before it narrow ${po} teams to four` : ""}. The totals set first through fourth.` : "Two teams, one matchup.")}
          ${chaseOn() ? fld("The chase lasts", seg("chaseWeeks", [[2, "Two weeks"], [1, "One week"], [3, "Three weeks"]], form.chaseWeeks || 2, "The chase lasts", { wrap: true })) : ""}</div>` : ""}
        ${po >= 2 ? `<div class="g2">${chaseOn() ? (po > 4 ? fld("Rounds before the chase", seg("legs", [["1", "One week"], ["all2", "Two weeks"]], form.legs === "all2" ? "all2" : "1", "Rounds before the chase", { wrap: true })) : "") : fld("Each round lasts", seg("legs", [["1", "One week"], ["final2", "Two-week final"], ["all2", "Two weeks"]], form.legs, "Playoff rounds", { wrap: true }))}
        ${reseedOk() ? fld("After each round", seg("reseed", [[0, "Keep the bracket"], [1, "Reseed"]], form.reseed ? 1 : 0, "After each round", { wrap: true }), form.reseed ? "The best seed left always plays the worst seed left, so the top seeds never meet before they have to." : "A fixed bracket: the paths are set when the playoffs start.") : ""}
        ${fld("Also play", seg("cons", [["none", "Nothing else"]].concat(po >= 3 && !chaseOn() ? [["third", "Third place"]] : [], n - po >= 2 ? [["bracket", "Consolation"]] : []), chaseOn() && form.cons === "third" ? "none" : form.cons, "Also play", { wrap: true }))}</div>` : ""}`;
  }
  function waiversBody() {
    const gl = form.season === "guillotine", faab = form.faab == null ? (gl ? 1000 : 100) : form.faab, fb = gl || form.waivers === "faab";
    return `${gl ? "" : fld("Claims go by", cards("waivers", [["faab", "FAAB bids", "A season budget. High bid wins"], ["rolling", "Rolling priority", "Top of the order wins, then goes to the back"]], form.waivers, "Waivers", 2))}
      ${fb ? `<div class="g2">${fld("FAAB budget", `<div class="row" style="flex-wrap:wrap">${numIn("faab", faab, { pre: "$", min: 1, max: 100000, label: "FAAB budget" })}<span class="qk">${(gl ? [500, 1000, 2000] : [100, 200, 500, 1000]).map((x) => `<button type="button" data-set="faab" data-v="${x}" aria-pressed="${x === faab}">$${x}</button>`).join("")}</span></div>`, gl ? "For the whole season." : "")}
        ${fld("Lowest bid", seg("minBid", [[0, "$0"], [1, "$1"]], form.minBid, "Lowest bid"))}</div>
      ${fld("The winner pays", cards("waiverPrice", [["first", "Their own bid", "Bid $40, win, pay $40"], ["second", "Second-highest bid, plus $1", "A Vickrey auction: bid $40 against $25, pay $26"]], form.waiverPrice, "The winner pays", 2), form.waiverPrice === "second" ? "So bid what he's really worth to you: you only pay enough to beat the next bid." : "")}` : ""}
      ${gl ? `<p class="fl-h">Waivers run midweek, 60 hours in, so a chopped roster is back in play.</p>` : `<div class="g2">${fld("Dropped players clear after", seg("waiverDays", [[1, "1 day"], [2, "2 days"], [3, "3 days"]], form.waiverDays, "Dropped players clear after"), "Business days, at 3 AM Eastern. Dropped Monday on 2 days, he clears early Thursday.")}${fld("After a player's game starts", seg("gameLock", [["week", "Locked until next week"], ["off", "Free to add"]], form.gameLock || (form.sport === "nfl" ? "week" : "off"), "After a player's game starts"), "Locked: Thursday's players can't be picked up Friday. Claims open for next week.")}
        ${fld("Waiver order", seg("waiverOrder", [["rolling", "Rolling"], ["standings", "Reverse standings"]], form.waiverOrder, "Waiver order"), form.waiverOrder === "standings" ? "Resets every week: the worst record claims first." : "A winning claim moves you to the back.")}</div>`}
      <div class="g2">${fld("Pickups a week", stepper("maxAdds", [0, 1, 2, 3, 4, 5, 7, 10], form.maxAdds, noLimit, "Pickups a week"))}${fld("Pickups a season", stepper("maxAddsSeason", [0, 10, 15, 20, 25, 30, 40, 50], form.maxAddsSeason, noLimit, "Pickups a season"))}</div>`;
  }
  function heistBody() {
    return `<div class="g2">${fld("Shields", stepper("hzShields", [1, 2, 3, 4, 5], form.hzShields, String, "Shields"), "Starters of your own that can't be stolen or jinxed.")}
      ${fld("Steals", stepper("hzSteals", [0, 1, 2], form.hzSteals, String, "Steals"), "Each takes one of their starters, who plays 1.5x for you.")}
      ${fld("Jinxes", stepper("hzJinxes", [0, 1, 2], form.hzJinxes, String, "Jinxes"), "Each halves one of their starters' points.")}
      ${fld("Time to decide", seg("hzClock", [[45, "45 sec"], [60, "1 min"], [90, "90 sec"], [120, "2 min"]], form.hzClock, "Time to decide"))}</div>`;
  }
  function tradesBody() {
    const dl = form.deadline == null ? Math.max(1, form.weeks - 3) : form.deadline;
    return `${oneWeek() ? "" : range("deadline", 0, Math.max(1, form.weeks - 1), Math.min(dl, form.weeks - 1), (x) => (x ? `After week ${x}` : "No deadline"), "Trade deadline")}
      ${fld("Review", cards("review", [["vote", "League vote", "Other teams can veto"], ["commish", "Commissioner", "You approve or veto"], ["none", "None", "Trades go through"]], form.review, "Trade review", 3))}
      ${form.review !== "none" ? `<div class="g2">${fld("Review lasts", seg("reviewHours", [[12, "12h"], [24, "24h"], [48, "48h"]], form.reviewHours, "Review lasts"))}
        ${form.review === "vote" ? fld("Votes to veto", seg("vetoShare", [[0.34, "A third"], [0.5, "Half"], [0.67, "Two thirds"]], form.vetoShare, "Votes to veto"), "Of the teams not in the trade.") : ""}</div>` : ""}`;
  }
  // the weeks left in the real season from the first week this league would play (next Monday, Tuesday for football),
  // so a league started in November can't run into February. null when the season hasn't started (no cap).
  // college hoops ends where the league says: before the conference tournaments, after them, or after the NCAA's
  const endOf = () => {
    const end = S.seasonEnd(form.sport, Date.now()); if (!end || !S.collegeEnd) return end;
    return form.sport === "cbb" ? Math.min(end, S.collegeEnd(form.cbbEnd, Date.now(), "cbb")) : form.sport === "cfb" ? Math.min(end, S.collegeEnd(form.cfbEnd, Date.now(), "cfb")) : end;
  };
  function weeksLeft() {
    const end = endOf(); if (!end) return null;
    const d = new Date(), want = form.sport === "nfl" ? 2 : 1;
    d.setUTCHours(13, 0, 0, 0);
    do d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() !== want);
    // a season that ends on a Sunday night still has that last week: count a week that's a day short as a week
    return Math.max(1, Math.floor((end - d.getTime() + 864e5) / 6048e5));
  }
  const endLabel = () => { const e = endOf(); return e ? new Date(e).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : ""; };
  // the chase (a points race among the last four): points scoring, four or more playoff teams
  const chaseOk = () => scoringType(S[form.sport]) === "points" && Math.min(form.playoffs, form.teams) >= 4;
  const chaseOn = () => chaseOk() && form.pfinal === "chase";
  // reseeding changes something only with three or more rounds of games (six playoff teams or more)
  const reseedOk = () => h2hLike() && Math.min(form.playoffs, form.teams) >= 6;
  const playoffWeeks = (po) => {
    if (chaseOn()) { const pre = po <= 4 ? 0 : Math.ceil(Math.log2(po)) - 2; return pre * (form.legs === "all2" ? 2 : 1) + (form.chaseWeeks || 2); }
    const R = Math.ceil(Math.log2(po)); return form.legs === "all2" ? 2 * R : form.legs === "final2" ? R + 1 : R;
  };
  const kc = () => { if (auction()) return "price"; const ok = ["round", "round1", "free"]; return ok.includes(form.keeperCost) ? form.keeperCost : ok[0]; };
  const POS_MAIN = { nhl: ["C", "LW", "RW", "D", "G"], nfl: ["QB", "RB", "WR", "TE", "K", "DEF"], nba: ["PG", "SG", "SF", "PF", "C"], mlb: ["C", "1B", "2B", "3B", "SS", "OF", "SP", "RP"] };
  const NUMERIC = /^(cOnly|rentOn|rentN|rentRebid|rentScale|rentShrink|dWave|dWindow|halfOn|halfAfter|halfKeep|hcOn|reseed|aBudget|ladSeed|chaseWeeks|nhlDaily|minGoalieGames|proRounds|elSteals|elFreeze|elTax|elGold|hzOn|hzShields|hzSteals|hzJinxes|hzClock|rlOn|rlRound|respins|teams|clock|weeks|trades|bench|faab|playoffs|deadline|waiverDays|ir|maxAdds|median|bestball|divs|rookie|fpicks|taxi|ptd|vlike|vdouble|reviewHours|vetoShare|minBid|maxAddsSeason|keepN|kRaise|kPct|kYears|kCon|kConMax|kClimb|kMaxY|vampOn|pyoOn|robinOn|robinP|conqOn|conqP|conqLike|crownOn|crownStep|crownKeep|hangOn|tbOn|tbAmt|slWeek|capBudget|capBonus|pyrOn|pyrTeams|pyrK|splitAfter|ladOn|ladReach|dealOn|dealMax|confOn|tvOn|(tep|b100r|b100c|b300p)(On|Amt)|pm_.+)$/;
  // keep what's typed when a choice redraws the form
  function grab() {
    const root = $(".su"); if (!root) return;
    const v = (q) => { const el = $(q); return el ? el.value : null; };
    if (v("#n-dt")) { const t = new Date(v("#n-dt")).getTime(); if (Number.isFinite(t)) form.dtAt = t; }
    if (v("#n-lk")) { const t = new Date(v("#n-lk")).getTime(); if (Number.isFinite(t)) form.lkAt = t; }
    if (v("#n-pl") != null) form.plText = v("#n-pl"); if (v("#n-pll") != null) form.plLabel = v("#n-pll");
    if (v("#n-name") != null) form.name = v("#n-name"); if (v("#n-me") != null) form.me = v("#n-me"); if (v("#n-team") != null) form.team = v("#n-team");
    const s = root.querySelector("input[name=sport]:checked"); if (s) form.sport = s.value;
    root.querySelectorAll("[data-f]").forEach((el) => {
      if (el.type === "radio" && !el.checked) return;
      const k = el.dataset.f, x = el.type === "checkbox" ? (el.checked ? 1 : 0) : el.value;
      if (k.startsWith("pm_")) { form.posMax[k.slice(3)] = Number(x) || 0; return; }
      if (k.startsWith("rt_")) { const [, i, f] = k.split("_"), row = form.rentT && form.rentT[+i]; if (row && Number(x) !== row[f]) { row[f] = Number(x) || 0; form.rentPreset = "custom"; } return; }
      if (k === "weeks" && Number(x) !== form.weeks) form.weeksWant = Number(x);
      form[k] = NUMERIC.test(k) ? Number(x) : x;
    });
    root.querySelectorAll("[data-w]").forEach((el) => { form.weights = form.weights || {}; form.weights[el.dataset.w] = Number(el.value) || 0; });
    if (root.querySelector("[data-sx]")) SX.read(root, sxOf());
    derive();
  }
  // the values the league is made from, worked out from the friendlier controls
  // Any number of teams from 3 to 20 for a season (an odd count gives one team a bye each week). A one-week league
  // stays even, since an odd team would sit out the only week, and a showdown's two NFL teams fill at most six rosters.
  const span = (a, b, step = 1) => Array.from({ length: Math.floor((b - a) / step) + 1 }, (_, i) => a + i * step);
  const teamVals = () => {
    const all = showdown() && !capOn() ? [2, 3, 4, 5, 6] : oneWeek() ? (form.season === "allplay" ? span(2, 16) : span(2, 20, 2)) : span(3, 20);
    const room = oneWeek() ? slateRoom() : null, fit = room ? all.filter((n) => n <= room.max) : all;
    return fit.length ? fit : all.slice(0, 1);
  };
  function derive() {
    if (rematch) form.teams = rematch.n;
    // Keeper mode's "who stays": some players (keeper) or everyone (dynasty). A kind set elsewhere (a link, an import,
    // a template) sets the switch; the switch, changed on the form, sets the kind
    if (form.kind === "keeper" || form.kind === "dynasty") {
      if (form.kindSeen !== form.kind || !form.kStay) form.kStay = form.kind === "dynasty" ? "all" : "some";
      else if ((form.kStay === "all") !== (form.kind === "dynasty")) { form.kind = form.kStay === "all" ? "dynasty" : "keeper"; if (form.kind === "dynasty") { form.robinOn = 0; form.conqOn = 0; } }
    }
    form.kindSeen = form.kind;
    // an old "+$5" auction cost is a $5 yearly raise
    if (form.keeperCost === "price5" && form.kRaise == null) form.kRaise = 5;
    if (slateOn()) loadSlates();
    // one-day basketball defaults to points, as DraftKings scores it
    if (dayOn() && !form.scoring && S[form.sport] && S[form.sport].scorings.points) form.scoring = "points";
    // keep the season inside the real one: fewer playoff weeks first if even one regular week won't fit, then fewer weeks
    const left = oneWeek() || form.season === "guillotine" ? null : weeksLeft();
    // weeksFull: the length before a short season cut it down, so switching to a sport with more of its season left
    // (football in late November to basketball) gets the full length back instead of staying at three weeks
    if (form.weeksWant) form.weeks = form.weeksWant;
    else if (form.weeksFull && form.weeks === form.weeksCut) form.weeks = form.weeksFull;
    if (left != null) {
      const pwOf = (po) => (h2hLike() && po ? playoffWeeks(Math.min(po, form.teams)) : 0);
      while (form.playoffs > 0 && 1 + pwOf(form.playoffs) > left) form.playoffs = [0, 2, 3, 4, 6, 8, 10, 12].filter((x) => x < form.playoffs).pop() || 0;
      const cap = Math.max(1, left - pwOf(form.playoffs));
      if (form.weeks > cap) { if (!form.weeksWant) { form.weeksFull = form.weeks; form.weeksCut = cap; } form.weeks = cap; }
      form.weeks = Math.max(1, form.weeks);
    }
    const tv = teamVals();
    if (!tv.includes(form.teams)) form.teams = tv.reduce((b, v) => (Math.abs(v - form.teams) < Math.abs(b - form.teams) || (Math.abs(v - form.teams) === Math.abs(b - form.teams) && v > b) ? v : b), tv[0]);
    for (const [k, d] of Object.entries(BONUS)) form[k] = form[k + "On"] ? (+form[k + "Amt"] > 0 ? +form[k + "Amt"] : d) : 0;
    form.keepers = form.kind === "dynasty" ? -1 : form.kind === "keeper" ? form.keepN : 0;
    form.vamp = form.vampOn ? form.vampWho || "random" : "off";
    // the rental table: a preset follows the budget; a count changed with the stepper makes it the commissioner's own
    if (!RENT_PRESETS[form.rentPreset]) form.rentPreset = "custom";
    if (form.rentPreset !== "custom" || !Array.isArray(form.rentT) || !form.rentT.length) { form.rentT = F.rentalPreset(form.rentPreset === "custom" ? "softer" : form.rentPreset, rentBase()).tiers; if (form.rentPreset === "custom" && !form.rentT.length) form.rentPreset = "softer"; }
    if (form.rentN >= 1 && form.rentN <= F.RENTAL_MAX_TIERS && form.rentN !== form.rentT.length) {
      form.rentPreset = "custom";
      while (form.rentT.length > form.rentN) form.rentT.pop();
      while (form.rentT.length < form.rentN) { const lo = form.rentT[form.rentT.length - 1] || { at: Math.round(rentBase() * 0.05), starts: 8, weeks: 10, round: 6 }; form.rentT.push({ at: Math.max(2, Math.round(lo.at / 2)), starts: lo.starts + 2, weeks: lo.weeks ? lo.weeks + 2 : 0, round: lo.round ? lo.round + 2 : 0 }); }
    }
    form.rentN = form.rentT.length;
  }
  const rentRules = () => F.rentalRules({ tiers: form.rentT, rebid: !!form.rentRebid, scale: form.rentScale !== 0, shrink: !!form.rentShrink, playoffs: form.rentPlayoffs === "stop" ? "stop" : "run", preset: form.rentPreset });

  // opts.dry: build the league from `form` as it stands and hand it back ({name, sport, me, draft}) without saving
  // it or touching the page; anything wrong is thrown. The all-sport league builds one per sport this way.
  async function makeLeague(opts) {
    const dry = !!(opts && opts.dry);
    if (!dry) grab();
    const why = (m) => { const el = $("#n-why"); if (el) el.textContent = m; };
    const need = (m, el) => { if (dry) throw new Error(m); why(m); const x = $(el); if (x) { if (x.tagName === "DETAILS") x.open = true; x.focus({ preventScroll: true }); x.scrollIntoView({ block: "center", behavior: "smooth" }); } };
    if (!(form.name || "").trim()) return need("Give the league a name.", "#n-name");
    if (!(form.me || "").trim()) return need("Add your name.", "#n-me");
    const errors = RL.check(form).errors;
    if (errors.length) { form.customize = true; return need(errors.map((x) => x.msg).join(" "), "#nl-custom"); }
    if (form.scoring === "cc" && (!form.cats || form.cats.length < 2)) return need("Pick at least two categories in Full customization.", "#nl-custom");
    if (!C.user()) { if (dry) throw new Error("Sign in first."); savePending(); waiting = true; view = "list"; await render(); scrollTo({ top: 0 }); const f = $("#pi-login") || $("#pu-user"); if (f) f.focus({ preventScroll: true }); return; }
    if (!dry) { busy = true; render(); }
    try {
      const r0 = await fetch(`data/${form.sport}.json`, { cache: "no-cache" });
      // an IDP lineup drafts defenders too (data/nfl-idp.json)
      const idpOn = form.sport === "nfl" && !oneWeek() && S.usesIdp(lineupOf(S[form.sport]));
      const data0 = idpOn ? S.addIdp(await r0.json(), await fetch("data/nfl-idp.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null)) : await r0.json();
      // the projection system picked for this league (Projections, above) values the pool from the start
      const data = form.proj && form.proj !== "auto" && projFs[form.sport] ? S.withProjection(data0, projFs[form.sport], form.proj) : data0;
      if (idpOn && !data.idp) throw new Error("Couldn't load the defensive players. Try again, or take the IDP spots out of the lineup.");
      // a custom scoring rides along as plain data (D.scoringSpec) and becomes the sport's "custom" scoring
      const sp0 = S[form.sport], ex = form.scoring !== "cc" ? scoringExtras(sp0) : null;
      const spec = form.scoring === "cp" ? Object.assign({ type: "points", weights: Object.fromEntries(Object.entries(form.weights || S.POINT_DEFAULTS[form.sport]).filter(([, v]) => v)) }, ex || {})
        : form.scoring === "cc" ? { type: "cats", cats: (form.cats || []).slice() }
        : ex ? Object.assign({ type: "points", base: sp0.scorings[form.scoring] ? form.scoring : Object.keys(sp0.scorings)[0] }, ex) : null;
      if (spec && spec.type === "cats" && spec.cats.length < 2) throw new Error("Pick at least two categories.");
      if (spec && spec.type === "points" && !spec.base && !Object.keys(spec.weights).length) throw new Error("Give at least one stat a point value.");
      const sport = S.withScoring(S.attach(Object.assign({}, S[form.sport]), data), spec);
      const have = new Set(data.players.flatMap((p) => p.pos));
      // one-week football drafts from its slate's games (one game is a showdown)
      const slate = slateOn() ? curSlate() : null;
      if (slateOn() && !slate) throw new Error(slData() ? (dayOn() ? "Pick tonight's games." : "Pick the games for this week.") : "The schedule is still loading. Try again in a moment.");
      if (slate && slate.first <= Date.now()) throw new Error(`A game in this slate ${form.sport === "nhl" ? "has started" : dayOn() ? "has tipped off" : "has kicked off"}. Pick the games again.`);
      const sd = slate && slate.games.length === 1 ? sdGame() : null;
      const slu = slate && !heist() && !(bigSlate() && form.lineup) ? SL.lineup(slate.games.length, form.teams, form.sport) : null;
      const lineup = slu ? slu.lineup.slice() : lineupOf(sport).filter((s) => sport.slots[s] === "*" || sport.slots[s].some((x) => have.has(x)));
      const bench = capOn() ? 0 : slu ? slu.bench : benchOf(sport);
      const half = !oneWeek() && S.poolTeams ? S.poolTeams(form.sport, form.poolOnly) || confTeams() : null;
      const plList = (form.plMode === "only" || form.plMode === "out") && form.plIds.length ? { settings: { players: { mode: form.plMode, ids: form.plIds } } } : null;
      let players = data.players.filter((p) => (!slate || slate.teams.includes(p.t)) && (!half || half.includes(p.t)) && (!plList || S.inList(plList, p.id))).map((p) => Object.assign({}, p));
      // Hard Cap: real salaries, and a pool of players on real contracts
      const hcf = hcOn() ? await fetch(`data/contracts-${form.sport}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null;
      if (hcOn() && !hcf) throw new Error("Couldn't load the contracts. Try again, or turn Hard Cap off.");
      if (hcf) { S.addContracts(players, hcf, { year: hcf.year, min: hcf.min }); players = S.capPool(players); }
      // prospect rounds: the prospect pool rides along with the league (D.extraPlayers)
      const proOn = !hcOn() && form.sport !== "nhl" && !(S[form.sport] && S[form.sport].college) && !oneWeek() && form.kind !== "redraft" && form.season !== "guillotine" && form.proRounds > 0;
      let extraPros = null;
      if (proOn) {
        const get = (u) => fetch(u, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        extraPros = (await S.prospectPool(form.sport, form.proPool === "devy" ? "devy" : "class", V, get)).filter((p) => !half || !p.t || half.includes(p.t));
        if (!extraPros.length) throw new Error("Couldn't load the prospects. Try again, or turn the prospect rounds off.");
        S.withExtras(players, { extraPlayers: extraPros });
      }
      const scoring = spec ? "custom" : sport.scorings[form.scoring] ? form.scoring : Object.keys(sport.scorings)[0];
      const n = form.teams, total = n * (lineup.length + bench);
      // can the player pool fill it? every one-position slot needs a player per team, and so does every roster spot
      const need = {};
      for (const sl of lineup) { const v = sport.slots[sl]; if (v !== "*" && v.length === 1) need[v[0]] = (need[v[0]] || 0) + n; }
      if (!capOn()) for (const [pos, k] of Object.entries(need)) {
        const haveN = players.filter((p) => S.positions(p).includes(pos)).length;
        if (haveN < k) throw new Error(`There aren't enough ${pos} for this lineup: ${n} teams need ${k}, and the pool has ${haveN}.`);
      }
      if (!capOn() && total > players.length) throw new Error(`${n} teams with ${lineup.length + bench} roster spots need ${total} players, and the pool has ${players.length}.`);
      const bb = bbOn(sport) && form.season !== "guillotine" && !capOn();
      const getW = (f) => fetch(`data/${f}.json`, { cache: "no-cache" }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
      const wk = bb ? (idpOn ? S.addIdpWeeks(await getW(`weeks-${form.sport}`), await getW("weeks-nfl-idp")) : await getW(`weeks-${form.sport}`)) : null;
      V.evaluate(sport, players, { teams: n, lineup, bench, scoring, week: slate ? S.weekFor({ season: { slate } }, sport) : null, oneDay: !!(slate && slate.day), bestBall: bb, weeks: wk && String(wk.season) === String(data.season) ? wk : null, dynasty: form.keepers === -1 && form.season !== "guillotine", dynastyRanks: form.keepers === -1 && form.season !== "guillotine" ? await fetch(`data/dynasty-${form.sport}.json`, { cache: "no-cache" }).then((x) => (x.ok ? x.json() : null)).catch(() => null) : null });
      const auction = form.type === "auction" || form.type === "dutch";
      // the vampire (the commissioner, or a random team) sits out the draft
      const vampire = vampOk() && form.vamp !== "off" ? (form.vamp === "me" ? 0 : Math.floor(Math.random() * n)) : null;
      const copts = { sport, type: draftType(), prospects: proOn ? { rounds: form.proRounds, rule: form.proRule, pool: form.proPool === "devy" && (form.sport === "nba" || form.sport === "nfl") ? "devy" : undefined } : undefined, steals: draftType() === "elephant" ? window.FK.setup.elephantSteals(form, scoringType(sp0) === "points") : undefined, teams: n, sit: vampire != null ? [vampire] : undefined, seed: Math.floor(Math.random() * 2 ** 31), now: Date.now(), lineup, bench, scoring,
        botDelay: 2000, clock: auction ? 0 : form.clock, bidClock: auction ? form.clock : 15, nomClock: 30, dutch: form.type === "dutch" ? (dripOn() ? { pace: "drip", window: ([24, 48, 72].includes(form.dWindow) ? form.dWindow : 48) * 3600 } : { pace: F.DUTCH_PACES[form.dPace] ? form.dPace : "std", size: form.dWave || undefined }) : undefined, budget: aucBudget(), name: form.name.trim(),
        trades: form.trades !== 0 && !noRoom() && !trivia(), curve: form.type === "mystery" ? F.pickCurve(players, total) : null, reveal: form.type === "mystery" ? form.reveal || "start" : undefined };
      if (hcf) {
        const spots = lineup.length + bench, sc = parseFloat(form.hcScale);
        const line = Number.isFinite(sc) && sc > 0 && hcf.cap ? Math.round((hcf.cap * sc) / 5e5) * 5e5 : S.suggestLine(players, n, spots, hcf);
        if (line < spots * hcf.min * 1.5) throw new Error(`A ${S.money(line)} line can't fill ${spots} roster spots. Pick a higher line.`);
        copts.hardCap = { line, min: hcf.min, year: hcf.year, cap: hcf.cap };
      }
      if (conOn()) copts.contracts = { max: form.kConMax || 3 };
      const D = F.create(copts);
      D.teams.forEach((t, i) => (t.color = (i * 5) % 12));
      if (form.type === "pack") F.dealPacks(D, players, sport);
      if (rlOk() && form.rlOn) {
        let pro = [...new Set(players.map((p) => p.t).filter((t) => t && t !== "FA"))].sort();
        // a one-week league that starts now leaves out teams on a bye or already done playing
        if (oneWeek() && form.when !== "next") { const lv = await C.live(form.sport).catch(() => null); const playing = Object.entries((lv && lv.games) || {}).filter(([, gs]) => (gs || []).some((g) => g.state === "pre")).map(([t]) => t); if (playing.length >= 4) pro = pro.filter((t) => playing.includes(t)); }
        D.roulette = { teams: pro, each: form.rlRound ? "round" : "pick", respins: form.respins || 0, spins: {}, used: {} };
      }
      if (D.trading) D.offerHold = form.ohold || "clock";
      if (trivia()) D.trivia = { sec: 15, ok: {}, bumped: {}, used: [], log: [] };
      if (capOn()) {
        D.cap = { budget: form.capBudget || 50000, due: slate.first, bonus: form.capBonus ? 1.25 : null };
        D.cap.prices = F.capPrices(D, players, sport);
      } else if (sealedOn()) {
        const t = form.lkAt || draftTimeDefault();
        if (t < Date.now() + 2 * 6e4) throw new Error("Pick a time for the lists to lock that's still to come.");
        if (slate && t >= slate.first) throw new Error(`The lists have to lock before the first ${startWord()}, ${SL.kick(slate.games[0].at)}.`);
        D.sealed = { due: t };
      } else if (form.dtMode === "at") {
        const t = form.dtAt || draftTimeDefault();
        if (t < Date.now() + 2 * 6e4) throw new Error("Pick a draft time that's still to come.");
        if (slate && t >= slate.first) throw new Error(`The draft has to start before the first ${startWord()}, ${SL.kick(slate.games[0].at)}.`);
        D.startAt = t;
      }        // each team its own color, the same ones the league pages use
      const tn = (form.team || "").trim() || `${form.me.trim().split(" ")[0]}'s team`;
      D.teams[0].name = tn.slice(0, 28);
      D.teams[0].abbr = tn.replace(/[^A-Za-z0-9 ]/g, "").split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 3).toUpperCase() || "YOU";
      const gl = form.season === "guillotine";
      if (spec) D.scoringSpec = spec;
      const fmt = gl ? "guillotine" : form.season === "roto" ? "roto" : form.season === "total" ? "total" : "h2h";
      D.season = { format: fmt, tally: form.season === "h2hcats" ? "cats" : form.season === "allplay" ? "allplay" : "game", weeks: form.weeks,
        faab: form.faab == null ? (gl ? 1000 : 100) : form.faab, ir: form.ir, maxAdds: form.maxAdds || 0, maxAddsSeason: form.maxAddsSeason || 0, minBid: form.minBid || 0, waiverPrice: form.waiverPrice === "second" ? "second" : "first",
        posMax: Object.fromEntries(Object.entries(form.posMax).filter(([, v]) => v)) };
      // a keeper takes a pick next season, so a team keeps fewer players than it drafts
      if (form.keepers > 0 && !conOn() && D.rounds && form.keepers >= D.rounds) throw new Error(`${form.keepers} keepers needs a draft longer than ${D.rounds} rounds. Keep fewer, or add roster spots.`);
      if (conOn()) Object.assign(D.season, { contracts: { max: form.kConMax || 3 }, keeperCost: "price" });
      else if (form.keepers > 0) Object.assign(D.season, { keepers: form.keepers, keeperCost: kc() });
      if (form.keepers > 0 && auction && (form.kRaise || form.kPct || (form.kYears && !conOn()))) D.season.keepAuction = { raise: form.kRaise || 0, pct: form.kPct || 0, years: conOn() ? 0 : form.kYears || 0 };
      if (form.keepers > 0 && !auction && keepRule()) { D.season.keeperRule = keepRule(); D.keeperRule = D.season.keeperRule; D.keepersN = form.keepers; }
      if (form.keepers === -1 && !gl) { D.season.dynasty = { rounds: form.rookie || 3, picks: form.fpicks !== 0 }; if (form.taxi) D.season.taxi = form.taxi; }
      if (sd) Object.assign(D.season, { showdown: { id: sd.id, teams: [sd.away, sd.home], at: sd.at, week: sd.week, label: `${sd.away} @ ${sd.home}` }, ir: 0, when: "now" });
      else if (slate) Object.assign(D.season, { slate: Object.assign({}, slate, slu && slu.mult ? { mult: slu.mult } : {}), ir: 0, when: slate.day || (slWeeks()[0] && slWeeks()[0].week === slate.week) ? "now" : "next" });
      if (bbOn(sport) && !sd && !capOn()) D.season.bestBall = true;
      else if (gl) D.season.bestBall = false;
      if (form.season === "h2h" && form.median && scoringType(sport) === "points") D.season.median = true;
      if (vampire != null) D.season.vampire = { team: vampire, samePos: form.vlike === 1, double: form.vdouble === 1 };
      if (rentOn() && !gl && rentRules()) { D.season.rental = rentRules(); D.season.waivers = "faab"; if (auction) D.season.faab = aucBudget(); delete D.season.bestBall; }
      if (fmt !== "roto" && fmt !== "total" && !gl && form.divs && n >= 2 * form.divs) D.season.divisions = form.divs;
      if (ladOn()) { D.season.ladder = { reach: form.ladReach || 2, seed: ladSeed() }; delete D.season.divisions; delete D.season.median; }
      if (!ladOn() && ["h2h", "h2hcats"].includes(form.season) && !D.season.divisions && form.splitAfter >= 2 && form.splitAfter <= form.weeks - 2) D.season.split = { after: form.splitAfter };
      if (halfOn()) {
        const a = halfAfter(), k = Math.max(0, Math.min(5, form.halfKeep | 0));
        D.season.halves = { half: 1, weeks: [a, form.weeks - a], keepers: k };
        D.season.weeks = a; delete D.season.split;
        if (k > 0) Object.assign(D.season, { keepers: k, keeperCost: kc() });
      }
      // Deal or No Deal: any points season (guillotine too), not categories or roto
      if (form.dealOn && !oneWeek() && !RL.blockedWhy(form, "dealOn")) D.season.deal = { max: form.dealMax };
      if (twistOk()) {
        if (form.pyoOn && n % 2 === 0) { D.season.pyo = true; delete D.season.divisions; }
        if (form.robinOn) D.season.robin = { protect: form.robinP };
        if (form.conqOn) D.season.conquest = { protect: form.conqP, like: !!form.conqLike };
        if (form.crownOn && form.waivers === "faab") D.season.crown = { start: form.crownStep, step: form.crownStep, keep: form.crownKeep };
        if (form.hangOn) D.season.hangover = true;
      }
      if (gl && form.tbOn) D.season.topBonus = form.tbAmt;
      if (form.sport === "nfl" && form.confOn) D.season.confMax = 2;
      if (!oneWeek() && poolHalves(S[form.sport]).includes(form.poolOnly)) D.season.poolOnly = form.poolOnly;
      if (confTeams()) Object.assign(D.season, { pool: confTeams(), confs: confsOn() });
      if ((form.plMode === "only" || form.plMode === "out") && form.plIds.length) D.season.players = { mode: form.plMode, ids: form.plIds.slice(), label: String(form.plLabel || "").trim().slice(0, 60), names: form.plIds.length <= 80 ? (form.plFound || []).map((f) => f.n) : [], at: Date.now() };
      if (form.sport === "cbb" && !oneWeek()) D.season.collegeEnd = form.cbbEnd;
      if (form.sport === "cfb" && !oneWeek()) D.season.collegeEnd = form.cfbEnd;
      if (extraPros) D.extraPlayers = extraPros;
      if (S.PROJ_SPORTS.has(form.sport) && form.proj && form.proj !== "auto" && S.projOptions(projFs[form.sport]).some((x) => x[0] === form.proj)) D.season.proj = form.proj;
      if (form.sport === "nhl") Object.assign(D.season, { daily: !bbOn(sport) && (form.nhlDaily == null || !!form.nhlDaily), minGoalieGames: scoringType(sport) === "cats" && fmt !== "roto" ? (form.minGoalieGames == null ? 3 : form.minGoalieGames) : 0 });
      if (heist()) Object.assign(D.season, { heist: { shields: form.hzShields, steals: form.hzSteals, jinxes: form.hzJinxes, clock: form.hzClock }, ir: 0 });
      if (oneWeek()) Object.assign(D.season, { weeks: 1, when: D.season.when || (form.when === "next" || form.sport === "mlb" || form.sport === "nhl" ? "next" : "now"), oneWeek: true });
      if (!gl) Object.assign(D.season, { waivers: form.waivers, deadline: oneWeek() ? 0 : form.deadline == null ? Math.max(1, form.weeks - 3) : form.deadline, review: n <= 2 && form.review === "vote" ? "none" : form.review, waiverDays: form.waiverDays, gameLock: form.gameLock || (form.sport === "nfl" ? "week" : "off"), reviewHours: form.reviewHours, vetoShare: form.vetoShare, waiverOrder: form.waiverOrder,
        playoffTeams: fmt === "roto" || fmt === "total" || oneWeek() ? 0 : Math.min(form.playoffs, n), playoffLegs: form.legs,
        consolation: form.cons === "third" && (Math.min(form.playoffs, n) < 3 || chaseOn()) ? "none" : form.cons === "bracket" && n - Math.min(form.playoffs, n) < 2 ? "none" : form.cons,
        ...(chaseOn() ? { playoffFinal: "chase", chaseWeeks: form.chaseWeeks || 2 } : {}), ...(reseedOk() && form.reseed ? { reseed: true } : {}) });
      if (dry) return { name: form.name, sport: form.sport, me: form.me, draft: D };
      if (rematch) {
        D.teams.forEach((t, i) => { const o = rematch.teams[i]; if (o) Object.assign(t, o); });
        const r = await C.rpc("fk_rematch", { p_id: rematch.id, p_draft: D, p_name: form.name }).catch((e) => ({ error: e.message }));
        if (!r || r.error) throw new Error((r && r.error) || "Couldn't run it back.");
        if (!r.existed) C.rpc("fk_post", { p_id: rematch.id, p_body: `Running it back: next week's draft room is open. ${location.origin}/fantasy/league/?id=${r.id}` }).catch(() => null);
        location.href = `/fantasy/league/?id=${encodeURIComponent(r.id)}`;
        return;
      }
      if (pyrOn()) {
        const n2 = form.pyrTeams, mode = form.pyrMode === "playoff" ? "playoff" : "swap", k = pyrK();
        if (P.maxK(n, n2, mode) < 1) throw new Error(`The tiers are too small for anyone to move. Give each at least ${mode === "playoff" ? 4 : 2} teams.`);
        const names = [(form.pyrTop || "").trim() || "Premier", (form.pyrBot || "").trim() || "Championship"];
        const nm = (t) => `${form.name.trim()} ${t}`.slice(0, 40);
        // the lower tier: the same draft and rules with its own team count, and no commissioner's team
        const D2 = F.create(Object.assign({}, copts, { teams: n2, sit: undefined, seed: Math.floor(Math.random() * 2 ** 31), name: nm(names[1]), curve: form.type === "mystery" ? F.pickCurve(players, n2 * (lineup.length + bench)) : null }));
        // its own default names, picking up where the top tier's left off, so no name is in both tiers
        D2.teams.forEach((t, i) => { const k = n + i, [nm, ab] = F.NAMES[k % F.NAMES.length]; t.name = k >= F.NAMES.length ? `${nm} II` : nm; t.abbr = ab; t.color = (i * 5 + 2) % 12; });
        if (form.type === "pack") F.dealPacks(D2, players, sport);
        if (D.roulette) D2.roulette = Object.assign({}, D.roulette, { spins: {}, used: {} });
        if (D.offerHold) D2.offerHold = D.offerHold;
        if (D.trivia) D2.trivia = { sec: 15, ok: {}, bumped: {}, used: [], log: [] };
        if (D.sealed) D2.sealed = Object.assign({}, D.sealed);
        if (D.startAt) D2.startAt = D.startAt;
        if (spec) D2.scoringSpec = spec;
        if (extraPros) D2.extraPlayers = extraPros;
        D2.season = JSON.parse(JSON.stringify(D.season));
        const s2 = D2.season;
        if (s2.playoffTeams) s2.playoffTeams = Math.min(s2.playoffTeams, n2);
        if (s2.divisions && n2 < 2 * s2.divisions) delete s2.divisions;
        if (s2.pyo && n2 % 2) delete s2.pyo;
        if (n2 <= 2 && s2.review === "vote") s2.review = "none";
        if (s2.consolation === "third" && (s2.playoffTeams || 0) < 3) s2.consolation = "none";
        if (s2.consolation === "bracket" && n2 - (s2.playoffTeams || 0) < 2) s2.consolation = "none";
        const pyr = { mode, k, names };
        D.season.pyramid = Object.assign({ tier: 1 }, pyr); s2.pyramid = Object.assign({ tier: 2 }, pyr);
        D.name = nm(names[0]);
        const r = await C.rpc("fk_pyramid_create", { p_top_name: nm(names[0]), p_bot_name: nm(names[1]), p_sport: form.sport, p_manager: form.me, p_top: D, p_bot: D2 });
        if (r.error) throw new Error(r.error);
        location.href = `/fantasy/league/?id=${encodeURIComponent(r.top)}#invite`;
        return;
      }
      const r = await C.rpc("fk_create", { p_name: form.name, p_sport: form.sport, p_manager: form.me, p_draft: D });
      if (r.error) throw new Error(r.error);
      // commissioner only: give up the first team right away, so every team is open for the invite link
      if (form.cOnly && !rematch) { const g = await C.rpc("fk_leave", { p_id: r.id, p_team: 0 }).catch((err) => ({ error: err.message })); if (g && g.error) U.toast(`The league is made, but you still have a team: ${g.error}`, true); }
      location.href = `/fantasy/league/?id=${encodeURIComponent(r.id)}#invite`;
    } catch (e) { if (dry) throw e; busy = false; await render(); why(e.message); }
  }

  /* ---------- All-sport league ----------
     One group of managers, a league in each sport the commissioner picks, and one overall table. Each sport is an
     ordinary Draft Lab league (its own draft, settings and season); a "club" links them (tools/fantasykit_clubs.sql:
     fk_club_make, fk_club, fk_club_join). The overall table is finish points, weighted toward titles the way Formula 1
     scores a race: 25, 18, 15, 12, 10, 8, 6, 4, 2, 1 for first through tenth, nothing after that. Three thirds (45)
     trail two titles and a sixth (58). A sport's finish is its playoff placement once decided, its standing until then. */
  const CLUB_PTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
  const clubPts = (place) => (place >= 1 ? CLUB_PTS[place - 1] || 0 : 0);
  const clubPtsLine = (n) => `${CLUB_PTS.slice(0, Math.min(n, 10)).join(", ")}${n > 10 ? `, then nothing for 11th to ${U.ord(n)}` : ""}`;
  const clubForm = { name: "", me: "", teams: 10, sports: null, draft: "each", kind: "redraft", why: "" };
  // what carries over from one year to the next, in every sport at once
  const CLUB_KINDS = [["redraft", "Redraft", "A fresh draft in every sport, every season."], ["keeper", "Keeper", "Keep 3 players a sport each year, at the round you took them."], ["dynasty", "Dynasty", "Keep every roster for good. A 3-round rookie draft each year, future picks you can trade across sports, and a 2-man taxi squad."]];
  const kindName = (k) => (CLUB_KINDS.find((x) => x[0] === k) || CLUB_KINDS[0])[1];
  const clubKind = (v) => (v && v.settings && v.settings.kind) || "redraft";
  // one sport's league switched to a club-wide type: its draft's season rules and, once it has a season, the league's own
  function kindPatch(D, L, kind) {
    const set = (x, auction) => {
      if (!x) return;
      delete x.dynasty; delete x.taxi; delete x.keepers; delete x.keeperCost;
      if (kind === "dynasty") Object.assign(x, { dynasty: { rounds: 3, picks: true }, taxi: 2 });
      if (kind === "keeper") Object.assign(x, { keepers: 3, keeperCost: auction ? "price" : "round" });
    };
    const auc = D && D.type === "auction";
    if (D) set(D.season = D.season || {}, auc);
    if (L) set(L.settings, auc);
  }
  const CLUB_TEAMS = [4, 6, 8, 10, 12, 14, 16];
  // bot teams in an all-sport league carry one name in every sport, so these fit any of them (initials all differ)
  const CLUB_NAMES = ["Overtime", "Comeback Kids", "Home Field", "Sudden Death", "Clutch Gene", "Box Seats", "Bench Mob", "Hot Streak", "Photo Finish", "Front Office", "Big Board", "Draft Day", "Season Ticket", "Upset Special", "Road Trip"];
  const clubAbbr = (name) => name.split(/\s+/).map((w) => w[0]).join("").toUpperCase().slice(0, 3);
  const sportShort = (k) => S.ALL[k].short || S.ALL[k].name;
  const clubSports = () => clubForm.sports || (clubForm.sports = Object.keys(S.ALL).filter((k) => !S.ALL[k].dailyOnly && k === S.inSeason()));
  function clubNewForm() {
    const on = clubSports(), keys = Object.keys(S.ALL).filter((k) => !S.ALL[k].dailyOnly);
    const guess = clubForm.me || (prof && prof.name) || "";
    return `<div class="su"><form id="club-new"><div class="nl-band dl-band cl-band"><div class="nl-bi">${sportRow("all")}<h1 class="disp">Start an all-sport league</h1>
        <p class="dl-lede">One group of managers, a league in each sport you pick, and one overall table.</p></div></div>
      <div class="nl-ess cl-new">
        <div class="fl"><div class="fl-l">Sports <small>pick two or more</small></div><fieldset class="cl-sports"><legend class="sr">Sports</legend>${keys.map((k) => `<label class="sp-${k}"><input type="checkbox" name="cs" value="${k}"${on.includes(k) ? " checked" : ""}>${icon(k, "sp-ic")}<span>${esc(sportShort(k))}</span></label>`).join("")}</fieldset></div>
        <div class="g2"><div class="fl"><div class="fl-l"><label for="c-name">League name</label></div><input id="c-name" type="text" maxlength="34" required value="${esc(clubForm.name)}" placeholder="The Decathlon"></div>
          <div class="fl"><div class="fl-l"><label for="c-me">Your name</label></div><input id="c-me" type="text" maxlength="24" required value="${esc(guess)}" autocomplete="name"></div></div>
        <div class="fl"><div class="fl-l"><label for="c-teams">Managers</label></div><select id="c-teams">${CLUB_TEAMS.map((n) => `<option value="${n}"${n === clubForm.teams ? " selected" : ""}>${n}</option>`).join("")}</select>
          <p class="ps">Everyone gets a team in every sport.</p></div>
        <div class="fl"><div class="fl-l">Draft</div><div class="cl-dr" role="radiogroup" aria-label="Draft">${[["each", "Each sport on its own", "Every sport has its own draft room, held when that sport is ready."], ["one", "One combined draft", "Every sport's players in one draft room. Each team fills every sport's roster, in one snake order."]].map(([k, t, d]) => `<label class="cl-drc${clubForm.draft === k ? " on" : ""}"><input type="radio" name="cdraft" value="${k}"${clubForm.draft === k ? " checked" : ""}><b>${t}</b><small>${d}</small></label>`).join("")}</div></div>
        <div class="fl"><div class="fl-l">League type</div><div class="cl-dr cl-kd" role="radiogroup" aria-label="League type">${CLUB_KINDS.map(([k, t, d]) => `<label class="cl-drc${clubForm.kind === k ? " on" : ""}"><input type="radio" name="ckind" value="${k}"${clubForm.kind === k ? " checked" : ""}><b>${t}</b><small>${d}</small></label>`).join("")}</div>
          <p class="ps">College sports stay redraft: their players leave every year.</p></div>
        <ul class="cl-how ps"><li><b>Each sport is its own league.</b> It starts as head to head with a snake draft, and drafts when you open its draft room. For a different format in one sport, make that league on its own and add it from the all-sport league's page.</li>
          <li><b>Real seasons only.</b> A sport that's out of season, or nearly done, waits for its next season: its draft is set for the evening before it starts. You can change that on the Schedule tab.</li>
          <li><b>One overall table, titles first.</b> Each sport scores like a Formula 1 race: 25 points for first, 18 for second, then 15, 12, 10, 8, 6, 4, 2 and 1. Two titles and a sixth (58) beat three thirds (45). Most points across the sports wins.</li>
          <li><b>One invite.</b> A friend who opens it gets a team in every sport.</li>
          <li><b>Trades across sports.</b> Each sport trades on its own, and two managers can also swap players in different sports as one deal.</li></ul>
        <p id="c-why" class="cl-why" role="alert">${esc(clubForm.why)}</p>
        <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn go" type="submit"${busy ? " disabled" : ""}>${busy ? "Making the leagues…" : "Make the leagues"}</button><button type="button" class="btn" data-a="list">Cancel</button></div>
      </div></form></div>`;
  }
  function clubGrab() {
    const v = (q) => { const el = $(q); return el ? el.value : null; };
    if (v("#c-name") != null) clubForm.name = v("#c-name"); if (v("#c-me") != null) clubForm.me = v("#c-me");
    if (v("#c-teams") != null) clubForm.teams = Number(v("#c-teams")) || 10;
    const boxes = [...document.querySelectorAll("#club-new input[name=cs]")];
    if (boxes.length) clubForm.sports = boxes.filter((b) => b.checked).map((b) => b.value);
    const dr = document.querySelector("#club-new input[name=cdraft]:checked"); if (dr) clubForm.draft = dr.value;
    const kd = document.querySelector("#club-new input[name=ckind]:checked"); if (kd) clubForm.kind = kd.value;
  }
  /* When each sport plays. A sport whose real season is on, with enough of it left, drafts whenever the room is ready
     and plays now. One that's out of season, or with only a few weeks left (football in December), waits: its draft is
     set for the evening before the next season starts (fantasy-kit/season.js driveDraft starts it then), and its weeks
     are sized to that whole season, so it plays real games instead of simulated ones. */
  const DAY_MS = 864e5, WEEK_MS = 6048e5;
  const weekAfter = (t, key) => window.FK.multi.weekAfter(t, key), poWeeks = (s) => window.FK.multi.poWeeks(s);
  const clubPlan = (key, season, now) => window.FK.multi.plan(key, season, now);
  // set a draft to wait for next season, or take it back to drafting now
  function clubWait(D, key, on, now) {
    const s = D.season = D.season || {};
    if (on) {
      const p = clubPlan(key, s, now);
      Object.assign(s, { weeks: p.weeks, deadline: p.deadline, waitFor: p.label });
      D.startAt = p.draftAt; delete D.reminded;
      return p;
    }
    const p = clubPlan(key, s, now);
    delete s.waitFor; delete D.startAt; delete D.reminded;
    if (p.leftNow != null) { s.weeks = Math.max(1, Math.min(14, p.leftNow)); s.deadline = Math.max(1, s.weeks - 3); }
    return p;
  }
  // the combined draft for leagues just built: every sport's lineup and bench, the teams as the leagues have them
  function combinedDraft(built, ids) {
    const M = window.FK.multi, parts = built.map((b, i) => ({ key: b.sport, sport: S[b.sport], lineup: b.draft.lineup, bench: b.draft.bench, scoring: b.draft.scoring, league: ids[i] }));
    const Dm = M.create(parts, { teams: built[0].draft.teams.length, now: Date.now() });
    Dm.teams.forEach((t, i) => { const src = built[0].draft.teams[i]; if (src) Object.assign(t, { name: src.name, abbr: src.abbr, color: src.color, owner: src.owner || null }); });
    Dm.name = (clubForm.name || "").trim() + " draft";
    return Dm;
  }
  async function makeClub() {
    clubGrab();
    const stop = async (m) => { busy = false; clubForm.why = m; await render(); const el = $("#c-why"); if (el) el.scrollIntoView({ block: "center" }); };
    const name = (clubForm.name || "").trim(), me = (clubForm.me || "").trim(), sports = clubSports().filter((k) => S.ALL[k]);
    if (!name) return stop("Give the league a name.");
    if (!me) return stop("Add your name.");
    if (sports.length < 2) return stop("Pick at least two sports.");
    busy = true; clubForm.why = ""; await render();
    const keep = JSON.stringify(form), built = [], made = [];
    try {
      // build every sport's league first, so a sport that can't be built stops it before anything is saved
      for (const k of sports) {
        for (const key of Object.keys(form)) delete form[key];
        const kind = S.ALL[k].college ? "redraft" : clubForm.kind || "redraft";
        Object.assign(form, JSON.parse(JSON.stringify(FORM_DEFAULTS)), { sport: k, name: `${name} ${sportShort(k)}`.slice(0, 40), me, teams: clubForm.teams, kind, keepN: 3 });
        derive();
        if (form.teams !== clubForm.teams) throw new Error(`${sportShort(k)} can't be a ${clubForm.teams}-team league right now. Pick another number of managers.`);
        try { built.push(await makeLeague({ dry: true })); } catch (e) { throw new Error(`${sportShort(k)}: ${e.message}`); }
      }
      // a sport out of season (or nearly done) waits for its next real season instead of playing simulated games
      // (with one combined draft, each sport's league waits for that draft instead: multi.js handOff holds an
      // out-of-season sport's rosters until its season)
      const one = clubForm.draft === "one";
      for (const b of built) { if (one) b.draft.viaClub = true; else if (clubPlan(b.sport, b.draft.season).wait) clubWait(b.draft, b.sport, true); }
      // one team, one look in every sport: yours as you named it, every bot team one name that fits any sport
      const base = built[0].draft.teams;
      for (const b of built) b.draft.teams.forEach((t, i) => {
        const src = base[i] || t, name = i === 0 ? src.name : CLUB_NAMES[(i - 1) % CLUB_NAMES.length];
        Object.assign(t, { name, abbr: i === 0 ? src.abbr : clubAbbr(name), color: src.color != null ? src.color : t.color });
      });
      for (const b of built) {
        const r = await C.rpc("fk_create", { p_name: b.name, p_sport: b.sport, p_manager: b.me, p_draft: b.draft });
        if (!r || r.error) throw new Error(`${sportShort(b.sport)}: ${(r && r.error) || "couldn't be saved."}`);
        made.push(r.id);
      }
      const c = await C.rpc("fk_club_make", { p_name: name, p_leagues: made });
      if (!c || c.error) throw new Error((c && c.error) || "Couldn't link the leagues.");
      if (clubForm.kind && clubForm.kind !== "redraft") await C.rpc("fk_club_settings", { p_id: c.id, p_settings: { kind: clubForm.kind } }).catch(() => null);
      if (one) {
        const r = await C.rpc("fk_club_draft_save", { p_id: c.id, p_version: 0, p_draft: combinedDraft(built, made) });
        if (!r || r.error) throw new Error(`The leagues are made, but the combined draft couldn't be set up: ${(r && r.error) || "try again"}.`);
      }
      location.href = `/fantasy/leagues/?club=${encodeURIComponent(c.id)}`;
    } catch (e) {
      for (const key of Object.keys(form)) delete form[key];
      Object.assign(form, JSON.parse(keep));
      // take back the leagues already saved, so a second try starts clean. Any that couldn't be taken back stay
      // yours as ordinary leagues: say so, so they don't surprise anyone
      let left = made.length;
      if (left) { const u = await C.rpc("fk_club_undo", { p_leagues: made }).catch(() => null); if (u && u.ok) left -= u.removed || 0; }
      await stop(e.message + (left > 0 ? ` ${left === 1 ? "One league was" : left + " leagues were"} already made and ${left === 1 ? "is" : "are"} in My leagues on ${left === 1 ? "its" : "their"} own.` : made.length ? " Nothing was made." : ""));
    }
  }
  // a seat's finish in one sport, and what it's worth: {place, final, pts}
  function clubFinish(lg, seat) {
    const c = (seat && seat.card) || {}, n = (lg.card && lg.card.teams) || 0, k = lg.card || {};
    const over = lg.phase === "season" && k.weeks != null && k.week > k.weeks + (k.playoffWeeks || 0);
    const own = seat && clubPlaces[lg.id] && clubPlaces[lg.id][seat.team];
    const place = c.place || (own && own.place) || (lg.phase === "season" && (c.w || c.l || c.t || c.cw || c.cl || c.ct) ? c.rank : null) || null;
    return { place, final: !!(place && (c.place || over || (own && own.final))), pts: place && n ? clubPts(place) : 0 };
  }
  // Rotisserie, total points and guillotine leagues play no games, so the database's standings card has no rank for
  // them: their order comes from the league's own standings (fantasy-kit/league.js). {team: {place, final}}; teams
  // level on points share the better place, as they do in a head-to-head sport.
  const CLUB_FLAT = ["roto", "total", "guillotine"];
  const clubPlaces = {};
  function flatPlaces(G, L) {
    const out = {};
    if (!L || !L.settings || !CLUB_FLAT.includes(L.settings.format) || !Object.keys(L.results || {}).length) return out;
    const rows = G.standings(L), gl = L.settings.format === "guillotine";
    for (const r of rows) {
      if (gl && !r.alive) out[r.team] = { place: r.place || r.rank, final: true };
      else { const pool = gl ? rows.filter((x) => x.alive) : rows, v = (x) => (gl ? x.pf : x.pts) || 0; out[r.team] = { place: 1 + pool.filter((x) => v(x) > v(r)).length, final: false }; }
    }
    return out;
  }
  function clubStatus(lg) {
    const c = lg.card || {};
    if (lg.phase === "season") {
      const total = c.weeks != null ? c.weeks + (c.playoffWeeks || 0) : null;
      if (c.start && Date.now() < c.start) return `Drafted, starts ${new Date(c.start).toLocaleDateString("en-US", { month: "short", day: "numeric", year: new Date(c.start).getFullYear() !== new Date().getFullYear() ? "numeric" : undefined })}`;
      if (total != null && c.week > total) return "Season over";
      return c.weeks != null && c.week > c.weeks ? `Playoffs, week ${c.week}` : `Week ${c.week || 1}${c.weeks ? ` of ${c.weeks}` : ""}`;
    }
    if (lg.phase === "live") return "Drafting now";
    if (lg.phase === "done") return "Draft done";
    return `Draft room open, ${c.claimed || 0} of ${c.teams || 0} teams claimed`;
  }
  /* ---------- The all-sport hub: one home for the group ----------
     Tabs on one page (#home, #table, #teams, #trades, #dates, #commish): this week in every sport, the overall table
     with every team in it (bots too), your rosters side by side, cross-sport trades, and when each sport drafts and
     plays. fk_club gives the frame and the joined managers' cards; then each sport's league is opened the way its own
     page opens it (fantasy-kit/xtrade.js open), so the table, matchups and rosters come from the leagues themselves.
     A team is the same team number in every sport (fk_club_join keeps it), and with fk_club_team its look too. */
  let clubV = null;
  const CLUB_TABS = [["home", "Overview"], ["table", "Standings"], ["teams", "My teams"], ["trades", "Trades"], ["dates", "Schedule"]];
  const hub = { id: null, lgs: {}, loading: false, done: false };
  const clubTabNow = (v) => {
    const h = location.hash.slice(1) || (v && v.slug && location.pathname.startsWith(`/fantasy/${v.slug}/`) ? location.pathname.slice(`/fantasy/${v.slug}/`.length).replace(/\/$/, "") : "");
    return CLUB_TABS.some((t) => t[0] === h) || (h === "commish" && v && v.commish) ? h : "home";
  };
  const clubLgs = (v) => (v.leagues || []).slice().sort((a, b) => Object.keys(S.ALL).indexOf(a.sport) - Object.keys(S.ALL).indexOf(b.sport));
  const myTeam = (v, m) => { const st = (m.seats || []).find((x) => x.key === v.me); return st ? st.team : null; };
  const lgOf = (m) => hub.lgs[m.id] || null;
  // a league's own address: davidsolar.dev/fantasy/decathlon-nba, or the long one before it has a short one
  const lgUrl = (m, hash) => (m.slug ? `/fantasy/${encodeURIComponent(m.slug)}` : `/fantasy/league/?id=${encodeURIComponent(m.id)}`) + (hash || "");
  const G0 = () => window.FK.league;
  const dayFmt = (t, o) => new Date(t).toLocaleDateString("en-US", Object.assign({ month: "short", day: "numeric" }, o || {}));
  // open every sport's league: in season with its players and box scores (xtrade.js open), before that its draft
  async function hubLoad(v) {
    if (hub.id === v.id && (hub.loading || hub.done)) return;
    Object.assign(hub, { id: v.id, lgs: {}, loading: true, done: false, slow: false });
    // a slow load shows the table from each seat's own finish rather than "Loading" for long
    setTimeout(() => { if (hub.id === v.id && hub.loading) { hub.slow = true; if (clubV && clubV.id === v.id) hubDraw(); } }, 2500);
    try { await X().ready(); } catch (e) { hub.loading = false; if (clubV && clubV.id === v.id) hubDraw(); return; }
    await Promise.all(clubLgs(v).map(async (m) => {
      const r = await C.rpc("fk_view", { p_id: m.id, p_since: null }).catch(() => null);
      if (!r || r.error) return;
      // in season: players valued and box scores in, as the league's own page has them (no second read of the league)
      const o = r.league ? await X().open(m.id, r).catch(() => null) : null;
      hub.lgs[m.id] = Object.assign(o || { id: m.id, name: r.name, sport: r.sport, L: r.league || null, ctx: null }, { D: r.draft || null, version: r.version });
      // past seasons (a dynasty or keeper club in its second year and on): each one's finishes, for earlier years' tables
      if (lgYear(hub.lgs[m.id]) > 1) hub.lgs[m.id].hist = await C.rpc("fk_history", { p_id: m.id }).then((h) => (Array.isArray(h) ? h : [])).catch(() => []);
    }));
    hub.loading = false; hub.done = true;
    if (clubV && clubV.id === v.id) hubDraw();
  }
  // which season of the club a sport's league is in: 1 for its first, 2 once it starts a second, and so on
  const lgYear = (o) => (o && ((o.L && o.L.draft && o.L.draft.year) || (o.D && o.D.year))) || 1;
  // the club's years: a year is every sport's Nth season. The year on show is the earliest still being played.
  function clubYears(v) {
    const ys = clubLgs(v).map((m) => lgYear(lgOf(m)));
    const hi = Math.max(1, ...ys), lo = Math.min(hi, ...ys);
    return { lo, hi, all: Array.from({ length: hi }, (_, i) => i + 1) };
  }
  const hubReset = () => Object.assign(hub, { id: null, lgs: {}, loading: false, done: false });
  function hubDraw() { const el = $("#cl-body"); if (el && clubV) { el.innerHTML = clubBody(clubV); markTabs(clubV); } }
  function markTabs(v) { const on = clubTabNow(v); document.querySelectorAll("[data-ct]").forEach((b) => { const sel = b.dataset.ct === on; b.classList.toggle("on", sel); b.setAttribute("aria-current", sel ? "page" : "false"); }); tabEdges(true); }
  // a phone's tab row scrolls: fade the side with more tabs past it, and keep the current tab in view
  function tabEdges(center) {
    const row = $(".cl-tabs"); if (!row) return;
    const cur = row.querySelector("a.on");
    if (center && cur && (cur.offsetLeft < row.scrollLeft || cur.offsetLeft + cur.offsetWidth > row.scrollLeft + row.clientWidth)) row.scrollLeft = cur.offsetLeft - (row.clientWidth - cur.offsetWidth) / 2;
    row.classList.toggle("more-r", row.scrollLeft + row.clientWidth < row.scrollWidth - 4);
    row.classList.toggle("more-l", row.scrollLeft > 4);
    if (!row.dataset.edges) { row.dataset.edges = "1"; row.addEventListener("scroll", () => tabEdges(false), { passive: true }); }
  }

  // every team's place in one sport, from the league itself: {team: {place, final, rec}}, or null when it isn't loaded.
  // Head to head: the playoff finish once the season is over (champion, runner-up, third, then the standings), the
  // standings until then. Rotisserie, total points and guillotine: flatPlaces.
  function hubPlaces(o) {
    const G = G0(), L = o && o.L;
    if (!G || !L || !L.settings) return null;
    if (CLUB_FLAT.includes(L.settings.format)) return flatPlaces(G, L);
    const rows = G.standings(L), out = {};
    if (!rows.some((r) => (r.w || 0) + (r.l || 0) + (r.t || 0) > 0)) return out;
    const over = L.week > G.totalWeeks(L);
    let order = rows.map((r) => r.team);
    if (over) {
      const f = G.finish(L) || {};
      const top = f.places ? Object.entries(f.places).sort((a, b) => a[1] - b[1]).map((e) => +e[0]) : [f.champion, f.runnerUp, f.third].filter((x) => x != null);
      order = top.concat(order.filter((t) => !top.includes(t)));
    }
    order.forEach((t, i) => { const r = rows.find((x) => x.team === t) || {}; out[t] = { place: i + 1, final: over, rec: r.w != null ? `${r.w}-${r.l}${r.t ? "-" + r.t : ""}` : "" }; });
    return out;
  }
  // the overall table: one row per team number, managed or not
  function hubRows(v, year) {
    const lgs = clubLgs(v), n = v.teams || 0, Y = year || clubYears(v).lo;
    const rows = Array.from({ length: n }, (_, t) => ({ t, pts: 0, firsts: 0, cells: {}, manager: "", key: null, look: null, names: [] }));
    for (const m of lgs) {
      const o = lgOf(m), pl = hubPlaces(o), teams = ((o && (o.L || o.D)) || {}).teams || [];
      for (const r of rows) {
        const seat = (m.seats || []).find((st) => st.team === r.t);
        if (seat && !r.manager) { r.manager = seat.manager; r.key = seat.key; }
        const tm = teams[r.t];
        if (tm) { if (!r.look) r.look = tm; if (!r.names.includes(tm.name)) r.names.push(tm.name); }
        // a sport past this year: its finish from the league's history
        const cur = lgYear(o), past = cur > Y ? ((o && o.hist) || []).find((h) => (h.year || 1) === Y && !h.half) : null, ps = past && (past.standings || []).find((x) => x.team === r.t);
        const f = cur > Y ? (ps ? { place: ps.place, final: true, rec: ps.w != null ? `${ps.w}-${ps.l}${ps.t ? "-" + ps.t : ""}` : "" } : { place: null, final: true, rec: "" })
          : cur < Y ? { place: null, final: false, rec: "" } : pl ? Object.assign({ place: null, final: false, rec: "" }, pl[r.t] || {}) : clubFinish(m, seat);
        f.pts = f.place && n ? clubPts(f.place) : 0;
        f.team = tm ? tm.name : (seat && seat.card && seat.card.teamName) || "";
        r.cells[m.id] = f; r.pts += f.pts; if (f.place === 1) r.firsts++;
      }
    }
    // the most still to win: points banked in finished sports, plus first place in every sport still going
    for (const r of rows) r.max = lgs.reduce((s, m) => { const c = r.cells[m.id]; return s + (c && c.final ? c.pts : clubPts(1)); }, 0);
    rows.sort((a, b) => b.pts - a.pts || b.firsts - a.firsts || a.t - b.t);
    rows.forEach((r, i) => { r.rank = i && rows[i - 1].pts === r.pts && rows[i - 1].firsts === r.firsts ? rows[i - 1].rank : i + 1; });
    return { lgs, rows };
  }
  const crest = (look, size) => (look && U.teamAv ? U.teamAv(look, size || "sm") : "");
  function clubTable(v, full) {
    // until every sport's league is in, the rows would be placeholders ("Team 3", "Bot") and part-filled points
    // (if the leagues can't be read, the table falls back on each seat's own finish, as before)
    if ((hub.id !== v.id || hub.loading) && !hub.slow) return `<div class="card cl-tbl" id="cl-table"><div class="hd"><h2>Overall table</h2><span class="ps">Points by finish in each sport: ${clubPtsLine(v.teams || 0)}.</span></div><p class="ps cl-note">Loading the table…</p></div>`;
    const yrs = clubYears(v), Y = full && hub.year && hub.year <= yrs.hi ? hub.year : yrs.lo;
    const { lgs, rows } = hubRows(v, Y), n = v.teams || 0, any = rows.some((r) => r.pts > 0), going = lgs.some((m) => rows.some((r) => r.cells[m.id] && r.cells[m.id].place && !r.cells[m.id].final));
    const cell = (r, lg) => { const c = r.cells[lg.id]; return !c ? `<td class="cl-c none">not in</td>` : !c.place ? `<td class="cl-c none">–</td>` : `<td class="cl-c${c.place === 1 ? " first" : ""}"><b>${U.ord(c.place)}</b><small>${c.rec ? esc(c.rec) + " · " : ""}${c.pts} pt${c.pts === 1 ? "" : "s"}${c.final ? "" : " so far"}</small></td>`; };
    const who = (r) => `<span class="cl-fr">${crest(r.look)}<span class="cl-frn"><b>${esc(r.look ? r.look.name : "Team " + (r.t + 1))}${r.key === v.me ? ` <span class="cl-you">You</span>` : ""}</b><small>${r.manager ? esc(r.manager) : "Bot"}${r.names.length > 1 ? ` · also ${esc(r.names.slice(1).join(", "))}` : ""}</small></span></span>`;
    // the total sits right after the name, so it stays on screen when the sports scroll sideways on a phone
    // a club past its first year: a tab per year, and each finished year's champion
    const champs = yrs.all.filter((y) => y < yrs.lo).map((y) => { const top = hubRows(v, y).rows[0]; return top ? `<li><b>Year ${y}</b>${crest(top.look)}<span>${esc(top.look ? top.look.name : "Team " + (top.t + 1))}</span><small>${top.pts} pts</small></li>` : ""; }).join("");
    const ytabs = full && yrs.hi > 1 ? `<div class="cl-yrs" role="tablist" aria-label="Year">${yrs.all.map((y) => `<button type="button" role="tab" data-ca="year" data-y="${y}" aria-selected="${y === Y}" class="${y === Y ? "on" : ""}">Year ${y}${y < yrs.lo ? "" : " · now"}</button>`).join("")}</div>` : "";
    return `<div class="card cl-tbl" id="cl-table"><div class="hd"><h2>${yrs.hi > 1 ? `Year ${Y} table` : "Overall table"}</h2><span class="ps">Points by finish in each sport: ${clubPtsLine(n)}.${full ? " Max is the most a team can still finish with." : ""}</span></div>${ytabs}${champs && full ? `<ul class="cl-champs">${champs}</ul>` : ""}
      <div class="cl-scroll"><table class="cl-t"><thead><tr><th class="cl-r">#</th><th>Team</th><th class="cl-p">Points</th>${full ? `<th class="cl-p">Max</th>` : ""}${lgs.map((lg) => `<th class="cl-c"><a href="${esc(lgUrl(lg))}">${icon(lg.sport, "sp-ic")}<span>${esc(sportShort(lg.sport))}</span></a></th>`).join("")}</tr></thead>
      <tbody>${rows.map((r) => `<tr class="${r.key === v.me ? "me" : ""}"><td class="cl-r">${any ? r.rank : "–"}</td><td class="cl-m">${who(r)}</td><td class="cl-p"><b>${r.pts}</b></td>${full ? `<td class="cl-p cl-max">${r.max}</td>` : ""}${lgs.map((lg) => cell(r, lg)).join("")}</tr>`).join("")}</tbody></table></div>
      ${any ? going && full ? `<p class="ps cl-note">"So far" places count as they stand today and move until that sport's season is over.</p>` : "" : `<p class="ps cl-note">Nobody has points yet. A sport starts counting once its season has a result.${hub.loading ? " Loading the leagues…" : ""}</p>`}</div>`;
  }
  // a sport added after you joined: one tap gets you a team there (no invite code needed once you're in a sport)
  function clubMissing(v) {
    const miss = (v.leagues || []).filter((lg) => !(lg.seats || []).some((st) => st.key === v.me));
    if (!miss.length || !(v.in || []).length) return "";
    const open = miss.filter((lg) => ((lg.card || {}).claimed || 0) < ((lg.card || {}).teams || 0)), names = (xs) => xs.map((lg) => sportShort(lg.sport)).join(", ");
    return `<div class="card cl-inv"><div class="bd stack"><p style="margin:0"><b>You don't have a team in ${esc(names(miss))} yet.</b> <span class="ps">${open.length ? "Join and you're in." : "It has no open team, so ask the commissioner."}</span></p>
      ${open.length ? `<div><button type="button" class="btn go" data-ca="join">Join ${esc(names(open))}</button></div>` : ""}</div></div>`;
  }

  // ---- this week, sport by sport ----
  function hubWeek(v, m) {
    const o = lgOf(m), me = myTeam(v, m), G = G0(), href = lgUrl(m);
    // the status line only until the league itself is loaded: then the card says it in full
    const box = (main, sub, link, cls, extra) => `<a class="card hw sp-${esc(m.sport)}${cls ? " " + cls : ""}" href="${esc(link || href)}"><span class="hw-h">${icon(m.sport, "sp-ic")}<b>${esc(sportShort(m.sport))}</b>${o && (o.L || o.D) ? "" : `<small>${esc(clubStatus(m))}</small>`}</span><span class="hw-main">${main}</span><span class="hw-sub ps">${sub}</span>${extra || ""}</a>`;
    if (!o) return box(`<span class="ps">${hub.loading ? "Loading…" : "Open the league"}</span>`, "", href, "ld");
    const D = o.D, L = o.L;
    if (L && G) {
      const total = G.totalWeeks(L), team = me != null ? L.teams[me] : null;
      if (L.week > total) { const pl = (hubPlaces(o) || {})[me]; return box(`<b class="hw-big">${pl ? "Finished " + U.ord(pl.place) : "Season over"}</b>`, team ? esc(team.name) : "", href, "fin"); }
      if (L.start && Date.now() < L.start) return box(`<b class="hw-big">Starts ${esc(dayFmt(L.start, { weekday: "short" }))}</b>`, `Drafted. Week 1 of ${L.settings.weeks || total}${team ? ` for ${esc(team.name)}` : ""}.`);
      if (me == null) return box(`<b class="hw-big">Week ${Math.min(L.week, total)}</b>`, "You don't have a team here yet.");
      if (CLUB_FLAT.includes(L.settings.format) || !o.ctx) { const pl = (hubPlaces(o) || {})[me]; return box(`<b class="hw-big">${pl ? U.ord(pl.place) : "Week " + L.week}</b>`, `${esc(team.name)}, week ${Math.min(L.week, total)} of ${total}`); }
      try {
        const w = Math.min(L.week, total), frac = Math.max(0, Math.min(1, (Date.now() - G.weekStart(L, w)) / 6048e5));
        const game = G.matchups(L, o.ctx, w, frac).find((g) => g.a === me || g.b === me);
        const offers = (L.trades || []).filter((t) => t.status === "pending" && t.to === me).length;
        const lu = L.settings.bestBall ? [] : G.lineupFor(L, o.ctx, me, w), empty = L.settings.bestBall ? 0 : L.settings.lineup.length - lu.filter(Boolean).length;
        const flag = offers ? `<span class="hw-flag">${offers} trade offer${offers === 1 ? "" : "s"} waiting</span>` : empty ? `<span class="hw-flag">${empty} empty lineup spot${empty === 1 ? "" : "s"}</span>` : "";
        if (!game) return box(`<b class="hw-big">Bye</b>`, `Week ${w}${w > (L.settings.weeks || 0) ? ", playoffs" : ""}`, href, "", flag);
        const mine = game.a === me, opp = L.teams[mine ? game.b : game.a], you = mine ? game.sa : game.sb, them = mine ? game.sb : game.sa;
        const pts = G.scoring ? G.scoring(L, o.ctx).type === "points" : true, f = (x) => (pts ? (Math.abs(x) < 0.05 ? "0.0" : (+x).toFixed(1)) : x);
        const win = game.winProb != null ? (mine ? game.winProb : 1 - game.winProb) : null, lead = you > them ? "up" : you < them ? "down" : "";
        return box(`<span class="hw-sc ${lead}">${f(you)}<i>–</i>${f(them)}</span>`, `Week ${w} vs ${esc(opp ? opp.name : "Opponent")}${win != null && !game.final ? ` · ${Math.round(win * 100)}% to win` : game.final ? " · Final" : ""}`, `${href}#matchup/${w}/${game.i}`, "", flag);
      } catch (e) { return box(`<b class="hw-big">Week ${L.week}</b>`, esc(team.name)); }
    }
    if (D) {
      // one combined draft: this sport's rosters come from it
      if (D.viaClub && D.phase === "setup") return box(`<b class="hw-big">Combined draft</b>`, "Every sport drafts in one room.", `/fantasy/club-draft/?club=${encodeURIComponent(v.id)}`, "", `<span class="hw-go">Go to the combined draft →</span>`);
      if (D.phase === "live") {
        const k = (D.board || []).findIndex((x) => !x), total = (D.order || []).length, up = k >= 0 ? D.order[k] : null, mineUp = up != null && up === me;
        const left = me != null && k >= 0 ? (D.order || []).slice(k).indexOf(me) : -1;
        return box(`<b class="hw-big">${k < 0 ? "Wrapping up" : `Pick ${k + 1} of ${total}`}</b>`, k < 0 ? "" : mineUp ? "You're on the clock." : `${esc(D.teams[up] ? D.teams[up].name : "")} is up${left > 0 ? ` · you pick in ${left}` : ""}${D.inPerson ? " · in person" : ""}`, `${href}#draft`, mineUp ? "hot" : "", `<span class="hw-go">Rejoin the draft →</span>`);
      }
      if (D.phase === "done" || (D.board || []).every(Boolean)) return box(`<b class="hw-big">Draft done</b>`, "The season is being set up.", href);
      return box(`<b class="hw-big">${D.startAt ? esc(new Date(D.startAt).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).replace(":00", "")) : "No draft time yet"}</b>`, `Draft room open${me != null ? "" : ", no team yet"}. ${D.teams.filter((t) => t.owner).length} of ${D.teams.length} teams claimed.`, `${href}#draft`, "", `<span class="hw-go">Enter the draft room →</span>`);
    }
    return box(`<span class="ps">Open the league</span>`, "");
  }

  // ---- your teams side by side ----
  function hubRoster(v, m) {
    const o = lgOf(m), me = myTeam(v, m), G = G0(), href = lgUrl(m);
    const head = (team, sub) => `<div class="hr-h">${icon(m.sport, "sp-ic")}<span><b>${esc(team ? team.name : sportShort(m.sport))}</b><small>${esc(sportShort(m.sport))}${sub ? " · " + esc(sub) : ""}</small></span><a class="btn sm" href="${href}${o && o.L ? "#team/roster" : "#draft"}">${o && o.L ? "Lineup" : "Draft room"}</a></div>`;
    if (me == null) return `<section class="card hr">${head(null, "no team yet")}<p class="ps hr-e">Join this sport from the Overview tab.</p></section>`;
    if (!o) return `<section class="card hr">${head(null, "")}<p class="ps hr-e">${hub.loading ? "Loading…" : "Couldn't load this league."}</p></section>`;
    const L = o.L, D = o.D;
    if (L && o.ctx && G) {
      const w = Math.min(L.week, G.totalWeeks(L)), lu = L.settings.bestBall ? [] : G.lineupFor(L, o.ctx, me, w), slots = L.settings.lineup || [];
      const on = new Set(lu.filter(Boolean)), bench = (L.rosters[me] || []).filter((id) => !on.has(id));
      const pl = (hubPlaces(o) || {})[me], row = (slot, id) => { const p = id && o.ctx.byId[id]; return `<li><span class="hr-s">${esc(slot)}</span>${p ? `<b>${esc(p.n)}</b><small>${esc((p.pos || []).join("/"))}${p.t ? ", " + esc(p.t) : ""}</small>` : `<span class="ps">Empty</span>`}</li>`; };
      return `<section class="card hr">${head(L.teams[me], pl ? `${U.ord(pl.place)}${pl.rec ? ", " + pl.rec : ""}` : `week ${w}`)}<ul class="hr-l">${L.settings.bestBall ? "" : slots.map((s, i) => row(s, lu[i])).join("")}${bench.map((id) => row(L.settings.bestBall ? "" : "BN", id)).join("")}</ul></section>`;
    }
    if (D) {
      const mine = (D.board || []).filter((x) => x && x.team === me);
      return `<section class="card hr">${head(D.teams[me], D.phase === "live" ? "drafting" : "before the draft")}<p class="ps hr-e">${mine.length ? `${mine.length} player${mine.length === 1 ? "" : "s"} drafted so far. The roster shows here once the draft is done.` : "Nobody drafted yet."}</p></section>`;
    }
    return "";
  }

  // ---- when each sport drafts and plays ----
  function hubDates(v) {
    const G = G0(), Z = window.FK.season, now = Date.now(), WK = 6048e5, lgs = clubLgs(v), spans = [];
    const rows = lgs.map((m) => {
      const o = lgOf(m), L = o && o.L, D = o && o.D, s = (D && D.season) || {};
      let start = null, regEnd = null, end = null, deadline = null, est = false, draft = "", choice = null;
      if (L && G) {
        const total = G.totalWeeks(L), weeks = L.settings.weeks || total;
        start = G.weekStart(L, 1); regEnd = G.weekStart(L, weeks) + WK; end = G.weekStart(L, total) + WK;
        if (L.settings.deadline && L.settings.trades !== false) deadline = G.weekStart(L, L.settings.deadline) + WK;
        draft = D && D.done ? `Drafted ${dayFmt(D.done)}` : "Drafted";
        // over: next season starts from the league's page (a rookie draft in a dynasty, keepers first in a keeper league)
        if (L.week > total) choice = { link: lgUrl(m, "#league"), label: "Start next season", note: `Season over. ${clubKind(v) === "dynasty" ? "Rosters carry over; next comes a 3-round rookie draft, set for just before the real season. Until you start it, rosters keep trading, across sports too; after, trades move to the rookie draft room." : clubKind(v) === "keeper" ? "Keepers come first, then the draft, set for just before the real season." : "Next season's draft is set for just before the real season."}` };
      } else if (D) {
        const plan = clubPlan(m.sport, s, now), po = poWeeks(s);
        draft = D.phase === "live" ? "Drafting now" : D.startAt ? `Draft ${new Date(D.startAt).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", year: new Date(D.startAt).getFullYear() !== new Date(now).getFullYear() ? "numeric" : undefined, hour: "numeric", minute: "2-digit" }).replace(":00", "")}` : "No draft time set";
        // a draft set for a time plays from the week after it; one with no time, as if it drafted today
        est = !D.startAt; start = weekAfter(D.startAt ? D.startAt + 3 * 36e5 : now, m.sport);
        regEnd = start + (s.weeks || 14) * WK; end = regEnd + po * WK;
        if (s.deadline) deadline = start + s.deadline * WK;
        if (D.phase === "setup") choice = s.waitFor && D.startAt ? { k: "nowait", label: "Draft now instead", note: `Waits for the ${s.waitFor} season.` }
          : plan.wait ? { k: "wait", label: `Wait for the ${plan.label} season`, note: plan.leftNow == null ? "Out of season now, so its scores would be simulated." : `Only ${plan.leftNow} regular-season week${plan.leftNow === 1 ? "" : "s"} left in the real season.`, warn: true }
          : null;
      }
      if (start) spans.push([start, end]);
      // a league drafted out of its real season plays on simulated scores (fantasy-kit/season.js realCovers)
      const real = L ? !!L.settings.real : start ? !!(S.seasonOn && S.seasonOn(m.sport, new Date(start))) : null;
      return { m, start, regEnd, end, deadline, est, draft, real, choice, weeks: L ? L.settings.weeks : s.weeks };
    });
    const lo = Math.min(now, ...spans.map((x) => x[0])), hi = Math.max(now + WK, ...spans.map((x) => x[1]));
    const pct = (t) => Math.max(0, Math.min(100, ((t - lo) / Math.max(1, hi - lo)) * 100)).toFixed(2);
    const months = []; for (let d = new Date(new Date(lo).getFullYear(), new Date(lo).getMonth() + 1, 1); d.getTime() < hi; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) months.push(d.getTime());
    const bar = (r) => !r.start ? `<div class="tl-b none">No dates yet</div>` : `<div class="tl-b sp-${esc(r.m.sport)}${r.est ? " est" : ""}" style="left:${pct(r.start)}%;width:${(pct(r.regEnd) - pct(r.start)).toFixed(2)}%" title="Regular season"></div>${r.end > r.regEnd ? `<div class="tl-b po sp-${esc(r.m.sport)}${r.est ? " est" : ""}" style="left:${pct(r.regEnd)}%;width:${(pct(r.end) - pct(r.regEnd)).toFixed(2)}%" title="Playoffs"></div>` : ""}${r.deadline ? `<i class="tl-dl" style="left:${pct(r.deadline)}%" title="Trade deadline"></i>` : ""}`;
    const line = (r) => !r.start ? "" : `${r.est ? "If it drafts today: " : ""}${dayFmt(r.start)} to ${dayFmt(r.regEnd - 864e5)}${r.end > r.regEnd ? `, playoffs to ${dayFmt(r.end - 864e5)}` : ""}${r.deadline ? ` · trade deadline ${dayFmt(r.deadline)}` : ""}${r.real === false ? (r.est ? " · out of season, so scores would be simulated" : " · simulated scores") : ""}`;
    return `<div class="card cl-tl"><div class="hd"><h2>Schedule</h2><span class="ps">Regular season, playoffs (lighter) and each trade deadline (tick).</span></div>
      <div class="tl"><div class="tl-m">${months.map((t) => `<span style="left:${pct(t)}%">${esc(new Date(t).toLocaleDateString("en-US", { month: "short" }))}</span>`).join("")}<i class="tl-now" style="left:${pct(now)}%" title="Today"></i></div>
      ${rows.map((r) => `<div class="tl-r"><a class="tl-n" href="${esc(lgUrl(r.m))}">${icon(r.m.sport, "sp-ic")}<b>${esc(sportShort(r.m.sport))}</b></a><div class="tl-t">${bar(r)}</div></div>`).join("")}</div>
      <ul class="tl-list">${rows.map((r) => `<li>${icon(r.m.sport, "sp-ic")}<span class="tl-li"><b>${esc(sportShort(r.m.sport))}</b> <span class="ps">${esc(r.draft)}</span><small>${esc(line(r)) || "Dates show once it drafts."}</small>${r.choice ? `<span class="tl-ch${r.choice.warn ? " warn" : ""}">${esc(r.choice.note)}${v.commish ? r.choice.link ? ` <a class="btn sm go" href="${esc(r.choice.link)}">${esc(r.choice.label)}</a>` : ` <button type="button" class="btn sm${r.choice.warn ? " go" : ""}" data-ca="${r.choice.k}" data-lg="${esc(r.m.id)}">${esc(r.choice.label)}</button>` : ""}</span>` : ""}</span></li>`).join("")}</ul></div>`;
  }

  // ---- your team's look, the same in every sport ----
  function hubFranchise(v) {
    const looks = clubLgs(v).map((m) => { const o = lgOf(m), me = myTeam(v, m), t = o && me != null ? ((o.L || o.D) || {}).teams : null; return t && t[me] ? { m, t: t[me] } : null; }).filter(Boolean);
    if (!looks.length) return "";
    const names = [...new Set(looks.map((x) => x.t.name))], first = looks[0].t;
    const diff = names.length > 1 ? `<small>Different names: ${looks.map((x) => `${esc(x.t.name)} in ${esc(sportShort(x.m.sport))}`).join(", ")}.</small>` : `<small>Your team in ${esc(looks.map((x) => sportShort(x.m.sport)).join(", "))}.</small>`;
    return `<div class="card cl-fran"><span class="cl-fr">${crest(first, "md")}<span class="cl-frn"><b>${esc(first.name)}</b>${diff}</span></span><button type="button" class="btn sm" data-ca="team">${names.length > 1 ? "Use one name everywhere" : "Edit your team"}</button></div>`;
  }

  // the commissioner's controls, with the team names across sports
  function clubManage(v) {
    if (!v.commish) return "";
    const lgs = clubLgs(v), can = lgs.length > 2, { rows } = hubRows(v);
    const bots = rows.filter((r) => !r.manager), split = bots.filter((r) => r.names.length > 1).length;
    return `<div class="card cl-mg"><ul class="cl-mgl">
      <li><span class="cl-mgt"><b>League name</b><small>${esc(v.name)}</small></span><button type="button" class="btn sm" data-ca="rename">Rename</button></li>
      <li><span class="cl-mgt"><b>League type</b><small>${esc(kindName(clubKind(v)))}: ${esc((CLUB_KINDS.find((x) => x[0] === clubKind(v)) || CLUB_KINDS[0])[2])}</small></span><button type="button" class="btn sm" data-ca="kind">Change</button></li>
      <li><span class="cl-mgt"><b>Link</b><small>${v.slug ? `${esc(shortText(clubHome(v)))}. Each sport follows: ${esc(shortText(clubHome(v)))}/${esc((lgs[0] || {}).sport || "nba")}.` : "No short link yet."}</small></span><button type="button" class="btn sm" data-ca="slug">Change</button></li>
      ${bots.length ? `<li><span class="cl-mgt"><b>Bot team names</b><small>${split ? `${split} of ${bots.length} bot teams go by a different name in each sport.` : `Every bot team has one name across the sports.`} Give each one a single name in every sport, so the table reads as one league.</small></span><button type="button" class="btn sm" data-ca="botnames"${hub.done ? "" : " disabled"}>Match names</button></li>` : ""}
      ${lgs.map((lg) => `<li><span class="cl-mgt"><b>${icon(lg.sport, "sp-ic")}${esc(sportShort(lg.sport))}</b><small>${esc(lg.name)}</small></span><button type="button" class="btn sm" data-ca="unlink" data-lg="${esc(lg.id)}"${can ? "" : ` disabled title="An all-sport league needs two sports"`}>Take out</button></li>`).join("")}
      ${lgs.length < Object.keys(S.ALL).length ? `<li><span class="cl-mgt"><b>Add a sport</b><small>A league you already run, with ${v.teams} teams. Make it first with any format you like.</small></span><button type="button" class="btn sm" data-ca="link">Add</button></li>` : ""}
      <li><span class="cl-mgt"><b>End the all-sport league</b><small>The overall table goes away. Every sport's league carries on by itself.</small></span><button type="button" class="btn sm" data-ca="end">End it</button></li>
      <li><span class="cl-mgt"><b>Delete everything</b><small>The all-sport league and every sport's league, for everyone.</small></span><button type="button" class="btn sm ghost warn" data-ca="delete">Delete</button></li></ul></div>`;
  }

  function clubBody(v) {
    const tab = clubTabNow(v), lgs = clubLgs(v), n = v.teams || 0;
    // the invite: the league's own address and the code (davidsolar.dev/fantasy/decathlon/join/abc123; 404.html opens the join form)
    const url = !v.invite ? "" : v.slug ? `${location.origin}/fantasy/${v.slug}/join/${encodeURIComponent(v.invite)}` : `${location.origin}/fantasy/leagues/?club=${encodeURIComponent(v.id)}&code=${encodeURIComponent(v.invite)}`;
    const inv = url && v.open ? `<div class="card cl-inv" id="invite"><div class="bd stack"><p style="margin:0"><b>Invite your friends.</b> <span class="ps">One link puts them in every sport. ${v.open} of ${n} teams ${v.open === 1 ? "is" : "are"} open.</span></p>
        <div class="row" style="gap:8px;flex-wrap:wrap"><input type="text" readonly value="${esc(url)}" aria-label="Invite link" class="cl-link" onfocus="this.select()"><button type="button" class="btn go" data-clubcopy="${esc(url)}">Copy link</button></div></div></div>` : "";
    const xtOpenN = (xt.trades || []).filter((t) => t.status === "pending" && t.mine === "to").length;
    if (tab === "table") return clubTable(v, true);
    if (tab === "teams") return `<div class="hr-g">${lgs.map((m) => hubRoster(v, m)).join("")}</div>`;
    if (tab === "trades") return `<div id="xt">${xtHtml(v) || `<div class="card"><div class="bd"><p style="margin:0"><b>Cross-sport trades open once two of the sports have drafted.</b></p><p class="ps" style="margin:6px 0 0">${esc(lgs.map((m) => `${sportShort(m.sport)}: ${clubStatus(m).toLowerCase()}`).join(" · "))}.</p></div></div>`}</div>`;
    if (tab === "dates") return hubDates(v);
    if (tab === "commish") return clubManage(v);
    return `${clubMissing(v)}${hubFranchise(v)}
      ${lgs.some((m) => { const o = lgOf(m); return o && o.D && o.D.viaClub && o.D.phase === "setup"; }) ? `<a class="card cl-alert cl-one" href="/fantasy/club-draft/?club=${encodeURIComponent(v.id)}"><b>One combined draft</b><span>Every sport's players in one room. Go to the draft →</span></a>` : ""}
      <h2 class="lg-grp"><span>This week</span></h2><div class="hw-g">${lgs.map((m) => hubWeek(v, m)).join("")}</div>
      ${xtOpenN ? `<a class="card cl-alert" href="#trades"><b>${xtOpenN} cross-sport trade offer${xtOpenN === 1 ? "" : "s"} waiting on you</b><span>Review →</span></a>` : ""}
      ${clubTable(v, false)}${inv}<div id="xt" hidden>${xtHtml(v)}</div>`;
  }
  // an all-sport league's own address: davidsolar.dev/fantasy/decathlon, and /fantasy/decathlon/trades for a tab
  // (404.html looks the name up). Before a league has one, the long form.
  const clubHome = (v, tab) => (v.slug ? `/fantasy/${v.slug}${tab && tab !== "home" ? "/" + tab : ""}` : `/fantasy/leagues/?club=${encodeURIComponent(v.id)}${tab ? "#" + tab : ""}`);
  const shortText = (path) => location.host + path;
  function clubPage(v) {
    clubV = v; setTimeout(() => hubLoad(v), 0);
    // the address bar shows the league's own address (davidsolar.dev/fantasy/decathlon/trades), not ?club=<code>
    if (v.slug && !location.pathname.startsWith(`/fantasy/${v.slug}`) && history.replaceState) {
      const rest = new URLSearchParams(location.search); rest.delete("club"); rest.delete("r");
      const tab = clubTabNow(v), q = rest.toString();
      history.replaceState(null, "", clubHome(v, tab) + (q ? "?" + q : ""));
    }
    const lgs = clubLgs(v), n = v.teams || 0, tab = clubTabNow(v);
    const tabs = CLUB_TABS.concat(v.commish ? [["commish", "Commissioner"]] : []);
    return `<div class="su"><div class="nl-band lg-band dl-band cl-hub"><div class="nl-bi"><span class="dl-eyebrow">All-sport league</span><h1 class="disp">${esc(v.name)}</h1>
        <p class="dl-lede">${lgs.map((lg) => `<span class="cl-chip">${icon(lg.sport, "sp-ic")}${esc(sportShort(lg.sport))}</span>`).join("")} ${clubKind(v) !== "redraft" ? `<span class="cl-chip cl-kind">${esc(kindName(clubKind(v)))}</span>` : ""} ${n} teams, one table.</p>
        ${v.slug ? `<p class="cl-short"><a href="${esc(clubHome(v))}">${esc(shortText(clubHome(v)))}</a><button type="button" class="cl-copy" data-clubcopy="${esc(location.origin + clubHome(v))}" data-msg="Link copied.">Copy link</button></p>` : ""}</div>
        <nav class="cl-tabs" aria-label="${esc(v.name)}">${tabs.map(([k, label]) => `<a href="${esc(clubHome(v, k))}" data-ct="${k}" class="${k === tab ? "on" : ""}"${k === tab ? ' aria-current="page"' : ""}>${esc(label)}</a>`).join("")}</nav></div>
      <div id="cl-body">${clubBody(v)}</div></div>`;
  }
  // the commissioner's controls, and a member joining a sport added later
  async function clubAct(k, el) {
    const v = clubV; if (!v) return;
    const call = (fn, a) => C.rpc(fn, a).catch((e) => ({ error: e.message })), bad = (r) => { U.toast((r && r.error) || "That didn't work.", true); return false; };
    const again = async (msg) => { xt.v = null; xt.trades = null; hubReset(); await render(); if (msg) U.toast(msg); };
    if (k === "join") {
      el.disabled = true;
      const r = await call("fk_club_join", { p_id: v.id, p_invite: joinCode || "", p_manager: "" });
      if (!r || r.error) { el.disabled = false; return bad(r); }
      return again("You're in.");
    }
    // your team's name, abbreviation and color, saved in every sport at once (fk_club_team)
    if (k === "team") {
      const looks = clubLgs(v).map((m) => { const o = lgOf(m), me = myTeam(v, m), t = o && me != null ? ((o.L || o.D) || {}).teams : null; return t && t[me] ? { m, t: t[me] } : null; }).filter(Boolean);
      const t = (looks[0] && looks[0].t) || { name: "", abbr: "", color: 0 };
      let color = t.color || 0;
      const Dl = U.dialog(`<h3>Your team in every sport</h3><form class="stack"><div style="display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:10px"><div class="field"><label for="cf-n">Team name</label><input id="cf-n" name="name" type="text" maxlength="28" required value="${esc(t.name)}"></div><div class="field"><label for="cf-a">Abbreviation</label><input id="cf-a" name="abbr" type="text" maxlength="4" value="${esc(t.abbr || "")}" style="text-transform:uppercase"></div></div>
        <div class="field"><span class="lbl">Color</span><div class="swatches">${Array.from({ length: 12 }, (_, i) => `<button type="button" class="sw av c${i}${i === color ? " on" : ""}" data-cf-color="${i}" aria-label="Color ${i + 1}" aria-pressed="${i === color}"></button>`).join("")}</div></div>
        <p class="muted" style="margin:0">Saved in ${esc(looks.map((x) => sportShort(x.m.sport)).join(", "))}. A crest or logo stays as each league has it: change that from Edit team in the league.</p>
        <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Save in every sport</button></div></form>`, (fd) => {
        const look = { name: String(fd.get("name") || "").trim(), abbr: String(fd.get("abbr") || "").trim(), color };
        if (!look.name) { U.toast("Give your team a name", true); return false; }
        setTimeout(async () => { const r = await call("fk_club_team", { p_club: v.id, p_team: null, p_look: look }); if (!r || r.error) return bad(r); again(`Saved in ${r.leagues} sport${r.leagues === 1 ? "" : "s"}.`); }, 0);
      });
      if (Dl) Dl.addEventListener("click", (e) => { const b = e.target.closest("[data-cf-color]"); if (!b) return; color = +b.dataset.cfColor; Dl.querySelectorAll("[data-cf-color]").forEach((x) => { const on = +x.dataset.cfColor === color; x.classList.toggle("on", on); x.setAttribute("aria-pressed", String(on)); }); });
      return;
    }
    if (!v.commish) return;
    // a sport waits for its next real season (its draft set for the evening before it starts), or drafts now after all
    if (k === "wait" || k === "nowait") {
      const m = (v.leagues || []).find((x) => x.id === el.dataset.lg), o = m && lgOf(m);
      if (!o || !o.D || o.L || o.D.phase !== "setup") return bad({ error: "That sport has started drafting, so its dates are set." });
      const D = JSON.parse(JSON.stringify(o.D)), p = clubWait(D, m.sport, k === "wait");
      el.disabled = true;
      const r = await call("fk_save", { p_id: m.id, p_version: o.version, p_draft: D, p_league: null, p_events: [] });
      if (!r || r.error) { el.disabled = false; return bad(r && r.error === "stale" ? { error: "Someone changed that league just now. Try again." } : r); }
      return again(k === "wait" ? `${sportShort(m.sport)} waits for the ${p.label} season. Its draft is set for ${new Date(p.draftAt).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" })}, and the commissioner can move it from its draft room.` : `${sportShort(m.sport)} drafts whenever you start it.`);
    }
    // every bot team gets one name in every sport (a name that fits any sport, by team number)
    if (k === "botnames") {
      const { rows } = hubRows(v), bots = rows.filter((r) => !r.manager).sort((a, b) => a.t - b.t);
      const taken = new Set(rows.filter((r) => r.manager && r.look).map((r) => String(r.look.abbr || "").toUpperCase()));
      el.disabled = true;
      let done = 0, why = "";
      for (const r of bots) {
        const name = CLUB_NAMES[(r.t + CLUB_NAMES.length - 1) % CLUB_NAMES.length];
        let abbr = clubAbbr(name), i = 2; while (taken.has(abbr)) abbr = clubAbbr(name).slice(0, 2) + i++;
        taken.add(abbr);
        const res = await call("fk_club_team", { p_club: v.id, p_team: r.t, p_look: { name, abbr, color: r.look && r.look.color != null ? r.look.color : (r.t * 5) % 12 } });
        if (res && res.ok) done++; else why = (res && res.error) || why;
      }
      el.disabled = false;
      if (why && !done) return bad({ error: why });
      return again(`${done} bot team${done === 1 ? "" : "s"} renamed in every sport.${why ? " " + why : ""}`);
    }
    if (k === "rename") return U.dialog(`<h3>Rename the all-sport league</h3><form class="stack"><div class="field"><label for="cl-rn">League name</label><input id="cl-rn" name="name" type="text" maxlength="34" required value="${esc(v.name)}" autocomplete="off"></div>
        <p class="muted" style="margin:0">A sport's league still named "${esc(v.name)} NBA" and the like is renamed to match.</p>
        <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Save the name</button></div></form>`, (fd) => {
      const name = String(fd.get("name") || "").trim();
      if (!name) return false;
      if (name !== v.name) setTimeout(async () => { const r = await call("fk_club_rename", { p_id: v.id, p_name: name }); if (!r || r.error) return bad(r); again(`The league is ${r.name || name} now.`); }, 0);
    });
    if (k === "year") { hub.year = Number(el.dataset.y) || null; return hubDraw(); }
    if (k === "kind") {
      const G = G0(), lgs = clubLgs(v), done = lgs.some((m) => { const o = lgOf(m); return lgYear(o) > 1 || (o && o.L && G && o.L.week > G.totalWeeks(o.L)); });
      if (!hub.done) return bad({ error: "The leagues are still loading. Try again in a moment." });
      if (done) return bad({ error: "A sport has already finished a season, so the league type is set." });
      return U.dialog(`<h3>League type</h3><form class="stack"><div class="cl-dr cl-kd" role="radiogroup" aria-label="League type">${CLUB_KINDS.map(([kk, t, d]) => `<label class="cl-drc"><input type="radio" name="kind" value="${kk}"${clubKind(v) === kk ? " checked" : ""}><b>${t}</b><small>${d}</small></label>`).join("")}</div>
          <p class="muted" style="margin:0">Changes every sport at once (college sports stay redraft). Rosters you've already drafted stay as they are: the type decides what carries into next season.</p>
          <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Save</button></div></form>`, (fd) => {
        const kind = String(fd.get("kind") || "redraft");
        if (kind === clubKind(v)) return;
        setTimeout(async () => {
          let why = "";
          for (const m of lgs) {
            const o = lgOf(m); if (!o || S.ALL[m.sport].college) continue;
            const D = JSON.parse(JSON.stringify(o.D)), L = o.L ? JSON.parse(JSON.stringify(o.L)) : null;
            if ((L && L.settings.hardCap) || (D.season && D.season.hardCap)) { why = `${sportShort(m.sport)} is a Hard Cap league, so it keeps its own rules.`; continue; }
            kindPatch(D, L, kind);
            const r = await call("fk_save", { p_id: m.id, p_version: o.version, p_draft: D, p_league: L, p_events: [] });
            if (!r || r.error) { why = `${sportShort(m.sport)}: ${r && r.error === "stale" ? "someone changed it just now, so try again" : (r && r.error) || "couldn't be saved"}.`; break; }
          }
          if (why && !/Hard Cap/.test(why)) return bad({ error: why });
          const r = await call("fk_club_settings", { p_id: v.id, p_settings: { kind } });
          if (!r || r.error) return bad(r);
          again(`${v.name} is ${kind === "redraft" ? "a redraft" : kind === "keeper" ? "a keeper" : "a dynasty"} league now.${why ? " " + why : ""}`);
        }, 0);
      });
    }
    if (k === "slug") return U.dialog(`<h3>The league's link</h3><form class="stack"><div class="field"><label for="cl-sl">${esc(location.host)}/fantasy/</label><input id="cl-sl" name="slug" type="text" maxlength="40" required pattern="[A-Za-z0-9-]{3,40}" value="${esc(v.slug || "")}" autocomplete="off" spellcheck="false"></div>
        <p class="muted" style="margin:0">Letters, numbers and dashes. Each sport's league moves with it (/nba, /nfl and so on). Old links stop working.</p>
        <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Save the link</button></div></form>`, (fd) => {
      const slug = String(fd.get("slug") || "").trim().toLowerCase();
      if (slug && slug !== v.slug) setTimeout(async () => { const r = await call("fk_set_slug", { p_kind: "club", p_id: v.id, p_slug: slug }); if (!r || r.error) return bad(r); again(`The link is ${shortText("/fantasy/" + r.slug)} now.`); }, 0);
    });
    if (k === "unlink") {
      const lg = (v.leagues || []).find((x) => x.id === el.dataset.lg); if (!lg) return;
      return U.dialog(`<h3>Take ${esc(sportShort(lg.sport))} out?</h3><form class="stack"><p class="muted" style="margin:0">${esc(lg.name)} carries on by itself, with its teams and season as they are. It stops counting in the overall table, and open cross-sport offers with ${esc(sportShort(lg.sport))} players are cancelled.</p>
        <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Take it out</button></div></form>`, () => {
        setTimeout(async () => { const r = await call("fk_club_unlink", { p_id: v.id, p_league: lg.id }); if (!r || r.error) return bad(r); again(`${sportShort(lg.sport)} is out.`); }, 0);
      });
    }
    if (k === "link") {
      el.disabled = true;
      const mine = await call("fk_mine", {}); el.disabled = false;
      const have = (v.leagues || []).map((lg) => lg.sport);
      const ok = (Array.isArray(mine) ? mine : []).filter((l) => l.commish && !l.club && !l.oneWeek && !l.series && S.ALL[l.sport] && !have.includes(l.sport) && l.card && l.card.teams === v.teams);
      if (!ok.length) return U.dialog(`<h3>Add a sport</h3><div class="stack"><p class="muted" style="margin:0">You don't run a league that fits yet. It has to be a sport this all-sport league doesn't have, with ${v.teams} teams, and not a quick game.</p>
        <p class="muted" style="margin:0">Make one with any format, draft type and scoring you like, then come back here to add it.</p>
        <div class="acts"><button type="button" class="btn" data-close>Close</button><a class="btn go" href="/fantasy/leagues/?new=1">Start a league</a></div></div>`);
      return U.dialog(`<h3>Add a sport</h3><form class="stack"><div class="field"><label for="cl-add">League</label><select id="cl-add" name="lg">${ok.map((l) => `<option value="${esc(l.id)}">${esc(sportShort(l.sport))}: ${esc(l.name)}</option>`).join("")}</select></div>
        <p class="muted" style="margin:0">Its managers keep their teams. Everyone else gets a button on this page to join it.</p>
        <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn go">Add it</button></div></form>`, (fd) => {
        const id = String(fd.get("lg") || "");
        setTimeout(async () => { const r = await call("fk_club_link", { p_id: v.id, p_league: id }); if (!r || r.error) return bad(r); again(`${r.sport && S.ALL[r.sport] ? sportShort(r.sport) : "The league"} is in.`); }, 0);
      });
    }
    if (k === "end") return U.dialog(`<h3>End ${esc(v.name)}?</h3><form class="stack"><p class="muted" style="margin:0">The overall table and its cross-sport offers go away. Every sport's league carries on by itself, with its teams and season as they are. You can't undo it.</p>
        <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn warn">End the all-sport league</button></div></form>`, () => {
      setTimeout(async () => { const r = await call("fk_club_unlink", { p_id: v.id, p_league: null }); if (!r || r.error) return bad(r); location.href = "/fantasy/leagues/"; }, 0);
    });
    if (k === "delete") return U.dialog(`<h3>Delete ${esc(v.name)}?</h3><form class="stack"><p class="muted" style="margin:0">This deletes the all-sport league and every sport's league for everyone: every team, the seasons, their history and the chats. You can't undo it.</p>
        <div class="field"><label for="cl-del">Type the league's name to confirm</label><input id="cl-del" name="name" autocomplete="off" placeholder="${esc(v.name)}"></div>
        <div class="acts"><button type="button" class="btn" data-close>Cancel</button><button class="btn warn">Delete everything</button></div></form>`, (fd) => {
      if (String(fd.get("name") || "").trim() !== v.name) { U.toast("Type the name exactly as it is.", true); return false; }
      setTimeout(async () => { const r = await call("fk_club_delete", { p_id: v.id, p_name: v.name }); if (!r || r.error) return bad(r); location.href = "/fantasy/leagues/"; }, 0);
    });
  }

  /* ---------- Cross-sport trades (fantasy-kit/xtrade.js; tools/fantasykit_clubs.sql keeps the offers) ----------
     A package deal between two managers with players in two or more of the group's sports. The offer lives with the
     all-sport league; when it's accepted, each sport's half runs through that league's own trade rules and is saved
     there, all of them or none. It goes through on acceptance (no single league could vote on half a deal). */
  const X = () => window.FK.xtrade;
  const xt = { v: null, trades: null, err: "", build: null, take: null, lgs: {}, busy: "" };
  const xtMe = () => xt.v && xt.v.me;
  const xtLive = () => ((xt.v && xt.v.leagues) || []).filter((lg) => lg.phase === "season");
  // a bot team (nobody manages it there) reads as a seat keyed "bot:<team number>"
  const xtBot = (key) => typeof key === "string" && key.startsWith("bot:");
  const xtSeat = (lg, key) => {
    if (!xtBot(key)) return (lg.seats || []).find((st) => st.key === key);
    const team = Number(key.slice(4));
    if ((lg.seats || []).some((st) => st.team === team) || !(lg.card && team < (lg.card.teams || 0))) return null;
    const o = hub.lgs[lg.id], t = o && o.L && o.L.teams[team];
    return { team, key, manager: t ? t.name : "Team " + (team + 1), bot: true };
  };
  // the sports two managers can trade in: drafted, and both have a team
  const xtShared = (key) => xtLive().filter((lg) => xtSeat(lg, xtMe()) && xtSeat(lg, key)).sort((a, b) => Object.keys(S.ALL).indexOf(a.sport) - Object.keys(S.ALL).indexOf(b.sport));
  const xtTeams = (trade) => (leagueId) => { const lg = (xt.v.leagues || []).find((x) => x.id === leagueId); return { from: xtSeat(lg, trade.from).team, to: xtSeat(lg, trade.to).team }; };
  const xtPlayer = (lg, id) => { const q = lg.ctx.byId[id] || {}; return { id, n: q.n || "Player", pos: (q.pos || []).join("/"), t: q.t || "" }; };
  // a team's look (crest colors and name) in the club, for the trade screens
  const xtLook = (key) => {
    for (const lg of (xt.v && xt.v.leagues) || []) {
      const st = xtSeat(lg, key), o = st && hub.lgs[lg.id], tm = o && (o.L || o.D) && (o.L || o.D).teams[st.team];
      if (tm) return tm;
    }
    return null;
  };
  const xtCrest = (key, size) => { const t = xtLook(key); return t ? crest(t, size) : ""; };
  // one player as a pick-me row: position, name and team, a check when picked
  const xtRow = (lg, id, kind, picked, cls) => { const q = xtPlayer(lg, id); return `<label class="xt-pl${cls ? " " + cls : ""}"><input type="checkbox" data-xsel="${kind}" data-lg="${esc(lg.id || "")}" value="${esc(id)}"${picked.includes(id) ? " checked" : ""}><span class="xt-pos">${esc((q.pos || "").split("/")[0] || "–")}</span><span class="xt-pn"><b>${esc(q.n)}</b><small>${esc(q.pos)}${q.t ? " · " + esc(q.t) : ""}</small></span><span class="xt-ck" aria-hidden="true"></span></label>`; };
  // a deal's pieces as small chips: "NBA" icon, then the name
  const xtChip = (sport, label, cls) => `<li class="xt-chip${cls ? " " + cls : ""}">${icon(sport, "sp-ic")}<span>${label}</span></li>`;
  const xtDraw = () => { const el = $("#xt"); if (!el || !xt.v) return; if (el.hidden) hubDraw(); else el.innerHTML = xtHtml(xt.v); };
  async function xtLoad() {
    const r = await C.rpc("fk_club_trades", { p_club: xt.v.id }).catch((e) => ({ error: e.message }));
    if (r && r.ok) { xt.trades = r.trades || []; xt.err = ""; } else { xt.trades = xt.trades || []; xt.err = (r && r.error) || "Couldn't load the trades."; }
    xtDraw();
    if (r && r.ok) xtBotOffer().catch(() => {});
  }
  /* Now and then a bot team makes you an offer: a star in one sport for one of yours in another (xtrade.js botOffer).
     One open at a time, a new one at most every three days (fk_club_bot_offer keeps to that too). */
  async function xtBotOffer() {
    const v = xt.v, me = xtMe();
    if (!v || !me || xt.offering || xt.offered === v.id || xtLive().length < 2) return;
    const fromBot = (xt.trades || []).filter((t) => xtBot(t.from) && t.mine === "to");
    if (fromBot.some((t) => t.status === "pending" || t.status === "accepting" || Date.now() - t.at < 3 * 864e5)) return;
    const bots = [];
    for (let t = 0; t < (v.teams || 0); t++) { const key = "bot:" + t; if (xtShared(key).length >= 2) bots.push(key); }
    if (!bots.length) return;
    xt.offering = true; xt.offered = v.id;
    try {
      const key = bots[Math.floor(Math.random() * bots.length)], metas = xtShared(key);
      await xtOpen(metas);
      const lgs = {};
      for (const m of metas) if (xt.lgs[m.id]) lgs[m.id] = Object.assign({}, xt.lgs[m.id], { from: xtSeat(m, key).team, to: xtSeat(m, me).team });
      const o = X().botOffer(lgs, Math.random, Date.now());
      if (!o) return;
      const r = await C.rpc("fk_club_bot_offer", { p_club: v.id, p_team: Number(key.slice(4)), p_legs: o.legs, p_note: o.note }).catch(() => null);
      if (r && r.ok) { const t2 = await C.rpc("fk_club_trades", { p_club: v.id }).catch(() => null); if (t2 && t2.ok) { xt.trades = t2.trades || []; xtDraw(); hubDraw(); } }
    } finally { xt.offering = false; }
  }
  const xtWhen = (ms) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const xtNames = (list) => list.map((q) => `<b>${esc(q.n)}</b>${q.pos ? ` <small>${esc(q.pos)}${q.t ? ", " + esc(q.t) : ""}</small>` : ""}`).join(", ");
  function xtLegs(t) {
    // one side of a sport's half: players, then draft picks, then waiver budget, each a line
    const side = (players, picks, faab) => (players || []).map((q) => `<li><b>${esc(q.n)}</b>${q.pos ? `<small>${esc(q.pos)}${q.t ? " · " + esc(q.t) : ""}</small>` : ""}</li>`).concat((picks || []).map((q) => `<li><b>${esc(q.n)}</b><small>Draft pick</small></li>`), X().cash(faab) ? [`<li><b>$${X().cash(faab)}</b><small>Waiver budget</small></li>`] : []).join("");
    const drops = (who, list) => (list || []).length ? `<p class="xt-dr">${esc(who)} drops ${esc(list.map((q) => q.n).join(", "))}</p>` : "";
    return `<div class="xt-legs"><div class="xt-lh" aria-hidden="true"><span></span><span>${esc(t.fromName)} sends</span><span></span><span>${esc(t.toName)} sends</span></div>${t.legs.map((g) => { const a = side(g.give, g.pickGive, g.faabGive), b = side(g.get, g.pickGet, g.faabGet); return `<div class="xt-leg"><span class="xt-sp">${icon(g.sport, "sp-ic")}${esc(sportShort(g.sport))}</span><ul class="xt-side" aria-label="${esc(t.fromName)} sends">${a || `<li class="ps">Nothing</li>`}</ul><span class="xt-arr" aria-hidden="true">⇄</span><ul class="xt-side" aria-label="${esc(t.toName)} sends">${b || `<li class="ps">Nothing</li>`}</ul>${drops(t.fromName, g.dropsFrom)}${drops(t.toName, g.dropsTo)}</div>`; }).join("")}</div>`;
  }
  function xtCard(t) {
    const LABEL = { pending: "Open", accepting: "Going through", done: "Done", rejected: "Declined", cancelled: "Cancelled", failed: "Didn't go through" };
    const taking = xt.take && xt.take.id === t.id ? xt.take : null, busy = xt.busy === "t" + t.id;
    let act = "";
    if (taking) act = xtTake(t, taking);
    else if (t.status === "pending" && t.mine === "to") act = `<div class="row xt-act">${xtBot(t.from) ? `<span class="ps">${esc(t.fromName)} is a bot: it holds this offer for four days.</span>` : ""}<button type="button" class="btn go" data-xa="accept" data-id="${t.id}"${busy ? " disabled" : ""}>${busy ? "Checking the rosters…" : "Accept"}</button><button type="button" class="btn" data-xa="reject" data-id="${t.id}"${busy ? " disabled" : ""}>Decline</button></div>`;
    else if (t.status === "pending" && t.mine === "from") act = `<div class="row xt-act"><span class="ps">Waiting on ${esc(t.toName)}.</span><button type="button" class="btn" data-xa="cancel" data-id="${t.id}">Cancel the offer</button></div>`;
    else if (t.status === "accepting" && t.mine === "to") act = `<div class="row xt-act"><span class="ps">This one was interrupted partway.</span><button type="button" class="btn go" data-xa="accept" data-id="${t.id}"${busy ? " disabled" : ""}>${busy ? "Finishing…" : "Finish it"}</button></div>`;
    return `<article class="xt-card st-${esc(t.status)}"><header><span class="xt-who2">${xtCrest(t.from)}<b>${esc(t.fromName)}</b><span class="xt-and">and</span>${xtCrest(t.to)}<b>${esc(t.toName)}</b></span><span class="xt-st">${LABEL[t.status] || esc(t.status)}</span><small>${xtWhen(t.done || t.at)}</small></header>
      ${xtLegs(t)}${t.note ? `<p class="xt-note">"${esc(t.note)}"</p>` : ""}${t.why && t.status !== "done" ? `<p class="xt-why">${esc(t.why)}</p>` : ""}${act}</article>`;
  }
  // accepting: the drops the receiving manager owes, sport by sport, then the go-ahead
  function xtTake(t, k) {
    const parts = t.legs.map((g) => {
      const lg = xt.lgs[g.league], n = k.need[g.league] || 0;
      if (!n || !lg) return "";
      const team = xtTeams(t)(g.league).to, G = window.FK.league, got = X().ids(g.get), picked = k.drops[g.league] || [];
      const pool = lg.L.rosters[team].filter((id) => !got.includes(id) && lg.ctx.byId[id]).sort((a, b) => G.pValue(lg.ctx, a) - G.pValue(lg.ctx, b));
      return `<fieldset class="xt-drop"><legend>${esc(sportShort(g.sport))}: pick ${n} to drop <small>${picked.length} of ${n}</small></legend>${pool.map((id) => { const q = xtPlayer(lg, id); return `<label><input type="checkbox" data-xtake="${esc(g.league)}" value="${esc(id)}"${picked.includes(id) ? " checked" : ""}>${esc(q.n)} <small>${esc(q.pos)}</small></label>`; }).join("")}</fieldset>`;
    }).join("");
    const short = t.legs.some((g) => (k.drops[g.league] || []).length < (k.need[g.league] || 0)), busy = xt.busy === "t" + t.id;
    return `<div class="xt-take">${parts}${k.why ? `<p class="cl-why" role="alert">${esc(k.why)}</p>` : ""}
      <p class="ps">This goes through as soon as you confirm: every sport's half, or none. There is no veto window.</p>
      <div class="row xt-act"><button type="button" class="btn go" data-xa="confirm" data-id="${t.id}"${short || busy ? " disabled" : ""}>${busy ? "Making the trade…" : "Confirm the trade"}</button><button type="button" class="btn" data-xa="untake"${busy ? " disabled" : ""}>Not now</button></div></div>`;
  }
  // what's picked in one sport: players each way, your drops, and (where that league trades them) draft picks and
  // waiver budget each way
  const xtSel = (b, id) => b.sel[id] || (b.sel[id] = { give: [], get: [], drop: [], pgive: [], pget: [], fgive: 0, fget: 0 });
  const xtAny = (x) => !!x && (x.give.length + x.get.length + x.pgive.length + x.pget.length > 0 || x.fgive > 0 || x.fget > 0);
  const xtUsed = () => Object.values((xt.build && xt.build.sel) || {}).filter(xtAny).length;
  function xtBuilder() {
    const b = xt.build, others = [];
    for (const lg of xtLive()) for (const st of lg.seats || []) if (st.key !== xtMe() && !others.some((o) => o.key === st.key) && xtShared(st.key).length >= 2) others.push({ key: st.key, name: st.manager });
    // and every bot team that plays in two or more of your drafted sports: it answers right away, by value
    for (let t = 0; t < ((xt.v && xt.v.teams) || 0); t++) { const key = "bot:" + t, sh = xtShared(key); if (sh.length >= 2) others.push({ key, name: `${xtSeat(sh[0], key).manager} (bot)`, bot: true }); }
    const chips = (list) => list.map((o) => { const t = xtLook(o.key); return `<label class="xt-tm${o.key === b.to ? " on" : ""}"><input type="radio" name="xt-to" value="${esc(o.key)}"${o.key === b.to ? " checked" : ""}>${t ? crest(t) : ""}<span><b>${esc(t ? t.name : o.name.replace(/ \(bot\)$/, ""))}</b><small>${o.bot ? "Bot" : esc(o.name)}</small></span></label>`; }).join("");
    const mgr = others.filter((o) => !o.bot), bots = others.filter((o) => o.bot);
    const pick = b.to && !b.picking ? (() => { const o = others.find((x) => x.key === b.to) || { name: "" }, t = xtLook(b.to); return `<div class="xt-with">${t ? crest(t, "md") : ""}<span><small>Trading with</small><b>${esc(t ? t.name : o.name)}</b><small>${o.bot ? "Bot team: answers right away" : esc(o.name)}</small></span><button type="button" class="btn sm" data-xa="repick">Change</button></div>`; })()
      : `<fieldset class="xt-pick" id="xt-to"><legend>Trade with</legend>${mgr.length ? `<div class="xt-grp" data-grp="managers"><h4>Managers</h4><div class="xt-tms">${chips(mgr)}</div></div>` : ""}${bots.length ? `<div class="xt-grp" data-grp="bots"><h4>Bots</h4><div class="xt-tms">${chips(bots)}</div></div>` : ""}</fieldset>`;
    if (!others.length) return `<div class="xt-build"><p class="ps" style="margin:0">A cross-sport trade needs another team in at least two sports that have drafted.</p><div class="row xt-act"><button type="button" class="btn" data-xa="close">Close</button></div></div>`;
    if (!b.to || b.picking) return `<div class="xt-build">${pick}<div class="row xt-act"><button type="button" class="btn" data-xa="close">Cancel</button></div></div>`;
    if (b.loading) return `<div class="xt-build">${pick}<p class="ps">Loading the rosters…</p></div>`;
    const G = window.FK.league, other = others.find((o) => o.key === b.to) || { name: "them" };
    const sports = xtShared(b.to).map((meta) => {
      const lg = xt.lgs[meta.id]; if (!lg) return "";
      const mine = xtSeat(meta, xtMe()).team, theirs = xtSeat(meta, b.to).team, sel = xtSel(b, meta.id);
      // under the players: the team's draft picks (folded away, there can be 15) and its waiver budget
      const more = (team, kind) => {
        const ex = X().extras(lg, team), pk = kind === "give" ? "pgive" : "pget", fk = kind === "give" ? "fgive" : "fget";
        sel[pk] = sel[pk].filter((id) => ex.picks.some((q) => q.id === id)); sel[fk] = ex.faab == null ? 0 : Math.min(X().cash(sel[fk]), ex.faab);
        const picks = ex.picks.length ? `<details class="xt-more"${sel[pk].length || b.open[meta.id + pk] ? " open" : ""}><summary>Draft picks <small>${sel[pk].length ? `${sel[pk].length} picked` : ex.picks.length}</small></summary>${ex.picks.map((q) => `<label><input type="checkbox" data-xsel="${pk}" data-lg="${esc(meta.id)}" value="${esc(q.id)}"${sel[pk].includes(q.id) ? " checked" : ""}><span>${esc(q.n)}</span></label>`).join("")}</details>` : "";
        const cash = ex.faab != null ? `<label class="xt-faab"><span>Waiver budget</span><span class="xt-money">$<input type="number" inputmode="numeric" min="0" max="${ex.faab}" step="1" data-xfaab="${fk}" data-lg="${esc(meta.id)}" value="${sel[fk] || ""}" placeholder="0" aria-label="Waiver budget, dollars"></span><small>of $${ex.faab}</small></label>` : "";
        return picks + cash;
      };
      // on a phone a list shows its first eight (and anyone picked) until "Show all": kit.css .xt-list.cut
      const col = (team, kind, picked, title, key) => { const ids = lg.L.rosters[team].filter((id) => lg.ctx.byId[id]).sort((x, y) => G.pValue(lg.ctx, y) - G.pValue(lg.ctx, x)), all = b.open[meta.id + ":" + kind];
        return `<fieldset class="xt-col"><legend>${xtCrest(key)}<span>${title}</span>${picked.length ? `<small class="xt-n">${picked.length}</small>` : ""}</legend><div class="xt-list${all ? "" : " cut"}">${ids.map((id) => xtRow(Object.assign({ id: meta.id }, lg), id, kind, picked)).join("")}</div>${ids.length > 8 && !all ? `<button type="button" class="xt-all" data-xall="${esc(meta.id + ":" + kind)}">Show all ${ids.length}</button>` : ""}${more(team, kind)}</fieldset>`; };
      const need = sel.give.length || sel.get.length ? X().need(Object.assign({}, lg, { from: mine, to: theirs }), sel).from : 0;
      sel.drop = sel.drop.filter((id) => lg.L.rosters[mine].includes(id) && !sel.give.includes(id)).slice(0, need);
      const drops = need ? `<fieldset class="xt-drop"><legend>Your roster would be ${need} over: pick ${need} to drop <small>${sel.drop.length} of ${need}</small></legend><div class="xt-list">${lg.L.rosters[mine].filter((id) => !sel.give.includes(id) && lg.ctx.byId[id]).sort((x, y) => G.pValue(lg.ctx, x) - G.pValue(lg.ctx, y)).map((id) => xtRow(Object.assign({ id: meta.id }, lg), id, "drop", sel.drop, "dr")).join("")}</div></fieldset>` : "";
      const n = sel.give.length + sel.get.length + sel.pgive.length + sel.pget.length + (sel.fgive ? 1 : 0) + (sel.fget ? 1 : 0);
      return `<section class="xt-sport sp-${esc(meta.sport)}${n ? " used" : ""}"><h3>${icon(meta.sport, "sp-ic")}<span>${esc(sportShort(meta.sport))}</span>${n ? `<small class="xt-in">In the deal</small>` : ""}</h3><div class="xt-cols">${col(mine, "give", sel.give, "You send", xtMe())}${col(theirs, "get", sel.get, `${esc(other.name.replace(/ \(bot\)$/, ""))} sends`, b.to)}</div>${drops}</section>`;
    }).join("");
    const used = xtUsed();
    // the deal so far, both ways, sport by sport
    const sumSide = (kind) => xtShared(b.to).flatMap((meta) => {
      const lg = xt.lgs[meta.id], sel = b.sel[meta.id]; if (!lg || !sel) return [];
      const pk = kind === "give" ? "pgive" : "pget", fk = kind === "give" ? "fgive" : "fget", ex = X().extras(lg, kind === "give" ? xtSeat(meta, xtMe()).team : xtSeat(meta, b.to).team);
      return sel[kind].map((id) => xtChip(meta.sport, esc(xtPlayer(lg, id).n))).concat(sel[pk].map((id) => xtChip(meta.sport, esc(((ex.picks || []).find((q) => q.id === id) || {}).n || "Draft pick"))), sel[fk] ? [xtChip(meta.sport, `$${sel[fk]} waiver budget`)] : []);
    });
    const dropsAll = xtShared(b.to).flatMap((meta) => { const lg = xt.lgs[meta.id], sel = b.sel[meta.id]; return lg && sel ? sel.drop.map((id) => xtChip(meta.sport, esc(xtPlayer(lg, id).n), "dr")) : []; });
    const give = sumSide("give"), get = sumSide("get");
    const summary = `<div class="xt-sum"><div class="xt-sumc"><h4>You send</h4><ul>${give.join("") || `<li class="ps">Nothing yet</li>`}</ul></div><span class="xt-arr" aria-hidden="true">⇄</span><div class="xt-sumc"><h4>You get</h4><ul>${get.join("") || `<li class="ps">Nothing yet</li>`}</ul></div>${dropsAll.length ? `<div class="xt-sumd"><h4>You drop</h4><ul>${dropsAll.join("")}</ul></div>` : ""}<p class="xt-sports ps">${used >= 2 ? `${used} sports in the deal` : `${used} sport${used === 1 ? "" : "s"} so far: a cross-sport trade needs two or more`}</p></div>`;
    return `<div class="xt-build">${pick}${sports}${summary}
      <div class="fl"><div class="fl-l"><label for="xt-note">A note <small>optional</small></label></div><input id="xt-note" type="text" maxlength="200" value="${esc(b.note)}"></div>
      <p class="ps">Pick something in at least two sports: players, and draft picks or waiver budget where that sport's league trades them. ${xtBot(b.to) ? `${esc(other.name)} answers right away, by what it gets against what it gives up (its own drops count). If it says yes, every sport's half goes through at once.` : `${esc(other.name)} gets the offer; if they accept, every sport's half goes through at once, with no veto window.`}</p>
      ${b.why ? `<p class="cl-why" role="alert">${esc(b.why)}</p>` : ""}
      <div class="row xt-act"><button type="button" class="btn go" data-xa="send"${used < 2 || xt.busy === "send" ? " disabled" : ""}>${xt.busy === "send" ? "Checking it…" : xtBot(b.to) ? "Offer it" : "Send the offer"}</button><button type="button" class="btn" data-xa="close">Cancel</button></div></div>`;
  }
  function xtHtml(v) {
    if (xt.v !== v) { xt.v = v; if (xt.trades == null) setTimeout(xtLoad, 0); }
    if (xtLive().length < 2) return "";                     // nothing to trade across until two sports have drafted
    const list = xt.trades || [], open = list.filter((t) => t.status === "pending" || t.status === "accepting"), past = list.filter((t) => !open.includes(t)).slice(0, 8);
    const body = xt.build ? xtBuilder() : `${xt.err ? `<p class="cl-why">${esc(xt.err)}</p>` : ""}${xt.trades == null ? `<p class="ps" style="margin:0">Loading…</p>` : !list.length ? `<p class="ps" style="margin:0">None yet. Send a basketball player one way and a football player the other: both halves go through together, or neither does.</p>` : ""}
      ${open.map(xtCard).join("")}${past.length ? `<details class="xt-past"${open.length ? "" : " open"}><summary>Earlier trades (${past.length})</summary>${past.map(xtCard).join("")}</details>` : ""}`;
    return `<div class="card xt"><div class="hd"><h2>Cross-sport trades</h2>${xt.build ? "" : `<button type="button" class="btn go" data-xa="new">Propose a trade</button>`}</div><div class="bd">${body}</div></div>`;
  }
  // open the leagues a trade touches (or two managers share), fresh each time: rosters move
  async function xtOpen(metas) { for (const m of metas) xt.lgs[m.id] = await X().open(m.id); }
  // a trade with a bot: its drops picked, its answer by value, and a yes carried out in every sport from this page
  async function xtBotTrade(b, metas, legs) {
    const team = Number(b.to.slice(4)), lgs = {};
    for (const m of metas) { const lg = Object.assign({}, xt.lgs[m.id], { from: xtSeat(m, xtMe()).team, to: team }); lgs[m.id] = lg; }
    for (const leg of legs) leg.dropsTo = X().botDrops(lgs[leg.league], leg).map((id) => xtPlayer(lgs[leg.league], id));
    const a = X().botAnswer(lgs, legs), name = xtSeat(metas[0], b.to).manager;
    const log = (status, why) => C.rpc("fk_club_trade_bot", { p_club: xt.v.id, p_team: team, p_legs: legs, p_note: b.note || "", p_status: status, p_why: why || "" }).catch(() => null);
    if (!a.accept) { await log("rejected", a.why); xt.busy = ""; b.why = `${name} says no. ${a.why}`; xtLoad(); return; }
    const r = await X().run({ id: Date.now(), legs }, (id) => ({ from: lgs[id].from, to: team }), { note: `Cross-sport trade with ${name}` });
    if (!r.ok) { await log("failed", r.why); xt.busy = ""; b.why = r.why; xtLoad(); return; }
    await log("done", "");
    xt.build = null; xt.busy = ""; xt.trades = null; hubReset(); U.toast(`${name} said yes. Every sport's half went through.`);
    await render();
  }
  async function xtAct(k, el) {
    const id = el.dataset.id ? Number(el.dataset.id) : null, t = id != null ? (xt.trades || []).find((x) => x.id === id) : null;
    const set = (status, why, legs) => C.rpc("fk_club_trade_set", { p_id: id, p_status: status, p_why: why || "", p_legs: legs || null }).catch((e) => ({ error: e.message }));
    if (k === "new") { xt.build = { to: "", sel: {}, open: {}, note: "", why: "", loading: false }; xt.take = null; return xtDraw(); }
    if (k === "close") { xt.build = null; return xtDraw(); }
    if (k === "repick" && xt.build) { xt.build.picking = true; return xtDraw(); }
    if (k === "untake") { xt.take = null; return xtDraw(); }
    if (k === "cancel" || k === "reject") { const r = await set(k === "cancel" ? "cancelled" : "rejected"); if (!r || r.error) U.toast((r && r.error) || "Couldn't do that.", true); return xtLoad(); }
    if (k === "send") {
      const b = xt.build; b.why = ""; b.note = ($("#xt-note") || {}).value || "";
      const metas = xtShared(b.to).filter((m) => xtAny(b.sel[m.id]));
      xt.busy = "send"; xtDraw();
      try {
        const legs = [];
        for (const m of metas) {
          const lg = xt.lgs[m.id], x = b.sel[m.id], mine = xtSeat(m, xtMe()).team, theirs = xtSeat(m, b.to).team;
          const leg = { league: m.id, sport: m.sport, give: x.give.map((q) => xtPlayer(lg, q)), get: x.get.map((q) => xtPlayer(lg, q)), dropsFrom: x.drop.map((q) => xtPlayer(lg, q)), dropsTo: [] };
          // draft picks ride with their labels, as players do with their names; waiver budget is dollars
          const ex = { give: X().extras(lg, mine), get: X().extras(lg, theirs) }, named = (list, from) => list.map((k) => from.picks.find((q) => q.id === k)).filter(Boolean);
          if (x.pgive.length) leg.pickGive = named(x.pgive, ex.give); if (x.pget.length) leg.pickGet = named(x.pget, ex.get);
          if (x.fgive > 0) leg.faabGive = x.fgive; if (x.fget > 0) leg.faabGet = x.fget;
          // would it go through? (their drops come when they accept, so "they have to drop" isn't a no)
          const c = X().check(Object.assign({}, lg, { from: mine, to: theirs }), leg, Date.now());
          if (!c.ok && !c.needDrops) throw new Error(`${sportShort(m.sport)}: ${c.why}.`);
          legs.push(leg);
        }
        if (xtBot(b.to)) return await xtBotTrade(b, metas, legs);
        const r = await C.rpc("fk_club_trade_offer", { p_club: xt.v.id, p_to: b.to, p_legs: legs, p_note: b.note });
        if (!r || r.error) throw new Error((r && r.error) || "Couldn't send the offer.");
        xt.build = null; xt.busy = ""; U.toast("Offer sent."); return xtLoad();
      } catch (e) { xt.busy = ""; b.why = e.message; return xtDraw(); }
    }
    if (!t) return;
    if (k === "accept") {
      xt.busy = "t" + id; xtDraw();
      try {
        await xtOpen(t.legs.map((g) => ({ id: g.league })));
        const need = {}, drops = {};
        for (const g of t.legs) { const lg = xt.lgs[g.league]; need[g.league] = lg.L.trades.some((x) => x.xs === id && x.status === "accepted") ? 0 : X().need(Object.assign({}, lg, xtTeams(t)(g.league)), g).to; drops[g.league] = X().ids(g.dropsTo).slice(0, need[g.league]); }
        xt.take = { id, need, drops, why: "" };
      } catch (e) { U.toast(e.message, true); }
      xt.busy = ""; return xtDraw();
    }
    if (k === "confirm") {
      const take = xt.take;
      const legs = t.legs.map((g) => Object.assign({}, g, { dropsTo: (take.drops[g.league] || []).map((q) => xtPlayer(xt.lgs[g.league], q)) }));
      xt.busy = "t" + id; take.why = ""; xtDraw();
      const trade = Object.assign({}, t, { legs }), line = X().words(legs, t.fromName, t.toName);
      const note = `Cross-sport trade in ${xt.v.name}. ${line}`.slice(0, 300);
      const hold = await set("accepting", "", legs);
      if (!hold || hold.error) { xt.busy = ""; take.why = (hold && hold.error) || "Couldn't start the trade."; xtDraw(); return xtLoad(); }
      let r;
      try {
        r = await X().run(trade, xtTeams(t), { note, events: (lg) => [{ team: lg.from, kind: "trade", subject: `${xt.v.name}: your cross-sport trade with ${t.toName} went through`, body: line + "." }] });
      } catch (e) { r = { ok: false, why: e.message }; }
      if (r.ok) {
        await set("done");
        for (const g of legs) C.rpc("fk_post", { p_id: g.league, p_body: `Cross-sport trade in ${xt.v.name}: ${line}.`.slice(0, 500) }).catch(() => null);
        xt.take = null; xt.busy = ""; xt.trades = null; U.toast("Trade made.");
        return render();                                        // the table and the rosters moved
      }
      await set(r.partial ? "failed" : "pending", r.partial ? r.why : "");
      xt.busy = ""; take.why = r.why + (r.partial ? "" : " Nothing was changed.");
      if (r.partial) xt.take = null;
      return xtLoad();
    }
  }
  // the invite: a name, and you have a team in every sport
  function clubJoinCard(v) {
    const names = (v.sports || []).slice().sort((a, b) => Object.keys(S.ALL).indexOf(a) - Object.keys(S.ALL).indexOf(b)).map(sportShort);
    const u = C.user(), guess = (prof && prof.name) || ((u && u.email ? u.email.split("@")[0] : "") || "").replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 24);
    if (!v.open) return fail(`Every team in ${v.name} has a manager.`);
    return `<div class="su"><form id="club-join"><div class="nl-band si-band jn-band"><div class="nl-bi"><p class="jn-kick">You're invited</p><h1 class="disp">${esc(v.name)}</h1>
        <p>An all-sport league: ${esc(names.join(", "))}. ${v.teams} managers, ${v.open} open. Join once and you have a team in ${names.length === 2 ? "both" : "every"} sport.</p></div></div>
      <div class="nl-ess jn-body"><div class="fl"><div class="fl-l"><label for="cj-name">Your name</label></div><input id="cj-name" type="text" maxlength="24" required value="${esc(guess)}" autocomplete="name"></div>
        <div><button class="btn go" type="submit">Join ${names.length === 2 ? "both leagues" : `all ${names.length} leagues`}</button></div></div></form></div>`;
  }
  // the all-sport leagues you're in, above the list: one card each, to the overall table
  function clubStrip(mine) {
    const by = {};
    for (const l of mine) if (l.club) { const c = (by[l.club] = by[l.club] || { id: l.club, name: l.clubName || "All-sport league", slug: l.clubSlug, sports: [], parts: [] }); c.sports.push(l.sport); c.parts.push(l); }
    const list = Object.values(by);
    if (!list.length) return "";
    const order = (a, b) => Object.keys(S.ALL).indexOf(a) - Object.keys(S.ALL).indexOf(b);
    const line = (l) => `${sportShort(l.sport)}: ${clubStatus(l).replace(/^[A-Z]/, (x) => x.toLowerCase())}`;
    return `<h2 class="lg-grp"><span>All-sport leagues</span></h2><div class="lgl">${list.map((c) => `<a class="card lgc cl-card" href="${c.slug ? `/fantasy/${esc(c.slug)}` : `/fantasy/leagues/?club=${esc(c.id)}`}"><span class="cl-ics">${c.sports.sort(order).map((k) => icon(k, "sp-ic")).join("")}</span>
      <span class="lgc-m"><b class="lgc-n">${esc(c.name)}</b><small>${esc(c.parts.sort((a, b) => order(a.sport, b.sport)).map(line).join(" · "))}</small><span class="lgc-chips"><span class="lgc-st on">Overall table</span></span></span><span class="lgc-go" aria-hidden="true">→</span></a>`).join("")}</div>`;
  }

  app.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.id === "club-new") return makeClub();
    if (f.id === "club-join") {
      const btn = f.querySelector("button[type=submit]"); if (btn) btn.disabled = true;
      const r = await C.rpc("fk_club_join", { p_id: clubId, p_invite: joinCode, p_manager: $("#cj-name").value }).catch((err) => ({ error: err.message }));
      if (!r || r.error) { if (btn) btn.disabled = false; U.toast((r && r.error) || "Couldn't join.", true); return; }
      location.href = `/fantasy/leagues/?club=${encodeURIComponent(clubId)}`;
      return;
    }
    if (f.id === "keep-team") {
      const email = f.querySelector("input").value, b = f.querySelector("button");
      b.disabled = true; b.textContent = "One moment…";
      try { await C.addEmail(email, location.href.split("#")[0]); keepSent = email.trim(); render(); }
      catch (err) { b.disabled = false; b.textContent = "Keep my team"; U.toast(err.message, true); }
      return;
    }
    if (f.id === "pw-in" || f.id === "pw-up" || f.id === "pw-forgot" || f.id === "pw-new") {
      const v = (id) => { const el = $("#" + id); return el ? el.value : ""; };
      const vals = { login: v("pi-login"), pw: v("pi-pw"), user: v("pu-user"), email: v("pu-email"), upw: v("pu-pw"), flogin: v("pf-login"), npw: v("pn-pw") };
      const btn = f.querySelector("button[type=submit]"); if (btn) { btn.disabled = true; btn.dataset.was = btn.textContent; btn.textContent = "One moment…"; }
      const done = () => { if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = btn.dataset.was; } };
      try {
        if (f.id === "pw-in") { await C.passwordSignIn(vals.login, vals.pw); prof = null; }
        else if (f.id === "pw-up") { const r = await C.signUp({ username: vals.user, email: vals.email, password: vals.upw, back: back() }); if (r.confirm) confirmTo = r.email; else prof = null; }
        else if (f.id === "pw-forgot") { await C.resetPassword(vals.flogin, back()); resetTo = vals.flogin.trim(); }
        else { await C.setPassword(vals.npw); recovery = false; U.toast("Password saved. You're signed in."); }
      } catch (err) { done(); U.toast(err.message, true); return; }
      render();
      return;
    }
    if (f.id === "signin") {
      const email = $("#si-email").value;
      busy = true;
      try { await C.signIn(email, back()); sent = email.trim(); } catch (err) { busy = false; render().then(() => U.toast(err.message, true)); return; }
      busy = false; render();
    } else if (f.id === "join") {
      const t = f.querySelector("input[name=team]:checked");
      if (!t) { U.toast("Pick a team", true); return; }
      const r = await C.rpc("fk_join", { p_id: joinId, p_invite: joinCode, p_team: Number(t.value), p_manager: $("#j-name").value }).catch((err) => ({ error: err.message }));
      if (r.error) { U.toast(r.error, true); return; }
      const tn = $("#j-team").value.trim();
      if (tn) await C.rpc("fk_team_name", { p_id: joinId, p_name: tn }).catch(() => null);
      location.href = `/fantasy/league/?id=${encodeURIComponent(joinId)}`;
    } else if (f.id === "cojoin") {
      const r = await C.rpc("fk_co_join", { p_id: joinId, p_code: coCode, p_manager: $("#cj-name").value }).catch((err) => ({ error: err.message }));
      if (r.error) { U.toast(r.error, true); return; }
      location.href = `/fantasy/league/?id=${encodeURIComponent(joinId)}`;
    } else if (f.id === "new") makeLeague();
  });
  /* ---------- presets: a starting point for the whole form, then change anything ---------- */
  // the Chaos pack, one tap in Twists: Robin Hood and Kingslayer (with FAAB waivers), and a mystery packages draft
  function chaosPack() {
    Object.assign(form, { waivers: "faab", twOpen: true });
    RL.turnOn(form, "robinOn"); form.crownOn = 1;
    if (["snake", "linear", "3rr"].includes(form.type)) form.type = "mystery";
    derive();
  }

  // a league type, from the cards or the season / one week choice
  function setKind(k) {
    form.kind = k;
    if (k === "dynasty" || k === "keeper") form.kStay = k === "dynasty" ? "all" : "some";
    if (k === "dynasty") { form.robinOn = 0; form.conqOn = 0; }
    if (!formatFits(formatOf())) { form.vampOn = 0; form.season = oneWeek() ? (form.teams > 2 ? "allplay" : "h2h") : "h2h"; }
    if (!oneWeek() && form.teams === 2) form.teams = 4;
    if (oneWeek() && !WEEK_OK.includes(form.season)) form.season = form.teams > 2 ? "allplay" : "h2h";
    if (oneWeek()) { form.vampOn = 0; form.median = 0; loadSlates(); }
    derive();
    form.open = form.kind === "redraft" || oneWeek() ? {} : { carry: 1 };
  }
  // one week starts fast: everyone vs everyone for a group, a short pick clock, the whole week's games
  function oneWeekDefaults() {
    if (!form.wkSet) { form.wkSet = 1; if (form.teams > 2) form.season = "allplay"; if (form.clock === 90) form.clock = 30; form.slKind = form.slKind || "full"; }
  }
  // redraw the form and put focus back where it was
  const redraw = (focusId) => render().then(() => { const el = focusId && (document.getElementById(focusId) || (focusId.startsWith("n-pick-") && $(`.su [data-${focusId.split("-")[2]}="${focusId.split("-").slice(3).join("-")}"]`))); if (el && !el.disabled) el.focus({ preventScroll: true }); });
  // the twists stay open or closed across redraws
  app.addEventListener("toggle", (e) => { if (e.target && e.target.id === "nl-tw") form.twOpen = e.target.open; if (e.target && e.target.id === "nl-custom") form.customize = e.target.open; }, true);
  app.addEventListener("click", (e) => {
    if (!e.target.closest(".su")) return;
    const preset = e.target.closest("[data-launch-template]");
    if (preset) { grab(); usePreset(preset.dataset.launchTemplate); redraw(); return; }
    if (e.target.closest("[data-full-custom]")) { grab(); form.customize = true; presetChoice = "custom"; render().then(() => { const d = $("#nl-custom"); if (d) { d.open = true; d.scrollIntoView({ block: "start", behavior: "smooth" }); } }); return; }
    if (e.target.closest("[data-import-league]")) { grab(); importDialog(); return; }
    if (e.target.closest("[data-import-clear]")) { imported = null; redraw(); return; }
    if (e.target.closest("[data-save-rules]")) {
      grab();
      const rules = E.rulesOf(form);
      U.dialog(`<h3>Save your rule set</h3><p class="ps">Keep this setup on this device. You can also copy a setup link for friends.</p><form><label for="rule-name">Rule set name</label><input id="rule-name" name="title" maxlength="50" required value="${esc((S[form.sport].short || form.sport) + " · " + (DRAFT_SHORT[form.type] || form.type))}"><div class="acts"><button class="btn" type="button" data-close>Cancel</button><button class="btn go">Save rules</button></div></form>`, (fd) => { const name = String(fd.get("title") || "").trim(); if (!name) return false; const all = templates.get("all", []).filter((t) => !(t.name === name && t.rules && t.rules.sport === rules.sport)); all.unshift({ name, rules }); templates.set("all", all.slice(0, 20)); render(); U.toast("Rule set saved on this device."); });
      return;
    }
    if (e.target.closest("[data-share-rules]")) {
      grab(); const q = new URLSearchParams({ rules: E.encode(form) }), url = `${location.origin}/fantasy/leagues/?${q}`;
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => U.toast("Setup link copied. It shares rules only."), () => U.dialog(`<h3>Your setup link</h3><textarea rows="5" readonly style="width:100%">${esc(url)}</textarea><div class="acts"><button class="btn" data-close>Close</button></div>`)); return;
    }
    if (e.target.closest("[data-plmatch]")) {
      grab(); const k = form.sport;
      plPool(k).then((pool) => {
        const r = S.matchNames(pool, form.plText || ""), had = new Set(form.plIds);
        form.plFound = (form.plFound || []).concat(r.found.filter((f) => !had.has(f.id)).map((f) => ({ id: f.id, n: f.n, t: f.t })));
        form.plIds = form.plFound.map((f) => f.id); form.plMissed = r.missed; if (r.found.length) form.plText = "";
        U.toast(r.found.length ? `Matched ${r.found.length} player${r.found.length === 1 ? "" : "s"}${r.missed.length ? `, ${r.missed.length} not found` : ""}.` : "No names matched.");
        redraw();
      }).catch(() => U.toast("The player pool didn't load. Try again."));
      return;
    }
    if (e.target.closest("[data-plclear]")) { grab(); Object.assign(form, { plIds: [], plFound: [], plMissed: [] }); redraw(); return; }
    const plx = e.target.closest("[data-plx]");
    if (plx) { grab(); form.plFound = (form.plFound || []).filter((f) => f.id !== plx.dataset.plx); form.plIds = form.plFound.map((f) => f.id); redraw(); return; }
    const sxb = e.target.closest("[data-sxa]");
    if (sxb) { grab(); if (SX.act(sxOf(), form.sport, sxb)) redraw(); return; }
    const row = e.target.closest("[data-row]");
    if (row) { grab(); const k = row.dataset.row; form.open = form.open[k] ? {} : { [k]: 1 }; render().then(() => { const h = $(`.su [data-row="${k}"]`); if (h) { h.focus({ preventScroll: true }); const r = h.getBoundingClientRect(); if (r.top < 70 || r.top > innerHeight - 160) h.scrollIntoView({ block: "start", behavior: "smooth" }); } }); return; }
    if (e.target.closest("[data-pack]")) { grab(); chaosPack(); redraw(); return; }
    const md = e.target.closest("[data-mode]");
    if (md) { grab(); const k = md.dataset.mode === "week" ? "week" : form.lastKind || "redraft"; if (k === "week") oneWeekDefaults(); else if (S.ALL[form.sport] && S.ALL[form.sport].dailyOnly) { form.sport = "nba"; form.lineup = ""; form.bench = null; form.scoring = ""; } setKind(k); redraw(`n-pick-mode-${md.dataset.mode}`); return; }
    const ty = e.target.closest("button[data-type]");
    if (ty) { grab(); form.type = ty.dataset.type; if (form.type === "elephant") form.open = { draft: 1 }; derive(); redraw(`n-pick-type-${form.type}`); return; }
    const sk = e.target.closest("[data-slkind]");
    if (sk) { grab(); form.slKind = sk.dataset.slkind; if (form.slKind === "custom" && !(form.slGames || []).length && slWeek()) form.slGames = SL.open(slWeek()).slice(0, 3).map((g) => g.id); derive(); redraw(`n-pick-slkind-${form.slKind}`); return; }
    const so = e.target.closest("[data-slone]");
    if (so) { grab(); form.slOne = so.dataset.slone; derive(); redraw(); return; }
    const sg = e.target.closest("[data-slg]");
    if (sg) { grab(); const id = sg.dataset.slg, cur = new Set(form.slGames || []); if (cur.has(id)) cur.delete(id); else cur.add(id); form.slGames = [...cur]; derive(); redraw(); return; }
    const kd = e.target.closest("[data-kind]");
    if (kd) { grab(); const k = kd.dataset.kind === "keeper" && form.kind === "dynasty" ? "dynasty" : kd.dataset.kind; form.lastKind = k; setKind(k); redraw(`n-pick-kind-${k === "dynasty" ? "keeper" : k}`); return; }
    const fm = e.target.closest("[data-format]");
    if (fm) { grab(); pickFormat(fm.dataset.format); derive(); if (fm.dataset.format === "vampire") form.open = { vampire: 1 }; redraw(`n-pick-format-${fm.dataset.format}`); return; }
    const st = e.target.closest("[data-stp]");
    if (st) {
      grab();
      const f = st.dataset.stp, inp = st.parentNode.querySelector("input[type=hidden]"), vals = inp.dataset.vals.split(",").map(Number);
      const i = Math.min(vals.length - 1, Math.max(0, vals.indexOf(Number(inp.value)) + Number(st.dataset.d)));
      if (f.startsWith("pm_")) form.posMax[f.slice(3)] = vals[i]; else form[f] = vals[i];
      derive();
      if (f === "proRounds" && !devyOn() && form.taxi > 5) form.taxi = 5;
      if (f === "weeks" && form.deadline != null && form.deadline >= form.weeks) form.deadline = null;
      redraw(st.id);
      return;
    }
    const set = e.target.closest("[data-set]");
    if (set) { grab(); form[set.dataset.set] = Number(set.dataset.v); redraw(); return; }
    const cs = e.target.closest("[data-catset]");
    if (cs) {
      grab();
      const p = (S.CAT_PRESETS[form.sport] || []).find((x) => x.k === cs.dataset.catset);
      if (p) { form.cats = p.cats.slice(); form.scoring = "cc"; }
      render().then(() => { const back = $(`.su [data-catset="${cs.dataset.catset}"]`); if (back) back.focus(); });
      return;
    }
    const cf = e.target.closest("[data-conf]");
    if (cf) {
      grab(); const k = cf.dataset.conf, cur = new Set(form.confs || []), rlWas = rlOk();
      if (!k) cur.clear();
      else if (k === "@power") { const P = powerOf(), was = P.every((c) => cur.has(c)) && cur.size === P.length; cur.clear(); if (!was) P.forEach((c) => cur.add(c)); }
      else if (cur.has(k)) cur.delete(k); else cur.add(k);
      form.confs = [...cur];
      // just the pool row and the summary line change, not the whole form (a full redraw of a college form is slow
      // on a phone, and these get tapped several times in a row)
      const body = $("#nr-pool"), sp = S[form.sport];
      // (unless team roulette just came in or out of reach: then the draft section changes too)
      if (body && sp && sp.college && rlOk() === rlWas) {
        body.innerHTML = confBody(sp);
        const v = $('.nr-h[data-row="pool"] .nr-v'); if (v) v.textContent = confLabel();
        const line = $(".nl-sum small"); if (line) line.textContent = values(sp).line;
        const back = $(`.su [data-conf="${k}"]`); if (back) back.focus();
        return;
      }
      render().then(() => { const back = $(`.su [data-conf="${k}"]`); if (back) back.focus(); });
      return;
    }
    const sc = e.target.closest("[data-scset]");
    if (sc) {
      grab(); form.scoring = sc.dataset.scset; form.cats = null;
      render().then(() => { const back = $(`.su [data-scset="${sc.dataset.scset}"]`); if (back) back.focus(); });
      return;
    }
    const cb = e.target.closest("[data-cat]");
    if (cb) {
      grab();
      if (form.scoring !== "cc") { form.cats = catsOn(S[form.sport]).slice(); form.scoring = "cc"; }
      const k = cb.dataset.cat, on = form.cats || [];
      form.cats = on.includes(k) ? on.filter((x) => x !== k) : on.concat(k);
      render().then(() => { const back = $(`.su [data-cat="${k}"]`); if (back) back.focus(); });
      return;
    }
    const b = e.target.closest("[data-preset], [data-lb]");
    if (!b) return;
    grab();
    const sp = S[form.sport], next = U.lineupStep(sp, lineupOf(sp), b);
    if (!next.length) { U.toast("A lineup needs at least one starter", true); return; }
    form.lineup = next.join(" ");
    render().then(() => { const back = b.dataset.lb ? $(`.su [data-lb="${b.dataset.lb}"][data-d="${b.dataset.d}"]`) : $(`.su [data-preset="${b.dataset.preset}"]`); if (back && !back.disabled) back.focus(); });
  });
  // sliders read out as they move; the league name shows on the summary as you type
  app.addEventListener("input", (e) => {
    const el = e.target;
    if (el.type === "range" && el.dataset.f && RANGE_FMT[el.dataset.f]) {
      const out = $(`.su [data-out="${el.dataset.f}"]`); if (out) out.textContent = RANGE_FMT[el.dataset.f](Number(el.value));
      el.style.setProperty("--pct", `${((el.value - el.min) / (el.max - el.min || 1)) * 100}%`);
    } else if (el.id === "n-name") { const t = $("#tk-name"); if (t) t.textContent = el.value || "Your league"; }
  });
  // waiver budget in a cross-sport trade: kept as it's typed, with no redraw (a redraw would take the tap that follows)
  app.addEventListener("input", (e) => {
    const el = e.target;
    if (!el.dataset || !el.dataset.xfaab || !xt.build) return;
    const max = Number(el.max) || 0, n = Math.min(max, X().cash(el.value));
    xtSel(xt.build, el.dataset.lg)[el.dataset.xfaab] = n;
    if (el.value !== "" && String(n) !== el.value) el.value = n || "";
    const send = $('[data-xa="send"]'); if (send && xt.busy !== "send") send.disabled = xtUsed() < 2;
  });
  app.addEventListener("change", async (e) => {
    // the cross-sport trade builder: who with, which players, which drops
    if ((e.target.id === "xt-to" || e.target.name === "xt-to") && xt.build) {
      const b = xt.build; if (b.to !== e.target.value) b.sel = {}; b.to = e.target.value; b.picking = false; b.why = "";
      if (b.to) { b.loading = true; xtDraw(); try { await xtOpen(xtShared(b.to)); } catch (err) { b.why = err.message; b.to = ""; } b.loading = false; }
      return xtDraw();
    }
    if (e.target.dataset.xsel && xt.build) {
      const sel = xtSel(xt.build, e.target.dataset.lg), list = sel[e.target.dataset.xsel], id = e.target.value, at = list.indexOf(id);
      const note = $("#xt-note"); if (note) xt.build.note = note.value;
      if (e.target.dataset.xsel[0] === "p") xt.build.open[e.target.dataset.lg + e.target.dataset.xsel] = true;     // the picks stay unfolded once you've used them
      if (e.target.checked && at < 0) list.push(id); else if (!e.target.checked && at >= 0) list.splice(at, 1);
      const y = scrollY; xtDraw(); scrollTo(0, y);
      return;
    }
    if (e.target.dataset.xtake && xt.take) {
      const lgid = e.target.dataset.xtake, list = xt.take.drops[lgid] || (xt.take.drops[lgid] = []), id = e.target.value, at = list.indexOf(id);
      if (e.target.checked && at < 0) { if (list.length >= (xt.take.need[lgid] || 0)) list.shift(); list.push(id); } else if (!e.target.checked && at >= 0) list.splice(at, 1);
      const y = scrollY; xtDraw(); scrollTo(0, y);
      return;
    }
    if (e.target.id === "saved-rules" && e.target.value !== "") {
      grab(); const t = templates.get("all", []).filter((x) => x.rules && x.rules.sport === form.sport)[+e.target.value];
      if (t) try { const r = E.decode(JSON.stringify({ v: 1, rules: t.rules }), S), keep = { name: form.name, me: form.me, team: form.team }; for (const key of Object.keys(form)) delete form[key]; Object.assign(form, JSON.parse(JSON.stringify(FORM_DEFAULTS)), r, keep, { customize: true }); presetChoice = "custom"; templateNote = `Loaded ${t.name}. Every rule is editable.`; templateError = ""; render(); } catch (err) { U.toast(err.message, true); }
      return;
    }
    // the scoring editor's numbers: read them and redo the preview, without redrawing under the cursor
    if (e.target.closest(".su") && e.target.dataset.sx) { grab(); schedulePreview(); const v = $(`.su [data-row="scoring"] .nr-v`); if (v) v.textContent = values(S[form.sport]).scoring; return; }
    // the sport row: All sports swaps in the all-sport form, and a sport picked there swaps Start a league back in.
    // What's typed carries over (the league's name and yours).
    if (e.target.name === "sport" && e.target.closest(".su") && (e.target.value === "all" || view === "club")) {
      const refocus = () => { const el = $(".nl-sports input:checked"); if (el) el.focus({ preventScroll: true }); };
      if (e.target.value === "all") {
        const keep = form.sport; grab(); form.sport = keep;
        if (!clubForm.name) clubForm.name = (form.name || "").slice(0, 34); if (!clubForm.me) clubForm.me = form.me || "";
        view = "club"; clubForm.why = ""; render().then(refocus); return;
      }
      clubGrab();
      const k = e.target.value;
      if (!S.ALL[k]) return;
      if (k !== form.sport) { form.sport = k; sportReset(); if (S.ALL[k].dailyOnly && !oneWeek()) { oneWeekDefaults(); setKind("week"); } }
      if (!form.name && clubForm.name) form.name = clubForm.name; if (!form.me && clubForm.me) form.me = clubForm.me;
      view = "new"; render().then(refocus); return;
    }
    // the draft time redraws too: the slate is cut from it
    if (!e.target.closest(".su") || !(e.target.name === "sport" || e.target.dataset.f || e.target.id === "n-dt" || e.target.id === "n-lk")) return;
    const was = { sport: form.sport, season: form.season, weeks: form.weeks };
    const twist = e.target.dataset.f && RL.byId[e.target.dataset.f] && e.target.type === "checkbox" ? e.target.dataset.f : null;
    if (e.target.dataset.f === "slWeek") form.slPeriod = "";
    grab();
    // devy stashes run deep: picking it opens a bigger taxi squad, and closing it trims one back
    if (e.target.dataset.f === "proPool") form.taxi = form.proPool === "devy" ? Math.max(form.taxi || 0, 6) : Math.min(form.taxi || 0, 5);
    if (twist && e.target.checked) {
      const off = RL.turnOn(form, twist);
      if (off.length) U.toast(`${off.map(RL.label).join(" and ")} switched off: one raid twist at a time.`);
    }
    // a shorter season can't keep a deadline past its end; go back to the default for the new length
    if (form.weeks !== was.weeks && form.deadline != null && form.deadline >= form.weeks) form.deadline = null;
    // a new sport starts from its own lineup; a new season format from its own budget
    // college hoops is one-day only
    if (form.sport !== was.sport && S.ALL[form.sport] && S.ALL[form.sport].dailyOnly && !oneWeek()) { oneWeekDefaults(); setKind("week"); }
    if (form.sport !== was.sport) sportReset();
    if (form.season !== was.season) form.faab = null;
    if (e.target.dataset.f === "stype") {
      const sp = S[form.sport], first = (t) => Object.keys(sp.scorings).find((k) => sp.scorings[k].type === t);
      form.scoring = form.stype === "cats" ? first("cats") || "cc" : first("points") || "cp"; form.cats = null;
    }
    redraw(e.target.id);
  });
  // the hidden list arriving from another device (assets/account.js): redraw the list it changes
  window.addEventListener("dsolar:sync", (e) => { if (((e.detail && e.detail.keys) || []).includes(HID_KEY) && document.querySelector(".lg-manage")) render(); });
  document.addEventListener("click", async (e) => {
    const xa = e.target.closest("[data-xa]");
    if (xa) { xtAct(xa.dataset.xa, xa); return; }
    const ca = e.target.closest("[data-ca]");
    if (ca) { clubAct(ca.dataset.ca, ca); return; }
    const cc = e.target.closest("[data-clubcopy]");
    const xal = e.target.closest("[data-xall]");
    if (xal && xt.build) { xt.build.open[xal.dataset.xall] = true; const y = scrollY; xtDraw(); scrollTo(0, y); return; }
    const ct = e.target.closest("a[data-ct]");
    if (ct && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      if (clubV && clubV.slug) { const to = clubHome(clubV, ct.dataset.ct); if (location.pathname + location.hash !== to) { history.pushState(null, "", to); hubDraw(); } }
      else if (location.hash !== "#" + ct.dataset.ct) location.hash = ct.dataset.ct;
      return;
    }
    if (cc) { const url = cc.dataset.clubcopy; (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => U.toast(cc.dataset.msg || "Invite link copied."), () => { const el = $(".cl-link"); if (el) { el.focus(); el.select(); } }); return; }
    const lh = e.target.closest("[data-lghide]");
    if (lh) { setHidden(lh.dataset.lghide, lh.dataset.on !== "1"); render(); return; }
    const ls = e.target.closest("[data-lgsport]");
    if (ls) { try { localStorage.setItem(LG_SPORT_KEY, ls.dataset.lgsport); } catch (err) { /* no storage */ } render().then(() => { const b = $(`[data-lgsport="${ls.dataset.lgsport}"]`); if (b) b.focus(); }); return; }
    const a = e.target.closest("[data-a]"), th = e.target.closest("button[data-theme]");
    if (th) { theme.toggle(); header(); return; }
    if (!a) return;
    const k = a.dataset.a;
    if (k === "out") { await C.signOut(); sent = null; prof = null; siMode = "password"; confirmTo = null; resetTo = null; recovery = false; render(); }
    else if (k === "profile") U.profileDialog(prof, async (v) => { const r = await C.rpc("fk_profile_set", { p_name: v.name, p_photo: v.photo }); if (r && r.ok) { prof = Object.assign({}, prof, { name: r.name, photo: v.photo, saved: true }); form.me = r.name; render(); } return r; });
    else if (k === "again") { sent = null; render(); }
    else if (k === "oauth") C.oauth(a.dataset.p, location.href.split("#")[0]);
    else if (k === "guest") { busy = true; render(); try { await C.guest(); prof = null; } catch (err) { guestErr = err.message; } busy = false; render(); }
    else if (k === "si-mode") { siMode = a.dataset.m; confirmTo = null; resetTo = null; sent = null; render().then(() => { const el = $(".si-card input:not([type=hidden])"); if (el) el.focus(); }); }
    else if (k === "si-show") { const el = document.getElementById(a.dataset.for); if (el) { const show = el.type === "password"; el.type = show ? "text" : "password"; a.textContent = show ? "Hide" : "Show"; a.setAttribute("aria-label", show ? "Hide password" : "Show password"); } }
    else if (k === "account") accountDialog();
    else if (k === "pw-skip") { recovery = false; render(); }
    else if (k === "resend") { try { await C.signIn(sent, back()); U.toast("Sent again."); } catch (err) { U.toast(err.message, true); } }
    else if (k === "new") { view = "new"; waiting = false; render(); }
    else if (k === "list") { view = "list"; render(); }
    else if (k === "slates-retry") { delete slatesFor[form.sport]; slatesAsked[form.sport] = false; render(); }
  });
  // a sign-in link opened in this same tab only changes the hash
  window.addEventListener("hashchange", () => { const l = C.fromLink(); if (l) { sent = null; confirmTo = null; resetTo = null; if (l.recovery) recovery = true; if (l.error) U.toast(l.error, true); render(); } });
  // the all-sport hub's tabs are the page's hash (#table, #teams, ...): switching one redraws the hub, nothing else
  window.addEventListener("hashchange", () => { if (clubV && $("#cl-body")) hubDraw(); });
  window.addEventListener("popstate", () => { if (clubV && $("#cl-body")) hubDraw(); });
  render().catch((e) => page(fail(e.message)));
})();

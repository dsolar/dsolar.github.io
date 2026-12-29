/* The combined draft room of an all-sport league (/fantasy/club-draft/?club=<id>): every sport's players in one draft
   (fantasy-kit/multi.js), run in the shared draft room (ui.js room) the way a league's own draft room runs.

   The draft lives with the all-sport league (fk_club_draft, fk_club_draft_save, tools/fantasykit_clubs.sql). Every
   page runs the same rules and saves with the version it read; a page that loses the race takes the saved copy. Bots
   and expired clocks move on whichever page is open. When the last pick is in, a page hands each sport's league its
   picks (multi.js handOff, saved there with fk_save); a sport out of season holds them until its season starts. */
(function () {
  "use strict";
  const { sports: S, value: V, draft: F, ui: U, cloud: C, multi: M } = window.FK;
  const { esc, $ } = U;
  U.theme("fk-lab");
  const clubId = new URLSearchParams(location.search).get("club");
  const now = () => (C.now ? C.now() : Date.now());
  const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
  const json = (f) => fetch(f, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  let info = null, D = null, version = 0, sport = null, players = null, room = null, inflight = false, dirty = false, handing = false;
  const back = () => `/fantasy/leagues/?club=${encodeURIComponent(clubId)}`;
  const fatal = (msg, more) => { document.body.classList.remove("fk-room"); $("#app").innerHTML = `<div class="wrap page"><div class="banner loss" role="alert"><b>${esc(msg)}</b> ${more || ""}</div><p><a class="btn" href="${esc(clubId ? back() : "/fantasy/leagues/")}">${clubId ? "Back to the league" : "Go to my leagues"}</a></p></div>`; };

  async function boot() {
    if (!clubId) return fatal("This page needs an all-sport league link.", "It opens from the draft link inside an all-sport league.");
    if (!C.user()) return fatal("Sign in to join the draft.", `<a href="/fantasy/leagues/?club=${encodeURIComponent(clubId)}">Sign in</a>`);
    const v = await C.rpc("fk_club_draft", { p_id: clubId, p_since: null }).catch((e) => ({ error: e.message }));
    if (!v || v.error) return fatal((v && v.error) || "Couldn't load the draft.");
    if (!v.draft) return fatal(`${v.name} drafts each sport in its own draft room.`, `<a href="${esc(back())}">See its leagues</a>`);
    take(v);
    document.title = `${info.name} combined draft | Draft Lab`;
    // each sport's players, valued for that sport's own league (its lineup, bench and scoring)
    const parts = [];
    for (const s of D.multi.sports) {
      const data = await json(`data/${s.key}.json`);
      if (!data || !Array.isArray(data.players)) return fatal(`Couldn't load the ${M.NAMES[s.key] || s.key} players.`, "Reload the page to try again.");
      const sp = S.attach(Object.assign({}, S[s.key]), data), list = data.players.map((p) => Object.assign({}, p));
      V.evaluate(sp, list, { teams: D.teams.length, lineup: s.lineup, bench: s.bench, scoring: s.scoring });
      parts.push({ key: s.key, sport: sp, players: list, lineup: s.lineup, bench: s.bench });
    }
    const c = M.combine(parts);
    sport = c.sport; players = c.players;
    mount();
    setInterval(pull, 2500);
    if (D.phase === "done") handOff();
  }
  function take(v) {
    info = { name: v.name, me: v.me, commish: !!v.commish, seats: v.seats || {}, leagues: v.leagues || [] };
    if (v.version != null) version = v.version;
    if (v.draft) {
      D = v.draft;
      // the managers who've joined since the draft was set up: their names on their teams
      D.teams.forEach((t, i) => { if (info.seats[i] != null && !t.owner) t.owner = info.seats[i]; });
    }
  }

  // a page drives the draft (bots, expired clocks) when it's the commissioner's, or when a pick is overdue
  function driveOk() {
    if (!D) return false;
    if (D.phase === "setup" && D.startAt) return now() >= D.startAt;
    if (D.phase !== "live") return false;
    if (info.commish || D.paused) return !D.paused || !!D.hold;
    const c = F.onClock(D, now());
    if (!c) return false;
    const bot = F.isBot(D.teams[c.team]), at = bot ? D.clockStart + D.botDelay : c.deadline;
    return now() > at + 4000;
  }

  function mount() {
    document.body.classList.add("fk-room");
    $("#top").innerHTML = "";
    $("#app").innerHTML = `<div id="room"></div>`;
    room = U.room({
      el: $("#room"), sport, players, draft: () => D, save: () => push(), me: () => info.me, now,
      get commish() { return info.commish; }, get drive() { return driveOk(); },
      brand: { name: "Draft Lab", mark: `<img src="mark.svg" alt="">` },
      exit: { href: back(), label: info.name },
      tools: () => `<a class="btn sm ghost" href="${esc(back())}">League</a>`,
      extra: () => (D.phase === "done" ? `<span class="ps">${handing ? "Handing each sport its rosters…" : "Every sport's rosters are in its league."}</span>` : `<span class="ps">${esc(D.multi.sports.map((s) => `${M.NAMES[s.key] || s.key} ${s.size}`).join(" · "))} per team</span>`),
    });
  }

  // save with the version this page read; if someone saved first, take theirs (the room redraws from it)
  function push() { dirty = true; if (!inflight) flush(); }
  async function flush() {
    if (!dirty) return;
    dirty = false; inflight = true;
    const r = await C.rpc("fk_club_draft_save", { p_id: clubId, p_version: version, p_draft: D }).catch((e) => ({ error: e.message }));
    inflight = false;
    if (r && r.ok) { version = r.version; if (dirty) flush(); else if (D.phase === "done") handOff(); return; }
    if (r && r.error === "stale") { version = r.version; if (r.draft) { D = r.draft; take({ name: info.name, me: info.me, commish: info.commish, seats: info.seats, leagues: info.leagues }); } if (room) room.refresh(); return; }
    U.toast(`Couldn't save: ${(r && r.error) || "no connection"}. Trying again.`, true);
    dirty = true; setTimeout(flush, 4000);
  }
  async function pull() {
    if (D && D.phase === "done" && !D.multi.handed && !handing) handOff();
    if (inflight || dirty || !D) return;
    const v = await C.rpc("fk_club_draft", { p_id: clubId, p_since: version }).catch(() => null);
    if (!v || v.error || inflight || dirty) return;
    if (v.draft && v.version > version) { take(v); if (room) room.refresh(); if (D.phase === "done") handOff(); }
  }

  // the last pick is in: each sport's league gets its picks (once; a league that already has them is left alone)
  async function handOff() {
    if (handing || !D || D.phase !== "done" || D.multi.handed) return;
    handing = true; if (room) room.refresh();
    let ok = true;
    for (const s of D.multi.sports) {
      const lg = info.leagues.find((x) => x.sport === s.key);
      if (!lg) continue;
      for (let tries = 0; tries < 3; tries++) {
        const v = await C.rpc("fk_view", { p_id: lg.id, p_since: null }).catch(() => null);
        if (!v || v.error) { ok = false; break; }
        const Ds = M.handOff(D, v.draft, s.key, now());
        if (!Ds) break;                                      // already handed (another page did it)
        const r = await C.rpc("fk_save", { p_id: lg.id, p_version: v.version, p_draft: Ds, p_league: null, p_events: [] }).catch((e) => ({ error: e.message }));
        if (r && r.ok) break;
        if (!(r && r.error === "stale")) { ok = false; break; }
      }
    }
    handing = false;
    if (ok) { D.multi.handed = now(); push(); U.toast("The draft is done. Every sport's rosters are in its league."); }
    else U.toast("Some rosters didn't reach their leagues yet. This page will try again.", true);
    if (room) room.refresh();
  }

  boot().catch((e) => fatal(e.message));
})();

/* Fantasy Kit: shared leagues. Sign-in by emailed link (Supabase Auth) and calls to the league functions in
   tools/fantasykit_supabase.sql. Plain fetch, no client library.

   FK.cloud:
     user()                 { id, email } or null
     signIn(email, back)    emails a sign-in link that returns to `back` (a URL on this site)
     signUp({ username, email, password, back })  makes an account; { signedIn } or { confirm } (check your email)
     passwordSignIn(login, password)  a username or email and its password (usernames go through fk-login)
     resetPassword(login, back)       emails a link that comes back with { recovery: true } from fromLink()
     setPassword(password)  sets or changes the signed-in account's password
     signOut()
     oauth(provider, back)  signs in with Google or Apple (when providers() says it's on), back to `back`
     providers()            Promise of { google, apple, anonymous }: which outside sign-ins (and guest accounts) are on
     guest()                a guest account on this device (Supabase's anonymous sign-in), for joining from an invite
                            with just a name; user().guest says so
     addEmail(email, back)  turns a guest account into a lasting one: emails a link to confirm the address, after
                            which signing in with that email (link or Google) gets the same account and its teams
     token()                the signed-in user's access token, refreshed when it's about to run out
     fromLink()             call once on load: picks up the tokens a sign-in link brings back, or its error
     rpc(name, args)        calls a league function as the signed-in user (or as a guest)
     now()                  the server's clock, give or take a request
     slates(sport)          this week's games for one-week slates: { weeks }, or { weeks: [], error: true } when the
                            feed can't be reached (an outage, not an empty week)
   It also registers sw.js on every page, which keeps the app on this device for a bad connection (see sw.js). */
(function (root) {
  "use strict";
  const FK = (root.FK = root.FK || {});
  const BASE = "https://baxrczyufqbzrogftmyn.supabase.co";
  const KEY = "sb_publishable_brDXGevzcoI7mBaPO7Plow_yaUy4gk4";
  const SK = "fk-auth:session";
  const HERE = (typeof document !== "undefined" && document.currentScript && document.currentScript.src) || "";
  let session = read(), refreshing = null, offset = 0;

  function read() { try { return JSON.parse(localStorage.getItem(SK)); } catch (e) { return null; } }
  function keep(s) { session = s; try { if (s) localStorage.setItem(SK, JSON.stringify(s)); else localStorage.removeItem(SK); } catch (e) { /* private mode */ } }
  // what's inside the access token: the user's id and email
  function claims(tok) {
    try { const p = tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"); return JSON.parse(decodeURIComponent(escape(atob(p + "=".repeat((4 - (p.length % 4)) % 4))))); } catch (e) { return {}; }
  }
  const user = () => { if (!session) return null; const c = claims(session.access); return c.sub ? { id: c.sub, guest: !!c.is_anonymous, email: c.email || "", username: (c.user_metadata && (c.user_metadata.username || c.user_metadata.full_name || c.user_metadata.name)) || "" } : null; };

  // A sign-in link comes back as #access_token=...&refresh_token=...; take them and clean the address bar.
  function fromLink() {
    const h = location.hash.replace(/^#/, "");
    if (!/(^|&)(access_token|error_description)=/.test(h)) return null;
    const p = new URLSearchParams(h);
    history.replaceState(null, "", location.pathname + location.search);
    if (p.get("error_description")) return { error: p.get("error_description").replace(/\+/g, " ") };
    keep({ access: p.get("access_token"), refresh: p.get("refresh_token"), expires: Date.now() + (Number(p.get("expires_in")) || 3600) * 1000 });
    // a password reset link signs you in so you can pick a new one; a confirmation link (sign up) just signs you in
    return { ok: true, user: user(), recovery: p.get("type") === "recovery", signup: p.get("type") === "signup" };
  }

  async function auth(path, body, tok, method) {
    const r = await fetch(BASE + "/auth/v1/" + path, {
      method: method || "POST", headers: Object.assign({ apikey: KEY, "Content-Type": "application/json" }, tok ? { Authorization: "Bearer " + tok } : {}),
      body: JSON.stringify(body || {}),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = j.msg || j.error_description || j.message || j.error || `Error ${r.status}`;
      const e = new Error(r.status === 429 ? "Too many sign-in emails. Wait a minute and try again." : msg);
      e.status = r.status; throw e;
    }
    return j;
  }
  async function signIn(email, back) {
    email = String(email || "").trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("That doesn't look like an email address.");
    await auth("otp?redirect_to=" + encodeURIComponent(back || location.href.split("#")[0]), { email, create_user: true });
    try { localStorage.setItem("fk-auth:email", JSON.stringify(email)); } catch (e) { /* private mode */ }
  }
  const fromTokens = (j) => keep({ access: j.access_token, refresh: j.refresh_token, expires: Date.now() + (j.expires_in || 3600) * 1000 });
  const remember = (email) => { try { localStorage.setItem("fk-auth:email", JSON.stringify(email)); } catch (e) { /* private mode */ } };
  const USERNAME = /^[A-Za-z0-9_.-]{3,20}$/;
  function passwordOk(pw) { if (String(pw || "").length < 8) throw new Error("Use at least 8 characters for your password."); }
  async function fn(name, body) {
    const r = await fetch(`${BASE}/functions/v1/${name}`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(j.error || `Error ${r.status}`);
    return j;
  }
  // a new account with a username and password; the email is for league alerts and resetting the password
  async function signUp(o) {
    const username = String(o.username || "").trim(), email = String(o.email || "").trim();
    if (!USERNAME.test(username)) throw new Error("Use 3 to 20 letters, numbers, dots, dashes or underscores for your username.");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("That doesn't look like an email address.");
    passwordOk(o.password);
    const free = await rpc("fk_username_free", { p_username: username });
    if (!free || !free.ok) throw new Error((free && free.why) || "That username is taken.");
    const j = await auth("signup?redirect_to=" + encodeURIComponent(o.back || location.href.split("#")[0]), { email, password: o.password, data: { username } });
    remember(email);
    if (j.access_token) { fromTokens(j); return { signedIn: true }; }
    // an email that already has an account comes back with no identities and no email is sent
    const u = j.user || j;
    if (u && Array.isArray(u.identities) && !u.identities.length) throw new Error("That email already has an account. Sign in, or reset your password.");
    return { confirm: true, email };
  }
  async function passwordSignIn(login, password) {
    login = String(login || "").trim();
    if (!login || !password) throw new Error("Enter your username and password.");
    const j = login.includes("@")
      ? await auth("token?grant_type=password", { email: login, password }).catch((e) => { throw new Error(/confirm/i.test(e.message) ? "Confirm your email first: tap the link we sent when you made the account." : e.status === 429 ? "Too many tries. Wait a minute and try again." : "Wrong email or password."); })
      : await fn("fk-login", { action: "login", login, password });
    fromTokens(j);
    if (login.includes("@")) remember(login);
    return { ok: true, user: user() };
  }
  async function resetPassword(login, back) {
    login = String(login || "").trim();
    if (!login) throw new Error("Enter your username or email.");
    await fn("fk-login", { action: "reset", login, redirect: back || location.href.split("#")[0] });
  }
  async function setPassword(password) {
    passwordOk(password);
    const tok = await token();
    if (!tok) throw new Error("Sign in first.");
    await auth("user", { password }, tok, "PUT").catch((e) => { throw new Error(/different from the old/i.test(e.message) ? "That's your current password. Pick a new one." : e.message); });
  }
  // Google or Apple: off to the provider and back to `back` with the same #access_token a sign-in link brings
  function oauth(provider, back) {
    location.href = `${BASE}/auth/v1/authorize?provider=${encodeURIComponent(provider)}&redirect_to=${encodeURIComponent(back || location.href.split("#")[0])}`;
  }
  // which of those are switched on in Supabase: { google: true, apple: false }
  let provP = null;
  const providers = () => (provP = provP || fetch(`${BASE}/auth/v1/settings`, { headers: { apikey: KEY } }).then((r) => (r.ok ? r.json() : {})).then((j) => ({ google: !!(j.external && j.external.google), apple: !!(j.external && j.external.apple), anonymous: !!(j.external && j.external.anonymous_users) })).catch(() => ({ google: false, apple: false, anonymous: false })));
  // a guest: Supabase's anonymous sign-in, a real account with no email, kept on this device
  async function guest() {
    const j = await auth("signup", {}).catch((e) => { throw new Error(/anonymous/i.test(e.message) ? "Joining without an account isn't switched on. Sign in or make an account instead." : e.message); });
    fromTokens(j);
    return user();
  }
  // a guest keeps their account by adding an email; Supabase emails a link to confirm it
  async function addEmail(email, back) {
    email = String(email || "").trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("That doesn't look like an email address.");
    const tok = await token();
    if (!tok) throw new Error("Sign in first.");
    await auth("user?redirect_to=" + encodeURIComponent(back || location.href.split("#")[0]), { email }, tok, "PUT")
      .catch((e) => { throw new Error(/already|registered|exists/i.test(e.message) ? "That email already has an account. Sign out and sign in with it: your guest team stays on this device's account." : e.message); });
    remember(email);
  }
  async function signOut() {
    const s = session; keep(null);
    if (s) try { await auth("logout", {}, s.access); } catch (e) { /* signed out here either way */ }
  }
  // Tokens last an hour; trade the refresh token for new ones a minute before that.
  async function token() {
    if (!session) return null;
    if (Date.now() < session.expires - 60e3) return session.access;
    if (!refreshing) {
      refreshing = auth("token?grant_type=refresh_token", { refresh_token: session.refresh })
        .then((j) => { keep({ access: j.access_token, refresh: j.refresh_token, expires: Date.now() + (j.expires_in || 3600) * 1000 }); })
        .catch((e) => { if (e.status && e.status < 500) keep(null); })
        .finally(() => { refreshing = null; });
    }
    await refreshing;
    return session ? session.access : null;
  }

  async function rpc(name, args) {
    const tok = await token();
    const r = await fetch(`${BASE}/rest/v1/rpc/${name}`, {
      method: "POST", headers: Object.assign({ apikey: KEY, "Content-Type": "application/json" }, tok ? { Authorization: "Bearer " + tok } : {}),
      body: JSON.stringify(args || {}),
    });
    if (r.status === 401 && tok) { keep(null); throw new Error("You were signed out. Sign in again."); }
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error((j && (j.message || j.hint)) || `Error ${r.status}`);
    if (j && typeof j.now === "number") offset = j.now - Date.now();
    return j;
  }

  // the live box score feed (supabase/functions/fk-live): this week's totals so far, games in progress included
  // this NFL week's games and next week's, for one-week slates (fk-live ?slates=1); kept for the page's life
  // basketball's are today's and tomorrow's games, each day shaped like a week with a day (fk-live ?sport=nba&slates=1)
  // When the feed can't be reached it's { weeks: [], error: true } (not an empty week), and the next call asks again.
  const slatesP = {};
  const slates = (sport = "nfl", refresh = false) => {
    if (refresh) delete slatesP[sport];
    return (slatesP[sport] = slatesP[sport] || fetch(`${BASE}/functions/v1/fk-live?sport=${encodeURIComponent(sport)}&slates=1`, refresh ? { cache: "no-cache" } : {})
    .then((r) => { if (!r.ok) throw new Error(`Error ${r.status}`); return r.json(); })
    .then((d) => { if (!d || !Array.isArray(d.weeks)) throw new Error("No schedule"); return d; })
    .catch(() => { slatesP[sport] = null; return { weeks: [], error: true }; }));
  };
  // named games' box scores and states, for a one-day league (fk-live ?games=)
  // a public ESPN league's settings, for importing it (supabase/functions/fk-import)
  const importYahoo = (sport, id) => fetch(`${BASE}/functions/v1/fk-import?src=yahoo&sport=${encodeURIComponent(sport)}&id=${encodeURIComponent(id)}`).then((r) => r.json()).catch(() => null);
  // signed in, the session rides along: a private league linked through the site owner's ESPN connector comes from its sync
  const importEspn = async (sport, id, season) => {
    const tok = await token().catch(() => null);
    return fetch(`${BASE}/functions/v1/fk-import?src=espn&sport=${encodeURIComponent(sport)}&id=${encodeURIComponent(id)}${season ? `&season=${season}` : ""}`, tok ? { headers: { Authorization: "Bearer " + tok } } : {}).then((r) => r.json()).catch(() => null);
  };
  const games = (sport, ids) => (ids && ids.length ? fetch(`${BASE}/functions/v1/fk-live?sport=${encodeURIComponent(sport)}&games=${ids.map(encodeURIComponent).join(",")}`).then((r) => (r.ok ? r.json() : null)).catch(() => null) : Promise.resolve(null));
  // an NFL playoff round's fantasy points by player (fk-live ?sport=nfl&post=N), for the playoff fantasy pool
  const nflPost = (season, round) => fetch(`${BASE}/functions/v1/fk-live?sport=nfl&post=${round}&season=${season}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const live = (sport) => fetch(`${BASE}/functions/v1/fk-live?sport=${encodeURIComponent(sport)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  // baseball's starting lineups and probable pitchers, today's and tomorrow's (fk-live ?sport=mlb&lineups=1)
  const lineups = (date) => fetch(`${BASE}/functions/v1/fk-live?sport=mlb&lineups=1${date ? `&date=${encodeURIComponent(date)}` : ""}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);

  // Realtime nudges (Supabase Realtime, public topic fk:<league id>): the database sends one on every save ("save",
  // { v: version }) and chat post ("post"). listen(topic, fn) keeps a socket open, rejoins after a drop and calls
  // fn(event, data); .live() says whether it's connected right now. The nudge carries no league data, so a page still
  // reads the league through fk_view. Plain WebSocket and the Phoenix channel protocol, no client library.
  function listen(topic, fn) {
    // joined: the channel accepted us; checked: a ping we sent came back, so broadcasts really reach this page. Only
    // then does .live() say yes (and a page slows its polling), so a socket that joins but hears nothing changes nothing.
    let ws = null, ref = 0, beat = null, retry = 0, closed = false, joined = false, checked = false;
    const send = (m) => { try { ws && ws.readyState === 1 && ws.send(JSON.stringify(m)); } catch (e) { /* closed */ } };
    function open() {
      if (closed || typeof WebSocket === "undefined") return;
      try { ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/realtime/v1/websocket?apikey=${encodeURIComponent(KEY)}&vsn=1.0.0`); } catch (e) { return later(); }
      ws.onopen = () => {
        retry = 0;
        send({ topic: `realtime:${topic}`, event: "phx_join", payload: { config: { broadcast: { ack: false, self: true }, presence: { key: "" }, postgres_changes: [], private: false } }, ref: String(++ref), join_ref: String(ref) });
        clearInterval(beat); beat = setInterval(() => send({ topic: "phoenix", event: "heartbeat", payload: {}, ref: String(++ref) }), 25000);
      };
      ws.onmessage = (e) => {
        let m; try { m = JSON.parse(e.data); } catch (x) { return; }
        if (m.event === "phx_reply" && m.topic === `realtime:${topic}` && !joined) {
          joined = !!(m.payload && m.payload.status === "ok");
          if (joined) send({ topic: `realtime:${topic}`, event: "broadcast", payload: { type: "broadcast", event: "ping", payload: { t: Date.now() } }, ref: String(++ref), join_ref: String(ref) });
          return;
        }
        if (m.event === "broadcast" && m.payload) {
          const ev = m.payload.event, data = m.payload.payload || {};
          if (ev === "ping") { checked = true; return; }
          try { fn(ev, data); } catch (x) { /* the page's problem */ }
        }
      };
      ws.onclose = () => { joined = false; checked = false; clearInterval(beat); later(); };
      ws.onerror = () => { try { ws.close(); } catch (x) { /* already */ } };
    }
    function later() { if (closed) return; const ms = Math.min(30000, 1000 * 2 ** retry++); setTimeout(open, ms); }
    open();
    return { live: () => joined && checked, close: () => { closed = true; clearInterval(beat); try { ws && ws.close(); } catch (e) { /* already */ } } };
  }

  // Phone and computer alerts (web push): this device's subscription, kept by signed-in user (fk_push). Every alert a
  // manager gets by email also comes here. On an iPhone or iPad, Safari only allows it once Draft Lab is on the home
  // screen. The key is the site's VAPID public key (shared with Hard Cap).
  const VAPID = "BC2enuoc9sCrEblbL6HFNkhQ74jHeGVKnu3p7ELbKq27Md89TokJ3Y8Pgkfe1Y_sp0ED8-JNjNNlWMTVQpa938o";
  const push = {
    can: () => typeof navigator !== "undefined" && "serviceWorker" in navigator && typeof window !== "undefined" && "PushManager" in window && "Notification" in window,
    ios: () => typeof navigator !== "undefined" && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)),
    installed: () => typeof window !== "undefined" && (window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true),
    reg: () => navigator.serviceWorker.register(new URL("sw.js", document.baseURI).href).then(() => navigator.serviceWorker.ready),
    // "on" (this device gets them), "off", "blocked" (the browser said no), "install" (an iPhone that needs the home screen first) or "no"
    async state() {
      if (!push.can()) return push.ios() && !push.installed() ? "install" : "no";
      if (Notification.permission === "denied") return "blocked";
      try { const r = await navigator.serviceWorker.getRegistration(new URL("sw.js", document.baseURI).href); const s = r && (await r.pushManager.getSubscription()); return s && Notification.permission === "granted" ? "on" : "off"; } catch (e) { return "off"; }
    },
    async on() {
      if (!user()) throw new Error("Sign in first, so alerts know who you are.");
      if (!push.can()) throw new Error(push.ios() && !push.installed() ? "On an iPhone, add this site to your home screen first: Share, then Add to Home Screen. Then open the David Solar app from there and turn alerts on." : "This browser can't show alerts.");
      const perm = await Notification.requestPermission();
      if (perm !== "granted") throw new Error("Alerts are blocked for this site. Allow notifications in your browser's settings, then try again.");
      const reg = await push.reg();
      const key = Uint8Array.from(atob((VAPID + "=".repeat((4 - (VAPID.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
      let sub;
      try { sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })); }
      catch (e) { throw new Error(`This browser couldn't set up alerts (${e.message}). A private window can't; a regular one can.`); }
      const r = await rpc("fk_push_subscribe", { p_sub: sub.toJSON(), p_ua: navigator.userAgent });
      if (r && r.error) throw new Error(r.error);
      return true;
    },
    async off() {
      const r = await navigator.serviceWorker.getRegistration(new URL("sw.js", document.baseURI).href).catch(() => null);
      const sub = r && (await r.pushManager.getSubscription());
      if (sub) { await rpc("fk_push_unsubscribe", { p_endpoint: sub.endpoint }).catch(() => null); await sub.unsubscribe().catch(() => null); }
      return true;
    },
  };

  // the service worker keeps the app shell on this device (sw.js), so every Draft Lab page registers it, not only
  // alerts. Only pages in this file's own folder: the site header (assets/account.js) loads cloud.js everywhere.
  if (HERE && typeof navigator !== "undefined" && "serviceWorker" in navigator && (location.pathname.startsWith(new URL("./", HERE).pathname) || location.pathname.startsWith("/fantasy/"))) {
    const reg = () => navigator.serviceWorker.register(new URL("sw.js", HERE).href).catch(() => null);
    if (document.readyState === "complete") reg(); else root.addEventListener("load", reg);
  }

  // your own board (Rankings > My board), kept with your account so it follows you: get(sport) gives the board or null,
  // save(sport, board) keeps it (null clears it). Both do nothing when signed out.
  const boards = {
    get: (sport) => (user() ? rpc("fk_board_get", { p_sport: sport }).then((j) => (j && j.board) || null) : Promise.resolve(null)),
    save: (sport, b) => (user() ? rpc("fk_board_save", { p_sport: sport, p_board: b || null }) : Promise.resolve(null)),
  };

  FK.cloud = { token, oauth, providers, guest, addEmail, slates, games, importEspn, importYahoo, listen, push, boards, user, signIn, signUp, passwordSignIn, resetPassword, setPassword, signOut, fromLink, rpc, nflPost, live, lineups, now: () => Date.now() + offset, lastEmail: () => { try { return JSON.parse(localStorage.getItem("fk-auth:email")) || ""; } catch (e) { return ""; } } };
})(typeof window !== "undefined" ? window : globalThis);

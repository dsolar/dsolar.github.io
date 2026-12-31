/* CBB Hub: lines, ratings, matchups, Naismith Watch and the NBA Big Board's college prospects.
   Built on the MLB hub's styles (../assets/hub.css) like the other hubs. Data: data/hub.json (ratings, rosters, games)
   and data/extras.json (Naismith ladder, the hub's logged pregame lines and its record), both refreshed by GitHub Actions. */
(function () {
"use strict";
const M = window.CBB, $ = s => document.querySelector(s), view = $("#view");
const esc = x => String(x == null ? "" : x).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// a class as box scores write it: Fr, So, Jr, Sr (ESPN's "Junior" and "Senior" aren't Ju and Se)
const cls = y => { const s = String(y || "").slice(0, 2); return ({ Ju: "Jr", Se: "Sr", Re: "RS" })[s] || s; };
const safe = x => /^https?:\/\//.test(x || "") ? esc(x) : "#";
const fin = M.finite;
const f1 = (x, d = 1) => fin(x) ? Number(x).toFixed(d) : "—";
const sg = (x, d = 1) => fin(x) ? (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(Number(x)).toFixed(d) : "—";
const pct = x => fin(x) ? (x >= 0.995 ? ">99" : x <= 0.005 && x > 0 ? "<1" : Math.round(x * 100)) + "%" : "—";
const half = x => (Math.round(Math.abs(x) * 2) / 2).toFixed(1);
const int = x => fin(x) ? String(Math.round(x)) : "—";
function read(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }
function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } }

let D = null, X = null, BOARD = null, boardLoading = null, byId = {}, byPlayer = {}, rosters = {}, avg = null, liveStamp = null;
let pctNet = {}, pctTempo = {}, rankO = {}, rankD = {}, naiRank = {}, faves = new Set(window.Follow ? Follow.list("ncaab") : read("ds-cbb:favorites", []));

/* ---------- small pieces ---------- */
function route() { const [p, q] = (location.hash.replace(/^#\/?/, "") || "today").split("?"); return { page: p || "today", q: new URLSearchParams(q || "") }; }
function go(page, params) { const q = new URLSearchParams(); for (const [k, v] of Object.entries(params || {})) if (v !== null && v !== undefined && v !== "" && v !== false) q.set(k, v); location.hash = "#/" + page + (q.size ? "?" + q : ""); }
function setParams(values) { const r = route(); for (const [k, v] of Object.entries(values)) { if (v === null || v === "" || v === false || v === undefined) r.q.delete(k); else r.q.set(k, String(v)); } history.replaceState(null, "", "#/" + r.page + (r.q.size ? "?" + r.q : "")); render(); }
function dayNY(d = new Date()) { return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d); }
function dLabel(x, opt) { if (!x) return ""; const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(x) ? x + "T12:00:00Z" : x); return Number.isFinite(+d) ? new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", ...(opt || {}) }).format(d) : esc(x); }
function tip(g) { return g.at ? new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }).format(new Date(g.at)) : "TBA"; }
const logo = (t, cls = "logo") => t && t.logo ? '<img class="' + cls + '" src="' + safe(t.logo) + '" alt="" loading="lazy" onerror="this.style.visibility=\'hidden\'">' : '<span class="' + cls + ' lm">' + esc((t && t.abbr || "?").slice(0, 4)) + "</span>";
const rk = t => fin(t && t.haslamRank) ? '<span class="rk">' + Math.round(t.haslamRank) + "</span>" : '<span class="rk"></span>';
const teamLink = (t, opts = {}) => t ? '<a class="tl" href="#/team?id=' + esc(t.id) + '">' + (opts.logo === false ? "" : logo(t)) + (opts.rank ? rk(t) : "") + '<span class="nm">' + esc(t.short) + "</span></a>" : "—";
const rec = t => t && t.record && fin(t.record.w) ? int(t.record.w) + "-" + int(t.record.l) : "—";
const crec = t => t && t.record && fin(t.record.cw) ? int(t.record.cw) + "-" + int(t.record.cl) : "—";
const proj = t => t && t.projection && fin(t.projection.wins) ? Math.round(t.projection.wins) + "-" + Math.round(t.projection.losses) : "—";
const face = (p, s) => p && p.head ? '<img class="hs" style="--s:' + (s || 28) + 'px" src="' + safe(p.head) + '" alt="" loading="lazy" onerror="this.style.visibility=\'hidden\'">' : '<span class="hs" style="--s:' + (s || 28) + 'px"></span>';
const stat = (p, k) => p && p.stats ? M.num(p.stats[k]) : null;
const hasGames = p => (stat(p, "pts") || stat(p, "reb") || stat(p, "ast")) ? true : false;
function tier(p) { return p === null || p === undefined ? "" : p >= 90 ? "T-Elite" : p >= 70 ? "T-Strong" : p >= 35 ? "T-Average" : p >= 15 ? "T-Weak" : "T-Fringe"; }
function badges(p) {
  let s = "";
  if (naiRank[p.id]) s += ' <span class="pill nai" title="Naismith Trophy watch list · hub ladder #' + naiRank[p.id] + '">Naismith #' + naiRank[p.id] + "</span>";
  if (fin(p.draftRank)) s += ' <span class="pill bb" title="NBA Big Board consensus rank">Board #' + p.draftRank + "</span>";
  return s;
}
const playerLink = p => '<span class="pl" data-player="' + esc(p.id) + '" role="button" tabindex="0">' + face(p) + '<span class="nm">' + esc(p.name) + "</span></span>";
function seg(param, options, value) { return '<div class="seg" role="group">' + options.map(([v, l]) => '<button type="button" data-seg="' + esc(param) + '" data-v="' + esc(v) + '" aria-pressed="' + (String(value) === String(v)) + '">' + esc(l) + "</button>").join("") + "</div>"; }
function confSelect(value, label = "Conference") { const cs = [...new Set(D.teams.map(t => t.conference).filter(Boolean))].sort(); return '<label>' + label + '<select data-param="conf"><option value="">All</option>' + cs.map(c => '<option' + (c === value ? " selected" : "") + ">" + esc(c) + "</option>").join("") + "</select></label>"; }
function teamSelect(param, value, label) { return '<label>' + label + '<select data-param="' + param + '"><option value="">Choose a team</option>' + D.teams.slice().sort((a, b) => a.short.localeCompare(b.short)).map(t => '<option value="' + esc(t.id) + '"' + (t.id === value ? " selected" : "") + ">" + esc(t.short) + "</option>").join("") + "</select></label>"; }
function sortTh(key, label, cur, title) { return '<th class="sort' + (cur === key ? " on" : "") + '" data-sort="' + key + '"' + (title ? ' title="' + esc(title) + '"' : "") + ">" + label + (cur === key ? " ▾" : "") + "</th>"; }
function star(t) { const on = faves.has(t.id); return '<button class="star" type="button" data-follow="ncaab:' + esc(t.id) + '" data-name="' + esc(t.short) + '" aria-pressed="' + on + '" title="' + (on ? "Following" : "Follow") + '">' + (on ? "★" : "☆") + "</button>"; }

/* ---------- season simulation ---------- */
const SIM = () => X && X.season && X.season.teams ? X.season : null;
const odds = id => { const S_ = SIM(); return S_ ? S_.teams[id] : null; };
const ROUNDS = ["R64", "R32", "Sweet 16", "Elite 8", "Final Four", "Title game", "Champion"];
function titleStrip(n) {
  const S_ = SIM(); if (!S_) return "";
  const top = Object.entries(S_.teams).sort((a, b) => b[1].r[6] - a[1].r[6]).slice(0, n || 8);
  return '<div class="cupstrip">' + top.map(([id, o]) => { const t = byId[id]; return '<a href="#/team?id=' + esc(id) + '">' + logo(t) + "<div><b>" + pct(o.r[6]) + "</b><span>" + esc(t.short) + "</span></div></a>"; }).join("") + "</div>";
}

/* ---------- lines ---------- */
function lineFor(g) { return M.line(byId[g.home], byId[g.away], !!g.neutral, avg); }
function loggedLine(g) { return X && X.lines && X.lines.games ? X.lines.games[g.id] : null; }
function favLine(l, home, away) { if (!l) return "—"; if (Math.abs(l.spread) < 0.5) return "Pick'em"; const f = l.spread > 0 ? home : away; return esc(f.short) + " −" + half(l.spread); }
function watchIndex(g, l) {
  const a = byId[g.home], b = byId[g.away]; if (!a || !b || !l) return 0;
  const q = ((pctNet[a.id] || 0) + (pctNet[b.id] || 0)) / 2, close = 1 - Math.abs(l.homeProb - 0.5) * 2, pace = ((pctTempo[a.id] || 50) + (pctTempo[b.id] || 50)) / 2;
  const stars = [...(rosters[a.id] || []), ...(rosters[b.id] || [])], st = (t, k) => (t.stars && t.stars[k]) || 0;
  const pros = stars.length ? stars.filter(p => fin(p.draftRank) && p.draftRank <= 60).length : st(a, "pros") + st(b, "pros"), nai = stars.length ? stars.filter(p => naiRank[p.id]).length : st(a, "nai") + st(b, "nai");
  let s = 0.5 * q + 30 * close + 0.05 * pace + Math.min(12, 4 * pros) + Math.min(10, 4 * nai) + (a.conference === b.conference ? 4 : 0) + (g.state === "in" ? 10 : 0);
  return Math.max(0, Math.min(100, Math.round(s)));
}
function upsetAlert(l, g) { if (!l || g.state !== "pre") return false; const dog = Math.min(l.homeProb, 1 - l.homeProb), fav = l.spread > 0 ? byId[g.home] : byId[g.away]; return dog >= 0.3 && fin(fav.haslamRank) && fav.haslamRank <= 50; }

/* ---------- game card ---------- */
/* ---------- public betting (data/betting.json, from tools/betting_pull.py) ---------- */
// Action Network's share of bets (tickets) and bet count, and Kalshi's price on each team's "wins" market.
// Money percentages are an Action Network PRO feature and never reach this file.
let BET = null;
fetch("data/betting.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).then((b) => { BET = b; if (D && ["today", "team", "matchup"].includes(route().page)) render(); }).catch(() => {});
const kfmt = (v) => (v >= 10000 ? Math.round(v / 1000) + "K" : v >= 1000 ? (v / 1000).toFixed(1) + "K" : String(Math.round(v)));
const lineTxt = (v) => (Math.abs(v) < 0.25 ? "PK" : (v > 0 ? "+" : "−") + half(v).replace(/\.0$/, ""));
const betOk = (p) => fin(p) && p > 0 && p < 100; // a 0/100 split means one side has no data yet
function betBrief(gid, h, a) { // schedule cell: the side most bets are on
  const b = BET && BET.games && BET.games[gid], x = b && b.an; if (!x || !h || !a) return "";
  const tip = ' title="Share of bets across the books Action Network tracks' + (x.n ? ", " + x.n.toLocaleString() + " bets" : "") + '"';
  if (x.sp && fin(x.sp[0]) && betOk(x.sp[1])) { const hs = x.sp[1] >= 50, t = hs ? h : a; return "<span" + tip + "><b>" + Math.round(hs ? x.sp[1] : 100 - x.sp[1]) + "%</b> " + esc(t.abbr || t.short) + " " + lineTxt(hs ? x.sp[0] : -x.sp[0]) + "</span>"; }
  if (x.ml && betOk(x.ml[2])) { const hs = x.ml[2] >= 50, t = hs ? h : a; return "<span" + tip + "><b>" + Math.round(hs ? x.ml[2] : 100 - x.ml[2]) + "%</b> " + esc(t.abbr || t.short) + " ML</span>"; }
  return "";
}
function betPanel(g, h, a) { // matchup page: the full row for the game these two actually play
  const row = g ? betRow(g, h, a) : ""; if (!row) return "";
  return '<div class="panel betbox"><h3>Public betting <small>' + (g.state === "pre" ? "updates until " + (g.at ? "tip" : "start") : "closing numbers") + "</small></h3>" + row + "</div>";
}
// who missed his team's last game (data/avail.json, from ESPN box scores; tools/cbb_avail.py)
let AVAIL = null;
fetch("data/avail.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).then((v) => { AVAIL = v && v.teams && !Array.isArray(v.teams) ? v : null; if (AVAIL && D && ["today", "matchup"].includes(route().page)) render(); }).catch(() => {});
const playerById = (id) => (D.players || []).find((p) => String(p.id) === String(id));
function outLast(t) { const a = AVAIL && AVAIL.teams && AVAIL.teams[t.id]; return a && Array.isArray(a.out) ? a.out.map((o) => ({ ...o, p: playerById(o.id) })).filter((o) => o.p) : []; }
// the share of his team's games he has played: the ratings already price in the ones he missed
function playedShare(p) { if (!p) return 1; const ros = rosters[p.teamId] || [], tg = Math.max(1, ...ros.map((q) => stat(q, "gp") || 0)); return Math.min(1, (stat(p, "gp") || 0) / tg); }
function availRow(g, h, a) {
  // who missed his team's last game only matters for the next few days' games
  if (g.state !== "pre" || g.far || g.day > dayNY(new Date(Date.now() + 3 * 864e5))) return "";
  const bits = [h, a].map((t) => { const all = outLast(t), lv = M.teamLoss(rosters[t.id] || [], all.map((x) => x.p.id)).per, o = all.filter((x) => (lv[x.p.id] || 0) * playedShare(x.p) >= 0.5); return o.length ? esc(t.abbr || t.short) + ": " + o.map((x) => esc(x.n.split(" ").slice(-1)[0]) + " <small>−" + f1(lv[x.p.id] * playedShare(x.p)) + "</small>").join(", ") : ""; }).filter(Boolean);
  return bits.length ? '<div class="bets avail" title="Rotation players who missed their team\'s last game (ESPN box score), with each one\'s rough worth in points. The hub\'s line does not assume they sit; set them in the spread machine.">Missed last game · ' + bits.join(" · ") + "</div>" : "";
}
function betRow(g, h, a) {
  const b = BET && BET.games && BET.games[g.id]; if (!b) return "";
  const x = b.an, k = b.k, bits = [];
  let book = "";
  if (x && x.sp && fin(x.sp[0])) { const hf = x.sp[0] <= 0, t = hf ? h : a; book = '<span title="Action Network consensus line' + (x.op && fin(x.op[0]) && x.op[0] !== x.sp[0] ? "; opened " + esc((x.op[0] <= 0 ? h : a).abbr || "") + " " + lineTxt(-Math.abs(x.op[0])) : "") + '">Book <b>' + (Math.abs(x.sp[0]) < 0.25 ? "PK" : esc(t.abbr || t.short) + " " + lineTxt(-Math.abs(x.sp[0]))) + "</b>" + (x.op && fin(x.op[0]) && x.op[0] !== x.sp[0] ? " <small>opened " + lineTxt(-Math.abs(x.op[0])) + "</small>" : "") + "</span>"; }
  const ok = betOk;
  if (x && x.sp && fin(x.sp[0]) && ok(x.sp[1])) { const hs = x.sp[1] >= 50, t = hs ? h : a; bits.push("<b>" + Math.round(hs ? x.sp[1] : 100 - x.sp[1]) + "%</b> " + esc(t.abbr || t.short) + " " + lineTxt(hs ? x.sp[0] : -x.sp[0])); }
  else if (x && x.ml && ok(x.ml[2])) { const hs = x.ml[2] >= 50, t = hs ? h : a; bits.push("<b>" + Math.round(hs ? x.ml[2] : 100 - x.ml[2]) + "%</b> " + esc(t.abbr || t.short) + " to win"); }
  if (x && x.tot && fin(x.tot[0]) && ok(x.tot[1])) bits.push("<b>" + Math.round(Math.max(x.tot[1], 100 - x.tot[1])) + "%</b> " + (x.tot[1] >= 50 ? "over" : "under") + " " + x.tot[0]);
  const bets = bits.length ? '<span title="Share of bets (tickets) across the books Action Network tracks' + (x.n ? ", " + x.n.toLocaleString() + " bets" : "") + '">Bets ' + bits.join(" · ") + (x.n ? ' <small>' + kfmt(x.n) + " bets</small>" : "") + "</span>" : "";
  let mk = "";
  if (k && fin(k.h) && fin(k.a) && (k.v || 0) >= 500) { const hf = k.h >= k.a, t = hf ? h : a; mk = '<span title="Kalshi price on each team\'s wins market (cents on the dollar), ' + Math.round(k.v).toLocaleString() + ' contracts traded">Kalshi <b>' + esc(t.abbr || t.short) + " " + Math.round(100 * (hf ? k.h : k.a)) + "¢</b> <small>" + kfmt(k.v) + " traded</small></span>"; }
  return book || bets || mk ? '<div class="bets">' + book + bets + mk + "</div>" : "";
}

// Value watch: where the hub's own line and the market disagree, especially with the public on the other side.
// Same definitions as tools/value_grade.py, which grades each signal against the closing line all season.
let VAL = null;
fetch("data/value.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).then((v) => { VAL = v; if (D && ["today"].includes(route().page)) render(); }).catch(() => {});
function recTxt(k) { const r = VAL && VAL.records && VAL.records[k]; if (!r || r[0] + r[1] === 0) return "no graded games yet"; return r[0] + "-" + r[1] + (r[2] ? "-" + r[2] : "") + " (" + Math.round((100 * r[0]) / (r[0] + r[1])) + "%)"; }
function betSignals(g, l) {
  const b = BET && BET.games && BET.games[g.id], x = b && b.an;
  if (!x || !l || !x.sp || !fin(x.sp[0]) || !fin(l.spread)) return null;
  const R = (VAL && VAL.rules) || { hubEdge: 3, publicMax: 40, totalEdge: 4 };
  const close = x.sp[0], edge = l.spread + close, side = edge > 0 ? 1 : -1;
  const pct = betOk(x.sp[1]) ? (side === 1 ? x.sp[1] : 100 - x.sp[1]) : null, o = x.op && fin(x.op[0]) ? x.op[0] : null;
  const s1 = Math.abs(edge) >= R.hubEdge, s2 = s1 && pct !== null && pct < R.publicMax, s3 = s2 && o !== null && o !== close && Math.abs(l.spread + close) < Math.abs(l.spread + o);
  const bt = x.tot && fin(x.tot[0]) ? x.tot[0] : null, tot = bt !== null && fin(l.total) ? l.total - bt : null;
  return { edge, side, pct, s1, s2, s3, t1: tot !== null && Math.abs(tot) >= R.totalEdge, tot, close, open: o, bt };
}
function valuePills(g, l, h, a) {
  if (g.state !== "pre") return "";
  const s = betSignals(g, l); if (!s) return "";
  const t = s.side === 1 ? h : a, line = lineTxt(s.side === 1 ? s.close : -s.close), hubLine = lineTxt(s.side === 1 ? -l.spread : l.spread);
  let out = "";
  if (s.s2) out += '<span class="pill val" title="Hub has ' + esc(t.short) + " at " + hubLine + " against the book's " + line + ", and only " + Math.round(s.pct) + "% of bets are on " + esc(t.short) + (s.s3 ? ". The line has moved toward the hub's number since it opened" : "") + ". This signal against the closing line this season: " + recTxt(s.s3 ? "s3" : "s2") + '.">Value' + (s.s3 ? "+" : "") + ": " + esc(t.abbr || t.short) + " " + line + "</span>";
  else if (s.s1 && true) out += '<span class="pill" title="Hub has ' + esc(t.short) + " at " + hubLine + " against the book's " + line + ". Hub disagreements of this size against the closing line this season: " + recTxt("s1") + '.">Hub vs book</span>';
  if (s.t1) out += '<span class="pill" title="Hub total ' + half(l.total) + " against the book's " + s.bt + ". Totals disagreements of this size this season: " + recTxt("t1") + '.">Hub ' + (s.tot > 0 ? "over" : "under") + " " + s.bt + "</span>";
  return out;
}
function valueBoard() {
  if (!VAL || !VAL.records) return "";
  const rows = [["s1", "Hub disagrees with the book by " + VAL.rules.hubEdge + "+ points" + (VAL.sSince ? " (blended line, since " + dLabel(VAL.sSince) + ")" : "")], ["s2", "...and under " + VAL.rules.publicMax + "% of bets are on the hub's side"], ["s3", "...and the line has moved toward the hub"], ["t1", "Hub total off the book's by " + VAL.rules.totalEdge + "+ points"], ["pub", "The heavy public side (70%+ of bets)"]];
  const cell = (k) => { const r = VAL.records[k], n = r[0] + r[1], p = n ? (100 * r[0]) / n : null; return '<td class="num">' + r[0] + "-" + r[1] + (r[2] ? "-" + r[2] : "") + '</td><td class="num"><b class="' + (p === null ? "" : p >= 52.4 ? "pos" : "neg") + '">' + (p === null ? "—" : p.toFixed(1) + "%") + "</b></td>"; };
  return '<div class="panel"><h3>Value watch scorecard <small>against the closing line since ' + esc(dLabel(VAL.since)) + '</small></h3><div class="scroll"><table class="t"><thead><tr><th class="l">Signal</th><th>Record</th><th>Win %</th></tr></thead><tbody>' +
    rows.map(([k, lab]) => '<tr><td class="l">' + lab + "</td>" + cell(k) + "</tr>").join("") + '</tbody></table></div><p class="note" style="padding:0 14px 12px">Break-even at standard −110 juice is 52.4%. Green beats it, red doesn\'t. "Value" tags on game cards mark the second signal and "Value+" the third, so read them with these records in mind: a tag is a disagreement worth a look, not a proven edge. The closing line is the market\'s sharpest number, so these records are a tough test.</p></div>';
}

function gameCard(g) {
  const h = byId[g.home], a = byId[g.away], l = lineFor(g), logged = loggedLine(g), w = watchIndex(g, l);
  // a final shows the line the hub logged before tipoff; one it never logged (before Nov 16) gets none, not a hindsight line
  const shown = g.state === "pre" ? l : (logged || (g.far && g.state === "post" ? null : l)), live = g.state === "in", fin_ = g.state === "post";
  const side = (t, isHome, score) => {
    const p = shown ? (isHome ? shown.homeProb : 1 - shown.homeProb) : null, fav = shown && (isHome ? shown.spread > 0 : shown.spread < 0);
    const won = fin_ && fin(g.homeScore) && (isHome ? g.homeScore > g.awayScore : g.awayScore > g.homeScore);
    return window.PCard.slateSide({ cls: "gt", won, logo: logo(t), rank: rk(t), name: '<a class="nm" href="#/team?id=' + esc(t.id) + '">' + esc(t.short) + "</a>", star: faves.has(t.id) ? '<span class="fv" title="Following">★</span>' : "",
      sub: rec(t), subHtml: true, right: fin(score) ? '<b class="sc">' + int(score) + "</b>" : '<span class="pr' + (fav ? " fav" : "") + '">' + (p === null ? "" : pct(p)) + "</span>" });
  };
  let status = live ? '<span class="live">● ' + esc(g.detail || "Live") + "</span>" : fin_ ? "<b>" + esc(g.detail || "Final") + "</b>" : g.state === "off" ? esc(g.detail || "Postponed") : tip(g) + " ET";
  let tag = "";
  if (upsetAlert(l, g)) tag = '<span class="pill warn">Upset alert</span>';
  else if (w >= 70 && g.state !== "post") tag = '<span class="pill new">Must watch</span>';
  if (fin_ && logged && logged.final) tag = logged.correct ? '<span class="pill up">Hub ✓</span>' : logged.upset ? '<span class="pill fill">Upset</span>' : '<span class="pill">Hub ✗</span>';
  const foot = shown ? "<span><b>" + favLine(shown, h, a) + "</b></span><span>O/U <b>" + half(shown.total) + "</b></span>" : fin_ && l ? '<span class="note">Before the hub logged lines</span>' : "<span class=\"note\">No line: a team lacks ratings</span>";
  // one tag at most: the hub's call on a final, then an upset alert, a value signal, must watch, then the other signals
  const vp = valuePills(g, l, h, a).match(/<span class="pill[^"]*"[^>]*>.*?<\/span>/g) || [];
  const one = fin_ && tag ? tag : /warn/.test(tag) ? tag : vp.find((x) => / val/.test(x)) || tag || vp[0] || "";
  // the shared slate card (assets/pcard.js)
  return window.PCard.slateCard({ cls: "gm", live, attrs: 'data-watch="' + w + '"', status: status + (g.tv ? " · " + esc(g.tv) : "") + (g.neutral ? " · Neutral" : ""), tag: one,
    sides: [side(a, false, g.awayScore), side(h, true, g.homeScore)],
    foot: foot + '<span class="wi" title="Watchability: team quality, how close the line is, pace and stars on the floor">' + w + '</span><a href="#/matchup?a=' + esc(a.id) + "&b=" + esc(h.id) + "&site=" + (g.neutral ? "n" : "b") + '">Matchup →</a>',
    after: betRow(g, h, a) + availRow(g, h, a) });
}

/* ---------- pages ---------- */
function tiles4(items) { return tiles(items); }
// a few numbers read across one line, not a row of boxes
function tiles(items) { return '<p class="statline">' + items.map(([v, l]) => "<span><b>" + v + "</b> " + l + "</span>").join("") + "</p>"; }

// Scores & Schedule: any date of the season. The snapshot (hub.json) carries about ten days around today in full (TV,
// live detail); every other date comes from data/schedule.json, the whole season in a slimmer form, loaded on demand.
const snapDays = () => new Set(D.games.map(g => g.day));
function gamesOn(day) {
  if (snapDays().has(day)) return D.games.filter(g => g.day === day);
  if (!SCHED) { ensureSched(); return null; }
  return SCHED.games.filter(g => g.day === day).map(g => ({ id: g.id, day: g.day, at: g.at, home: g.home, away: g.away, neutral: !!g.neutral,
    state: g.state, homeScore: g.hs, awayScore: g.as, detail: g.state === "post" ? "Final" : g.state === "off" ? "Postponed" : "", far: true }));
}
function gameDays() { return [...new Set([dayNY(), ...D.games.map(g => g.day), ...(SCHED ? SCHED.games.map(g => g.day) : [])])].sort(); }
function today(q) {
  const day = (q.get("day") || q.get("d")) || dayNY(), followOnly = q.get("follow") === "1", sort = q.get("sort") || "watch", conf = q.get("conf") || "";
  const days = gameDays(), at = days.indexOf(day), prev = at > 0 ? days[at - 1] : days.filter(d => d < day).pop(), next = at >= 0 ? days[at + 1] : days.find(d => d > day);
  if (!SCHED) ensureSched();
  const all = gamesOn(day);
  if (!all) return '<h2 class="sec">Scores &amp; Schedule</h2><p class="loading">Loading the season schedule…</p>';
  let games = all.filter(g => byId[g.home] && byId[g.away]);
  if (followOnly) games = games.filter(g => faves.has(g.home) || faves.has(g.away));
  if (conf) games = games.filter(g => byId[g.home].conference === conf || byId[g.away].conference === conf);
  const confs = [...new Set(D.teams.filter(t => t.conference && !t.fcs).map(t => t.conference))].sort();
  const near = snapDays().has(day), dayRec = games.map(g => g.state === "post" && loggedLine(g)).filter(l => l && l.final);
  const w = new Map(games.map(g => [g.id, watchIndex(g, lineFor(g))]));
  const order = { in: 0, pre: 1, post: 2, off: 3 };
  games.sort(sort === "time" ? (x, y) => (x.at || "").localeCompare(y.at || "") : sort === "close" ? (x, y) => { const a = lineFor(x), b = lineFor(y); return (a ? Math.abs(a.spread) : 99) - (b ? Math.abs(b.spread) : 99); } : (x, y) => order[x.state] - order[y.state] || w.get(y.id) - w.get(x.id));
  const lines = games.map(lineFor).filter(Boolean), alerts = games.filter(g => upsetAlert(lineFor(g), g)).length;
  const ranked = games.filter(g => byId[g.home].haslamRank <= 25 || byId[g.away].haslamRank <= 25).length;
  const r = X && X.record;
  const playing = new Set(games.flatMap(g => [g.home, g.away]));
  const pros = D.players.filter(p => fin(p.draftRank) && playing.has(p.teamId)).sort((a, b) => a.draftRank - b.draftRank);
  const nais = (X ? X.naismith.ladder : []).filter(r => playing.has(r.teamId) && byPlayer[r.id]).slice(0, 8);
  const gameOf = tid => games.find(g => g.home === tid || g.away === tid);
  const vs = tid => { const g = gameOf(tid); if (!g) return ""; const o = byId[g.home === tid ? g.away : g.home]; return (g.home === tid ? "vs " : "at ") + esc(o.short); };
  return '<h2 class="sec">' + (day === dayNY() ? "Tonight's games" : "Games · " + dLabel(day, { weekday: "short" })) + "</h2>" +
    '<p class="lede">Every Division I game with the hub\'s line, win probability and total from adjusted efficiency and pace. Games are sorted by watchability: team quality, how close the line is, pace, and NBA prospects or Naismith candidates on the floor.</p>' +
    tiles([[games.length, "Games"], [ranked, "With a top-25 team"], [alerts, "Upset alerts"], [lines.length ? half(lines.reduce((s, l) => s + Math.abs(l.spread), 0) / lines.length) : "—", "Avg spread"], dayRec.length ? [dayRec.filter(l => l.correct).length + "-" + dayRec.filter(l => !l.correct).length, "Hub that day"] : [r && r.games ? r.right + "-" + (r.games - r.right) : "New", "Hub record"]]) +
    '<div class="controls"><div class="daynav">' + (prev ? '<button class="btn" type="button" data-day="' + prev + '" aria-label="Previous day with games">‹</button>' : "") +
    '<label>Day<input type="date" data-param="day" value="' + day + '" min="' + days[0] + '" max="' + days[days.length - 1] + '"></label>' +
    (next ? '<button class="btn" type="button" data-day="' + next + '" aria-label="Next day with games">›</button>' : "") + (day !== dayNY() ? '<button class="btn" type="button" data-day="' + dayNY() + '">Today</button>' : "") + "</div>" +
    '<label>Conference<select data-param="conf"><option value="">All</option>' + confs.map(c => "<option" + (c === conf ? " selected" : "") + ">" + esc(c) + "</option>").join("") + "</select></label>" +
    '<label>Sort<select data-param="sort"><option value="watch"' + (sort === "watch" ? " selected" : "") + '>Watchability</option><option value="time"' + (sort === "time" ? " selected" : "") + '>Tip time</option><option value="close"' + (sort === "close" ? " selected" : "") + ">Closest line</option></select></label>" +
    '<label class="switch"><input type="checkbox" data-param="follow" value="1"' + (followOnly ? " checked" : "") + "> <span>Teams I follow</span></label>" +
    (near ? '<button class="btn" type="button" data-refresh>Refresh scores ↻</button><span class="note" id="stamp">' + (liveStamp ? "Scores checked " + dLabel(liveStamp, { hour: "numeric", minute: "2-digit" }) : "Snapshot " + dLabel(D.sources.games && D.sources.games.updated, { hour: "numeric", minute: "2-digit" })) + "</span>" : "") + "</div>" +
    (games.length ? '<div class="games">' + games.map(gameCard).join("") + "</div>" : '<p class="callout">' + (followOnly ? 'None of the teams you follow play this day. Follow teams with ☆ on the <a href="#/teams">Teams</a> tab.' : conf ? "No " + esc(conf) + " games this day." : "No Division I games this day.") + "</p>") +
    valueBoard() +
    (BET && BET.games ? '<p class="note">Bets: share of bets (tickets) across the books <a href="https://www.actionnetwork.com" target="_blank" rel="noopener">Action Network</a> tracks, with the bet count. Kalshi: the price on each team\'s wins market at <a href="https://kalshi.com" target="_blank" rel="noopener">Kalshi</a>, in cents on the dollar, shown once 500+ contracts have traded. Both freeze at tipoff.</p>' : "") +
    '<div class="two" style="margin-top:16px">' +
    '<div class="panel"><h3>Prospects in action <small><a href="../draft/">NBA Big Board ↗</a></small></h3>' + (pros.length ? '<ul class="rlist">' + pros.slice(0, 10).map(p => "<li>" + '<span class="pill bb">#' + p.draftRank + "</span>" + playerLink(p) + '<span class="grow sub">' + esc(p.team) + " " + vs(p.teamId) + '</span><span class="num">' + f1(stat(p, "pts")) + " ppg</span></li>").join("") + "</ul>" : '<p class="body note">No Big Board prospects play this day.</p>') + "</div>" +
    '<div class="panel"><h3>Naismith candidates playing <small><a href="#/naismith">Full ladder →</a></small></h3>' + (nais.length ? '<ul class="rlist">' + nais.map(r => { const p = byPlayer[r.id]; return "<li>" + '<span class="pill nai">#' + r.rank + "</span>" + playerLink(p) + '<span class="grow sub">' + esc(p.team) + " " + vs(p.teamId) + '</span><span class="num">' + f1(stat(p, "pts")) + " ppg</span></li>"; }).join("") + "</ul>" : '<p class="body note">No watch-list players play this day.</p>') + "</div>" +
    "</div>" + trMovers() + (SIM() ? '<div class="panel"><h3>National title odds <small><a href="#/bracket">Tournament odds →</a></small></h3><div class="body">' + titleStrip(8) + "</div></div>" : "");
}

// Bart Torvik's T-Rank (data/torvik.json, pulled daily through a browser; tools/torvik_pull.js and tools/torvik.py)
let TV = null;
// the NCAA's official NET and quadrant records (data/net.json, tools/cbb_net.py), from its first release about December 1
let NETD = null;
const netOf = t => NETD && NETD.teams && t ? NETD.teams[t.id] || null : null;
fetch("data/net.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).then((v) => { NETD = v && v.status === "ok" && v.teams && Object.keys(v.teams).length ? v : null; if (NETD && D && ["ratings", "team", "bubble"].includes(route().page)) render(); }).catch(() => {});
fetch("data/torvik.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).then((v) => { TV = v && v.teams && !Array.isArray(v.teams) ? v : null; if (TV && D && ["ratings", "matchup"].includes(route().page)) render(); }).catch(() => {});
// "" while fresh; " (last pulled Nov 23)" once the daily browser pull has missed for a day and a half
const tvAge = () => { const t = TV && Date.parse(TV.pulled); return t && Date.now() - t > 36 * 36e5 ? " (last pulled " + new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" }) + ")" : ""; };
const tvRank = (t) => (TV && TV.teams[t.id] ? TV.teams[t.id][0] : null);
function tvLine(home, away, neutral) {   // Torvik's projected margin for the home team: his offenses against his defenses at the shared pace
  const h = TV && TV.teams[home.id], a = TV && TV.teams[away.id]; if (!h || !a) return null;
  const all = Object.values(TV.teams), avg = (all.reduce((s2, x) => s2 + x[1], 0) + all.reduce((s2, x) => s2 + x[2], 0)) / (2 * all.length), at = all.reduce((s2, x) => s2 + x[3], 0) / all.length;
  return ((h[1] * a[2]) / avg - (a[1] * h[2]) / avg) * (h[3] * a[3] / at) / 100 + (neutral ? 0 : M.HOME_EDGE);
}
// market rating (fit to closing lines, X.mkt) and its rank among teams with one
let MKT_RANK = null;
function mktRank(t) {
  if (!X || !X.mkt || !X.mkt.r) return null;
  if (!MKT_RANK) { MKT_RANK = {}; Object.entries(X.mkt.r).filter(([id]) => (X.mkt.n[id] || 0) >= 2).sort((a, b) => b[1] - a[1]).forEach(([id], i) => { MKT_RANK[id] = i + 1; }); }
  return MKT_RANK[t.id] || null;
}
const RCOLS = [
  ["haslam", "Rk", t => t.haslamRank, true], ["mkt", "Mkt", t => mktRank(t), true], ["tv", "Torvik", t => tvRank(t), true], ["bpi", "BPI", t => t.bpiRank, true], ["sor", "SOR", t => t.sorRank, true], ["netr", "NET", t => netOf(t) ? netOf(t).rank : null, true, () => !!NETD],
  ["net", "Margin", t => M.em(t)], ["adjO", "Off", t => M.num(t.metrics.adjO)], ["adjD", "Def", t => M.num(t.metrics.adjD), true],
  ["tempo", "Pace", t => M.num(t.metrics.tempo)], ["three", "3PA%", t => M.num(t.metrics.threeShare)], ["rim", "Rim%", t => M.num(t.metrics.rimShare)],
  ["tp", "3P%", t => M.num(t.metrics.threePct)], ["otp", "Opp 3P%", t => M.num(t.metrics.oppThreePct), true],
  ["projw", "Proj", t => t.projection && M.num(t.projection.wins)], ["conf", "Conf %", t => M.num(t.metrics.confTitle)], ["ncaa", "NCAA", t => odds(t.id) ? odds(t.id).in : null], ["move", "7-day", t => M.num(t.change7)]
];
function ratings(q) {
  const conf = q.get("conf") || "", s = (q.get("q") || "").toLowerCase(), sort = q.get("sort") || "haslam", mode = q.get("view") || "table";
  let ts = D.teams.filter(t => (!conf || t.conference === conf) && (!s || (t.name + " " + t.short + " " + t.abbr).toLowerCase().includes(s)));
  const col = RCOLS.find(c => c[0] === sort) || RCOLS[0];
  ts.sort((a, b) => { const x = col[2](a), y = col[2](b); return (x == null) - (y == null) || (x == null ? 0 : col[3] ? x - y : y - x) || (a.haslamRank || 999) - (b.haslamRank || 999); });
  const head = '<h2 class="sec">Team ratings</h2><p class="lede">All 365 teams by adjusted efficiency: points scored and allowed per 100 possessions against an average opponent (Haslametrics), with ESPN BPI and Strength of Record beside it. Margin is offense minus defense. Colors show where a team ranks nationally.</p>' +
    '<div class="controls">' + confSelect(conf) + '<label>Find a team<input type="search" data-param="q" value="' + esc(q.get("q") || "") + '" placeholder="Duke, Gonzaga…"></label>' + seg("view", [["table", "Table"], ["chart", "Offense vs defense"]], mode) + "</div>";
  if (mode === "chart") return head + scatter(ts, conf || s);
  const show = q.get("all") === "1" || conf || s ? ts : ts.slice(0, 100);
  const th = "<tr><th class=l>Team</th>" + RCOLS.filter(c => !c[4] || c[4]()).map(c => sortTh(c[0], c[1], sort, c[0] === "netr" ? "The NCAA's official NET, the selection committee's sorting tool" : undefined)).join("") + "</tr>";
  const body = show.map(t => {
    const m = t.metrics, mv = M.num(t.change7);
    return '<tr class="go" data-href="#/team?id=' + esc(t.id) + '"><td class="tm">' + logo(t) + '<span class="nm">' + esc(t.short) + '</span><small class="cf">' + esc(t.conference || "") + " · " + rec(t) + "</small></td>" +
      "<td><b>" + int(t.haslamRank) + "</b></td><td>" + (mktRank(t) || "—") + "</td><td>" + (tvRank(t) || "—") + "</td><td>" + int(t.bpiRank) + "</td><td>" + int(t.sorRank) + "</td>" + (NETD ? "<td>" + (netOf(t) ? "<b>" + netOf(t).rank + "</b>" : "—") + "</td>" : "") +
      '<td class="' + (M.em(t) > 0 ? "pos" : "neg") + '"><b>' + sg(M.em(t)) + "</b></td>" +
      '<td><span class="chip ' + tier(M.percentile(D.teams, t, "adjO")) + '">' + f1(m.adjO) + '</span> <small class="rr">' + (rankO[t.id] || "") + "</small></td>" +
      '<td><span class="chip ' + tier(M.percentile(D.teams, t, "adjD", true)) + '">' + f1(m.adjD) + '</span> <small class="rr">' + (rankD[t.id] || "") + "</small></td>" +
      "<td>" + f1(m.tempo) + "</td><td>" + f1(m.threeShare) + "</td><td>" + f1(m.rimShare) + "</td><td>" + f1(m.threePct) + "</td><td>" + f1(m.oppThreePct) + "</td>" +
      "<td>" + proj(t) + "</td><td>" + (fin(m.confTitle) ? Math.round(m.confTitle) + "%" : "—") + "</td><td>" + (odds(t.id) ? pct(odds(t.id).in) : "—") + '</td><td class="' + (mv > 0 ? "pos" : mv < 0 ? "neg" : "") + '">' + (mv ? (mv > 0 ? "▲" : "▼") + Math.abs(mv) : "–") + "</td></tr>";
  }).join("");
  return head + '<div class="panel"><div class="scroll"><table class="t rt"><thead>' + th + "</thead><tbody>" + body + "</tbody></table></div></div>" +
    (show.length < ts.length ? '<p><button class="btn" data-more="all">Show all ' + ts.length + " teams</button></p>" : "") +
    '<p class="note">Rk: Haslametrics rank (' + dLabel(D.sources.haslam && D.sources.haslam.updated) + "). Mkt: market rating rank, from team ratings fit to every closing point spread this season (teams with 2+ lined games). Torvik: Bart Torvik\'s T-Rank, pulled daily" + tvAge() + ". BPI: ESPN Basketball Power Index rank. SOR: ESPN Strength of Record (résumé) rank." + (NETD ? " NET: the NCAA\'s official NET rank" + (NETD.through ? " through games " + dLabel(NETD.through) : "") + "." : "") + " 3PA% and Rim%: share of shots from three and at the rim. Proj: BPI projected record. Conf %: BPI chance to win the regular-season conference title. NCAA: the hub's chance to make the tournament. 7-day: Haslametrics rank change this week.</p>";
}
function scatter(ts, focus) {
  const all = D.teams.filter(t => fin(t.metrics.adjO) && fin(t.metrics.adjD));
  const xs = all.map(t => t.metrics.adjO), ys = all.map(t => t.metrics.adjD);
  const x0 = Math.floor(Math.min(...xs) - 1), x1 = Math.ceil(Math.max(...xs) + 1), y0 = Math.floor(Math.min(...ys) - 1), y1 = Math.ceil(Math.max(...ys) + 1);
  const W = 900, Hh = 620, P = 46, sx = v => P + (v - x0) / (x1 - x0) * (W - 2 * P), sy = v => P + (v - y0) / (y1 - y0) * (Hh - 2 * P); // low defense (better) at the top
  const ids = new Set(ts.map(t => t.id)), labelled = focus ? ts.slice(0, 40) : all.slice().sort((a, b) => (a.haslamRank || 999) - (b.haslamRank || 999)).slice(0, 25);
  const lab = new Set(labelled.map(t => t.id)), mo = sx(avg), md = sy(avg);
  let svg = '<svg class="sc-chart" viewBox="0 0 ' + W + " " + Hh + '" role="img" aria-label="Adjusted offense against adjusted defense for every team">' +
    '<line x1="' + mo + '" y1="' + P + '" x2="' + mo + '" y2="' + (Hh - P) + '" class="ax"/><line x1="' + P + '" y1="' + md + '" x2="' + (W - P) + '" y2="' + md + '" class="ax"/>' +
    '<text x="' + (W - P) + '" y="' + (P - 14) + '" class="q" text-anchor="end">Elite both ends</text><text x="' + P + '" y="' + (P - 14) + '" class="q">Defense first</text>' +
    '<text x="' + (W - P) + '" y="' + (Hh - 12) + '" class="q" text-anchor="end">Offense first</text><text x="' + P + '" y="' + (Hh - 12) + '" class="q">Work in progress</text>' +
    '<text x="' + (W / 2) + '" y="' + (Hh - 12) + '" class="axl" text-anchor="middle">Adjusted offense →</text><text x="14" y="' + (Hh / 2) + '" class="axl" text-anchor="middle" transform="rotate(-90 14 ' + (Hh / 2) + ')">← Adjusted defense (better at top)</text>';
  for (const t of all) { const on = ids.has(t.id), big = lab.has(t.id); if (big) continue; svg += '<a href="#/team?id=' + esc(t.id) + '"><circle cx="' + sx(t.metrics.adjO).toFixed(1) + '" cy="' + sy(t.metrics.adjD).toFixed(1) + '" r="' + (on && focus ? 5 : 3.5) + '" class="dot' + (on && focus ? " on" : focus ? " off" : "") + '"><title>' + esc(t.short + " · Off " + f1(t.metrics.adjO) + " · Def " + f1(t.metrics.adjD)) + "</title></circle></a>"; }
  for (const t of labelled) { const x = sx(t.metrics.adjO), y = sy(t.metrics.adjD); svg += '<a href="#/team?id=' + esc(t.id) + '"><title>' + esc(t.short + " · Off " + f1(t.metrics.adjO) + " · Def " + f1(t.metrics.adjD)) + '</title><circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="11" class="lbg"/>' + (t.logo ? '<image href="' + safe(t.logo) + '" x="' + (x - 10).toFixed(1) + '" y="' + (y - 10).toFixed(1) + '" width="20" height="20"/>' : "") + '<text x="' + (x + 13).toFixed(1) + '" y="' + (y + 4).toFixed(1) + '" class="tl2">' + esc(t.short) + "</text></a>"; }
  return '<div class="fieldwrap">' + svg + "</svg></div><p class=\"note\">Lines cross at the Division I average (" + f1(avg) + " points per 100 possessions). " + (focus ? "Your filter's teams are highlighted." : "The top 25 are labeled; filter by conference to label a league.") + "</p>";
}

function conferences(q) {
  const cs = M.conferences(D.teams), bids = {};
  if (SIM()) for (const [id, o] of Object.entries(SIM().teams)) { const c = byId[id] && byId[id].conference; if (c) bids[c] = (bids[c] || 0) + o.in; }
  else if (D.march) for (const s of D.march.slots) for (const id of s.teamIds) { const c = byId[id] && byId[id].conference; if (c) bids[c] = (bids[c] || 0) + 1; }
  const pick = q.get("conf") || cs[0].name, c = cs.find(x => x.name === pick) || cs[0];
  const teams = c.teams.slice().sort((a, b) => ((odds(b.id) || {}).reg ?? M.num(b.metrics.confTitle) / 100 ?? -1) - ((odds(a.id) || {}).reg ?? M.num(a.metrics.confTitle) / 100 ?? -1) || (a.haslamRank || 999) - (b.haslamRank || 999));
  return '<h2 class="sec">Conference strength</h2><p class="lede">Average efficiency margin of each league\'s rated teams, its top three, and how many NCAA bids the league averages across the hub\'s simulated seasons.</p>' +
    '<div class="panel"><div class="scroll"><table class="t"><thead><tr><th class=l>Conference</th><th>Avg net</th><th>Top-3 net</th><th>Best team</th><th>Teams</th><th>Proj bids</th></tr></thead><tbody>' +
    cs.map((x, i) => '<tr class="go' + (x.name === c.name ? " sel" : "") + '" data-href="#/conferences?conf=' + encodeURIComponent(x.name) + '"><td><span class="rk">' + (i + 1) + "</span> <b>" + esc(x.name) + '</b></td><td class="' + (x.average > 0 ? "pos" : "neg") + '">' + sg(x.average) + "</td><td>" + sg(x.top3) + '</td><td class="tm">' + (x.leader ? logo(x.leader) + '<span class="nm">' + esc(x.leader.short) + "</span>" : "—") + "</td><td>" + x.teams.length + "</td><td><b>" + f1(bids[x.name] || 0) + "</b></td></tr>").join("") +
    "</tbody></table></div></div>" +
    '<h2 class="sec" id="race">' + esc(c.name) + " race</h2><p class=\"lede\">From the hub's season simulation: projected conference record, chance to win (or share) the regular-season title, chance to win the conference tournament and its automatic bid, and chance to make the NCAA tournament. ESPN BPI's title odds are alongside for comparison.</p>" +
    '<div class="controls"><label>Conference<select data-param="conf">' + cs.map(x => "<option" + (x.name === c.name ? " selected" : "") + ">" + esc(x.name) + "</option>").join("") + "</select></label></div>" +
    '<div class="panel"><div class="scroll"><table class="t"><thead><tr><th class=l>Team</th><th>Conf</th><th>Overall</th><th>Proj conf</th><th>Reg-season title</th><th>Auto bid</th><th>Make NCAA</th><th>BPI title</th><th>Net</th><th>Rk</th></tr></thead><tbody>' +
    teams.map(t => { const ct = M.num(t.metrics.confTitle), o = odds(t.id); return '<tr class="go" data-href="#/team?id=' + esc(t.id) + '"><td class="tm">' + logo(t) + '<span class="nm">' + esc(t.short) + "</span></td><td>" + crec(t) + "</td><td>" + rec(t) + "</td><td>" + (o ? Math.round(o.cw) + "-" + Math.round(o.cl) : "—") + '</td><td><span class="bar">' + (o ? pct(o.reg) : "—") + '<i><b style="width:' + (o ? o.reg * 100 : 0) + '%"></b></i></span></td><td>' + (o ? pct(o.aq) : "—") + "</td><td>" + (o ? pct(o.in) : "—") + '</td><td class="note">' + (fin(ct) ? Math.round(ct) + "%" : "—") + "</td><td>" + sg(M.em(t)) + "</td><td>" + int(t.haslamRank) + "</td></tr>"; }).join("") +
    "</tbody></table></div></div>";
}

// Standings: every conference's current table (conference record first), the conferences of teams you follow on top
function teams(q) {
  const s = (q.get("q") || "").toLowerCase(), follow = q.get("follow") === "1", pick = q.get("conf") || "";
  const pctOf = (w, l) => (w + l ? w / (w + l) : -1);
  const cs = M.conferences(D.teams).map(c => ({ name: c.name, teams: c.teams.slice().sort((a, b) => {
    const A = a.record || {}, B = b.record || {}, pa = (a.projection || {}).confWins ?? 0, pb = (b.projection || {}).confWins ?? 0;
    return pctOf(B.cw || 0, B.cl || 0) - pctOf(A.cw || 0, A.cl || 0) || (B.cw || 0) - (A.cw || 0) || pctOf(B.w || 0, B.l || 0) - pctOf(A.w || 0, A.l || 0) || pb - pa;
  }) }));
  const mine = c => c.teams.some(t => faves.has(t.id));
  const order = cs.filter(mine).concat(cs.filter(c => !mine(c)));
  const shownAll = order.filter(c => !pick || c.name === pick).map(c => [c, c.teams.filter(t => (!s || (t.name + " " + t.short).toLowerCase().includes(s)) && (!follow || faves.has(t.id)))]).filter(x => x[1].length);
  // 31 conferences is a very long page (16,000 pixels on a phone): the strongest eight (and any with a team you
  // follow) until you ask for the rest; a search, a conference pick or the follow filter shows everything it matches
  const cut = !pick && !s && !follow && q.get("all") !== "1", shown = cut ? shownAll.filter(([c], i) => i < 8 || mine(c)) : shownAll;
  const table = (c, ts) => '<div class="panel st-conf"><h3>' + esc(c.name) + (mine(c) ? ' <small>you follow a team here</small>' : "") + '</h3><div class="scroll"><table class="t st"><thead><tr><th class=l>Team</th><th>Conf</th><th>Overall</th><th class="hide-m">Proj conf</th><th title="Chance to make the NCAA tournament">NCAA</th><th class="hide-m">Hasla. rank</th><th></th></tr></thead><tbody>' +
    ts.map(t => { const o = odds(t.id), pj = t.projection || {}, n = c.teams.indexOf(t) + 1;
      return '<tr class="go' + (faves.has(t.id) ? " mine" : "") + '" data-href="#/team?id=' + esc(t.id) + '"><td class="tm"><span class="pos">' + n + "</span>" + logo(t) + (t.apRank ? '<span class="ap">' + int(t.apRank) + "</span>" : "") + '<span class="nm">' + esc(t.short) + "</span></td><td><b>" + crec(t) + "</b></td><td>" + rec(t) + '</td><td class="hide-m">' + (fin(pj.confWins) ? Math.round(pj.confWins) + "-" + Math.round(pj.confLosses) : "—") + "</td><td>" + (o ? pct(o.in) : "—") + '</td><td class="hide-m">' + int(t.haslamRank) + "</td><td>" + star(t) + "</td></tr>"; }).join("") + "</tbody></table></div></div>";
  return '<h2 class="sec">Standings</h2><p class="lede">Every conference, in order of conference record, then overall record. Make NCAA is from the hub\'s season simulation. Tap ☆ to follow a team: your teams show up first here and at the top of Tonight, on every device you sign in on.</p>' +
    '<div class="controls"><label>Find a team<input type="search" data-param="q" value="' + esc(q.get("q") || "") + '" placeholder="Search 365 teams"></label><label>Conference<select data-param="conf"><option value="">All</option>' + order.map(c => "<option" + (c.name === pick ? " selected" : "") + ">" + esc(c.name) + "</option>").join("") + '</select></label><label class="switch"><input type="checkbox" data-param="follow" value="1"' + (follow ? " checked" : "") + "> <span>Only teams I follow (" + faves.size + ")</span></label></div>" +
    (shown.length ? '<div class="st-grid">' + shown.map(([c, ts]) => table(c, ts)).join("") + "</div>" : '<p class="callout">No teams match.</p>') +
    (shown.length < shownAll.length ? '<p><button class="btn" data-more="all">Show the other ' + (shownAll.length - shown.length) + " conferences</button></p>" : "");
}

function teamPage(q) {
  const t = byId[q.get("id")]; if (!t) return '<p class="callout">Team not found. <a href="#/teams">All teams</a></p>';
  const m = t.metrics, roster = (rosters[t.id] || []).slice().sort((a, b) => (stat(b, "min") ?? -1) - (stat(a, "min") ?? -1) || (stat(b, "pts") ?? -1) - (stat(a, "pts") ?? -1));
  ensureSched();
  const liveById = Object.fromEntries(D.games.map(g => [g.id, g]));
  const sched = (SCHED && SCHED.games.length ? SCHED.games.filter(g => g.home === t.id || g.away === t.id).map(g => { const x = liveById[g.id]; return x ? { ...g, ...x, conf: g.conf } : { ...g, homeScore: g.hs, awayScore: g.as }; }) : D.games.filter(g => g.home === t.id || g.away === t.id)).sort((a, b) => (a.at || a.day + "T23").localeCompare(b.at || b.day + "T23"));
  const hl = t.highlights || {}, nt = netOf(t), quads = nt ? { 1: nt.q[0], 2: nt.q[1], 3: nt.q[2], 4: nt.q[3] } : t.haslamQuads || {};
  const vsOpts = D.teams.filter(x => x.id !== t.id).sort((a, b) => a.short.localeCompare(b.short));
  const schedRows = sched.map(g => {
    const home = g.home === t.id, oid = home ? g.away : g.home, o = byId[oid], l = o ? (g.state === "pre" ? lineFor(g) : loggedLine(g)) : null;
    const p = l ? (home ? l.homeProb : 1 - l.homeProb) : null, mine = l ? (home ? l.spread : -l.spread) : null;
    let res = "";
    if (g.state === "post" && fin(g.homeScore)) { const us = home ? g.homeScore : g.awayScore, them = home ? g.awayScore : g.homeScore; res = '<b class="' + (us > them ? "pos" : "neg") + '">' + (us > them ? "W " : "L ") + int(us) + "-" + int(them) + "</b>"; }
    else if (g.state === "in") res = '<span class="live">● ' + int(home ? g.homeScore : g.awayScore) + "-" + int(home ? g.awayScore : g.homeScore) + "</span>";
    return '<tr><td>' + dLabel(g.day, { weekday: "short" }) + '</td><td class="tm">' + '<span class="at">' + (g.neutral ? "vs" : home ? "" : "@") + "</span>" + (o ? teamLink(o, { rank: true }) : '<span class="nd1">' + esc(SCHED && SCHED.other && SCHED.other[oid] || "Non-D1") + "</span>") + (g.conf ? ' <span class="pill cf2">Conf</span>' : "") + "</td><td>" + (mine === null ? "—" : Math.abs(mine) < 0.5 ? "PK" : (mine > 0 ? "−" : "+") + half(mine)) + "</td><td>" + pct(p) + '</td><td class="bt">' + (o ? betBrief(g.id, home ? t : o, home ? o : t) : "") + "</td><td>" + (res || (g.state === "pre" ? (g.at ? tip(g) : "TBA") : g.state === "off" ? "Postponed" : "")) + "</td></tr>";
  }).join("");
  // the shared team header (assets/pcard.js); Overview, Schedule and Roster as tabs (?v=)
  const v = ["schedule", "roster"].includes(q.get("v")) ? q.get("v") : "overview", od = odds(t.id), tab = (k) => "#/team?id=" + encodeURIComponent(t.id) + (k === "overview" ? "" : "&v=" + k);
  const head = window.PCard.teamHead({ logo: logo(t), name: t.name, color: t.color || "var(--ink)", follow: { sport: "ncaab", id: t.id, name: t.short },
    meta: [esc(t.conferenceName || t.conference || ""), rec(t) + " (" + crec(t) + " conf)", t.coach ? "Coach " + esc(t.coach) : ""],
    chips: [t.rank ? ["AP No. " + t.rank, "tag"] : null, ["Haslametrics #" + int(t.haslamRank) + ", BPI #" + int(t.bpiRank) + ", SOR #" + int(t.sorRank) + (netOf(t) ? ", NET #" + netOf(t).rank : ""), ""]],
    head: [{ v: sg(M.em(t)), l: "Net rating" }, { v: f1(m.adjO), l: "Offense, #" + (rankO[t.id] || "—") }, { v: f1(m.adjD), l: "Defense, #" + (rankD[t.id] || "—") }, { v: od ? pct(od.in) : "—", l: "Make the NCAA" + (od && od.mode ? ", " + od.mode + " seed" : "") }],
    tabs: [["overview", "Overview"], ["schedule", "Schedule"], ["roster", "Roster"]].map(([k, l]) => ({ label: l, href: tab(k), on: v === k })),
    // the shared switcher (PCard.teamPicker): with hundreds of teams, the menu is his conference's
    after: window.PCard.teamPicker({ all: (t.conference || "Conference") + " teams…", groups: [{ teams: D.teams.filter(x => x.conference && x.conference === t.conference && !x.fcs).sort((a, b) => String(a.short).localeCompare(String(b.short))).map(x => ({ name: x.short, href: "#/team?id=" + encodeURIComponent(x.id), on: x.id === t.id })) }] }) +
      '<p class="pt-ext"><a href="' + safe(t.links && t.links.clubhouse) + '" target="_blank" rel="noopener">ESPN team page ↗</a></p>' });
  if (v === "schedule") return head +
    '<div class="two"><div class="panel"><h3>Schedule <small>' + (odds(t.id) && fin(odds(t.id).w) ? "projected " + Math.round(odds(t.id).w) + "-" + Math.round(odds(t.id).l) + " · " : "") + 'hub line and win %</small></h3><div class="scroll sched"><table class="t"><thead><tr><th>Date</th><th class=l>Opponent</th><th>Line</th><th>Win</th><th>Bets</th><th></th></tr></thead><tbody>' + (schedRows || '<tr><td colspan="6" class="note">Schedule loading…</td></tr>') + "</tbody></table></div></div>" + "</div>";
  if (v === "roster") return head +
    '<h2 class="sec">Roster</h2><div class="panel"><div class="scroll"><table class="t"><thead><tr><th class=l>Player</th><th>Pos</th><th>Yr</th><th>Ht</th><th>GP</th><th>MIN</th><th>PTS</th><th>REB</th><th>AST</th><th>STL</th><th>BLK</th><th>TS%</th><th>GmSc</th></tr></thead><tbody>' +
    roster.map(p => "<tr><td class=\"l\">" + playerLink(p) + badges(p) + "</td><td>" + esc(p.pos || "") + "</td><td>" + esc(cls(p.year)) + "</td><td>" + esc(p.height || "") + "</td><td>" + f1(stat(p, "gp"), 0) + "</td><td>" + f1(stat(p, "min")) + "</td><td><b>" + f1(stat(p, "pts")) + "</b></td><td>" + f1(stat(p, "reb")) + "</td><td>" + f1(stat(p, "ast")) + "</td><td>" + f1(stat(p, "stl")) + "</td><td>" + f1(stat(p, "blk")) + "</td><td>" + f1(stat(p, "ts")) + "</td><td><b>" + f1(M.gameScore(p)) + "</b></td></tr>").join("") + "</tbody></table></div></div>";
  return head + window.PCard.facts([[od && fin(od.w) ? Math.round(od.w) + "-" + Math.round(od.l) : proj(t), "Projected record"], [f1(m.tempo), "Pace"]]) +
    '<p class="callout">' + esc(M.teamStory(t, D.teams)) + "</p>" + teamBars(t) + rankTrend(t) +
    '<div class="controls"><label>Spread machine: ' + esc(t.short) + ' vs<select data-vs="' + esc(t.id) + '"><option value="">Pick an opponent</option>' + vsOpts.map(o => '<option value="' + esc(o.id) + '">' + esc(o.short) + "</option>").join("") + "</select></label></div>" +
// Résumé and March outlook side by side (each its own column; one column when there are no tournament odds yet)
'<div class="' + (odds(t.id) ? "two" : "") + '">' +
    '<div><div class="panel"><h3>Résumé so far' + (nt ? " <small>NCAA NET #" + nt.rank + (nt.prev && nt.prev !== nt.rank ? " (was " + nt.prev + ")" : "") + "</small>" : "") + '</h3><div class="body"><div class="kv" style="grid-template-columns:repeat(4,1fr)"><div><b>' + esc(quads["1"] || "—") + "</b><span>Q1</span></div><div><b>" + esc(quads["2"] || "—") + "</b><span>Q2</span></div><div><b>" + esc(quads["3"] || "—") + "</b><span>Q3</span></div><div><b>" + esc(quads["4"] || "—") + "</b><span>Q4</span></div></div>" +
    ["best", "worst", "latest"].filter(k => hl[k]).map(k => { const h = hl[k]; return '<p class="tldr"><b>' + { best: "Best game", worst: "Worst game", latest: "Latest" }[k] + ":</b> " + (h.us > h.them ? "W " : "L ") + int(h.us) + "-" + int(h.them) + " " + (h.venue === "H" ? "vs" : h.venue === "A" ? "at" : "vs") + " " + esc(h.opponent) + " (" + esc(h.date) + ")</p>"; }).join("") +
    // ESPN's BPI split into offense and defense, and how hard the rest of the schedule is (hub.json metrics)
    (fin(t.metrics.bpiOff) && fin(t.metrics.bpiDef) ? '<p class="tldr"><b>ESPN BPI:</b> offense ' + sg(t.metrics.bpiOff) + ", defense " + sg(t.metrics.bpiDef) + " (points a game better than average)" + (fin(t.metrics.remainingSosRank) ? ". Schedule left: " + ordinalC(int(t.metrics.remainingSosRank)) + " toughest" : "") + ".</p>" : "") +
    (nt ? '<p class="tldr"><b>By site:</b> ' + esc(nt.home || "—") + " home, " + esc(nt.road || "—") + " road, " + esc(nt.neutral || "—") + " neutral</p>" : "") +
    (nt ? '<p class="note">Quadrants are the NCAA\'s official NET quadrants' + (NETD.through ? ", through games " + dLabel(NETD.through) : "") + ". Q1 is the toughest: home games against the NET top 30, neutral against the top 50, road against the top 75.</p></div></div>"
      : '<p class="note">Quadrants are Haslametrics\' own hNET quadrants until the NCAA releases its official NET (about December 1).</p></div></div>') + "</div>" + (odds(t.id) ? "<div>" + outlook(t) + "</div>" : "") + "</div>";
}

function tbarsHtml(groups, sortedOf, color, pctFn) {
  const one = (label, v, pc, dir, fmt) => {
    const c = dir === 0 ? "rgb(128,138,150)" : color(pc), w = Math.max(4, pc);
    return '<div class="svb"><span>' + label + ' <small style="font-weight:600;color:var(--faint)">' + fmt(v) + '</small></span><i><em style="width:' + w + "%;background:" + c + '"></em><b style="left:calc(' + w + "% - 13px);background:" + c + ";color:" + (dir === 0 || pc >= 80 || pc <= 20 ? "#fff" : "var(--ink)") + '">' + pc + "</b></i></div>";
  };
  return '<div class="tbars">' + groups.map(([title, rows], gi) => {
    const html = rows.map(([label, fn, dir, fmt], ri) => { const v = fn(); let pc = pctFn(sortedOf(gi, ri), v); if (pc == null) return ""; if (dir < 0) pc = 100 - pc; return one(label, v, pc, dir, fmt); }).join("");
    return html ? '<div><p class="card-sec">' + title + '</p><div class="svbars one">' + html + "</div></div>" : "";
  }).join("") + "</div>";
}

// Team totals from the roster's per-game lines (each player's average times his games), turned into rates so pace
// and games played don't skew them. Possessions = Haslametrics' adjusted tempo times games played.
function teamBox(t) {
  const ps = rosters[t.id] || [], tot = (k) => ps.reduce((s, p) => s + (fin(stat(p, k)) && fin(stat(p, "gp")) ? stat(p, k) * stat(p, "gp") : 0), 0);
  const g = t.record ? (t.record.w || 0) + (t.record.l || 0) : 0, fga = tot("fga"), fta = tot("fta"), tov = tot("tov"), fgm = tot("fgm"), poss = fin(t.metrics.tempo) && g ? t.metrics.tempo * g : 0;
  if (!g || fga < 50) return {};
  return { ts: 100 * tot("pts") / (2 * (fga + 0.44 * fta)), tov: 100 * tov / (fga + 0.44 * fta + tov), ast: fgm ? 100 * tot("ast") / fgm : null, ftr: 100 * fta / fga, stl: poss ? 100 * tot("stl") / poss : null, blk: poss ? 100 * tot("blk") / poss : null };
}
const pc1 = (x) => (fin(x) ? f1(x) + "%" : "—");
const T_GROUPS = [
  ["Offense", [["Adj. offense", (t) => t.metrics.adjO, 1, f1], ["True shooting", (t, b) => b.ts, 1, pc1], ["3P%", (t) => t.metrics.threePct, 1, pc1], ["Rim FG%", (t) => t.metrics.rimPct, 1, pc1],
    ["Assist rate", (t, b) => b.ast, 1, pc1], ["Turnover rate", (t, b) => b.tov, -1, pc1], ["Free throw rate", (t, b) => b.ftr, 1, pc1]]],
  ["Defense", [["Adj. defense", (t) => t.metrics.adjD, -1, f1], ["Opp. 3P%", (t) => t.metrics.oppThreePct, -1, pc1], ["Steals per 100", (t, b) => b.stl, 1, f1], ["Blocks per 100", (t, b) => b.blk, 1, f1]]],
  ["Style and schedule", [["Schedule faced", (t) => (fin(t.metrics.sosRank) ? -t.metrics.sosRank : null), 1, (v) => "#" + Math.round(-v)], ["Pace", (t) => t.metrics.tempo, 0, f1], ["3PA share", (t) => t.metrics.threeShare, 0, pc1], ["Rim share", (t) => t.metrics.rimShare, 0, pc1]]],
];
let T_SORTED = null;
function teamBars(t) {
  ensureT();
  const b = tbox(t), groups = T_GROUPS.map(([title, rows]) => [title, rows.map(([l, fn, d, f]) => [l, () => fn(t, b), d, f])]);
  const html = tbarsHtml(groups, (g, r) => T_SORTED[g][r], pctColorC, (s, v) => { const p = pctOf(s, v); return p == null ? null : Math.round(p); });
  return '<div class="panel"><h3>Against Division I <small>percentile among all ' + D.teams.length + ' teams</small></h3><div class="body">' + html +
    '<p class="note">Red is good, blue is bad; gray bars describe style, not quality. Adjusted offense and defense, pace, 3P%, rim FG% and shot mix are Haslametrics\'. True shooting, assist, turnover and free throw rates, steals and blocks come from ESPN box scores. Schedule faced is ESPN\'s strength of schedule.</p></div></div>';
}

function muPanel(off, def, rows, color, logoFn) {
  const ok = rows.filter((r) => r[1] && r[2]); if (!ok.length) return "";
  const bar = (pc, side) => { const c = color(pc), w = Math.max(4, pc); return '<i class="' + side + '"><em style="width:' + w + "%;background:" + c + '"></em><b style="' + (side === "l" ? "right" : "left") + ":calc(" + w + "% - 13px);background:" + c + ";color:" + (pc >= 80 || pc <= 20 ? "#fff" : "var(--ink)") + '">' + pc + "</b></i>"; };
  const wins = ok.filter((r) => r[1].pc > r[2].pc).length, loses = ok.filter((r) => r[1].pc < r[2].pc).length;
  const verdict = wins > loses ? esc(off.short) + " offense has the edge in " + wins + " of " + ok.length : loses > wins ? esc(def.short) + " defense has the edge in " + loses + " of " + ok.length : "Even" + (wins ? ", " + wins + (wins === 1 ? " edge" : " edges") + " each way" : "");
  return '<div class="panel"><h3>When ' + esc(off.short) + ' has the ball <small>' + verdict + '</small></h3><div class="body"><div class="mups"><div class="mu-r mu-h"><span>' + logoFn(off) + esc(off.short) + ' offense</span><span></span><span>' + esc(def.short) + " defense " + logoFn(def) + "</span></div>" +
    ok.map(([lab, o, d]) => '<div class="mu-r">' + bar(o.pc, "l") + '<span class="mid">' + lab + "<small>" + o.v + " · " + d.v + "</small></span>" + bar(d.pc, "r") + "</div>").join("") + "</div></div></div>";
}

const TBOX = {};
function ensureT() { if (!T_SORTED) { const boxes = D.teams.map((x) => [x, tbox(x)]); T_SORTED = T_GROUPS.map(([, rows]) => rows.map(([, fn]) => boxes.map(([x, b]) => fn(x, b)).filter(fin).sort((a, b) => a - b))); } }
function tbox(t) { return TBOX[t.id] || (TBOX[t.id] = teamBox(t)); }
function tPct(t, gi, ri) { ensureT(); const [, fn, d, f] = T_GROUPS[gi][1][ri], v = fn(t, tbox(t)), p = pctOf(T_SORTED[gi][ri], v); return p == null ? null : { pc: d < 0 ? 100 - p : p, v: f(v) }; }
const MU_PAIRS = [["Efficiency", [0, 0], [1, 0]], ["Threes", [0, 2], [1, 1]], ["Turnovers vs steals", [0, 5], [1, 2]], ["At the rim", [0, 3], [1, 3]]];
const muSide = (o, d) => muPanel(o, d, MU_PAIRS.map(([lab, op, dp]) => [lab, tPct(o, op[0], op[1]), tPct(d, dp[0], dp[1])]), pctColorC, logo);

function outlook(t) {
  const o = odds(t.id); if (!o) return "";
  const steps = [["Make the field", o.in], ...o.r.slice(1).map((x, k) => [ROUNDS[k + 1], x])];
  const bk = bucketOf(o), bl = bk ? BUCKETS.find(b => b[0] === bk)[1] : null;
  return '<div class="panel"><h3>March outlook ' + (bl ? '<a class="pill ' + (bk === "lock" ? "up" : bk === "long" ? "" : "warn") + '" href="#/bubble?conf=' + encodeURIComponent(t.conference) + '" title="Bubble watch">' + (bk === "lock" ? "Lock" : bl) + "</a> " : "") + '<small><a href="#/bracket">All tournament odds →</a></small></h3><div class="body"><div class="kv"><div><b>' + pct(o.reg) + "</b><span>Reg-season title</span></div><div><b>" + Math.round(o.cw) + "-" + Math.round(o.cl) + "</b><span>Proj conf record</span></div><div><b>" + pct(o.aq) + "</b><span>Auto bid</span></div><div><b>" + (o.seed ? f1(o.seed) : "—") + "</b><span>Avg seed</span></div><div><b>" + pct(o.top4) + "</b><span>Top-4 seed</span></div></div>" +
    '<div class="ladder">' + steps.map(([lab, x]) => '<div class="lr"><span>' + lab + '</span><i><b style="width:' + (x * 100).toFixed(1) + '%"></b></i><em>' + pct(x) + "</em></div>").join("") + "</div></div></div>";
}

const PSTATS = [["gp", "GP", 0], ["min", "MIN", 1], ["pts", "PTS", 1], ["reb", "REB", 1], ["ast", "AST", 1], ["stl", "STL", 1], ["blk", "BLK", 1], ["tov", "TOV", 1], ["ts", "TS%", 1], ["threePct", "3P%", 1], ["gs", "GmSc", 1]];
const pval = (p, k) => k === "gs" ? M.gameScore(p) : k === "board" ? (fin(p.draftRank) ? -p.draftRank : null) : stat(p, k);
function qualified(p, k) {
  const gp = stat(p, "gp"), min = stat(p, "min");
  if (k === "ts") return (stat(p, "fga") || 0) >= 8 && (min || 0) >= 20 && (gp === null || gp >= Math.max(2, maxGp * 0.6));
  if (k === "threePct") return (stat(p, "threeAtt") || 0) >= 3 && (gp === null || gp >= Math.max(2, maxGp * 0.6));
  if (k === "tov") return (min || 0) >= 15;
  return gp === null || gp >= Math.max(2, maxGp * 0.6);
}
let maxGp = 0;
function players(q) {
  const s = (q.get("q") || "").toLowerCase(), conf = q.get("conf") || "", pool = q.get("pool") || "all", sort = q.get("sort") || "pts", n = Number(q.get("n")) || 60, mode = q.get("view") || "leaders";
  let ps = D.players.filter(p => (!conf || p.conference === conf) && (!s || (p.name + " " + p.team).toLowerCase().includes(s)));
  if (pool === "naismith") ps = ps.filter(p => naiRank[p.id]);
  if (pool === "board") ps = ps.filter(p => fin(p.draftRank));
  if (pool === "fresh") ps = ps.filter(p => /^fr/i.test(p.year || ""));
  const head = '<h2 class="sec">Players</h2><p class="lede">Every Division I player\'s season line from ESPN: minutes, scoring, rebounding, playmaking, defense and efficiency. True shooting (TS%) folds threes and free throws into one shooting number; Game Score (GmSc) sums a player\'s whole box score into one per-game figure. Naismith watch-list players and NBA Big Board prospects are tagged.</p>' +
    '<div class="controls"><label>Find a player<input type="search" data-param="q" value="' + esc(q.get("q") || "") + '" placeholder="Name or school"></label>' + confSelect(conf) + seg("pool", [["all", "All"], ["naismith", "Naismith list"], ["board", "Big Board"], ["fresh", "Freshmen"]], pool) + seg("view", [["leaders", "Leaders"], ["table", "Table"]], mode) + "</div>";
  if (mode === "leaders") {
    const board = (k, lab, d, low) => { const rows = ps.filter(p => pval(p, k) !== null && hasGames(p) && qualified(p, k)).sort((a, b) => low ? pval(a, k) - pval(b, k) : pval(b, k) - pval(a, k)).slice(0, 10);
      return '<div class="panel"><h3>' + lab + '</h3><ol class="rlist ldr">' + rows.map((p, i) => '<li><b class="rk">' + (i + 1) + "</b>" + playerLink(p) + '<span class="grow sub">' + esc(p.team) + '</span><span class="num"><b>' + f1(pval(p, k), d) + "</b></span></li>").join("") + "</ol></div>"; };
    return head + '<div class="leaders">' + board("gs", "Game Score", 1) + board("pts", "Points", 1) + board("reb", "Rebounds", 1) + board("ast", "Assists", 1) + board("stl", "Steals", 1) + board("blk", "Blocks", 1) + board("ts", "True shooting %", 1) + board("threePct", "3-point % (3+ attempts a game)", 1) + board("min", "Minutes", 1) + "</div>" +
      '<p class="note">Leaders need ' + Math.max(2, Math.ceil(maxGp * 0.6)) + "+ games. True shooting needs 8+ shots and 20+ minutes a game. " + esc(D.notes && D.notes.players || "") + "</p>";
  }
  ps.sort((a, b) => { const x = pval(a, sort), y = pval(b, sort); return (x == null) - (y == null) || (x == null ? 0 : y - x) || a.name.localeCompare(b.name); });
  if (["ts", "threePct"].includes(sort)) ps = ps.filter(p => qualified(p, sort)).concat(ps.filter(p => !qualified(p, sort)));
  const th = "<tr><th class=l>Player</th><th class=l>Team</th><th>Pos</th><th>Yr</th>" + PSTATS.map(([k, l]) => sortTh(k, l, sort)).join("") + sortTh("board", "Board", sort) + "</tr>";
  return head + '<div class="panel"><div class="scroll"><table class="t pt"><thead>' + th + "</thead><tbody>" +
    ps.slice(0, n).map(p => { const t = byId[p.teamId]; return "<tr><td class=\"l\">" + playerLink(p) + badges(p) + '</td><td class="tm">' + teamLink(t) + "</td><td>" + esc(p.pos || "") + "</td><td>" + esc(cls(p.year)) + "</td>" + PSTATS.map(([k, , d]) => "<td" + (k === sort ? ' class="on"' : "") + ">" + f1(pval(p, k), d) + "</td>").join("") + "<td>" + (fin(p.draftRank) ? "#" + p.draftRank : "") + "</td></tr>"; }).join("") +
    "</tbody></table></div></div>" + (ps.length > n ? '<p><button class="btn" data-more="n" data-n="' + (n + 120) + '">Show more (' + (ps.length - n) + " left)</button></p>" : "") +
    '<p class="note">' + esc(D.notes && D.notes.players || "") + "</p>";
}

function naismith() {
  if (!X || !X.naismith) return '<p class="callout">Naismith Watch is loading with the next data update.</p>';
  const N = X.naismith, lad = N.ladder.filter(r => byPlayer[r.id]), top = lad[0] && byPlayer[lad[0].id];
  const move = r => r.prev ? (r.prev - r.rank > 0 ? '<span class="pos">▲' + (r.prev - r.rank) + "</span>" : r.prev - r.rank < 0 ? '<span class="neg">▼' + (r.rank - r.prev) + "</span>" : '<span class="note">–</span>') : '<span class="note">new</span>';
  const maxS = Math.max(...lad.map(r => r.score || 0), 1), minS = Math.min(...lad.map(r => r.score ?? 0), 0);
  const hist = !!N.since, row = (r, i) => { const p = byPlayer[r.id], t = byId[p.teamId]; return "<tr><td><b>" + (r.rank || i + 1) + "</b></td>" + (hist ? "<td>" + move(r) + "</td>" : "") + "<td class=\"l\">" + playerLink(p) + (fin(p.draftRank) ? ' <span class="pill bb">Board #' + p.draftRank + "</span>" : "") + '</td><td class="tm">' + teamLink(t, { rank: true }) + "</td><td>" + esc(cls(p.year)) + "</td><td><b>" + f1(stat(p, "pts")) + "</b></td><td>" + f1(stat(p, "reb")) + "</td><td>" + f1(stat(p, "ast")) + "</td><td>" + f1(stat(p, "ts")) + "</td><td><b>" + f1(M.gameScore(p)) + "</b></td><td>" + sg(M.em(t)) + '</td><td><span class="bar">' + (r.score === null ? '<span class="note">no games</span>' : f1(r.score, 2)) + '<i><b style="width:' + (r.score === null ? 0 : Math.max(3, (r.score - minS) / (maxS - minS) * 100)) + '%"></b></i></span></td></tr>'; };
  const th = "<tr><th>#</th>" + (hist ? "<th></th>" : "") + "<th class=l>Player</th><th class=l>Team</th><th>Yr</th><th>PTS</th><th>REB</th><th>AST</th><th>TS%</th><th>GmSc</th><th>Team net</th><th>Ladder</th></tr>";
  const byConf = {}; lad.forEach(r => { const c = byPlayer[r.id].conference; byConf[c] = (byConf[c] || 0) + 1; });
  return '<h2 class="sec">Naismith Watch</h2><p class="lede">The ' + esc(N.list.toLowerCase()) + ' for the ' + esc(N.award) + ' (' + esc(N.source) + ", " + dLabel(N.announced) + '), ranked by the hub\'s ladder: what each player is producing, how good his team is, and his NBA draft stock. <a href="' + safe(N.url) + '" target="_blank" rel="noopener">Official list ↗</a></p>' +
    (top ? '<div class="verdict">' + face(top, 44) + " <b>" + esc(top.name) + "</b> leads the ladder: " + f1(stat(top, "pts")) + " points, " + f1(stat(top, "reb")) + " rebounds and " + f1(stat(top, "ast")) + " assists a game for " + esc(top.team) + " (Haslametrics #" + int(byId[top.teamId].haslamRank) + ").<small>" + (N.since ? "Movement since " + dLabel(N.since) + "." : "Movement arrows start once the ladder has a week of history.") + "</small></div>" : "") +
    '<div class="panel"><div class="scroll"><table class="t nai-t"><thead>' + th + "</thead><tbody>" + lad.map(row).join("") + "</tbody></table></div></div>" +
    '<div class="two"><div class="panel"><h3>Knocking on the door <small>not on the list, would rank in its top 30</small></h3>' + (N.knocking.length ? '<ul class="rlist">' + N.knocking.filter(r => byPlayer[r.id]).map(r => { const p = byPlayer[r.id]; return "<li>" + playerLink(p) + '<span class="grow sub">' + esc(p.team) + " · " + f1(stat(p, "pts")) + "/" + f1(stat(p, "reb")) + "/" + f1(stat(p, "ast")) + '</span><span class="num">' + f1(r.score, 2) + "</span></li>"; }).join("") + "</ul>" : '<p class="body note">Nobody off the list is producing at a top-30 level yet.</p>') + "</div>" +
    '<div class="panel"><h3>The list by conference</h3><ul class="rlist">' + Object.entries(byConf).sort((a, b) => b[1] - a[1]).map(([c, n]) => '<li><span class="grow">' + esc(c) + '</span><span class="bar">' + n + '<i><b style="width:' + n / 15 * 100 + '%"></b></i></span></li>').join("") + "</ul></div></div>" +
    '<p class="note">' + esc(N.method) + " " + esc(N.note) + "</p>";
}

let SCHED = null, schedLoading = null;
function ensureSched() {
  if (SCHED || schedLoading) return;
  schedLoading = fetch("data/schedule.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : null).then(x => { SCHED = x && x.games ? x : { games: [] }; if (["team", "bubble", "today"].includes(route().page)) render(); }).catch(() => { SCHED = { games: [] }; if (route().page === "today") render(); });
}
// last season's per-game lines (tools/cbb_build.py), for the player card's Stats tab: loaded the first time a card opens
let PREV = null, prevLoading = null;
function ensurePrev() {
  if (PREV || prevLoading) return prevLoading;
  prevLoading = fetch("data/prev.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : null).then(x => { PREV = x && x.players ? x : { players: {} }; }).catch(() => { PREV = { players: {} }; });
  return prevLoading;
}
function ensureBoard() {
  if (BOARD || boardLoading) return boardLoading;
  boardLoading = fetch("../draft/nba.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : null).then(b => { BOARD = b || { players: [] }; if (["prospects"].includes(route().page) || $("#card").open) render(); }).catch(() => { BOARD = { players: [] }; });
  return boardLoading;
}
function spark(hist, delta) {
  const h = (hist || []).filter(fin); if (h.length < 2) return "";
  const lo = Math.min(...h), hi = Math.max(...h), W = 70, Hh = 20, x = i => i / (h.length - 1) * W, y = v => hi === lo ? Hh / 2 : 2 + (v - lo) / (hi - lo) * (Hh - 4);
  const d = h.map((v, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1)).join(" "), up = fin(delta) ? delta > 0 : h[h.length - 1] < h[0], dn = fin(delta) ? delta < 0 : h[h.length - 1] > h[0];
  return '<svg class="spark ' + (up ? "up" : dn ? "dn" : "") + '" viewBox="0 0 ' + W + " " + Hh + '" width="' + W + '" height="' + Hh + '" aria-hidden="true"><path d="' + d + '"/></svg>';
}
// T-Rank history (data/torvik_hist.json, tools/torvik.py): Torvik's ratings at the end of each day since Nov 2, for
// a team's trend on its page and the week's biggest movers on Today. Loaded the first time either page needs it.
// Each day: { teamId: [adjO, adjD, tempo] }. Net = offense minus defense; rank is by net among that day's teams.
let TH = null;
function ensureTH() {
  if (TH !== null) return TH;
  TH = false;
  fetch("data/torvik_hist.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).then((v) => {
    if (!v) return;
    const days = Object.keys(v).sort(), by = {};
    for (const d of days) {
      const rows = Object.entries(v[d]).filter(([, x]) => Array.isArray(x) && fin(x[0]) && fin(x[1])).map(([id, x]) => [id, x[0] - x[1], x[0], x[1]]).sort((a, b) => b[1] - a[1]);
      rows.forEach(([id, net, o, de], i) => { (by[id] = by[id] || []).push({ d: d.slice(0, 4) + "-" + d.slice(4, 6) + "-" + d.slice(6), net, o, de, rk: i + 1 }); });
    }
    TH = { days, by };
    if (D && ["team", "today"].includes(route().page)) render();
  }).catch(() => {});
  return TH;
}
// a team's color for its line, unless it's near white or near black (lost on the cream or the dark card): then ink
const lineInk = (c) => { const m = /^#?([0-9a-f]{6})$/i.exec(c || ""); if (!m) return "var(--ink)"; const n = parseInt(m[1], 16), l = (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255; return l > 0.72 || l < 0.12 ? "var(--ink)" : "#" + m[1]; };
const thDay = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
// the team page: T-Rank by day as a line (No. 1 at the top), and what moved since the first day
function rankTrend(t) {
  const H = ensureTH(); if (!H) return "";
  const h = H.by[t.id]; if (!h || h.length < 3) return "";
  const a = h[0], z = h[h.length - 1], wd = weekBack(H), wk = wd && h.find((x) => x.d === wd);
  // drawn at the screen's own width, so the labels stay readable on a phone instead of shrinking with the picture
  const W = Math.round(Math.max(300, Math.min(1000, (window.innerWidth || 900) - 70))), Hh = W < 600 ? 170 : 200, L = 34, R = 12, T = 14, B = 26;
  const lo = Math.max(1, Math.min(...h.map((x) => x.rk)) - 3), hi = Math.max(...h.map((x) => x.rk)) + 3;
  const sx = (i) => L + (i / (h.length - 1)) * (W - L - R), sy = (r) => T + ((r - lo) / Math.max(1, hi - lo)) * (Hh - T - B);
  const ticks = [...new Set([lo, Math.round((lo + hi) / 2), hi].map((v) => Math.max(1, v)))];
  const path = h.map((x, i) => (i ? "L" : "M") + sx(i).toFixed(1) + " " + sy(x.rk).toFixed(1)).join(" ");
  const step = (W - L - R) / (h.length - 1);
  let svg = '<svg class="rk-chart" viewBox="0 0 ' + W + " " + Hh + '" role="img" aria-label="' + esc(t.short) + "'s T-Rank by day, from No. " + a.rk + " on " + thDay(a.d) + " to No. " + z.rk + " on " + thDay(z.d) + '">';
  svg += ticks.map((v) => '<line class="gr" x1="' + L + '" x2="' + (W - R) + '" y1="' + sy(v).toFixed(1) + '" y2="' + sy(v).toFixed(1) + '"/><text class="yl" x="' + (L - 6) + '" y="' + (sy(v) + 4).toFixed(1) + '" text-anchor="end">' + v + "</text>").join("");
  svg += '<text class="xl" x="' + L + '" y="' + (Hh - 6) + '">' + thDay(a.d) + '</text><text class="xl" x="' + (W - R) + '" y="' + (Hh - 6) + '" text-anchor="end">' + thDay(z.d) + "</text>";
  svg += '<path class="ln" style="stroke:' + lineInk(t.color) + '" d="' + path + '"/>';
  svg += '<circle class="pt" cx="' + sx(h.length - 1).toFixed(1) + '" cy="' + sy(z.rk).toFixed(1) + '" r="4.5" style="fill:' + lineInk(t.color) + '"/>';
  // one hover strip per day: the date, rank and net
  svg += h.map((x, i) => '<g class="hv"><rect x="' + (sx(i) - step / 2).toFixed(1) + '" y="' + T + '" width="' + step.toFixed(1) + '" height="' + (Hh - T - B) + '"/><line x1="' + sx(i).toFixed(1) + '" x2="' + sx(i).toFixed(1) + '" y1="' + T + '" y2="' + (Hh - B) + '"/><title>' + thDay(x.d) + ": No. " + x.rk + ", net " + sg(x.net) + "</title></g>").join("");
  svg += "</svg>";
  const mv = a.rk - z.rk, mw = wk ? wk.rk - z.rk : 0, dO = z.o - a.o, dD = z.de - a.de;
  const moved = (n) => (n > 0 ? "up " + n : n < 0 ? "down " + -n : "no change");
  const story = "No. " + z.rk + " now, " + moved(mv) + " since " + thDay(a.d) + (wk && wk !== a ? " and " + moved(mw) + " in the last week" : "") + ". Offense " + f1(z.o) + " (" + sg(dO) + "), defense " + f1(z.de) + " (" + sg(dD) + (Math.abs(dD) >= 0.1 ? (dD < 0 ? ", better" : ", worse") : "") + ").";
  return '<div class="panel"><h3>T-Rank by day <small>Bart Torvik, end of each day</small></h3><div class="body"><p class="tldr">' + story + "</p>" + svg + "</div></div>";
}
// the saved day closest to a week before the latest one, as "YYYY-MM-DD" (the pulls skip days, so it isn't always
// seven entries back); null when the nearest saved day is under 6 or over 8 days back, so "this week" stays true
function weekBack(H) {
  const ms = (k) => Date.parse(k.slice(0, 4) + "-" + k.slice(4, 6) + "-" + k.slice(6) + "T12:00:00Z");
  const last = ms(H.days[H.days.length - 1]);
  let best = null, gap = 99;
  for (const k of H.days.slice(0, -1)) { const g = (last - ms(k)) / 864e5; if (Math.abs(g - 7) < Math.abs(gap - 7)) { best = k; gap = g; } }
  return best && gap >= 6 && gap <= 8 ? best.slice(0, 4) + "-" + best.slice(4, 6) + "-" + best.slice(6) : null;
}
// Today: the teams whose Torvik net rating moved most over the last week
function trMovers() {
  const H = ensureTH(); if (!H || H.days.length < 2) return "";
  const wd = weekBack(H); if (!wd) return "";
  const rows = Object.entries(H.by).filter(([id]) => byId[id]).map(([id, h]) => {
    const z = h[h.length - 1], w = h.find((x) => x.d === wd);
    if (!w || z.d === wd) return null;
    return { t: byId[id], d: z.net - w.net, rk: z.rk, was: w.rk, hist: h.slice(-14).map((x) => -x.net) };   // spark() puts low values on top; negated so a rise draws up
  }).filter(Boolean);
  if (!rows.length) return "";
  const up = rows.slice().sort((a, b) => b.d - a.d).slice(0, 6), dn = rows.slice().sort((a, b) => a.d - b.d).slice(0, 6);
  const li = (r) => "<li>" + '<span class="pill">#' + r.rk + "</span>" + teamLink(r.t) + '<span class="grow sub"><span class="nw">was #' + r.was + "</span></span>" + spark(r.hist, r.d) + '<span class="mv ' + (r.d > 0 ? "up" : "dn") + '">' + sg(r.d) + "</span></li>";
  const since = thDay(wd) + " to " + thDay(H.days[H.days.length - 1].replace(/(\d{4})(\d\d)(\d\d)/, "$1-$2-$3"));
  return '<div class="two" style="margin-top:16px"><div class="panel"><h3>Rising this week <small>T-Rank net, ' + since + '</small></h3><ul class="rlist">' + up.map(li).join("") + "</ul></div>" +
    '<div class="panel"><h3>Sliding this week <small>T-Rank net, ' + since + '</small></h3><ul class="rlist">' + dn.map(li).join("") + "</ul></div></div>";
}
function nextGame(tid) { const t0 = dayNY(); return D.games.filter(g => (g.home === tid || g.away === tid) && g.day >= t0 && g.state !== "post").sort((a, b) => (a.at || a.day).localeCompare(b.at || b.day))[0]; }
function prospects(q) {
  ensureBoard();
  const tonight = q.get("tonight") === "1", conf = q.get("conf") || "";
  const bp = BOARD ? Object.fromEntries((BOARD.players || []).map(p => [M.key(p.n), p])) : {};
  let ps = D.players.filter(p => fin(p.draftRank) && (!conf || p.conference === conf)).sort((a, b) => a.draftRank - b.draftRank);
  const t0 = dayNY();
  if (tonight) ps = ps.filter(p => D.games.some(g => g.day === t0 && (g.home === p.teamId || g.away === p.teamId)));
  const row = p => {
    const b = bp[M.key(p.name)], t = byId[p.teamId], g = nextGame(p.teamId);
    let ng = "—"; if (g) { const home = g.home === p.teamId, o = byId[home ? g.away : g.home], l = g.state === "pre" ? lineFor(g) : null; ng = (g.day === t0 ? "<b>Today</b>" : dLabel(g.day, { weekday: "short" })) + " " + (home ? "vs " : "at ") + esc(o.short) + (l ? ' <span class="note">' + pct(home ? l.homeProb : 1 - l.homeProb) + "</span>" : ""); }
    const delta = b && b.hist && b.hist.length > 7 ? b.hist[b.hist.length - 8] - b.rank : null;
    return "<tr><td><b>" + p.draftRank + "</b></td><td>" + (b ? spark(b.hist, delta) : "") + (fin(delta) && delta ? ' <small class="' + (delta > 0 ? "pos" : "neg") + '">' + (delta > 0 ? "▲" : "▼") + Math.abs(delta) + "</small>" : "") + "</td><td class=\"l\">" + playerLink(p) + (naiRank[p.id] ? ' <span class="pill nai">Naismith</span>' : "") + '</td><td class="tm">' + teamLink(t, { rank: true }) + "</td><td>" + esc(b && b.pos || p.pos || "") + "</td><td>" + (b && fin(b.age) ? f1(b.age) : "") + "</td><td>" + (b && b.hi ? b.hi + "–" + b.lo : "") + "</td><td>" + (b ? b.on : p.draftSources || "") + "</td><td><b>" + f1(stat(p, "pts")) + "</b>/" + f1(stat(p, "reb")) + "/" + f1(stat(p, "ast")) + '</td><td class="ng l">' + ng + "</td></tr>";
  };
  return '<h2 class="sec">College prospects</h2><p class="lede">Every college player on the site\'s <a href="../draft/">2027 NBA Big Board</a>, the consensus of ' + (BOARD && BOARD.sources ? BOARD.sources.length : "several") + ' outlets, with how his stock has moved, this season\'s line and his next game. Tap a player for his card.</p>' +
    '<div class="controls">' + confSelect(conf) + '<label class="switch"><input type="checkbox" data-param="tonight" value="1"' + (tonight ? " checked" : "") + "> <span>Playing today</span></label><a class=\"btn\" href=\"../draft/\">Full Big Board and mock draft ↗</a></div>" +
    '<div class="panel"><div class="scroll"><table class="t"><thead><tr><th>Board</th><th>Trend</th><th class=l>Player</th><th class=l>School</th><th>Pos</th><th>Age</th><th>Range</th><th>Boards</th><th>PTS/REB/AST</th><th class=l>Next game</th></tr></thead><tbody>' + (ps.length ? ps.map(row).join("") : '<tr><td colspan="10" class="note">No prospects match.</td></tr>') + "</tbody></table></div></div>" +
    '<p class="note">Board rank, trend (last ' + (BOARD && BOARD.dates ? BOARD.dates.length : "") + " snapshots), range (best–worst outlet rank) and boards (outlets ranking him) come from the Big Board, as of " + dLabel(BOARD && BOARD.asof) + ". International prospects are on the Big Board itself.</p>";
}

function matchup(q) {
  let a = byId[q.get("a")], b = byId[q.get("b")], site = q.get("site") || "n";
  if (!a || !b) {
    const t0 = dayNY(), g = D.games.filter(x => x.day === t0 && x.state === "pre").sort((x, y) => watchIndex(y, lineFor(y)) - watchIndex(x, lineFor(x)))[0];
    if (g && !a && !b) { a = byId[g.away]; b = byId[g.home]; site = g.neutral ? "n" : "b"; }
    else { const r = M.ranked(D.teams); a = a || r[0]; b = b || (r[1].id === a.id ? r[0] : r[1]); }
  }
  // when these two actually play (the next meeting, else the last one), open on that court
  const pair0 = (x) => (x.home === a.id && x.away === b.id) || (x.home === b.id && x.away === a.id);
  const meets = [...D.games.filter(pair0), ...((SCHED && SCHED.games) || []).filter(pair0)];
  const game0 = meets.filter((x) => x.state !== "post").sort((x, y) => x.day.localeCompare(y.day))[0] || meets.filter((x) => x.state === "post").sort((x, y) => y.day.localeCompare(x.day))[0];
  if (!q.get("site") && game0) site = game0.neutral ? "n" : game0.home === a.id ? "a" : "b";
  const past = game0 && game0.state === "post" && !q.get("site");
  const neutral = site === "n", home = site === "a" ? a : b, away = home === a ? b : a;
  const l0 = M.line(home, away, neutral, avg);
  // availability: ?out=ids (or "none"); without it, start from who missed each team's last game
  const outParam = q.get("out"), detected = new Set([...outLast(a), ...outLast(b)].map((o) => o.id));
  const outSet = outParam == null ? (past ? new Set() : detected) : new Set(outParam === "none" ? [] : outParam.split(","));
  const rot = (t) => (rosters[t.id] || []).filter((p) => (stat(p, "gp") || 0) >= 1 && (stat(p, "min") || 0) >= 8).sort((x, y) => (stat(y, "min") || 0) - (stat(x, "min") || 0)).slice(0, 9);
  // everyone checked on a team counts together: the bench that covers for one also covers for the next
  const lossOf = (t) => M.teamLoss(rosters[t.id] || [], rot(t).filter((p) => outSet.has(String(p.id))).map((p) => p.id));
  const lost = (t) => { const L = lossOf(t); return Object.keys(L.per).reduce((s2, id) => s2 + L.per[id] * playedShare(playerById(id)), 0); };
  const lh = lost(home), la = lost(away);
  const l = l0 && (lh || la) ? { ...l0, homePts: l0.homePts - lh, awayPts: l0.awayPts - la, spread: M.round(l0.spread - lh + la), total: M.round(l0.total - lh - la), homeProb: M.round(M.phi((l0.spread - lh + la) / M.SPREAD_SD), 3), adjusted: true } : l0;
  const controls = '<div class="controls">' + teamSelect("a", a.id, "Team") + '<button class="btn" type="button" data-swap>⇄ Swap</button>' + teamSelect("b", b.id, "Opponent") + '<label>Court' + seg("site", [["a", a.short + " home"], ["n", "Neutral"], ["b", b.short + " home"]], site) + "</label></div>";
  if (!l) return '<h2 class="sec">Spread machine</h2>' + controls + '<p class="callout">One of these teams has no efficiency ratings yet, so the hub can\'t set a line.</p>';
  const aProb = home === a ? l.homeProb : 1 - l.homeProb, aPts = home === a ? l.homePts : l.awayPts, bPts = home === a ? l.awayPts : l.homePts;
  const fav = aProb >= 0.5 ? a : b, dog = fav === a ? b : a, sp = Math.abs(l.spread);
  const venues = [["a", a.short + " home"], ["n", "Neutral"], ["b", b.short + " home"]].map(([s, lab]) => { const h = s === "a" ? a : b, w = h === a ? b : a, x = M.line(h, w, s === "n", avg), pa = h === a ? x.homeProb : 1 - x.homeProb, m = h === a ? x.spread : -x.spread; return "<tr><td>" + esc(lab) + "</td><td>" + (Math.abs(m) < 0.5 ? "Pick'em" : esc((m > 0 ? a : b).short) + " −" + half(m)) + "</td><td>" + pct(pa) + "</td><td>" + pct(1 - pa) + "</td></tr>"; }).join("");
  const tape = [
    ["Market rating rank", t => mktRank(t) || "—", t => -(mktRank(t) || 999)], ["Torvik rank", t => tvRank(t) || "—", t => -(tvRank(t) || 999)], ["Haslametrics rank", t => int(t.haslamRank), t => -(t.haslamRank || 999)], ["BPI rank", t => int(t.bpiRank), t => -(t.bpiRank || 999)], ["Record", rec, null],
    ["Adj. offense", t => f1(t.metrics.adjO), t => t.metrics.adjO], ["Adj. defense", t => f1(t.metrics.adjD), t => -t.metrics.adjD], ["Net", t => sg(M.em(t)), t => M.em(t)],
    ["Pace", t => f1(t.metrics.tempo), null], ["3-point rate", t => f1(t.metrics.threeShare) + "%", null], ["3P%", t => f1(t.metrics.threePct), t => t.metrics.threePct],
    ["Opp 3P%", t => f1(t.metrics.oppThreePct), t => -t.metrics.oppThreePct], ["Rim rate", t => f1(t.metrics.rimShare) + "%", null], ["Rim FG%", t => f1(t.metrics.rimPct), t => t.metrics.rimPct],
    ["Schedule rank (SOS)", t => int(t.metrics.sosRank), t => -(t.metrics.sosRank || 999)]
  ].map(([lab, v, edge]) => { const ea = edge ? edge(a) : null, eb = edge ? edge(b) : null, w = edge && fin(ea) && fin(eb) && ea !== eb ? (ea > eb ? "a" : "b") : ""; return "<tr><td" + (w === "a" ? ' class="edge"' : "") + ">" + v(a) + '</td><td class="mid">' + lab + "</td><td" + (w === "b" ? ' class="edge"' : "") + ">" + v(b) + "</td></tr>"; }).join("");
  const keyMen = t => (rosters[t.id] || []).filter(hasGames).sort((x, y) => (stat(y, "pts") || 0) - (stat(x, "pts") || 0)).slice(0, 5).map(p => "<li>" + playerLink(p) + badges(p) + '<span class="grow"></span><span class="num">' + f1(stat(p, "pts")) + "/" + f1(stat(p, "reb")) + "/" + f1(stat(p, "ast")) + "</span></li>").join("") || '<li class="note">No stats yet</li>';
  const g = D.games.find(x => (x.home === a.id && x.away === b.id) || (x.home === b.id && x.away === a.id));
  const pair = (x) => (x.home === a.id && x.away === b.id) || (x.home === b.id && x.away === a.id);
  // prefer ESPN's own game (numeric id) over a schedule placeholder for the same game
  const meet = [...D.games.filter(pair), ...((SCHED && SCHED.games) || []).filter(pair)].filter((x) => BET && BET.games && BET.games[x.id]).sort((x, y) => /^\d+$/.test(y.id) - /^\d+$/.test(x.id))[0];
  // the shared game page (assets/pcard.js): pickers on top, then the scoreboard header and the tabs every hub uses
  const left = neutral ? a : away, right = neutral ? b : home, lProb = left === a ? aProb : 1 - aProb;
  const g0live = game0 && game0.state === "in", g0done = game0 && game0.state === "post";
  const gsc = (t) => { if (!game0 || !(g0live || g0done)) return null; const hs = fin(game0.homeScore) ? game0.homeScore : game0.hs, as = fin(game0.awayScore) ? game0.awayScore : game0.as; return t.id === game0.home ? hs : as; };
  const sideOf = (t) => { const sc = gsc(t), osc = gsc(t === a ? b : a); return { logo: logo(t), name: t.short, rec: rec(t) + (t.haslamRank ? " · Rk " + int(t.haslamRank) : ""), href: "#/team?id=" + encodeURIComponent(t.id), color: t.color, score: sc, won: g0done && fin(sc) && fin(osc) && sc > osc }; };
  const bx = meet && BET && BET.games && BET.games[meet.id], bsp = bx && bx.an && bx.an.sp && fin(bx.an.sp[0]) ? bx.an.sp[0] : null, bH = meet && byId[meet.home], bA = meet && byId[meet.away];
  const bookLine = bsp == null || !bH || !bA ? null : Math.abs(bsp) < 0.5 ? "Pick'em" : (bsp < 0 ? bH : bA).short + " −" + half(Math.abs(bsp));
  const status = !game0 ? "Any two teams, any court" : g0done ? "<b>Final</b> · " + dLabel(game0.day, { weekday: "short" }) : g0live ? '<b class="live">● Live</b>' : dLabel(game0.at || game0.day, { weekday: "long" }) + (game0.at ? " · " + new Date(game0.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) + " ET" : "");
  const upset = sp >= 0.5 && Math.min(aProb, 1 - aProb) >= 0.25 && (dog.haslamRank || 999) - (fav.haslamRank || 999) >= 25 ? '<p class="callout">Upset watch: ' + esc(dog.short) + " wins this about " + pct(Math.min(aProb, 1 - aProb)) + " of the time.</p>" : "";
  return window.PCard.game({
    before: '<h2 class="sec">Spread machine</h2>' + controls,
    away: sideOf(left), home: sideOf(right), at: neutral ? "vs" : "at",
    status, meta: [neutral ? "Neutral court" : "", game0 && game0.conf ? "Conference game" : ""],
    verdict: "<b>" + (sp < 0.5 ? "Pick'em" : esc(fav.short) + " by " + half(sp)) + "</b> " + (neutral ? "on a neutral court" : "at " + esc(home.short)) + "<br>Projected " + esc(a.short) + " " + Math.round(aPts) + ", " + esc(b.short) + " " + Math.round(bPts) + " · " + f1(l.pace, 0) + " possessions" + (l.adjusted ? " · adjusted for who sits" : ""),
    head: [{ v: sp < 0.5 ? "Pick'em" : fav.short + " −" + half(sp), l: "Hub line" }, bookLine ? { v: bookLine, l: g0done ? "Closing line" : "Book line" } : null, { v: half(l.total), l: "Hub total" }, { v: pct(Math.max(aProb, 1 - aProb)), l: fav.short + " win chance" }],
    prob: { away: lProb, src: "Hub model" },
    tabs: [
      { id: "matchup", label: "Matchup", html: upset + '<div class="two">' + muSide(a, b) + muSide(b, a) + '</div><p class="note">Percentiles against all Division I teams, each side\'s offense next to the other\'s defense. Red is good, blue is bad; the bigger number wins the row.</p>' },
      { id: "players", label: "Players", html: (() => {
      const card = (t) => { const det = new Map(outLast(t).map((o) => [o.id, o])); return '<div class="panel avail-pick"><h3>' + logo(t) + " " + esc(t.short) + " <small>check anyone who sits</small></h3><ul class=\"rlist\">" +
        rot(t).map((p) => { const id = String(p.id), d = det.get(id), v = M.pointValue(p, rosters[t.id]) * playedShare(p); return '<li><label class="grow"><input type="checkbox" data-out="' + esc(id) + '"' + (outSet.has(id) ? " checked" : "") + "> " + esc(p.name) + ' <small class="sub">' + f1(stat(p, "min"), 0) + " min" + (d ? " · missed " + (d.m > 1 ? "last " + d.m + " games" : "last game") + (d.note ? " (" + esc(d.note) + ")" : "") : "") + '</small></label><span class="num">' + (v >= 0.05 ? "−" + f1(v) : "—") + "</span></li>"; }).join("") + "</ul></div>"; };
      return '<div class="two">' + card(a) + card(b) + '</div><p class="note">' + (l.adjusted ? "Line adjusted for the players checked: " + [[home, lh], [away, la]].filter((x) => x[1] > 0).map((x) => esc(x[0].short) + " −" + f1(x[1])).join(", ") + " points. " : "") + "Each player\'s worth here is what his absence moves this line: his Game Score per 40 minutes minus that of the teammates who would take his minutes (mostly the bench, more at his position), times his minutes, at half a point of margin per Game Score point (what Division I team ratings show). Small samples lean toward what players with his minutes usually produce. Several players out on one team count together, so the second absence costs more when the bench is already stretched. A player who has already missed games counts only for the share he played, since the ratings already include the games he sat. Players who missed their team\'s last game (ESPN box scores) start checked." + (outParam != null ? ' <a href="#/matchup?a=' + esc(a.id) + "&b=" + esc(b.id) + "&site=" + site + '">Reset to last game\'s absences</a>' : "") + "</p>";
    })() + '<div class="two"><div class="panel"><h3>' + esc(a.short) + ' go-to players</h3><ul class="rlist">' + keyMen(a) + '</ul></div><div class="panel"><h3>' + esc(b.short) + ' go-to players</h3><ul class="rlist">' + keyMen(b) + "</ul></div></div>" },
      { id: "betting", label: "Betting", html: meet ? betPanel(meet, byId[meet.home], byId[meet.away]) : '<p class="note">These two aren\'t on the schedule, so there are no book lines or bets. The hub\'s line is up top.</p>' },
      { id: "details", label: "Details", html: '<div class="two"><div class="panel"><h3>Tale of the tape</h3><div class="scroll"><table class="t tape"><thead><tr><th>' + esc(a.short) + '</th><th class="mid"></th><th>' + esc(b.short) + "</th></tr></thead><tbody>" + tape + "</tbody></table></div></div>" +
        '<div><div class="panel"><h3>At every court</h3><table class="t"><thead><tr><th class=l>Court</th><th>Line</th><th>' + esc(a.short) + "</th><th>" + esc(b.short) + "</th></tr></thead><tbody>" + venues + "</tbody></table></div></div></div>" +
        (fin(l.mkt) ? (() => { const side = (m) => { const v = home === a ? m : -m; return Math.abs(v) < 0.5 ? "pick'em" : esc((v > 0 ? a : b).short) + " by " + half(Math.abs(v)); }; const tl = tvLine(home, away, neutral); return '<p class="note">Market rating: ' + side(l.mkt) + " · Haslametrics: " + side(l.hub) + (tl != null ? " · Torvik: " + side(tl) : "") + " · The hub\'s line weights the market rating 80% once both teams have " + X.mkt.full + "+ lined games.</p>"; })() : "") + '<p class="note">The hub\'s line blends a market rating (team ratings fit to every closing point spread this season) with Haslametrics\' adjusted efficiency, then turns the margin into a win probability. The total comes from the two offenses against the two defenses at their average pace.</p>' }
    ]
  });
}

function bracket(q) {
  const S_ = SIM(), m = D.march;
  if (!S_) return '<p class="callout">Tournament odds arrive with the next data update.</p>';
  const conf = q.get("conf") || "", show = q.get("show") || "field", sort = q.get("sort") || "title";
  const cols = { title: o => o.r[6], f4: o => o.r[4], e8: o => o.r[3], s16: o => o.r[2], r32: o => o.r[1], in: o => o.in, aq: o => o.aq, seed: o => o.seed === null ? null : -o.seed };
  let rows = Object.entries(S_.teams).filter(([id, o]) => (!conf || byId[id].conference === conf) && (show === "all" || conf || (show === "bubble" ? o.in >= 0.15 && o.in <= 0.85 && o.aq < o.in * 0.6 : o.in >= 0.5)));
  const key = cols[sort] || cols.title;
  rows.sort((a, b) => { const x = key(a[1]), y = key(b[1]); return (x == null) - (y == null) || (y ?? 0) - (x ?? 0) || b[1].in - a[1].in; });
  const cell = x => x >= 0.995 ? '<td class="hot">>99%</td>' : x < 0.001 ? '<td class="note">–</td>' : '<td style="--p:' + Math.min(1, x * 1.6).toFixed(2) + '" class="heat">' + (x < 0.01 ? "<1%" : Math.round(x * 100) + "%") + "</td>";
  const tr = ([id, o]) => { const t = byId[id]; return '<tr class="go" data-href="#/team?id=' + esc(id) + '"><td class="tm">' + logo(t) + '<span class="nm">' + esc(t.short) + '</span><small class="cf">' + esc(t.conference) + " · " + rec(t) + "</small></td><td>" + (o.mode ? "<b>" + o.mode + '</b> <small class="rr">' + f1(o.seed) + "</small>" : "–") + "</td>" + cell(o.in) + cell(o.aq) + o.r.slice(1).map(cell).join("") + "</tr>"; };
  const region = (r, k) => '<div class="region"><h4>' + ["East", "South", "Midwest", "West"][k] + "</h4>" + r.map(sl => '<div class="bs"><b class="sd">' + sl.seed + "</b>" + sl.teams.map(id => { const t = byId[id], o = odds(id); return '<a href="#/team?id=' + esc(id) + '">' + logo(t) + '<span class="nm">' + esc(t.short) + '</span><small>' + (o && o.r[6] >= 0.001 ? pct(o.r[6]) : "") + "</small></a>"; }).join("") + "</div>").join("") + "</div>";
  const bubble = (ids, lab) => '<div class="panel"><h3>' + lab + '</h3><ul class="rlist">' + ids.map(id => { const t = byId[id], o = odds(id); return "<li>" + teamLink(t, { rank: true }) + '<span class="grow sub">' + esc(t.conference) + " · " + rec(t) + '</span><span class="num">' + pct(o && o.in) + "</span></li>"; }).join("") + "</ul></div>";
  return '<h2 class="sec">Tournament odds</h2><p class="lede">The rest of the season played out ' + S_.sims.toLocaleString("en-US") + ' times, through conference tournaments, selection and the 76-team tournament. Each team\'s chance to make the field, earn its conference\'s automatic bid and reach every round. Updated ' + dLabel(X.updated) + ".</p>" +
    titleStrip(8) +
    '<div class="controls">' + confSelect(conf) + seg("show", [["field", "Contenders"], ["bubble", "Bubble"], ["all", "All 365"]], show) + '<a class="btn" href="#/bubble">Bubble watch →</a></div>' +
    '<div class="panel"><div class="scroll"><table class="t odds"><thead><tr><th class=l>Team</th>' + sortTh("seed", "Seed", sort, "Most likely seed, with the average seed when in the field") + sortTh("in", "Make it", sort) + sortTh("aq", "Auto bid", sort) + sortTh("r32", "R32", sort) + sortTh("s16", "Sweet 16", sort) + sortTh("e8", "Elite 8", sort) + sortTh("f4", "Final Four", sort) + "<th>Title game</th>" + sortTh("title", "Champion", sort) + "</tr></thead><tbody>" +
    (rows.length ? rows.map(tr).join("") : '<tr><td colspan="10" class="note">No teams match.</td></tr>') + "</tbody></table></div></div>" +
    '<h2 class="sec">Projected bracket</h2><p class="lede">If the season ended with today\'s ratings: the favorite in each conference tournament takes the automatic bid, the next 44 strongest teams get at-large spots, and seeds follow the S-curve. Pairs play in the Opening Round. Percentages are title odds.</p>' +
    '<div class="regions">' + S_.bracket.map(region).join("") + "</div>" +
    '<div class="two">' + bubble(S_.lastIn, "Last in") + bubble(S_.firstOut, "First out") + "</div>" +
    (m ? '<details class="org"><summary>Haslametrics\' field today (' + dLabel(m.updated) + ')</summary><div class="seeds">' + Array.from({ length: 16 }, (_, k) => k + 1).map(sd => '<div class="sl"><b class="sd">' + sd + "</b>" + m.slots.filter(x => x.seed === sd).map(sl => '<div class="slot' + (sl.teamIds.length > 1 ? " ff" : "") + '">' + sl.teamIds.map(id => { const t = byId[id]; return t ? '<a href="#/team?id=' + esc(id) + '">' + logo(t) + '<span class="nm">' + esc(t.short) + "</span></a>" : ""; }).join("") + "</div>").join("") + "</div>").join("") + "</div></details>" : "") +
    '<p class="note">' + esc(S_.method) + " Regions are named for layout only; the real committee also weighs résumé, which this strength-first selection doesn't.</p>";
}

/* ---------- bubble watch ---------- */
const BUCKETS = [["lock", "Locks", 0.95, 1.01], ["should", "Should be in", 0.75, 0.95], ["work", "Work to do", 0.35, 0.75], ["long", "Long shots", 0.08, 0.35]];
function bucketOf(o) {
  if (!o) return null;
  if (o.in >= 0.95) return "lock";
  if (o.in < 0.08 || o.aq >= 0.6 * o.in) return null; // a one-bid league's path is its automatic bid, not the bubble
  return BUCKETS.find(b => o.in >= b[2] && o.in < b[3])[0];
}
function bubbleHist() {
  const H = (X && X.bubbleHist) || {}, days = Object.keys(H).sort(), last = days[days.length - 1];
  if (!last || days.length < 2) return { H, days, ago: null };
  const wk = new Date(Date.parse(last + "T12:00:00Z") - 7 * 864e5).toISOString().slice(0, 10);
  return { H, days, ago: days.filter(d => d <= wk).pop() || days[0] };
}
function moveChip(id, hb) {
  if (!hb.ago) return "";
  const o = odds(id), was = hb.H[hb.ago][id]; if (!o || was === undefined) return "";
  const d = Math.round((o.in - was) * 100);
  return Math.abs(d) < 2 ? '<span class="mv">–</span>' : '<span class="mv ' + (d > 0 ? "up" : "dn") + '" title="Since ' + dLabel(hb.ago) + '">' + (d > 0 ? "▲" : "▼") + Math.abs(d) + "</span>";
}
function gameById(id) { return D.games.find(g => g.id === id) || (SCHED ? SCHED.games.find(g => g.id === id) : null); }
function nextFor(id) {
  const S_ = SIM(), g = nextGame(id); if (!g) return "";
  const home = g.home === id, o = byId[home ? g.away : g.home]; if (!o) return "";
  const l = lineFor(g), sw = (S_.swing || []).find(x => x.id === g.id), sp = sw ? (home ? sw.h : sw.a) : null;
  return '<span class="nx">' + dLabel(g.day, { weekday: "short" }) + " " + (home ? "vs " : g.neutral ? "vs " : "at ") + esc(o.short) + (l ? " · " + pct(home ? l.homeProb : 1 - l.homeProb) : "") + (sp && sp[0] - sp[1] >= 0.02 ? ' · <b title="Chance to make the field after a win / a loss">' + pct(sp[0]) + " / " + pct(sp[1]) + "</b>" : "") + "</span>";
}
function bubbleRow(id, o, hb, tag) {
  const t = byId[id];
  return '<li class="br"><a class="tl" href="#/team?id=' + esc(id) + '">' + logo(t) + rk(t) + '<span class="nm">' + esc(t.short) + "</span></a>" + (tag || "") +
    '<span class="sub">' + rec(t) + (netOf(t) ? " · NET " + netOf(t).rank + (netOf(t).q[0] ? " · Q1 " + esc(netOf(t).q[0]) : "") : "") + " · WAB " + sg(o.wab) + (o.mode ? " · " + o.mode + " seed" : "") + "</span>" +
    '<span class="odd"><b>' + pct(o.in) + "</b>" + moveChip(id, hb) + "</span>" + nextFor(id) + "</li>";
}
function bubble(q) {
  const S_ = SIM();
  if (!S_) return '<p class="callout">Bubble watch arrives with the next data update.</p>';
  ensureSched();
  const conf = q.get("conf") || "", show = q.get("show") || "conf", hb = bubbleHist();
  const rows = Object.entries(S_.teams).map(([id, o]) => [id, o, bucketOf(o)]).filter(r => r[2] && byId[r[0]] && (!conf || byId[r[0]].conference === conf));
  const count = k => rows.filter(r => r[2] === k).length;
  const lastIn = new Set((S_.lastIn || []).slice(-4)), firstOut = new Set((S_.firstOut || []).slice(0, 4));
  const tag = id => lastIn.has(id) ? '<span class="pill warn">Last 4 in</span>' : firstOut.has(id) ? '<span class="pill">First 4 out</span>' : "";
  const bids = {};
  Object.entries(S_.teams).forEach(([id, o]) => { const c = byId[id] && byId[id].conference; if (c) bids[c] = (bids[c] || 0) + o.in; });
  const topConfs = Object.entries(bids).sort((a, b) => b[1] - a[1]).filter(([, v]) => v >= 1.5);
  const maxBids = topConfs.length ? topConfs[0][1] : 1;
  let body = "";
  if (show === "cut") {
    const list = rows.filter(r => r[2] !== "lock").sort((a, b) => b[1].in - a[1].in);
    const cut = list.findIndex(r => r[1].in < 0.5);
    body = '<div class="panel"><h3>Around the cut line <small>chance to make the field</small></h3><ol class="rlist bub">' + list.map((r, k) => (k === cut ? '<li class="cutline"><span>Cut line · 50%</span></li>' : "") + bubbleRow(r[0], r[1], hb, tag(r[0]))).join("") + "</ol></div>";
  } else {
    const confs = [...new Set(rows.map(r => byId[r[0]].conference))].sort((a, b) => (bids[b] || 0) - (bids[a] || 0));
    body = '<div class="bconfs">' + confs.map(c => {
      const mine = rows.filter(r => byId[r[0]].conference === c).sort((a, b) => b[1].in - a[1].in);
      if (!mine.some(r => r[2] !== "lock") && !conf) { if ((bids[c] || 0) < 1.5) return ""; }
      const locks = mine.filter(r => r[2] === "lock");
      return '<section class="panel bconf"><h3>' + esc(c) + " <small>" + f1(bids[c] || 0) + " bids expected</small></h3>" +
        (locks.length ? '<div class="locks"><span class="bl">Locks</span>' + locks.map(([id]) => '<a href="#/team?id=' + esc(id) + '" title="' + pct(S_.teams[id].in) + '">' + logo(byId[id]) + '<span class="nm">' + esc(byId[id].short) + "</span></a>").join("") + "</div>" : "") +
        BUCKETS.slice(1).map(([k, lab]) => { const rs = mine.filter(r => r[2] === k); return rs.length ? '<p class="bl">' + lab + '</p><ul class="rlist bub">' + rs.map(r => bubbleRow(r[0], r[1], hb, tag(r[0]))).join("") + "</ul>" : ""; }).join("") + "</section>";
    }).join("") + "</div>";
  }
  const swing = (S_.swing || []).filter(g => !conf || byId[g.home].conference === conf || byId[g.away].conference === conf).slice(0, 12);
  const swCard = g => {
    const h = byId[g.home], a = byId[g.away], gm = gameById(g.id), l = gm ? lineFor(gm) : null, hp = l ? l.homeProb : g.hp;
    const side = (t, p, sp) => '<div class="sw-t">' + logo(t) + '<a class="nm" href="#/team?id=' + esc(t.id) + '">' + esc(t.short) + '</a><span class="pr">' + pct(p) + "</span>" +
      (sp[0] - sp[1] >= 0.02 ? '<span class="ifs"><b>' + pct(sp[0]) + "</b> win · <b>" + pct(sp[1]) + "</b> loss</span>" : '<span class="ifs note">' + pct(odds(t.id) && odds(t.id).in) + " either way</span>") + "</div>";
    return '<article class="swc"><header>' + dLabel(g.day, { weekday: "short" }) + (gm ? " · " + tip(gm) + (gm.at ? " ET" : "") + (gm.tv ? " · " + esc(gm.tv) : "") : "") + '<span class="pill">±' + Math.round(g.big * 100) + "</span></header>" +
      side(a, 1 - hp, g.a) + side(h, hp, g.h) + "</article>";
  };
  return '<h2 class="sec">Bubble watch</h2><p class="lede">Every team whose at-large hopes are in play, from ' + S_.sims.toLocaleString("en-US") + " simulated seasons. Selection here blends each team's rating with Wins Above Bubble (WAB): each result minus the chance a bubble-strength team would have won the same game, the résumé number on the committee's team sheets. Teams in one-bid leagues are left out unless they're in either way. Updated " + dLabel(X.updated) + ".</p>" +
    tiles4([[count("lock"), "Locks · 95%+"], [count("should"), "Should be in · 75-95%"], [count("work"), "Work to do · 35-75%"], [count("long"), "Long shots · 8-35%"]]) +
    '<div class="controls">' + confSelect(conf) + seg("show", [["conf", "By conference"], ["cut", "Cut line"]], show) + '<a class="btn" href="#/bracket?show=bubble">Bracket odds →</a></div>' +
    (swing.length ? '<h3 class="ch">Games that matter this week</h3><p class="note">Each team\'s chance to make the field after a win and after a loss. ±: the biggest swing in the game.</p><div class="swings">' + swing.slice(0, 6).map(swCard).join("") + "</div>" + (swing.length > 6 ? '<details class="more-sw"><summary>' + (swing.length - 6) + ' more games</summary><div class="swings">' + swing.slice(6).map(swCard).join("") + "</div></details>" : "") : "") +
    body +
    (!conf && topConfs.length ? '<div class="panel"><h3>Bids by conference <small>expected teams in the field</small></h3><div class="body"><div class="ladder">' + topConfs.map(([c, v]) => '<div class="lr"><span>' + esc(c) + '</span><i><b style="width:' + (v / maxBids * 100).toFixed(1) + '%"></b></i><em>' + f1(v) + "</em></div>").join("") + "</div></div></div>" : "") +
    '<p class="note">WAB and the selection blend are the hub\'s estimate of how the committee reads a résumé (rating + ' + (S_.resume || 1) + " × WAB); the real committee also looks at quadrant records, road wins and the eye test. Movement compares with " + (hb.ago ? dLabel(hb.ago) : "the first day of tracking") + ".</p>";
}

function method() {
  const r = X && X.record, src = Object.values(D.sources || {});
  const graded = X ? Object.values(X.lines.games).filter(v => v.final).sort((a, b) => b.day.localeCompare(a.day)) : [];
  const upsets = graded.filter(v => v.upset).slice(0, 8);
  return '<div class="method"><h2 class="sec">How it works</h2>' +
    "<h3>The market rating</h3><p>Every closing point spread says one team is so many points better than the other. The hub solves for the team ratings, plus a home-court value (" + (X && X.mkt ? f1(X.mkt.home) : "3.1") + " points this season), that best explain every closing line so far, pulled lightly toward average. Home court is measured first without that pull: strong teams host most of their early games, and pulling their ratings toward average had pushed home court up to 3.6, which predicted worse on held-out games. Each team then gets its own home edge from how its home lines have run, pulled hard toward the league value and capped at 2 points either way, so a team whose building the market respects gets a little more. Tested on 275 games the hub had logged before tipoff, using only lines from earlier days, the market rating missed final margins by 10.55 points on average. The Haslametrics-only line missed by 11.08 and that game\'s own closing line by 10.70. Adding more than a little Haslametrics made the market rating worse, so the hub\'s line is 80% market rating and 20% Haslametrics once both teams have " + (X && X.mkt ? X.mkt.full : 4) + " lined games, leaning back toward Haslametrics before that. Bart Torvik\'s T-Rank is pulled daily too and shown beside the others. Tested on the same games with his ratings from the day before each one, he missed by 10.71 points, and blending him in didn\'t improve the market rating, so he isn\'t part of the line. His daily archive keeps the test running.</p>" +
    "<h3>The line</h3><p>Each team's projected points are its adjusted offense times the opponent's adjusted defense, divided by the Division I average (" + f1(avg) + " points per 100 possessions), scaled to the two teams' average pace. Home court is worth " + M.HOME_EDGE + " points, split between the two scores. The margin becomes a win probability with a normal curve whose spread is " + M.SPREAD_SD + " points: how far the hub\'s lines have actually missed over its last 400 graded games, measured again every day. Early-season ratings miss by more, so the hub is less sure of itself in November than in March. Ratings are Haslametrics' adjusted efficiency and tempo; early in the season they still lean on preseason priors.</p>" +
    "<h3>Keeping score</h3><p>The updater logs the hub's line for each scheduled game, refreshing it until tipoff, then grades it against the final. Nothing is graded with hindsight ratings.</p>" +
    (r && r.games ? '<div class="panel"><h3>Hub record <small>since ' + dLabel(X.lines.since) + "</small></h3>" + tiles4([[r.right + "-" + (r.games - r.right), "Picking winners"], [Math.round(r.right / r.games * 100) + "%", "Right"], [f1(r.avgMiss), "Avg spread miss"], [f1(r.avgTotalMiss), "Avg total miss"]]) + '<table class="t"><thead><tr><th class=l>Confidence</th><th>Games</th><th>Right</th><th>Expected</th></tr></thead><tbody>' + r.buckets.map(b => "<tr><td>" + esc(b.label) + "</td><td>" + b.games + "</td><td>" + (b.games ? Math.round(b.right / b.games * 100) + "%" : "—") + "</td><td>" + (fin(b.expected) ? b.expected + "%" : "—") + "</td></tr>").join("") + "</tbody></table></div>" : '<p class="callout">The hub started logging lines on ' + dLabel(X && X.lines.since || D.today) + ". Its record appears once those games go final.</p>") +
    (upsets.length ? '<div class="panel"><h3>Biggest upsets of the hub\'s lines</h3><ul class="rlist">' + upsets.map(v => { const h = byId[v.home], a = byId[v.away], winner = v.final[0] > v.final[1] ? h : a; return "<li>" + logo(winner) + '<span class="grow"><b>' + esc(winner.short) + "</b> beat " + esc((winner === h ? a : h).short) + " " + int(Math.max(...v.final)) + "-" + int(Math.min(...v.final)) + '<span class="sub">' + dLabel(v.day) + " · hub had them at " + pct(winner === h ? v.homeProb : 1 - v.homeProb) + "</span></span></li>"; }).join("") + "</ul></div>" : "") +
    "<h3>Season simulation</h3><p>" + esc(SIM() ? SIM().method : "") + " Every league plays an eight-team conference tournament. Wins Above Bubble counts each finished game against Division I opponents: the result (1 or 0) minus the chance a team with the 45th-best rating would have won it at the same venue.</p>" +
    "<h3>Watchability</h3><p>A 0-100 score for each game: half from the two teams' national rank in efficiency margin, up to 30 for a close line, a little for pace, and bonuses for NBA Big Board top-60 prospects, Naismith watch-list players, conference games and games in progress.</p>" +
    "<h3>Naismith ladder</h3><p>" + esc(X ? X.naismith.method : "") + " The official watch list comes from the Atlanta Tipoff Club; players can play their way on and off it.</p>" +
    "<h3>Sources</h3><ul>" + src.map(s => '<li><a href="' + safe(s.url) + '" target="_blank" rel="noopener">' + esc(s.name) + "</a>: " + esc(s.status === "linked" ? "linked, not connected. " + (s.note || "") : "connected" + (s.updated ? ", updated " + dLabel(s.updated) : "") + (s.coverage ? " (" + s.coverage + ")" : "")) + "</li>").join("") +
    '<li><a href="../draft/">NBA Big Board</a>: the site\'s consensus 2027 board, matched to college rosters by name and school.</li><li><a href="' + safe(X && X.naismith.url) + '">Naismith Trophy watch list</a> (' + esc(X && X.naismith.source || "") + ").</li></ul>" +
    "<p>KenPom, Bart Torvik, EvanMiya and the rest are great; their numbers aren't shown here unless a feed is connected, and nothing local is labeled with their metric names.</p></div>";
}

/* ---------- player card ---------- */
// Percentiles against Division I regulars (3+ games, 15+ minutes a game) at his position (guards, forwards, centers),
// so a guard's rebounding is judged against guards. Rates need volume behind them: TS% 5+ shots a game, 3P% two
// threes a game, assist-to-turnover a turnover a game. Per game, the way the season line reads.
const PCT_STATS = [
  ["pts", "Scoring", (p) => stat(p, "pts")],
  ["ts", "Efficiency (TS%)", (p) => ((stat(p, "fga") || 0) >= 5 ? stat(p, "ts") : null)],
  ["tp", "Three-point %", (p) => ((stat(p, "threeAtt") || 0) >= 2 ? stat(p, "threePct") : null)],
  ["tpa", "Threes a game", (p) => stat(p, "threeAtt")],
  ["reb", "Rebounding", (p) => stat(p, "reb")],
  ["ast", "Playmaking", (p) => stat(p, "ast")],
  ["ato", "Ball security (A/TO)", (p) => ((stat(p, "tov") || 0) >= 1 ? (stat(p, "ast") || 0) / stat(p, "tov") : null)],
  ["stl", "Steals", (p) => stat(p, "stl")],
  ["blk", "Blocks", (p) => stat(p, "blk")],
  ["gs", "Game Score", (p) => M.gameScore(p)],
];
let PCT_POOL = null;
const posGroup = (p) => { const s = String(p.pos || "").toUpperCase(); return /C/.test(s) && !/G/.test(s) ? "C" : /F/.test(s) && !/G/.test(s) ? "F" : "G"; };
const POS_NAME = { G: "guards", F: "forwards", C: "centers" };
function pctPool() {
  if (PCT_POOL) return PCT_POOL;
  PCT_POOL = {};
  const regs = D.players.filter((p) => (stat(p, "gp") || 0) >= 3 && (stat(p, "min") || 0) >= 15);
  for (const g of ["G", "F", "C"]) {
    const grp = regs.filter((p) => posGroup(p) === g);
    PCT_POOL[g] = { n: grp.length, sorted: Object.fromEntries(PCT_STATS.map(([k, , fn]) => [k, grp.map(fn).filter(fin).sort((a, b) => a - b)])) };
  }
  return PCT_POOL;
}
function pctOf(sorted, v) {
  if (!sorted || sorted.length < 10 || !fin(v)) return null;
  let lo = 0, eq = 0;
  for (const w of sorted) { if (w < v) lo++; else if (w === v) eq++; }
  return Math.round(100 * (lo + Math.max(0, eq - 1) / 2) / (sorted.length - 1));
}
function pctColorC(v) { const t = Math.max(0, Math.min(100, v)) / 100, mx = (a, b, k) => Math.round(a + (b - a) * k); const c = t < 0.5 ? [mx(54, 222, t * 2), mx(97, 222, t * 2), mx(173, 222, t * 2)] : [mx(222, 210, (t - 0.5) * 2), mx(222, 45, (t - 0.5) * 2), mx(222, 73, (t - 0.5) * 2)]; return "rgb(" + c.join(",") + ")"; }
// the profile rows for the card: [{label, sub, pct}] against his position group, plus the pool it was measured on
function pctRows(p) {
  if ((stat(p, "gp") || 0) < 1) return null;
  const g = posGroup(p), pool = pctPool()[g];
  const rows = PCT_STATS.map(([k, label, fn]) => { const v = fn(p), pc = pctOf(pool.sorted[k], v); return pc == null ? null : { label: label.replace(" (TS%)", "").replace(" (A/TO)", ""), sub: f1(v, k === "ato" ? 2 : 1) + ({ ts: "% TS", tp: "% from 3", ato: " ast/to" }[k] || ""), pct: pc }; }).filter(Boolean);
  return rows.length ? { rows, g, pool, reg: (stat(p, "gp") || 0) >= 3 && (stat(p, "min") || 0) >= 15 } : null;
}
// his share of what his team scores (the roster's points a game, summed)
function ordinalC(n) { const v = n % 100; return n + (v >= 11 && v <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"); }
function teamShare(p) {
  const ros = rosters[p.teamId] || [], tot = ros.reduce((a, q) => a + (stat(q, "pts") || 0), 0), mine = stat(p, "pts") || 0;
  if (!(tot > 20) || !(mine > 0)) return null;
  return { pct: Math.round(100 * mine / tot), rank: 1 + ros.filter((q) => (stat(q, "pts") || 0) > mine).length };
}
// the player card, on the shared frame (assets/pcard.js): Overview, Stats, Draft
function openPlayer(id) {
  if (!playersReady) { pendingPlayer = id; return; }
  const p = byPlayer[id]; if (!p) { if (window.Search) Search.miss(id); return; }
  // the Big Board loads on first use: open now, then fill the Draft tab in once it lands (same tab stays open)
  if (!BOARD && fin(p.draftRank)) { const pending = ensureBoard(); if (pending) pending.then(() => { let d = null; try { d = $("#card"); } catch (e) { return; } if (d && d.open && d.dataset.pid === id) { const cur = d.querySelector("[data-ctab][aria-selected=true]"); openPlayer(id); const b2 = cur && d.querySelector('[data-ctab="' + cur.dataset.ctab + '"]'); if (b2) b2.click(); } }).catch(() => {}); } else ensureBoard();
  // last season loads on first use too: open now, redraw the Stats tab when it lands
  if (!PREV) { const pend = ensurePrev(); if (pend) pend.then(() => { const d = window.document && $("#card"); if (d && d.open && d.dataset.pid === id) { const cur = d.querySelector("[data-ctab][aria-selected=true]"); openPlayer(id); const b2 = cur && d.querySelector('[data-ctab="' + cur.dataset.ctab + '"]'); if (b2) b2.click(); } }); }
  const P = window.PCard, t = byId[p.teamId], b = BOARD ? (BOARD.players || []).find(x => M.key(x.n) === M.key(p.name)) : null, n = X && X.naismith.ladder.find(r => r.id === id), g = nextGame(p.teamId);
  const sh = teamShare(p), out = outLast(t).find(o => o.p.id === p.id), pr = pctRows(p), gp = stat(p, "gp") || 0;
  const chips = [out ? ["Out last game" + (out.note ? " (" + out.note + ")" : ""), "out"] : null, n ? ["Naismith ladder #" + n.rank, "tag"] : null, fin(p.draftRank) ? ["Big Board #" + p.draftRank, "tag"] : null,
    sh && sh.rank === 1 ? [sh.pct + "% of " + t.short + "'s points", ""] : null];
  const tsOk = (stat(p, "fga") || 0) >= 3;
  const head = gp ? [{ v: f1(stat(p, "pts")), l: "Points" }, { v: f1(stat(p, "reb")), l: "Rebounds" }, { v: f1(stat(p, "ast")), l: "Assists" }, tsOk ? { v: f1(stat(p, "ts")) + "%", l: "True shooting" } : { v: f1(stat(p, "min")), l: "Minutes" }] : [];
  // overview: profile, next game, the context lines
  let ov = "";
  if (pr) ov += P.sec("Profile", "percentile vs D-I " + POS_NAME[pr.g]) + P.bars(pr.rows) + '<p class="note">Among ' + pr.pool.n + " Division I " + POS_NAME[pr.g] + " with 15+ minutes a game." + (pr.reg ? "" : " He's short of that playing time, so read these as a small sample.") + "</p>";
  if (g) {
    const home = g.home === p.teamId, o = byId[home ? g.away : g.home], l = g.state === "pre" ? lineFor(g) : null;
    ov += P.sec(g.day === dayNY() ? "Tonight" : "Next game") + P.line({ when: [new Date(g.day + "T12:00:00").toLocaleDateString("en-US", { weekday: "short" }), new Date(g.day + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })],
      what: (home ? "vs " : g.neutral ? "vs " : "at ") + '<a href="#/matchup?a=' + esc(t.id) + "&b=" + esc(o.id) + "&site=" + (g.neutral ? "n" : home ? "a" : "b") + '">' + esc(o.short) + "</a>",
      sub: l ? "Hub line: " + (Math.abs(l.spread) < 0.5 ? "Pick'em" : (l.spread > 0 ? byId[g.home] : byId[g.away]).short + " \u2212" + half(l.spread)) + (fin(l.total) ? ", O/U " + f1(l.total) : "") : "", right: l ? pct(home ? l.homeProb : 1 - l.homeProb) : "" });
  }
  if (window.GameLog && gp) ov += GameLog.slot({ league: "ncaab", espn: p.id, name: p.name });
  if (sh) ov += '<p class="note">Scores ' + sh.pct + "% of " + esc(t.short) + "'s points, " + (sh.rank === 1 ? "the most on the team" : ordinalC(sh.rank) + " on the team") + "." + (n ? ' On the Naismith watch list: hub ladder #' + n.rank + " of 50" + (n.prev && n.prev !== n.rank ? " (" + (n.prev > n.rank ? "up " + (n.prev - n.rank) : "down " + (n.rank - n.prev)) + " since " + dLabel(X.naismith.since) + ")" : "") + '. <a href="#/naismith">Ladder</a>' : "") + "</p>";
  if (!ov) ov = '<p class="note">No games yet this season.</p>';
  // stats: the season line
  // last season: his line wherever he played (a transfer's old team is named)
  const lastRow = PREV && PREV.players && PREV.players[p.id], lastP = lastRow && M.num(lastRow.gp) > 0 ? { stats: lastRow } : null;
  const lastTid = lastP && ((PREV.teams && PREV.teams[p.id]) || lastRow.teamId), lastTeam = lastTid && lastTid !== p.teamId ? byId[lastTid] : null;
  const COLS = [["gp", "GP", 0], ["min", "MIN"], ["pts", "PTS"], ["reb", "REB"], ["ast", "AST"], ["stl", "STL"], ["blk", "BLK"], ["tov", "TOV"], ["fgPct", "FG%"], ["threePct", "3P%"], ["ftPct", "FT%"], ["ts", "TS%"], ["gs", "GmSc"]].filter(([k]) => pval(p, k) !== null || (lastP && pval(lastP, k) !== null));
  const seasonRows = (gp ? [["2026-27"].concat(COLS.map(([k, , d]) => f1(pval(p, k), d === 0 ? 0 : 1)))] : []).concat(lastP ? [[(PREV.label || "2025-26") + (lastTeam ? " " + (lastTeam.abbr || lastTeam.short) : "")].concat(COLS.map(([k, , d]) => f1(pval(lastP, k), d === 0 ? 0 : 1)))] : []);
  const st = gp || lastP ? P.sec("Per game", String(p.year || "")) + P.table(["Season"].concat(COLS.map(c => c[1])), seasonRows, 0) + (lastTeam ? '<p class="note">Last season at ' + esc(lastTeam.short) + ".</p>" : "") + (!gp ? "" :
    P.facts([[f1(stat(p, "threeAtt")), "Threes tried a game"], [f1(stat(p, "fga")), "Shots a game"], [fin(stat(p, "tov")) && stat(p, "tov") >= 0.5 ? f1((stat(p, "ast") || 0) / stat(p, "tov"), 2) : "", "Assists per turnover"]]) +
    '<p class="note">Season line: ' + esc(p.source || "ESPN") + ".</p>") : "";
  // draft: the NBA Big Board
  const dr = b ? P.sec("NBA Big Board", "consensus of " + b.on + " boards") + P.facts([["#" + b.rank, "Consensus rank"], [b.hi === b.lo ? "#" + b.hi : b.hi + "-" + b.lo, b.on === 1 ? "The one board's rank" : "Boards' best-worst"], [b.on, "Boards"], fin(b.age) ? [f1(b.age), "Age on draft night"] : null]) +
    (b.rank > b.lo ? '<p class="note">Only ' + b.on + " board" + (b.on === 1 ? " ranks" : "s rank") + " him. The boards that leave him out count against him, which is why his consensus sits below " + (b.on === 1 ? "that rank" : "his best-worst range") + ".</p>" : "") +
      (b.stats && b.stats.length ? '<p class="note">' + b.stats.map(s2 => esc(s2[0]) + " " + esc(s2[1])).join(", ") + "</p>" : "") + '<p class="note">' + spark(b.hist) + ' <a href="../draft/">See him on the Big Board</a></p>'
    : fin(p.draftRank) ? P.sec("NBA Big Board") + '<p class="note">Consensus #' + p.draftRank + '. <a href="../draft/">Big Board</a></p>' : "";
  $("#cardBody").innerHTML = P.html({ face: face(p, 60), name: p.name, color: t.color || "var(--ink)", team: '<a href="#/team?id=' + esc(t.id) + '">' + logo(t) + " " + esc(t.short) + "</a>",
    meta: [p.pos, p.year, p.height, p.weight, p.jersey ? "#" + p.jersey : ""], chips, head,
    tabs: [{ id: "ov", label: "Overview", html: ov }, { id: "st", label: "Stats", html: st }, { id: "dr", label: "Draft", html: dr }],
    foot: '<div class="pc-acts"><a href="#/team?id=' + esc(t.id) + '">' + esc(t.short) + ' page</a><a class="pri" href="' + safe(p.url) + '" target="_blank" rel="noopener">ESPN page</a></div>',
    fantasy: { sport: "cbb", id: p.id }, follow: { sport: "ncaab-p", id: p.id, name: p.name, info: { t: t.short, espn: p.id, href: "/cbb/?card=" + encodeURIComponent(p.id) } } });
  const dlg = $("#card"); dlg.dataset.pid = id; if (!dlg.open) dlg.showModal();
}

/* ---------- render + data ---------- */
/* ---------- line maker: your own line for any game (the same tool as the other hubs' Lines tab) ---------- */
// The hub's line for the matchup (efficiency and tempo blended with the market's ratings, model.js line) is the
// starting point; who plays moves it through each team's rotation (model.js teamLoss: the bench that covers for one
// covers for the next), then your home-court and team adjustments. Who missed each team's last game starts out.
const SM_KEY = "cbb.spreads.v1", SM_TOT = 142;
let smPick = null, smAll = false;
function smState() { const s = read(SM_KEY, null) || {}; for (const k of ["out", "adj", "hh"]) s[k] = s[k] || {}; return s; }
const smRot = t => (rosters[t.id] || []).filter(p => (stat(p, "gp") || 0) >= 1 && (stat(p, "min") || 0) >= 8).sort((x, y) => (stat(y, "min") || 0) - (stat(x, "min") || 0)).slice(0, 9);
function smTeam(t, st) {
  const rot = smRot(t), last = new Set(outLast(t).map(o => String(o.id))), o = st.out[t.id] || {};
  const isOut = p => String(p.id) in o ? !!o[p.id] : last.has(String(p.id));
  const outs = rot.filter(isOut), L = M.teamLoss(rosters[t.id] || [], outs.map(p => p.id));
  const lost = Object.keys(L.per).reduce((s, id) => s + L.per[id] * playedShare(playerById(id)), 0);
  const val = p => M.pointValue(p, rosters[t.id]) * playedShare(p);
  return { t, rot, isOut, outs, lost, val, adj: st.adj[t.id] || 0, total: -lost + (st.adj[t.id] || 0) };
}
function smLine(a, h, neutral, st) {
  const A = byId[a], H = byId[h], base = M.line(H, A, neutral, avg);
  if (!base) return null;
  const TA = smTeam(A, st), TH = smTeam(H, st), edge = M.homeEdgeFor(H, A), hh = st.hh[h] != null ? st.hh[h] : edge;
  const m = base.spread + TH.total - TA.total + (neutral ? 0 : hh - edge);
  return { A, H, TA, TH, base, edge, hh, m, tot: base.total - TA.lost - TH.lost };
}
const smSd = tot => M.SPREAD_SD * Math.sqrt(tot / SM_TOT);
const smP = (m, sd) => M.phi(m / sd);
function smBook(aa, ha, m, sd) {
  const fav = m >= 0 ? ha : aa, fm = Math.abs(m), hf = Math.round(fm * 2) / 2;
  if (hf === 0) return { txt: "Pick'em", odds: "-110" };
  const imp = Math.min(0.9, Math.max(0.1, smP(fm - hf, sd) + 0.0238));
  let o = imp >= 0.5 ? -100 * imp / (1 - imp) : 100 * (1 - imp) / imp; o = Math.round(o / 5) * 5;
  return { txt: fav + " −" + hf.toFixed(1).replace(/\.0$/, ""), odds: (o > 0 ? "+" : "") + o };
}
const smExact = (aa, ha, m) => { const r = Math.round(m * 10) / 10; return r === 0 ? "Pick'em" : (r > 0 ? ha : aa) + " −" + Math.abs(r).toFixed(1); };
const smAb = t => t.abbr || t.short;
function lmRecord() {
  const r = X && X.record; if (!r || !r.games) return "";
  const tile = (v, l) => '<div class="tr-t"><b>' + v + "</b><small>" + l + "</small></div>";
  return '<details class="panel sm-track"><summary><h3 style="display:inline">Track record <small>' + r.games + ' games graded</small></h3></summary><p class="tr-h">The hub\'s line, logged before tip-off</p><div class="tr-tiles">' +
    tile(r.right + "-" + (r.games - r.right), "picked the winner straight up (" + Math.round(r.right / r.games * 100) + "%)") + tile(f1(r.avgMiss), "points off the final margin, on average") + tile(f1(r.avgTotalMiss), "points off the final total, on average") +
    '</div><p class="note">Graded since ' + esc(dLabel(X.lines.since)) + ". The hub's college lines are blended with the market's team ratings, so there's no separate closing line to grade them against.</p></details>";
}
function lines(q) {
  const st = smState(), today0 = dayNY(), slate = D.games.filter(g => g.state === "pre" && g.day >= today0 && byId[g.home] && byId[g.away]).sort((x, y) => (x.at || x.day).localeCompare(y.at || y.day));
  const top = g => Math.min(byId[g.home].haslamRank || 999, byId[g.away].haslamRank || 999), g0 = slate.slice(0, 40).sort((x, y) => top(x) - top(y))[0];
  const a = byId[q.get("a")] ? q.get("a") : g0 ? g0.away : M.ranked(D.teams)[1].id, h = byId[q.get("h")] ? q.get("h") : g0 ? g0.home : M.ranked(D.teams)[0].id;
  const real = slate.find(g => g.home === h && g.away === a), neutral = q.get("n") != null ? q.get("n") === "1" : !!(real && real.neutral);
  const S_ = smLine(a, h, neutral, st), ta = byId[a], th = byId[h];
  let html = '<h2 class="sec">Line maker</h2><p class="lede">Your own line for any game. Tap a team to change it; who missed each team\'s last game starts out.</p>';
  if (!S_) return html + '<p class="callout">One of these teams has no efficiency ratings yet, so the hub can\'t set a line. <a href="#/lines">Start over</a></p>';
  const m = S_.m, tot = Math.min(200, Math.max(100, +q.get("t") || S_.tot)), sd = smSd(tot), ph = smP(m, sd), bk = smBook(smAb(ta), smAb(th), m, sd);
  const home = neutral ? 0 : S_.hh, hubM = S_.base.spread;
  const tside = (t, k, T) => '<button type="button" class="sm-team' + (smPick === k ? " picking" : "") + '" data-smpick="' + k + '" data-code="' + esc(t.id) + '" style="--tc:' + esc(t.color || "#33415c") + '">' + logo(t, "logo sm-lg") + '<span class="sm-wm" aria-hidden="true">' + logo(t, "logo") + "</span>" +
    '<span class="sm-tn"><small>' + (k === "a" ? "Away" : neutral ? "Neutral" : "Home") + " · " + rec(t) + (fin(t.haslamRank) ? " · No. " + Math.round(t.haslamRank) : "") + "</small><b>" + esc(t.short) + "</b><i>" + (T.outs.length ? '<span class="sm-outs">' + T.outs.filter(p => T.val(p) >= 0.5).slice(0, 3).map(p => '<span class="sm-out">' + esc(String(p.name).split(" ").slice(1).join(" ") || p.name) + " <b>−" + T.val(p).toFixed(1) + "</b></span>").join("") + "</span>" : "") + '</i></span><span class="sm-chg">Change ▾</span></button>';
  const ln = (t) => { const o = new URLSearchParams(q); o.set("a", a); o.set("h", h); if (t == null) o.delete("t"); else o.set("t", t); return "#/lines?" + o; };
  html += '<div class="sm-hero">' + tside(ta, "a", S_.TA) +
    '<div class="sm-res"><small>Your line</small><b>' + esc(smExact(smAb(ta), smAb(th), m)) + '</b><span class="sm-book">Book line ' + esc(bk.txt) + " (" + esc(bk.odds) + ")</span>" +
    '<div class="sm-wp"><span style="width:' + ((1 - ph) * 100).toFixed(1) + "%;background:" + esc(ta.color || "#555") + '"></span><span style="width:' + (ph * 100).toFixed(1) + "%;background:" + esc(th.color || "#999") + '"></span></div>' +
    '<div class="sm-wpl"><span>' + esc(smAb(ta)) + " " + pct(1 - ph) + "</span><span>" + esc(smAb(th)) + " " + pct(ph) + "</span></div>" +
    '<div class="sm-mk">Hub <b>' + esc(smExact(smAb(ta), smAb(th), hubM)) + "</b>" + (Math.abs(m - hubM) >= 0.5 ? " · you're " + Math.abs(m - hubM).toFixed(1) + " on " + esc(m > hubM ? smAb(th) : smAb(ta)) : "") + "</div>" +
    (home ? '<div class="sm-he"><span class="sm-hc base">Home court, ' + esc(smAb(th)) + " +" + home.toFixed(1) + "</span></div>" : "") +
    '<div class="sm-tot"><span>Total</span><a class="sm-tb" href="' + ln(Math.max(100, tot - 0.5)) + '" aria-label="Lower the total">−</a><b>' + tot.toFixed(1) + '</b><a class="sm-tb" href="' + ln(Math.min(200, tot + 0.5)) + '" aria-label="Raise the total">+</a><small>' + (q.get("t") ? 'yours · <a href="' + ln(null) + '">reset</a>' : "hub") + " · results run ±" + sd.toFixed(1) + "</small></div>" +
    '<div class="sm-ctl"><span class="sm-site"><a href="#/lines?a=' + esc(a) + "&h=" + esc(h) + '&n=0"' + (!neutral ? ' aria-current="page"' : "") + '>Home court</a><a href="#/lines?a=' + esc(a) + "&h=" + esc(h) + '&n=1"' + (neutral ? ' aria-current="page"' : "") + '>Neutral</a></span><button type="button" class="sm-swap" data-smswap>⇄ Swap</button></div>' +
    "</div>" + tside(th, "h", S_.TH) + "</div>";
  if (smPick) {
    const other = smPick === "a" ? h : a, cur = smPick === "a" ? a : h, ts = M.ranked(D.teams).slice(0, 120).concat(D.teams.filter(t => t.id === cur));
    html += '<div class="sm-picker"><p>Pick the ' + (smPick === "a" ? "away" : "home") + ' team <small>(the top 120; search any team on the Matchup page)</small></p><div class="sm-pgrid">' + ts.map(t => '<button type="button" class="sm-pt' + (t.id === cur ? " on" : "") + '"' + (t.id === other ? " disabled" : "") + ' data-smset="' + smPick + ":" + esc(t.id) + '" title="' + esc(t.name) + '">' + logo(t) + "<span>" + esc(smAb(t)) + "</span></button>").join("") + "</div></div>";
  }
  html += '<p class="sm-math">Hub ' + esc(smExact(smAb(ta), smAb(th), hubM)) + (S_.TH.total ? ", " + esc(smAb(th)) + " " + sg(S_.TH.total) : "") + (S_.TA.total ? ", " + esc(smAb(ta)) + " " + sg(S_.TA.total) : "") + (!neutral && Math.abs(S_.hh - S_.edge) >= 0.05 ? ", home court " + sg(S_.hh - S_.edge) : "") + ' = <b class="nw">' + esc(smExact(smAb(ta), smAb(th), m)) + "</b></p>";
  const stepper = (kind, id, val) => { const at = { a: "smastep", h: "smhstep" }[kind], inp = { a: "smadj", h: "smhh" }[kind]; return '<span class="sm-step"><button type="button" data-' + at + '="' + esc(id) + '|-0.5" aria-label="Lower">−</button><input type="number" step="0.5" value="' + (Math.round(val * 10) / 10).toFixed(1) + '" data-' + inp + '="' + esc(id) + '"><button type="button" data-' + at + '="' + esc(id) + '|0.5" aria-label="Raise">+</button></span>'; };
  const card = (t, T, isHome) => {
    const vmax = Math.max(1, ...T.rot.map(T.val));
    const rows = T.rot.length ? T.rot.slice().sort((x, y) => T.val(y) - T.val(x)).map(p => { const out = T.isOut(p), v = T.val(p); return '<label class="sm-qb sm-pr' + (out ? "" : " on") + '"><input type="checkbox" data-smout="' + esc(t.id) + "|" + esc(p.id) + '"' + (out ? "" : " checked") + ">" + face(p, 30) + '<span class="grow"><b class="pl" data-player="' + esc(p.id) + '">' + esc(p.name) + "</b><small>" + esc(p.pos || "") + " · " + f1(stat(p, "min")) + " min · " + f1(stat(p, "pts")) + " pts</small></span>" + '<span class="sm-vbar"><i style="width:' + (v / vmax * 100).toFixed(0) + '%"></i></span><span class="sm-qv">' + v.toFixed(1) + "</span></label>"; }).join("") : '<p class="note">No rotation on file yet.</p>';
    return '<section class="sm-card" style="--tc:' + esc(t.color || "#33415c") + '"><header>' + logo(t) + "<b>" + esc(t.short) + '</b><span class="sm-sum">' + sg(T.total) + "</span></header>" +
      '<div class="sm-chips"><span class="' + (T.lost >= 0.05 ? "neg" : "") + '">Out ' + (T.lost >= 0.05 ? sg(-T.lost) : "0.0") + "</span><span>Yours " + (T.adj ? sg(T.adj) : "0.0") + "</span>" + (fin(t.haslamRank) ? "<span>No. " + Math.round(t.haslamRank) + " Haslametrics</span>" : "") + "</div>" +
      '<div class="sm-body"><div class="sm-lbl">Rotation<small>uncheck anyone who\'s out</small></div>' + rows +
      (isHome ? '<label class="sm-in"><span>Home court' + (st.hh[t.id] != null ? '<small><button type="button" class="linkbtn" data-smhreset="' + esc(t.id) + '">reset</button></small>' : "") + "</span>" + stepper("h", t.id, S_.hh) + "</label>" : "") +
      '<label class="sm-in"><span>Your adjustment</span>' + stepper("a", t.id, T.adj) + "</label></div></section>";
  };
  html += '<div class="sm-cards">' + card(ta, S_.TA, false) + card(th, S_.TH, true) + "</div>";
  const ranked25 = g => top(g) <= 50, list = smAll ? slate.slice(0, 80) : slate.filter(ranked25).slice(0, 40);
  if (list.length) html += '<h3 class="sm-h3">Upcoming games</h3><div class="sm-games">' + list.map(g => {
    const ga = byId[g.away], gh = byId[g.home], L = smLine(g.away, g.home, !!g.neutral, st); if (!L) return "";
    const d = Math.round((L.m - L.base.spread) * 10) / 10, on = g.away === a && g.home === h;
    return '<button type="button" class="sm-g' + (on ? " on" : "") + '" data-smgo="' + esc(g.away) + "|" + esc(g.home) + '"><span class="sm-gk">' + esc(dLabel(g.day)) + " · " + esc(tip(g)) + '</span><span class="sm-gt">' + logo(ga) + "<b>" + esc(smAb(ga)) + "</b><i>" + (g.neutral ? "vs" : "at") + "</i>" + logo(gh) + "<b>" + esc(smAb(gh)) + '</b></span><span class="sm-gl"><span><small>Hub</small>' + esc(smExact(smAb(ga), smAb(gh), L.base.spread)) + "</span><span><small>Yours</small><b>" + esc(smExact(smAb(ga), smAb(gh), L.m)) + '</b></span><span class="sm-gd"><small>Diff</small>' + (d === 0 ? "0" : esc(d > 0 ? smAb(gh) : smAb(ga)) + " +" + Math.abs(d).toFixed(1)) + "</span></span></button>";
  }).join("") + '</div><p class="tbtns"><button type="button" class="btn" data-small>' + (smAll ? "Only games with a top-50 team" : "Show more games") + "</button></p>";
  html += lmRecord();
  // Your board, as the football hubs have it: every team by the hub's rating, with who's out and your adjustment applied
  // rating in points: the hub's line against an average team on a neutral floor
  const tempos = D.teams.map(t => M.num(t.metrics && t.metrics.tempo)).filter(fin), avgT = { id: "__avg", metrics: { adjO: avg, adjD: avg, tempo: tempos.reduce((a, b) => a + b, 0) / (tempos.length || 1) } };
  const board = D.teams.map(t => { const L = M.line(t, avgT, true, avg), T = smTeam(t, st), r = L ? L.spread : null; return { t, T, r, today: fin(r) ? r + T.total : null }; }).filter(x => fin(x.r)).sort((x, y) => y.today - x.today);
  html += '<details class="panel sm-board"><summary><h3 style="display:inline">Your board <small>every team by hub rating, with your changes</small></h3></summary><div class="scroll"><table class="t"><thead><tr><th>#</th><th class=l>Team</th><th title="Points better than an average Division I team on a neutral floor">Hub rating</th><th title="What the players you have out cost">Out</th><th>Your adjustment</th><th>Today</th></tr></thead><tbody>' +
    board.map((x, i) => '<tr><td>' + (i + 1) + '</td><td class="tm">' + logo(x.t) + '<span class="nm">' + esc(x.t.short || x.t.name) + "</span></td><td>" + sg(x.r) + '</td><td class="' + (x.T.lost >= 0.3 ? "neg" : "") + '">' + (x.T.lost >= 0.05 ? sg(-x.T.lost) : "—") + "</td><td>" + (x.T.adj ? sg(x.T.adj) : "—") + "</td><td><b>" + sg(x.today) + "</b></td></tr>").join("") +
    '</tbody></table></div><p class="tbtns"><button type="button" class="btn" data-smclear>Reset everything to the hub</button></p></details>';
  html += '<details class="panel"><summary><h3 style="display:inline">How it works</h3></summary><p class="note">The starting point is the hub\'s own line: each team\'s adjusted efficiency and tempo (Haslametrics), blended with ratings fit to the market\'s closing lines, plus home court. Checking or unchecking a player moves the line by what the team loses without him, after the rest of the rotation covers his minutes, so the second player out costs less than the first. Anyone who missed the team\'s last game starts unchecked. Home court and your adjustment change only your line. The book line rounds to the nearest half point and prices the leftover with the spread of outcomes plus a typical hold; results run about ' + M.SPREAD_SD.toFixed(1) + " points either side of the line at an average total, wider in faster games.</p>" + '<p class="tbtns"><button type="button" class="btn" data-smclear>Reset everything to the hub</button></p></details>';
  return html;
}
view.addEventListener("click", e => {
  if (route().page !== "lines") return;
  const pl = e.target.closest(".sm-qb [data-player]");
  if (!pl) return;
  e.preventDefault(); e.stopPropagation(); openPlayer(pl.dataset.player);
}, true);
view.addEventListener("change", e => {
  if (route().page !== "lines") return;
  const t = e.target, st = smState(), num = v => { const x = parseFloat(v); return isNaN(x) ? null : x; };
  if (t.dataset.smadj) { const v = num(t.value); if (!v) delete st.adj[t.dataset.smadj]; else st.adj[t.dataset.smadj] = v; }
  else if (t.dataset.smhh) { const v = num(t.value); if (v == null) delete st.hh[t.dataset.smhh]; else st.hh[t.dataset.smhh] = v; }
  else if (t.dataset.smout) { const [tid, pid] = t.dataset.smout.split("|"); st.out[tid] = st.out[tid] || {}; st.out[tid][pid] = t.checked ? 0 : 1; }
  else return;
  e.stopPropagation(); save(SM_KEY, st); render();
}, true);
view.addEventListener("click", e => {
  if (route().page !== "lines") return;
  const el = e.target.closest("[data-smpick],[data-smset],[data-smswap],[data-smgo],[data-small],[data-smclear],[data-smhreset],[data-smastep],[data-smhstep]");
  if (!el) return;
  e.preventDefault(); e.stopPropagation();
  const q = route().q, cur = { a: q.get("a") || view.querySelector('.sm-team[data-smpick="a"]').dataset.code, h: q.get("h") || view.querySelector('.sm-team[data-smpick="h"]').dataset.code };
  if (el.dataset.smpick) { smPick = smPick === el.dataset.smpick ? null : el.dataset.smpick; render(); return; }
  if (el.dataset.smset) { const [k, id] = el.dataset.smset.split(":"); cur[k] = id; smPick = null; go("lines", { a: cur.a, h: cur.h }); return; }
  if (el.hasAttribute("data-smswap")) { go("lines", { a: cur.h, h: cur.a, n: q.get("n") }); return; }
  if (el.dataset.smgo) { const [ga, gh] = el.dataset.smgo.split("|"); go("lines", { a: ga, h: gh }); window.scrollTo({ top: view.offsetTop - 70, behavior: "smooth" }); return; }
  if (el.hasAttribute("data-small")) { smAll = !smAll; render(); return; }
  let st = smState();
  if (el.hasAttribute("data-smclear")) st = {};
  else if (el.dataset.smhreset) delete st.hh[el.dataset.smhreset];
  else {
    const raw = el.dataset.smastep || el.dataset.smhstep, [tid, dl] = raw.split("|"), r1 = x => Math.round(x * 10) / 10;
    if (el.dataset.smastep) { const v = r1((st.adj[tid] || 0) + +dl); if (v) st.adj[tid] = v; else delete st.adj[tid]; }
    else { const Ht = byId[tid], other = byId[q.get("a") || cur.a]; st.hh[tid] = r1((st.hh[tid] != null ? st.hh[tid] : M.homeEdgeFor(Ht, other || Ht)) + +dl); }
  }
  save(SM_KEY, st); render();
}, true);

const PAGES = { today, lines, ratings, matchup, conferences, teams, team: teamPage, players, naismith, prospects, bracket, bubble, method };
// Four sections, as in the NBA Hub; grouped pages get a sub-tab row, and a section tab returns to the page last used in it
const GROUP = { today: "today", lines: "lines", ratings: "teams", teams: "teams", team: "teams", conferences: "teams", matchup: "teams", players: "players", naismith: "players", prospects: "players", bracket: "march", bubble: "march" };
const SUBS = {
  teams: [["teams", "Standings"], ["ratings", "Ratings"], ["conferences", "Conferences"], ["matchup", "Matchup"]],
  players: [["players", "Players"], ["naismith", "Naismith"], ["prospects", "Prospects"]],
  march: [["bracket", "Projected bracket"], ["bubble", "Bubble"]],
};
const lastSub = (g, v) => { try { if (v) localStorage.setItem("cbb.sub." + g, v); return localStorage.getItem("cbb.sub." + g); } catch (e) { return null; } };
function render() {
  if (!D) return;
  const r = route(), fn = PAGES[r.page] || today, page = PAGES[r.page] ? r.page : "today", group = GROUP[page] || "";
  const subs = SUBS[group], cur = page === "team" ? "teams" : page;
  if (subs && subs.some(x => x[0] === cur)) lastSub(group, cur);
  document.querySelectorAll(".tabs a[data-tab]").forEach(a => {
    if (a.dataset.tab === group) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    const last = SUBS[a.dataset.tab] && lastSub(a.dataset.tab), ok = last && SUBS[a.dataset.tab].some(x => x[0] === last);
    if (ok) a.setAttribute("href", "#/" + last);
  });
  const st = $("#subtabs");
  st.hidden = !subs;
  if (subs) st.innerHTML = subs.map(x => '<a href="#/' + x[0] + '"' + (x[0] === cur ? ' aria-current="page"' : "") + ">" + x[1] + "</a>").join("");
  const needsPlayers = { players: 1, naismith: 1, prospects: 1 }[page] || (page === "team" && r.q.get("v") === "roster");
  view.innerHTML = (page === "today" || page === "teams" ? yours() : "") + (needsPlayers && !playersReady ? '<p class="loading">Loading rosters and stats…</p>' : fn(r.q));
  document.body.dataset.page = page;
}
// the teams you follow, with their record and next game, at the top of the main pages (assets/follow.js)
function yours() {
  if (!window.Follow) return "";
  return Follow.strip("ncaab", [...faves].map(id => byId[id]).filter(Boolean).map(t => {
    const g = D.games.filter(x => (x.home === t.id || x.away === t.id) && x.state !== "post").sort((a, b) => (a.at || a.day).localeCompare(b.at || b.day))[0];
    const o = g && byId[g.home === t.id ? g.away : g.home];
    const nx = !g ? "" : g.state === "in" ? " · Live" : " · " + dLabel(g.day, { weekday: "short" }) + (g.neutral ? " vs " : g.home === t.id ? " vs " : " at ") + esc(o ? o.short : "TBD");
    return { id: t.id, href: "#/team?id=" + encodeURIComponent(t.id), logo: logo(t), name: t.short, sub: rec(t) + nx };
  }));
}
function index() {
  byId = Object.fromEntries(D.teams.map(t => [t.id, t])); byPlayer = Object.fromEntries(D.players.map(p => [p.id, p])); rosters = {};
  D.players.forEach(p => (rosters[p.teamId] = rosters[p.teamId] || []).push(p));
  avg = M.leagueAvg(D.teams);
  D.teams.forEach(t => { pctNet[t.id] = M.percentile(D.teams, t, "margin") || 0; pctTempo[t.id] = M.percentile(D.teams, t, "tempo") || 50; });
  D.teams.filter(t => fin(t.metrics.adjO)).sort((a, b) => b.metrics.adjO - a.metrics.adjO).forEach((t, i) => rankO[t.id] = i + 1);
  D.teams.filter(t => fin(t.metrics.adjD)).sort((a, b) => a.metrics.adjD - b.metrics.adjD).forEach((t, i) => rankD[t.id] = i + 1);
  maxGp = Math.max(0, ...D.players.map(p => stat(p, "gp") || 0));
  naiRank = {}; if (X && X.naismith) X.naismith.ladder.forEach(r => naiRank[r.id] = r.rank);
}
async function load() {
  try {
    // the first screen needs teams and games only (hub-lite.json, tools/cbb_lite.py); rosters and stats follow
    let [h, x] = await Promise.all([fetch("data/hub-lite.json", { cache: "no-cache" }).catch(() => null), fetch("data/extras.json", { cache: "no-cache" }).catch(() => null)]);
    if (!h || !h.ok) h = await fetch("data/hub.json", { cache: "no-cache" });
    if (!h.ok) throw Error("Data snapshot unavailable");
    D = await h.json(); X = x && x.ok ? await x.json() : null; if (X && X.spreadSd) M.setSpreadSd(X.spreadSd); if (X && X.mkt) M.setMarket(X.mkt);
    playersReady = Array.isArray(D.players) && D.players.length > 0; if (!D.players) D.players = [];
    index();
    $("#kicker").textContent = "College basketball · " + (D.seasonLabel || "");
    $("#foot").innerHTML = "Ratings from <a href=\"https://haslametrics.com/\">Haslametrics</a> (" + dLabel(D.sources.haslam && D.sources.haslam.updated) + ") and <a href=\"https://www.espn.com/mens-college-basketball/bpi\">ESPN BPI</a>. Rosters, stats and scores from ESPN. Prospects from the site's <a href=\"../draft/\">NBA Big Board</a>. Updated " + dLabel(D.updated, { hour: "numeric", minute: "2-digit" }) + ". <a href=\"#/method\">How it works</a>.";
    render();
    document.dispatchEvent(new CustomEvent("cbb:ready"));
    if (route().page === "today") refreshLive(false);
    if (!playersReady) loadPlayers();
    // a link straight to a player's card (My teams uses it): /cbb/?card=<id>; it waits for the rosters if they're still loading
    { const dl = new URLSearchParams(location.search).get("card"); if (dl) openPlayer(dl); }
  } catch (e) { console.error(e); view.innerHTML = '<p class="callout">The college basketball snapshot did not load. Try again in a moment.</p>'; }
}
// rosters and stats, after the first screen is up; pages that show players wait for them
let playersReady = false, pendingPlayer = null;
async function loadPlayers() {
  try {
    const r = await fetch("data/" + (D.playersFile || "players.json"), { cache: "no-cache" });
    if (!r.ok) throw Error("players");
    const body = await r.json(), dft = body.defaults || {};
    // players.json writes the fields nearly every player shares once, under "defaults" (tools/cbb_lite.py): put them back
    for (const p of body.players || []) {
      if (p.updated == null) p.updated = body.updated;
      for (const k of ["source", "statsSource"]) { if (p[k] == null && dft[k]) p[k] = dft[k]; else if (p[k] === "") delete p[k]; }
      if (p.head == null && dft.head) p.head = dft.head.replace("{id}", p.id);
      else if (p.head === "") delete p.head;
      if (p.u != null) { if (dft.url) p.url = dft.url.replace("{id}", p.id).replace("{u}", p.u); delete p.u; }
    }
    D.players = body.players || []; playersReady = true;
    index();
    if (window.Search) Search.refresh();
    // redraw for the players, unless you're typing in a box on the page
    const typingNow = document.activeElement && view.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
    if (!typingNow) render();
    if (pendingPlayer) { const id = pendingPlayer; pendingPlayer = null; openPlayer(id); }
    document.dispatchEvent(new CustomEvent("cbb:players"));
  } catch (e) { const f = $("#foot"); if (f) f.insertAdjacentHTML("afterbegin", "Rosters and stats didn't load; reload the page to try again. "); }
}
async function refreshLive(manual) {
  if (!D || document.hidden) return;
  const day = (route().q.get("day") || route().q.get("d")) || dayNY(), url = "https://site.web.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard?region=us&lang=en&contentorigin=espn&dates=" + day.replace(/-/g, "") + "&groups=50&limit=1000";
  const btn = view.querySelector("[data-refresh]"); if (btn && manual) { btn.disabled = true; btn.textContent = "Checking…"; }
  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(12000) }); if (!res.ok) throw Error("feed");
    const body = await res.json(); if (!Array.isArray(body.events) || (body.leagues && body.leagues[0] && body.leagues[0].season && body.leagues[0].season.year !== D.season)) throw Error("season");
    const rows = M.gamesFromESPN(body, byId, D.season), map = new Map(D.games.map(g => [g.day + "-" + g.away + "-" + g.home, g]));
    rows.forEach(g => { const k = g.day + "-" + g.away + "-" + g.home, old = map.get(k); map.set(k, old ? { ...old, ...g, id: old.id } : g); });
    D.games = [...map.values()]; liveStamp = new Date().toISOString();
    if (route().page === "today" && ((route().q.get("day") || route().q.get("d")) || dayNY()) === day) render();
  } catch (e) { const s = $("#stamp"); if (s && manual) s.textContent = "Live scores unavailable, showing the snapshot"; }
  finally { const b = view.querySelector("[data-refresh]"); if (b) { b.disabled = false; b.textContent = "Refresh scores ↻"; } }
}

/* ---------- events ---------- */
let typing = null;
view.addEventListener("input", e => { const el = e.target; if (el.matches('input[type="search"][data-param]')) { clearTimeout(typing); typing = setTimeout(() => { setParams({ [el.dataset.param]: el.value.trim(), all: null, n: null }); const again = view.querySelector('input[data-param="' + el.dataset.param + '"]'); if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); } }, 220); } });
view.addEventListener("click", e => { const b = e.target.closest("[data-day]"); if (b) setParams({ day: b.dataset.day === dayNY() ? null : b.dataset.day }); });
view.addEventListener("change", e => {
  const el = e.target;
  if (el.matches("select[data-param]")) setParams({ [el.dataset.param]: el.value, n: null });
  else if (el.matches('input[type="checkbox"][data-param]')) setParams({ [el.dataset.param]: el.checked ? "1" : null });
  else if (el.matches('input[type="date"][data-param]') && el.value) setParams({ [el.dataset.param]: el.value === dayNY() ? null : el.value });
  else if (el.matches('input[type="checkbox"][data-out]')) { const ids = [...view.querySelectorAll('input[data-out]:checked')].map((x) => x.dataset.out); setParams({ out: ids.length ? ids.join(",") : "none" }); }
  else if (el.matches("select[data-vs]") && el.value) go("matchup", { a: el.dataset.vs, b: el.value, site: "a" });
});
document.addEventListener("click", e => {
  const el = e.target.closest("[data-player],[data-fav],[data-seg],[data-sort],[data-more],[data-refresh],[data-swap],[data-close],tr.go");
  if (!el) { if (e.target === $("#card")) $("#card").close(); return; }
  if (el.matches("a") || (e.target.closest("a") && !el.matches("[data-player]"))) return;
  if (el.hasAttribute("data-player")) { e.preventDefault(); openPlayer(el.dataset.player); return; }
  if (el.hasAttribute("data-close")) { $("#card").close(); return; }
  if (el.hasAttribute("data-seg")) { setParams({ [el.dataset.seg]: el.dataset.v }); return; }
  if (el.hasAttribute("data-sort")) { setParams({ sort: el.dataset.sort }); return; }
  if (el.hasAttribute("data-more")) { setParams(el.dataset.more === "n" ? { n: el.dataset.n } : { all: "1" }); return; }
  if (el.hasAttribute("data-refresh")) { refreshLive(true); return; }
  if (el.hasAttribute("data-swap")) { const q = route().q, s = q.get("site"); setParams({ a: q.get("b") || view.querySelector('[data-param="b"]').value, b: q.get("a") || view.querySelector('[data-param="a"]').value, site: s === "a" ? "b" : s === "b" ? "a" : s }); return; }
  if (el.matches("tr.go")) location.hash = el.dataset.href;
});
document.addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-player]")) { e.preventDefault(); openPlayer(e.target.dataset.player); } });
window.addEventListener("hashchange", () => { const d = $("#card"); if (d.open) d.close(); render(); window.scrollTo({ top: Math.min(window.scrollY, view.offsetTop - 70) }); if (route().page === "today") refreshLive(false); });
document.addEventListener("visibilitychange", () => { if (!document.hidden && route().page === "today") refreshLive(false); });
setInterval(() => { if (!document.hidden && route().page === "today" && D && D.games.some(g => g.day === dayNY() && g.state !== "post")) refreshLive(false); }, 90000);
// followed teams live in assets/follow.js (synced to your account); redraw when they change here or on another device
window.addEventListener("ds-follow", (e) => { if (e.detail && e.detail.sport === "ncaab") { faves = new Set(Follow.list("ncaab")); render(); } });
// find any player or team (assets/search.js)
if (window.Search) Search.mount({ sport: "ncaab", placeholder: "Search players and teams", hint: "Type a player or a team, like Hurley or Boston College.",
  index: () => {
    if (!D) return [];
    const out = D.teams.map(t => ({ id: t.id, kind: "t", name: t.name, sub: (t.conferenceName || t.conference || "") + ", " + rec(t), also: (t.short || "") + " " + (t.abbr || ""), w: 5 }));
    if (D && D.players) D.players.forEach(p => { const t = byId[p.teamId]; if (p && p.name) out.push({ id: p.id, kind: "p", name: p.name, sub: (t ? t.short : "") + (p.pos ? ", " + p.pos : "") + (p.year ? ", " + p.year : ""), also: t ? t.name + " " + (t.abbr || "") : "", w: stat(p, "min") ? Math.min(5, stat(p, "min") / 7) : 0 }); });
    return out;
  },
  pic: (x, s) => x.kind === "t" ? logo(byId[x.id]) : face(byPlayer[x.id] || null, s),
  open: (x) => { if (x.kind === "t") location.hash = "#/team?id=" + encodeURIComponent(x.id); else openPlayer(x.id); } });
load();
})();

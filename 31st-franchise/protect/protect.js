/* Protected List: the other side of The 31st Franchise's expansion draft.

   You run all 30 NBA teams. For each one, lock up to eight players or pay the shield: three real second-round picks to
   protect the whole roster (the NBA's Dec. 17, 2026 proposal). Then draft night plays out and you're graded.

   Two views of every player (tools/protect_build.cjs, from the NBA hub's surplus model, 2027-28 on):
     v[goal]  what he's worth to his own team, read as a contender, a team in the middle or a rebuilding team
     w        what he's worth to an expansion team: built like a rebuilder, under a hard cap
   The expansion GM thinks for itself. It only spends a pick on a team whose best exposed player clears the bar (what
   the 14th-best team leaves on the table, or the 28th with two expansion teams), and it leans to the player it wants
   most without always taking him. A team loses one player at most either way. So every list has odds: the chance each
   player goes. Your call's cost is the value you expect to lose (a bad contract they take off your hands counts for
   you), or the shield's picks. The best call is the cheapest of every possible list and the shield. You're graded on
   the decision, not on what the draft-night roll happened to do. */
(function () {
  "use strict";
  const KEY = "dsolar-protect-v2";
  const app = document.getElementById("app");
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const m = v => (v < -0.04 ? "-$" : "$") + Math.abs(v).toFixed(1) + "M";
  const pct = x => (x > 0 && x < 0.005 ? "<1" : Math.round(x * 100)) + "%";
  const GOALS = [["contend", "Win now"], ["middle", "In between"], ["rebuild", "Rebuild"]];
  const GOAL = Object.fromEntries(GOALS);
  const GOAL_AS = { contend: "a contender", middle: "a team in the middle", rebuild: "a rebuilding team" };
  const EXPN = { 1: ["Seattle"], 2: ["Seattle", "Las Vegas"] };
  // Grade by how much more your call cost than the best one ($M). Within half a million is a coin flip: an A.
  const SCALE = [[0.5, "A", 4], [1.5, "A-", 3.7], [3, "B+", 3.3], [5, "B", 3], [7.5, "B-", 2.7], [10, "C+", 2.3], [15, "C", 2], [25, "D", 1], [Infinity, "F", 0]];
  const gradeOf = r => SCALE.find(x => r <= x[0] + 1e-9);
  const gpaGrade = g => g >= 3.85 ? "A" : g >= 3.5 ? "A-" : g >= 3.15 ? "B+" : g >= 2.85 ? "B" : g >= 2.5 ? "B-" : g >= 2.15 ? "C+" : g >= 1.85 ? "C" : g >= 1 ? "D" : "F";
  const gcls = g => "g-" + g[0].toLowerCase();
  const LOCK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10V7a5 5 0 0 1 10 0v3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><rect x="4.5" y="10" width="15" height="11" rx="2.5" fill="currentColor"/></svg>`;
  const OPEN = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10V7a5 5 0 0 1 9.6-2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><rect x="4.5" y="10" width="15" height="11" rx="2.5" fill="none" stroke="currentColor" stroke-width="2.2"/></svg>`;
  const SHIELD = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5 4 5.5v6c0 5 3.4 8.9 8 10 4.6-1.1 8-5 8-10v-6z" fill="currentColor"/><path d="m8.5 12 2.5 2.5 4.5-5" fill="none" stroke="#071321" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const TARGET = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="12" r="4.5" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/></svg>`;

  let D = null, BY = {}, st = null, cur = null;
  const logo = (t, size) => `<img class="pl-logo" src="https://a.espncdn.com/combiner/i?img=/i/teamlogos/nba/500/${esc(t.espn)}.png&w=${size * 2}&h=${size * 2}" alt="" width="${size}" height="${size}" loading="lazy" onerror="this.style.visibility='hidden'">`;
  const face = (p, t, size) => window.DSFaces ? DSFaces.html({ sport: "nba", id: p.espn, name: p.n, color: t.color, size }) : "";
  function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { /* private mode */ } }
  function load() { try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); return v && v.order && v.res ? v : null; } catch (e) { return null; } }
  function rng(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  /* ---------- the expansion GM ---------- */
  const maxProt = t => Math.max(0, Math.min(D.protect, t.players.length - 1));
  // The chance each player is taken: the odds a pick comes this team's way at all (its best exposed player against
  // the bar), split by how much the expansion GM wants each one
  function odds(t, prot, exp) {
    const ex = t.players.filter(p => !prot.has(p.id)), out = new Map(t.players.map(p => [p.id, 0]));
    if (!ex.length) return out;
    const top = Math.max(...ex.map(p => p.w)), hit = 1 / (1 + Math.exp(-(top - D.bar[exp]) / D.spread));
    const wt = ex.map(p => Math.exp((p.w - top) / D.temp)), sum = wt.reduce((a, b) => a + b, 0);
    ex.forEach((p, i) => out.set(p.id, hit * wt[i] / sum));
    return out;
  }
  const costOf = (t, goal, o) => t.players.reduce((s, p) => s + o.get(p.id) * p.v[goal], 0);
  // The best list: every way of locking up to eight, cheapest expected loss wins (ties go to locking more)
  function bestList(t, goal, exp) {
    const P = t.players, n = P.length, k = maxProt(t);
    let best = null;
    for (let mask = 0; mask < 1 << n; mask++) {
      let c = 0; for (let x = mask; x; x &= x - 1) c++;
      if (c > k) continue;
      const prot = new Set(P.filter((_, i) => mask >> i & 1).map(p => p.id)), cost = costOf(t, goal, odds(t, prot, exp));
      if (!best || cost < best.cost - 1e-9 || (Math.abs(cost - best.cost) < 1e-9 && c > best.prot.size)) best = { prot, cost };
    }
    return best;
  }
  function evaluate(t, goal, shield, prot, exp, seed) {
    const bl = bestList(t, goal, exp), shieldCost = t.shield ? t.shield.cost[goal] : null;
    const best = shieldCost != null && shieldCost < bl.cost ? "shield" : "protect", bestCost = Math.min(bl.cost, shieldCost ?? Infinity);
    const o = shield ? new Map(t.players.map(p => [p.id, 0])) : odds(t, prot, exp), cost = shield ? shieldCost : costOf(t, goal, o);
    const regret = Math.max(0, Math.round((cost - bestCost) * 10) / 10), [, g, pts] = gradeOf(regret);
    // draft night: one roll of the odds, for the story (the grade doesn't use it)
    const r = rng(seed); let pick = null, by = 0;
    if (!shield) { let u = r(); for (const p of t.players) { u -= o.get(p.id); if (u < 0) { pick = p.id; break; } } by = exp === 2 && r() < 0.5 ? 1 : 0; }
    return { goal, shield, prot: [...prot], exp, cost, best, bestCost, bestProt: [...bl.prot], protBest: bl.cost, shieldCost, regret, grade: g, pts,
      odds: Object.fromEntries([...o].map(([k, x]) => [k, Math.round(x * 1000) / 1000])), pick, by };
  }

  /* ---------- the scoreboard ---------- */
  function tally() {
    const rows = st.order.map(c => st.res[c]).filter(Boolean);
    const gpa = rows.length ? rows.reduce((s, r) => s + r.pts, 0) / rows.length : null, lost = rows.reduce((s, r) => s + r.regret, 0);
    let streak = 0; for (const c of st.order) { const r = st.res[c]; if (!r) continue; streak = r.regret <= 0.5 ? streak + 1 : 0; }
    return { n: rows.length, gpa, lost, streak, best: rows.filter(r => r.regret <= 0.5).length };
  }
  function board() {
    const s = tally();
    return `<div class="pl-score">
      <div><span>Team</span><b>${Math.min(30, st.i + 1)}<small>/30</small></b></div>
      <div><span>GPA</span><b>${s.gpa == null ? "–" : s.gpa.toFixed(2)}</b></div>
      <div><span>Given away</span><b class="${s.lost > 0.5 ? "neg" : ""}">${m(s.lost)}</b></div>
      <div><span>Streak</span><b>${s.streak}${s.streak >= 3 ? `<small class="hot">hot</small>` : ""}</b></div>
    </div>
    <div class="pl-strip" role="list">${st.order.map((c, i) => {
      const t = BY[c], r = st.res[c];
      return `<button role="listitem" class="pl-chip${i === st.i ? " on" : ""}${r ? " done" : ""}" data-go="${i}" title="${esc(t.name)}">${logo(t, 22)}${r ? `<i class="${gcls(r.grade)}">${r.grade}</i>` : ""}</button>`;
    }).join("")}</div>`;
  }

  /* ---------- screens ---------- */
  function start() {
    const done = st ? Object.keys(st.res).length : 0, exp = st ? st.exp : 2;
    app.innerHTML = `<section class="pl-hero">
      <div class="pl-wall" aria-hidden="true">${D.teams.map(t => logo(t, 40)).join("")}</div>
      <div class="pl-hero-in">
        <p class="pl-kick">The 31st Franchise · draft night, June 2027</p>
        <h1>Protected<br>List</h1>
        <p class="pl-lede">The expansion draft is tonight. You're the front office for all 30 NBA teams. Lock up eight players or buy the shield, then see who the new teams come for.</p>
      </div>
    </section>
    <section class="pl-how">
      <div><span class="pl-ic lock">${LOCK}</span><b>Lock eight</b><p>Everyone else is exposed. The expansion GM goes after the players <i>it</i> wants, not always the ones you'd miss most.</p></div>
      <div><span class="pl-ic gold">${SHIELD}</span><b>Or buy the shield</b><p>Three real second-round picks and nobody can be taken. Worth it only when what you stand to lose costs more.</p></div>
      <div><span class="pl-ic goal">${TARGET}</span><b>Pick a lane</b><p>Win now, in between or rebuild. The same player and the same picks are worth different things to each.</p></div>
    </section>
    <section class="pl-mode">
      <p class="pl-kick">Who's drafting</p>
      <div class="pl-modes">
        <button class="pl-modebtn${exp === 1 ? " on" : ""}" data-exp="1"><span class="sws"><span class="sw sea"></span></span><b>Seattle</b><small>One expansion team, 14 picks. About half the league loses nobody.</small></button>
        <button class="pl-modebtn${exp === 2 ? " on" : ""}" data-exp="2"><span class="sws"><span class="sw sea"></span><span class="sw lv"></span></span><b>Seattle + Las Vegas</b><small>Two teams, 28 picks. Nearly everyone loses one player.</small></button>
      </div>
      <div class="pl-go">
        ${done && done < 30 ? `<button class="pl-btn go big" data-act="resume">Back to team ${done + 1} of 30</button><button class="pl-btn ghost" data-act="new">Start over</button>`
          : `<button class="pl-btn go big" data-act="new">Start the draft</button>`}
        ${done === 30 ? `<button class="pl-btn ghost" data-act="report">Your report card</button>` : ""}
      </div>
      <p class="pl-fine">The 2004 rules: up to eight protected, at least one exposed, one player lost at most. Anyone under contract for 2027-28 counts, and so do restricted free agents: if one is taken he becomes unrestricted and can't re-sign with you, so expansion teams rarely bother. Pending unrestricted free agents and two-way players aren't in it. Graded by the NBA hub's surplus model: each player's worth from 2027-28 on, minus his pay, and each pick's worth in the same dollars. Graded on the decision, not the draft-night roll. Values updated ${esc(D.updated)}.</p>
    </section>`;
    cur = { exp };
  }
  function begin(fresh) {
    const exp = (cur && cur.exp) || (st && st.exp) || 2;
    if (fresh || !st) st = { exp, order: D.teams.map(t => t.code), res: {}, i: 0, seed: (Math.random() * 2 ** 31) | 0 };
    save(); go(firstOpen());
  }
  const firstOpen = () => { const i = st.order.findIndex(c => !st.res[c]); return i < 0 ? 0 : i; };
  const nextOpen = () => { for (let j = 1; j <= 30; j++) { const i = (st.i + j) % 30; if (!st.res[st.order[i]]) return i; } return st.i; };
  function go(i) {
    st.i = Math.max(0, Math.min(29, i)); save();
    const t = BY[st.order[st.i]];
    if (st.res[t.code]) return reveal(t, false);
    cur = { goal: t.tier, shield: false, prot: new Set() };
    decide(t);
  }

  function teamHead(t) {
    const pay = t.pay, band = pay >= t.a2 ? "Over 2nd apron" : pay >= t.a1 ? "Over 1st apron" : pay >= t.tax ? "Over the tax" : pay >= t.tax - 15 ? "Near the tax" : "Under the tax";
    const city = t.name.slice(0, t.name.length - t.short.length).trim();
    return `<header class="pl-team" style="--tc:${esc(t.color)};--tc2:${esc(t.color2 || t.color)}">
      <div class="pl-team-in">${logo(t, 64)}<div><p class="pl-city">${esc(city)}</p><h2>${esc(t.short)}</h2></div></div>
      <div class="pl-facts"><p><b>${t.w}-${t.l}</b><span>Record</span></p><p><b>${t.po}%</b><span>Playoff odds</span></p><p><b>${m(pay)}</b><span>27-28 pay · ${band}</span></p></div>
    </header>`;
  }
  const contract = p => p.rfa ? "Restricted free agent this summer" : `${m(p.s)} a year · thru ${esc(p.thru)}`;
  const statLine = p => p.ppg != null && p.gp ? `<span><b>${p.ppg}</b> pts</span><span><b>${p.rpg}</b> reb</span><span><b>${p.apg}</b> ast</span><span><b>${p.mpg}</b> min</span><span><b>${p.gp}</b> gp</span>` : `<span>No games this season</span>`;

  function decide(t) {
    const k = maxProt(t), n = cur.prot.size;
    // rotation order: who's playing the minutes now
    const list = t.players.slice().sort((a, b) => (b.mpg || 0) - (a.mpg || 0) || b.s - a.s);
    const pips = Array.from({ length: k }, (_, i) => `<i class="${cur.shield || i < n ? "on" : ""}">${LOCK}</i>`).join("");
    app.innerHTML = `${board()}<div class="pl-deck"><aside class="pl-side">${teamHead(t)}
      <div class="pl-goal"><span>Lane</span>${GOALS.map(([g, l]) => `<button class="pl-seg${cur.goal === g ? " on" : ""}" data-goal="${g}">${l}${g === t.tier ? "<small>model's read</small>" : ""}</button>`).join("")}</div>
      <div class="pl-count"><div class="pl-pips">${pips}</div><span>${cur.shield ? "Whole roster shielded" : `${n} of ${k} locked`}</span></div>
      ${shieldBox(t)}
      <div class="pl-bar"><button class="pl-btn ghost" data-act="clear" ${n || cur.shield ? "" : "disabled"}>Clear</button><button class="pl-btn go" data-act="lock">${cur.shield ? "Pay the shield" : "Send in the list"}</button></div>
      </aside><div class="pl-grid${cur.shield ? " shielded" : ""}">
        ${list.map(p => {
          const on = cur.shield || cur.prot.has(p.id), full = !on && n >= k;
          return `<button class="pl-tile${on ? " on" : ""}" data-p="${esc(p.id)}" ${cur.shield || full ? "disabled" : ""} aria-pressed="${on}">
            <span class="pl-face">${face(p, t, 46)}<em class="pl-age">${p.age}</em></span>
            <span class="pl-who"><b>${esc(p.n)}${p.rfa ? ` <em class="tag rfa">RFA</em>` : ""}</b><small>${esc(p.pos)} · age ${p.age} in 27-28${p.rook ? " · rookie deal" : ""}</small>
              <small class="pl-con">${contract(p)}</small><span class="pl-line">${statLine(p)}</span></span>
            <span class="pl-lock">${on ? LOCK : OPEN}</span></button>`;
        }).join("")}
      </div></div>`;
  }
  function shieldBox(t) {
    return t.shield ? `<button class="pl-shield${cur.shield ? " on" : ""}" data-shield><span class="pl-ic gold">${SHIELD}</span><span><b>${cur.shield ? "Shield on" : "Buy the shield"}</b><small>Send ${t.shield.picks.map(x => esc(x.label)).join(", ")}</small></span></button>`
      : `<div class="pl-shield off"><span class="pl-ic">${SHIELD}</span><span><b>No shield</b><small>The ${esc(t.short)} don't own three qualifying seconds.</small></span></div>`;
  }

  function reveal(t, live) {
    const r = st.res[t.code], P = Object.fromEntries(t.players.map(p => [p.id, p])), prot = new Set(r.prot), bestP = new Set(r.bestProt);
    const ranked = t.players.slice().sort((a, b) => b.v[r.goal] - a.v[r.goal]);
    const nm = ids => { const a = ids.map(id => esc(P[id].n)); return a.length < 3 ? a.join(" and ") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]; };
    const teams = EXPN[r.exp], who = teams[r.by || 0], gone = r.pick ? P[r.pick] : null;
    const night = r.shield ? `<div class="pl-pick shield"><span class="pl-ic gold">${SHIELD}</span><div><p class="pl-kick">Shielded</p><b>Nobody can touch the ${esc(t.short)}</b><small>${t.shield.picks.map(x => esc(x.label)).join(" · ")} go to ${esc(teams.join(" and "))}</small></div></div>`
      : gone ? `<div class="pl-pick ${r.by ? "lv" : "sea"}">${face(gone, t, 60)}<div><p class="pl-kick">${esc(who)} selects</p><b>${esc(gone.n)}</b><small>${esc(gone.pos)} · ${gone.age} · ${contract(gone)}</small><small class="${gone.v[r.goal] >= 0 ? "neg" : "pos"}">${gone.rfa ? `He's an unrestricted free agent now, and you lose his rights (${m(gone.v[r.goal])})` : gone.v[r.goal] >= 0 ? `You lose ${m(gone.v[r.goal])} of value` : `${m(-gone.v[r.goal])} of bad money off your books`}</small></div></div>`
      : `<div class="pl-pick pass"><span class="pl-ic">✓</span><div><p class="pl-kick">${esc(teams.join(" and "))}</p><b>Pass on the ${esc(t.short)}</b><small>Nothing you left exposed was worth a pick this time</small></div></div>`;
    const top = ranked.filter(p => (r.odds[p.id] || 0) >= 0.05).sort((a, b) => r.odds[b.id] - r.odds[a.id]).slice(0, 2);
    const swapIn = [...bestP].filter(id => !prot.has(id)), swapOut = [...prot].filter(id => !bestP.has(id));
    let why;
    if (r.best === "shield") why = r.shield ? `<b>Right call.</b> Three seconds (${m(r.shieldCost)} to ${GOAL_AS[r.goal]}) cost less than the best list's expected loss of ${m(r.protBest)}.` : `<b>Best call: shield.</b> Three seconds (${m(r.shieldCost)} to ${GOAL_AS[r.goal]}) cost less than the best list's expected loss of ${m(r.protBest)}.`;
    else if (r.shield) why = `<b>Best call: a list.</b> The shield cost ${m(r.shieldCost)} in picks; the best list only stood to lose ${m(r.protBest)}.`;
    else if (r.regret <= 0.05) why = `<b>That's the best list.</b>${r.shieldCost != null ? ` The shield's ${m(r.shieldCost)} would have cost more.` : ""}`;
    else why = `<b>Best list:</b> ${swapIn.length ? `lock ${nm(swapIn)}` : ""}${swapIn.length && swapOut.length ? " instead of " : ""}${swapOut.length ? (swapIn.length ? nm(swapOut) : `leave ${nm(swapOut)} exposed`) : ""}. Expected loss ${m(r.protBest)}.`;
    const risk = !r.shield && top.length ? ` From your list, the expansion GM wanted ${top.map(p => `${esc(P[p.id].n)} (${pct(r.odds[p.id])})`).join(" and ")} most.` : "";
    const read = r.goal === t.tier ? `Graded as ${GOAL_AS[r.goal]}, the model's read.` : `Graded as ${GOAL_AS[r.goal]}, your call (the model says ${GOAL_AS[t.tier]}).`;
    const done = Object.keys(st.res).length === 30;
    app.innerHTML = `${board()}<div class="pl-deck"><aside class="pl-side">${teamHead(t)}
      <section class="pl-night${live ? " live" : ""}">${live && !r.shield ? `<p class="pl-clock">${esc(teams.join(" and "))} on the clock…</p>` : ""}${night}</section>
      <section class="pl-verdict${live ? " live" : ""}">
        <div class="pl-stamp ${gcls(r.grade)}">${r.grade}</div>
        <div class="pl-nums">
          <p><span>Your call</span><b>${m(r.cost)}</b></p><p><span>Best call</span><b>${m(r.bestCost)}</b></p><p><span>Given away</span><b class="${r.regret > 0.5 ? "neg" : "pos"}">${r.regret > 0.05 ? m(r.regret) : "None"}</b></p>
        </div>
        <p class="pl-why">${why}${risk}</p>
        <p class="pl-read">${read} Costs are expected losses: what each player is worth to you, times the chance he goes.</p>
      </section>
      <div class="pl-bar">${st.i > 0 ? `<button class="pl-btn ghost" data-go="${st.i - 1}">Back</button>` : "<span></span>"}
        ${done ? `<button class="pl-btn go" data-act="report">Report card</button>` : `<button class="pl-btn go" data-go="${nextOpen()}">Next team</button>`}</div>
      </aside><div class="pl-rank">
        <div class="pl-rh"><span>Surplus value to ${GOAL_AS[r.goal]}</span><span>Chance taken</span></div>
        ${ranked.map(p => {
          const o = r.odds[p.id] || 0, mine = r.shield || prot.has(p.id), taken = r.pick === p.id;
          return `<div class="pl-row${taken ? " gone" : ""}">
            <span class="pl-lk ${mine ? "on" : ""}" title="${mine ? "You locked him" : "Exposed"}">${mine ? LOCK : OPEN}</span>${face(p, t, 32)}
            <span class="pl-who"><b>${esc(p.n)}${!r.shield && r.best !== "shield" && bestP.has(p.id) !== prot.has(p.id) ? ` <em class="tag">${bestP.has(p.id) ? "lock him" : "expose him"}</em>` : ""}${taken ? ` <em class="tag lost">taken</em>` : ""}</b><small>${esc(p.pos)} · ${p.age} · ${contract(p)}</small></span>
            <span class="pl-val ${p.v[r.goal] < 0 ? "neg" : ""}">${m(p.v[r.goal])}</span>
            <span class="pl-odds"><i style="width:${Math.round(o * 100)}%"></i><b>${mine ? "–" : pct(o)}</b></span></div>`;
        }).join("")}
        ${t.shield ? `<div class="pl-row sh"><span class="pl-lk gold">${SHIELD}</span><span class="pl-who"><b>The shield</b><small>${t.shield.picks.map(x => esc(x.label)).join(" · ")}</small></span><span class="pl-val">${m(r.shieldCost)}</span><span class="pl-odds"></span></div>` : ""}
      </div></div>`;
  }

  function report() {
    const rows = st.order.map(c => ({ t: BY[c], r: st.res[c] })).filter(x => x.r), s = tally(), g = gpaGrade(s.gpa);
    const mineSh = rows.filter(x => x.r.shield).map(x => x.t.short), bestSh = rows.filter(x => x.r.best === "shield").map(x => x.t.short);
    const worst = rows.slice().sort((a, b) => b.r.regret - a.r.regret).filter(x => x.r.regret > 0.5).slice(0, 3);
    const lostP = rows.filter(x => x.r.pick).map(({ t, r }) => ({ t, r, p: t.players.find(p => p.id === r.pick) }));
    const lostV = lostP.reduce((a, x) => a + x.p.v[x.r.goal], 0);
    const share = `Protected List: ${g} (${s.gpa.toFixed(2)} GPA), ${s.best}/30 best calls, ${m(s.lost)} given away`;
    app.innerHTML = `${board()}<section class="pl-card">
      <p class="pl-kick">Report card · ${st.exp === 2 ? "Seattle and Las Vegas" : "Seattle"} drafting</p>
      <div class="pl-cardtop"><div class="pl-stamp big ${gcls(g)}">${g}</div>
        <div class="pl-nums"><p><span>GPA</span><b>${s.gpa.toFixed(2)}</b></p><p><span>Best calls</span><b>${s.best}<small>/30</small></b></p><p><span>Given away</span><b class="${s.lost > 0.5 ? "neg" : "pos"}">${m(s.lost)}</b></p></div></div>
      <div class="pl-facts2">
        <p><b>Draft night:</b> the expansion teams took ${lostP.length} of your players, worth ${m(lostV)} to their old teams${lostP.length ? `: ${lostP.slice(0, 6).map(x => esc(x.p.n)).join(", ")}${lostP.length > 6 ? " and more" : ""}` : ""}.</p>
        <p><b>You shielded:</b> ${mineSh.length ? esc(mineSh.join(", ")) : "nobody"}. <b>Best calls shield:</b> ${bestSh.length ? esc(bestSh.join(", ")) : "nobody"}.</p>
        ${worst.length ? `<p><b>Costliest calls:</b> ${worst.map(x => `${esc(x.t.short)} (${m(x.r.regret)})`).join(", ")}.</p>` : ""}
      </div>
      <div class="pl-table">${rows.map(({ t, r }) => `<button class="pl-tr" data-go="${st.order.indexOf(t.code)}">${logo(t, 26)}<span>${esc(t.short)}</span><small>${GOAL[r.goal]} · ${r.shield ? "Shield" : "Locked " + r.prot.length}</small><b class="${r.regret > 0.5 ? "neg" : "pos"}">${r.regret > 0.05 ? "-" + m(r.regret) : "best"}</b><i class="${gcls(r.grade)}">${r.grade}</i></button>`).join("")}</div>
      <div class="pl-go"><button class="pl-btn go" data-act="copy" data-share="${esc(share)}">Copy result</button><button class="pl-btn ghost" data-act="new">Play again</button></div>
    </section>`;
  }

  /* ---------- taps ---------- */
  app.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    const t = st && BY[st.order[st.i]];
    if (b.dataset.exp) { cur = { exp: +b.dataset.exp }; app.querySelectorAll(".pl-modebtn").forEach(x => x.classList.toggle("on", x === b)); return; }
    if (b.dataset.go != null) { go(+b.dataset.go); return scrollTo(0, 0); }
    const deciding = cur && cur.prot;
    if (b.dataset.goal && deciding) { cur.goal = b.dataset.goal; return decide(t); }
    if (b.dataset.p && deciding) { const id = b.dataset.p; cur.prot.has(id) ? cur.prot.delete(id) : cur.prot.add(id); return decide(t); }
    if (b.hasAttribute("data-shield") && deciding) { cur.shield = !cur.shield; return decide(t); }
    const a = b.dataset.act;
    if (a === "new") { st = null; try { localStorage.removeItem(KEY); } catch (er) { /* */ } return begin(true); }
    if (a === "resume") { if (cur && cur.exp && !Object.keys(st.res).length) st.exp = cur.exp; return begin(false); }
    if (a === "report") { report(); return scrollTo(0, 0); }
    if (a === "clear" && deciding) { cur.prot.clear(); cur.shield = false; return decide(t); }
    if (a === "lock" && deciding) {
      st.res[t.code] = evaluate(t, cur.goal, cur.shield, cur.shield ? new Set(t.players.map(p => p.id)) : cur.prot, st.exp, st.seed + st.i * 7919);
      cur = null; save(); reveal(t, true); return scrollTo(0, 0);
    }
    if (a === "copy") { const s = b.dataset.share; (navigator.clipboard ? navigator.clipboard.writeText(s) : Promise.reject()).then(() => { b.textContent = "Copied"; }, () => { b.textContent = s; }); }
  });

  fetch("data.json", { cache: "no-cache" }).then(r => r.json()).then(d => {
    D = d; D.teams.forEach(t => { BY[t.code] = t; });
    st = load();
    if (st && st.order.some(c => !BY[c])) st = null;
    start();
  }).catch(() => { app.innerHTML = `<p class="pl-load">The rosters didn't load. Try a refresh.</p>`; });
})();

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
  // The data uses Basketball-Reference's codes; show the NBA's own (Brooklyn BKN, Charlotte CHA, Phoenix PHX)
  const NBA_CODE = { BRK: "BKN", CHO: "CHA", PHO: "PHX" }, code = c => NBA_CODE[c] || c;
  const logo = (t, size) => `<img class="pl-logo" src="https://a.espncdn.com/combiner/i?img=/i/teamlogos/nba/500/${esc(t.espn)}.png&w=${size * 2}&h=${size * 2}" alt="" width="${size}" height="${size}" loading="lazy" onerror="this.style.visibility='hidden'">`;
  // by name: the site's faces registry knows which photo works for each player (ESPN's, or NBA.com's when ESPN has none)
  const face = (p, t, size) => window.DSFaces ? DSFaces.html({ sport: "nba", name: p.n, color: t.color, size }) : "";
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
  // what a player is worth to you: the five models' average, or one model's (val)
  const costOf = (t, goal, o, val) => t.players.reduce((s, p) => s + o.get(p.id) * (val ? val(p) : p.v[goal]), 0);
  // The best list: every way of locking up to eight, cheapest expected loss wins (ties go to locking more)
  function bestList(t, goal, exp, val) {
    const P = t.players, n = P.length, k = maxProt(t);
    let best = null;
    for (let mask = 0; mask < 1 << n; mask++) {
      let c = 0; for (let x = mask; x; x &= x - 1) c++;
      if (c > k) continue;
      const prot = new Set(P.filter((_, i) => mask >> i & 1).map(p => p.id)), cost = costOf(t, goal, odds(t, prot, exp), val);
      if (!best || cost < best.cost - 1e-9 || (Math.abs(cost - best.cost) < 1e-9 && c > best.prot.size)) best = { prot, cost };
    }
    return best;
  }
  function evaluate(t, goal, shield, prot, exp, seed) {
    const bl = bestList(t, goal, exp), shieldCost = t.shield ? t.shield.cost[goal] : null;
    const best = shieldCost != null && shieldCost < bl.cost ? "shield" : "protect", bestCost = Math.min(bl.cost, shieldCost ?? Infinity);
    const o = shield ? new Map(t.players.map(p => [p.id, 0])) : odds(t, prot, exp), cost = shield ? shieldCost : costOf(t, goal, o);
    const regret = Math.max(0, Math.round((cost - bestCost) * 10) / 10), [, g, pts] = gradeOf(regret);
    // the best list's trick, when it has one: players worth real money to you that it leaves exposed anyway, because
    // the expansion GM won't take them (an old contract, or a restricted free agent)
    const bo = odds(t, bl.prot, exp), safe = t.players.filter(p => !bl.prot.has(p.id) && p.v[goal] >= 3 && bo.get(p.id) < 0.05).map(p => p.id);
    const likely = t.players.filter(p => !bl.prot.has(p.id)).sort((a, b) => bo.get(b.id) - bo.get(a.id))[0];
    // draft night: one roll of the odds, for the story (the grade doesn't use it)
    const r = rng(seed); let pick = null, by = 0;
    if (!shield) { let u = r(); for (const p of t.players) { u -= o.get(p.id); if (u < 0) { pick = p.id; break; } } by = exp === 2 && r() < 0.5 ? 1 : 0; }
    return { goal, shield, prot: [...prot], exp, cost, best, bestCost, bestProt: [...bl.prot], protBest: bl.cost, shieldCost, regret, grade: g, pts,
      odds: Object.fromEntries([...o].map(([k, x]) => [k, Math.round(x * 1000) / 1000])), pick, by, safe,
      likely: likely ? { id: likely.id, p: Math.round(bo.get(likely.id) * 1000) / 1000 } : null };
  }

  // The five models behind each value (tools/protect_build.cjs): how each grades your call, and what each would have done
  const MODELS = [["now", "Now", "this season's play"], ["track", "Track record", "this season blended with last"], ["metrics", "Metrics", "a straight blend of DARKO, box plus-minus and LEBRON"], ["market", "Market", "what teams pay for production"], ["noh", "Noh", "Stephen Noh's salary model"]];
  const TI = { contend: 0, middle: 1, rebuild: 2 };
  function models(t, r) {
    const i = TI[r.goal], shieldCost = t.shield ? t.shield.cost[r.goal] : null;
    return MODELS.map(([k, label, what]) => {
      const val = p => (p.L && p.L[k] ? p.L[k][i] : p.v[r.goal]);
      const bl = bestList(t, r.goal, r.exp, val), best = shieldCost != null && shieldCost < bl.cost ? "shield" : "protect";
      const bestCost = Math.min(bl.cost, shieldCost ?? Infinity);
      const cost = r.shield ? shieldCost : costOf(t, r.goal, odds(t, new Set(r.prot), r.exp), val);
      const regret = Math.max(0, cost - bestCost);
      return { k, label, what, grade: gradeOf(regret)[1], regret, best, prot: [...bl.prot], val };
    });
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
    app.innerHTML = `<div class="pl-land">
    <section class="pl-hero">
      <div class="pl-wall" aria-hidden="true">${D.teams.map(t => logo(t, 40)).join("")}</div>
      <div class="pl-hero-in">
        <p class="pl-kick">The 31st Franchise · June 2027</p>
        <h1>Protected List</h1>
        <p class="pl-lede">Before Seattle drafts, all 30 NBA teams file their protected lists. You file every one of them.</p>
        <ul class="pl-how">
          <li><span class="pl-ic lock">${LOCK}</span><span><b>Lock eight.</b> Everyone else is exposed, and the expansion GM goes after who <i>it</i> wants.</span></li>
          <li><span class="pl-ic gold">${SHIELD}</span><span><b>Or buy the shield.</b> Three real seconds and nobody can be taken.</span></li>
          <li><span class="pl-ic goal">${TARGET}</span><span><b>Pick a lane.</b> Win now, in between or rebuild changes what everyone's worth.</span></li>
        </ul>
      </div>
    </section>
    <section class="pl-mode">
      <div class="pl-board"><div class="pl-bh"><p class="pl-kick">30 lists to file</p><span>${done ? `${done} of 30 filed` : "None filed yet"}</span></div>
        <div class="pl-logos">${D.teams.map(t => { const r = st && st.res[t.code]; return `<span class="pl-lg${r ? " done" : ""}" title="${esc(t.name)}">${logo(t, 34)}${r ? `<i class="${gcls(r.grade)}">${r.grade}</i>` : ""}</span>`; }).join("")}</div></div>
      <p class="pl-kick">Who's drafting</p>
      <div class="pl-modes">
        <button class="pl-modebtn${exp === 1 ? " on" : ""}" data-exp="1"><span class="sws"><span class="sw sea"></span></span><b>Seattle</b><small>14 picks. About half the league loses nobody.</small></button>
        <button class="pl-modebtn${exp === 2 ? " on" : ""}" data-exp="2"><span class="sws"><span class="sw sea"></span><span class="sw lv"></span></span><b>Seattle + Las Vegas</b><small>28 picks. Nearly everyone loses one player.</small></button>
      </div>
      <div class="pl-go">
        ${done && done < 30 ? `<button class="pl-btn go big" data-act="resume">Back to team ${done + 1} of 30</button><button class="pl-btn ghost" data-act="new">Start over</button>`
          : `<button class="pl-btn go big" data-act="new">File the protected lists</button>`}
        ${done === 30 ? `<button class="pl-btn ghost" data-act="report">Your report card</button>` : ""}
      </div>
      <details class="pl-rules"><summary>The rules</summary><p>The 2004 rules: up to eight protected, at least one exposed, one player lost at most. Anyone under contract for 2027-28 counts, and so do restricted free agents: if one is taken he becomes unrestricted and can't re-sign with you, so expansion teams rarely bother. Pending unrestricted free agents and two-way players aren't in it. What losing a player costs: his contract surplus (production minus his salary in full, above the minimum, read through your lane), plus whatever of his production you couldn't buy back with the cap room or exception you'd have left. For teams playing for the playoffs, an injured star counts closer to healthy in the postseason: games he misses in the regular season aren't the odds he misses April. Rotation regulars (20+ minutes) add a small continuity bonus. Graded on the decision, not the draft-night roll. Values updated ${esc(D.updated)}.</p></details>
    </section></div>`;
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
    const city = t.name.slice(0, t.name.length - t.short.length).trim();
    return `<header class="pl-team" style="--tc:${esc(t.color)};--tc2:${esc(t.color2 || t.color)}">
      <div class="pl-team-in">${logo(t, 64)}<div><p class="pl-city">${esc(city)}</p><h2>${esc(t.short)}</h2></div></div>
      <div class="pl-facts"><p><b>${t.w}-${t.l}</b><span>Record now</span></p><p><b>${t.po}%</b><span>Playoff odds</span></p></div>
    </header>`;
  }
  const statusOf = (pay, x) => pay >= x.a2 ? ["a2", "Over the 2nd apron"] : pay >= x.a1 ? ["a1", "Over the 1st apron"] : pay >= x.tax ? ["tax", "In the tax"] : pay >= x.cap ? ["over", "Over the cap"] : ["room", "Under the cap"];
  const gap = (pay, line, name) => pay >= line ? `${m(pay - line)} over the ${name}` : `${m(line - pay)} under the ${name}`;
  function books(t) {
    const x = t.seasons[0], [k, label] = statusOf(x.pay, x), next = t.seasons[1];
    const rep = x.rep ? "Yes: any tax bill this season comes at repeater rates" : x.taxIn4 >= 2 ? `No, but ${x.taxIn4} of the last 4 seasons were tax years: one more makes them a repeater` : `No (${x.taxIn4 || 0} tax years in the last 4)`;
    const row = (n, line) => `<p><span>${n}</span><b>${m(line)}</b><small class="${x.pay >= line ? "neg" : "pos"}">${x.pay >= line ? "+" + m(x.pay - line) : "-" + m(line - x.pay)}</small></p>`;
    return `<section class="pl-box pl-books"><h3>The books, ${esc(x.y)}</h3>
      <div class="pl-bigpay"><b>${m(x.pay)}</b><span class="st st-${k}">${label}</span></div>
      <p class="pl-sub">${x.n} players under contract · ${gap(x.pay, x.tax, "tax")}</p>
      <div class="pl-lines">${row("Salary cap", x.cap)}${row("Tax line", x.tax)}${row("1st apron", x.a1)}${row("2nd apron", x.a2)}</div>
      <p class="pl-rep"><b>Dead money:</b> ${x.dead > 0 ? m(x.dead) : "none"} · <b>Cap holds:</b> ${x.holds ? `${m(x.holds)} if they keep their free agents' rights` : "none"}</p>
      <p class="pl-rep"><b>Repeater?</b> ${rep}</p>
      ${next ? `<p class="pl-rep"><b>${esc(next.y)}:</b> ${m(next.pay)} committed, ${statusOf(next.pay, next)[1].toLowerCase()}</p>` : ""}
    </section>`;
  }
  // Every pick the team holds, year by year: its own (green, or red with where it went) and other teams' (blue)
  function picks(t) {
    const yrs = t.picks.own.map(y => y[0].y);
    const cell = (y, r) => {
      const own = t.picks.own.find(x => x[0].y === y)[r - 1], extra = t.picks.extra.filter(q => q.y === y && q.r === r);
      const mine = own.st === "own" || own.st === "prot" ? `<i class="pk own" title="${esc(own.label)}">${esc(code(t.code))}${own.st === "prot" ? "*" : ""}</i>` : "";
      const sw = (t.picks.swaps || []).filter(q => q.y === y && q.r === r);
      return `<span class="pkc">${mine}${extra.map(q => `<i class="pk got" title="${esc(q.label)}">${esc(code(q.from))}${q.prot ? "*" : ""}</i>`).join("")}${sw.map(q => `<i class="pk swap" title="Right to swap with the ${esc(BY[q.with] ? BY[q.with].short : q.with)}">⇄${esc(code(q.with))}</i>`).join("")}</span>`;
    };
    const count = r => t.picks.own.filter(x => x[r - 1].st !== "owed" && x[r - 1].st !== "none").length + t.picks.extra.filter(q => q.r === r).length;
    return `<section class="pl-box pl-picks"><h3>Draft picks <small>${count(1)} firsts · ${count(2)} seconds through '33</small></h3>
      <div class="pl-pkgrid"><span></span>${yrs.map(y => `<span class="yr">'${String(y).slice(2)}</span>`).join("")}
        <span class="rd">1st</span>${yrs.map(y => cell(y, 1)).join("")}
        <span class="rd">2nd</span>${yrs.map(y => cell(y, 2)).join("")}</div>
      <p class="pl-sub pl-pkkey"><i class="pk own">own</i> their own <i class="pk got">from</i> acquired <i class="pk swap">⇄</i> swap rights · * protected · hover for details</p>
    </section>`;
  }
  function outlook(t) {
    const top = Math.max(...t.seasons.map(x => Math.max(x.a2 * 1.06, x.pay)));
    const at = v => (v / top * 100).toFixed(1) + "%";
    return `<section class="pl-box pl-outlook"><div class="pl-oh"><h3>Cap outlook</h3><span class="pl-key"><i class="k cap"></i>Cap<i class="k tax"></i>Tax<i class="k a1"></i>1st apron<i class="k a2"></i>2nd apron</span></div>
      ${t.seasons.map(x => { const [k, label] = statusOf(x.pay, x); return `<div class="pl-orow"><span class="pl-oy"><b>${esc(x.y)}</b><small>${x.n} signed</small></span>
        <span class="pl-otrack"><i class="fill st-${k}" style="width:${at(x.pay)}"></i><i class="ln cap" style="left:${at(x.cap)}"></i><i class="ln tax" style="left:${at(x.tax)}"></i><i class="ln a1" style="left:${at(x.a1)}"></i><i class="ln a2" style="left:${at(x.a2)}"></i></span>
        <span class="pl-ov"><b>${m(x.pay)}</b><small>${label}</small></span></div>`; }).join("")}
      <p class="pl-sub">Salary already committed: contracts, rookie deals and dead money. Free agents they re-sign would add to it.</p>
    </section>`;
  }
  const salCells = (t, p) => `<span class="pl-sals">${t.seasons.map((x, j) => { const v = p.sals[j], o = p.opt && p.opt[j]; return `<i class="${v > 0 ? "" : "fa"}${o ? " opt" : ""}"><small>${esc(x.y.slice(2))}${o ? ` <b>${esc(o)}</b>` : ""}</small>${p.rfa && j === 0 ? "RFA" : v > 0 ? m(v) : j > 0 && p.sals[j - 1] > 0 || (j === 0) ? (p.end || "FA") : "–"}</i>`; }).join("")}</span>`;
  // the whole deal left in one line: "3 yrs, $105M + TO" (option and non-guaranteed seasons named, not counted)
  const mm = v => v >= 10 ? "$" + Math.round(v) + "M" : "$" + v.toFixed(1) + "M";
  function dealLine(p) {
    if (p.rfa) return "RFA";
    const s = p.sals || [], o = p.opt || [], g = s.map((v, j) => v > 0 && !o[j] ? v : 0).filter(v => v > 0);
    const extra = [...new Set(s.map((v, j) => v > 0 && o[j] ? o[j] : null).filter(Boolean))];
    const tot = g.reduce((a, b) => a + b, 0), optTot = s.reduce((a, v, j) => a + (v > 0 && o[j] ? v : 0), 0);
    if (!g.length) return `${extra.join("/")} ${mm(optTot)}`;
    return `${g.length} yr${g.length > 1 ? "s" : ""}, ${mm(tot)}${extra.length ? " + " + extra.join("/") : ""}`;
  }
  const contract = p => p.rfa ? "Restricted free agent this summer" : `${m(p.s)} a year · thru ${esc(p.thru)}${p.opt && p.opt[0] ? ` (${esc(p.opt[0])} for 27-28)` : ""}`;
  const statLine = p => p.ppg != null && p.gp ? `<span><b>${p.ppg}</b> pts</span><span><b>${p.rpg}</b> reb</span><span><b>${p.apg}</b> ast</span><span><b>${p.mpg}</b> min</span><span><b>${p.gp}</b> gp</span>` : `<span>No games this season</span>`;

  // Two ways to see a team: the draft-night cards, or a plain list (a table you check off, the numbers in one line).
  // The choice sticks between visits.
  const LAYOUT_KEY = "dsolar-protect-layout";
  let layout = (() => { try { return localStorage.getItem(LAYOUT_KEY) === "list" ? "list" : "cards"; } catch (e) { return "cards"; } })();
  const layoutSwitch = () => `<div class="pl-layout" role="group" aria-label="Layout"><button class="${layout === "cards" ? "on" : ""}" data-layout="cards" aria-pressed="${layout === "cards"}">Cards</button><button class="${layout === "list" ? "on" : ""}" data-layout="list" aria-pressed="${layout === "list"}">List</button></div>`;
  function decidePlain(t) {
    const k = maxProt(t), n = cur.prot.size, x = t.seasons[0], [sk, label] = statusOf(x.pay, x);
    const list = t.players.slice().sort((a, b) => (b.ppg || 0) - (a.ppg || 0) || b.s - a.s);
    const num = v => v == null ? "–" : v;
    app.innerHTML = `${board()}<div class="pl-plain">
      <div class="pl-ptop"><div class="pl-pname">${logo(t, 36)}<div><h2>${esc(t.name)}</h2><p>${t.w}-${t.l} · ${t.po}% playoff odds · ${m(x.pay)} payroll, ${esc(label.toLowerCase())}</p></div></div>${layoutSwitch()}</div>
      <div class="pl-pctl">
        <label class="pl-plane">Lane <select data-goalsel>${GOALS.map(([g, l]) => `<option value="${g}"${cur.goal === g ? " selected" : ""}>${l}${g === t.tier ? " (model's read)" : ""}</option>`).join("")}</select></label>
        <span class="pl-pcount"><b>${cur.shield ? "Shield" : `${n} of ${k}`}</b> ${cur.shield ? "covers the whole roster" : "protected"}</span>
        ${t.shield ? `<button class="pl-pshield${cur.shield ? " on" : ""}" data-shield aria-pressed="${cur.shield}">${cur.shield ? "Shield on" : "Use the shield"}<small>${t.shield.picks.map(q => esc(q.label)).join(", ")}</small></button>` : `<span class="pl-pnoshield">No shield: not three qualifying seconds</span>`}
        <span class="pl-pbtns"><button class="pl-btn ghost" data-act="clear" ${n || cur.shield ? "" : "disabled"}>Clear</button><button class="pl-btn go" data-act="lock">${cur.shield ? "Pay the shield" : "File the list"}</button></span>
      </div>
      <div class="pl-ptable-w"><table class="pl-ptable${cur.shield ? " shielded" : ""}"><thead><tr><th class="c"><span class="ph">Protect</span></th><th>Player</th><th class="ph">Pos</th><th class="r">Age</th><th class="r">PTS</th><th class="r ph">REB</th><th class="r ph">AST</th><th class="r ph">MIN</th><th class="r ph">GP</th><th>Contract</th></tr></thead><tbody>
        ${list.map(p => { const on = cur.shield || cur.prot.has(p.id), full = !on && n >= k;
          return `<tr class="${on ? "on" : ""}"><td class="c"><button class="pl-chk" data-p="${esc(p.id)}" ${cur.shield || full ? "disabled" : ""} aria-pressed="${on}" aria-label="Protect ${esc(p.n)}">${on ? "✓" : ""}</button></td>
            <td class="pl-pn">${esc(p.n)}${p.rfa ? ` <em class="tag rfa">RFA</em>` : ""}${p.rook ? ` <em class="tag rk">Rookie</em>` : ""}<small class="pl-pp">${esc(p.pos)}</small></td><td class="ph">${esc(p.pos)}</td><td class="r">${p.age}</td>
            <td class="r">${num(p.gp ? p.ppg : null)}</td><td class="r ph">${num(p.gp ? p.rpg : null)}</td><td class="r ph">${num(p.gp ? p.apg : null)}</td><td class="r ph">${num(p.gp ? p.mpg : null)}</td><td class="r ph">${p.gp || 0}</td>
            <td class="pl-pc">${dealLine(p)}<small>${p.rfa ? "" : m(p.s) + " in " + esc(x.y)}</small></td></tr>`; }).join("")}
      </tbody></table></div>
      ${t.off.length ? `<details class="pl-pmore"><summary>Not in the draft (${t.off.length})</summary><ul>${t.off.map(p => `<li><b>${esc(p.n)}</b> ${esc(p.why)}${p.hold != null ? ` · ${m(p.hold)} cap hold` : ""}</li>`).join("")}</ul></details>` : ""}
      <details class="pl-pmore"><summary>Books, cap outlook and draft picks</summary><div class="pl-pinfo">${books(t)}${outlook(t)}${picks(t)}</div></details>
    </div>`;
  }

  function decide(t) {
    if (layout === "list") return decidePlain(t);
    const k = maxProt(t), n = cur.prot.size;
    // scoring order, the way a box score reads (who's scoring isn't always who's worth the most)
    const list = t.players.slice().sort((a, b) => (b.ppg || 0) - (a.ppg || 0) || b.s - a.s);
    const pips = Array.from({ length: k }, (_, i) => `<i class="${cur.shield || i < n ? "on" : ""}">${LOCK}</i>`).join("");
    app.innerHTML = `${board()}<div class="pl-deck"><aside class="pl-side">${teamHead(t)}
      <div class="pl-goal"><span>Lane</span>${GOALS.map(([g, l]) => `<button class="pl-seg${cur.goal === g ? " on" : ""}" data-goal="${g}">${l}${g === t.tier ? "<small>model's read</small>" : ""}</button>`).join("")}</div>
      <div class="pl-count"><div class="pl-pips">${pips}</div><span>${cur.shield ? "Whole roster shielded" : `${n} of ${k} locked`}</span></div>
      ${shieldBox(t)}
      <div class="pl-bar"><button class="pl-btn ghost" data-act="clear" ${n || cur.shield ? "" : "disabled"}>Clear</button><button class="pl-btn go" data-act="lock">${cur.shield ? "Pay the shield" : "File the list"}</button></div>
      ${books(t)}</aside><div class="pl-main">
      <div class="pl-tabs">${layoutSwitch()}<button class="${cur.view !== "off" ? "on" : ""}" data-view="in">In the draft · ${t.players.length}</button><button class="${cur.view === "off" ? "on" : ""}" data-view="off">Not in the draft · ${t.off.length}</button></div>
      ${cur.view === "off" ? offList(t) : `<div class="pl-grid${cur.shield ? " shielded" : ""}">
        ${list.map(p => {
          const on = cur.shield || cur.prot.has(p.id), full = !on && n >= k;
          return `<button class="pl-tile${on ? " on" : ""}" data-p="${esc(p.id)}" ${cur.shield || full ? "disabled" : ""} aria-pressed="${on}">
            <span class="pl-face">${face(p, t, 50)}</span>
            <span class="pl-who"><b>${esc(p.n)} <small class="pa">${esc(p.pos)} · ${p.age} · ${dealLine(p)}</small>${p.rfa ? ` <em class="tag rfa">RFA</em>` : ""}</b>
              <span class="pl-line">${statLine(p)}</span></span>${salCells(t, p)}
            <span class="pl-lock">${on ? LOCK : OPEN}</span></button>`;
        }).join("")}
      </div>`}</div><aside class="pl-info">${outlook(t)}${picks(t)}</aside></div>`;
  }
  // The rest of the roster: free agents to be (with their cap holds) and two-way players, who can't be taken
  function offList(t) {
    if (!t.off.length) return `<div class="pl-off"><p class="pl-sub">Everyone on the roster is in the draft.</p></div>`;
    return `<div class="pl-off">${t.off.map(p => `<div class="pl-offrow">${face(p, t, 40)}<span class="pl-who"><b>${esc(p.n)} <small class="pa">${esc(p.pos)} · ${p.age}</small></b><span class="pl-line">${p.ppg != null ? `<span><b>${p.ppg}</b> pts</span><span><b>${p.mpg}</b> min</span><span><b>${p.gp}</b> gp</span>` : "<span>No games this season</span>"}</span></span>
      <span class="pl-offst"><em class="tag ${p.why === "Two-way" ? "rk" : "rfa"}">${esc(p.why)}</em><small>${m(p.s0)} this season</small></span>
      <span class="pl-hold">${p.hold != null ? `<b>${m(p.hold)}</b><small>cap hold · ${esc(p.rights)}</small>` : `<b>–</b><small>${p.why === "Two-way" ? "no cap hit" : "no hold"}</small>`}</span></div>`).join("")}
      <p class="pl-sub">They can't be protected or taken. A free agent's cap hold stays on the books until he signs or the team renounces him.</p></div>`;
  }
  function shieldBox(t) {
    return t.shield ? `<button class="pl-shield${cur.shield ? " on" : ""}" data-shield><span class="pl-ic gold">${SHIELD}</span><span><b>${cur.shield ? "Shield on" : "Buy the shield"}</b><small>Send ${t.shield.picks.map(x => esc(x.label)).join(", ")}</small></span></button>`
      : `<div class="pl-shield off"><span class="pl-ic">${SHIELD}</span><span><b>No shield</b><small>The ${esc(t.short)} don't own three qualifying seconds.</small></span></div>`;
  }

  // Each model's grade of your call, and where a model's own best call differs from the average's
  function modelBox(t, r, P, bestP, nm) {
    const ms = models(t, r);
    const notes = [];
    for (const x of ms) {
      if (x.best !== r.best) { notes.push(`${x.label} would have ${x.best === "shield" ? "paid the shield" : "filed a list"}`); continue; }
      if (x.best === "shield") continue;
      const lock = x.prot.filter(id => !bestP.has(id)), drop = [...bestP].filter(id => !x.prot.includes(id));
      if (lock.length || drop.length) notes.push(`${x.label} would ${lock.length ? `lock ${nm(lock)}` : ""}${lock.length && drop.length ? " over " : ""}${drop.length ? (lock.length ? nm(drop) : `leave ${nm(drop)} exposed`) : ""}`);
    }
    const agree = ms.filter(x => x.grade === r.grade).length;
    return `<div class="pl-models"><p class="pl-kick">By model${agree === ms.length ? ": all five agree" : ""}</p><div class="pl-mchips">${ms.map(x => `<span class="pl-mchip" title="${esc(x.label)}: ${esc(x.what)}"><b class="${gcls(x.grade)}">${x.grade}</b>${esc(x.label)}</span>`).join("")}</div>
      ${notes.length ? `<p class="pl-mnote">${notes.slice(0, 3).join(". ")}.</p>` : `<p class="pl-mnote">Every model lands on the same best call.</p>`}</div>`;
  }
  function reveal(t, live) {
    const r = st.res[t.code], P = Object.fromEntries(t.players.map(p => [p.id, p])), prot = new Set(r.prot), bestP = new Set(r.bestProt);
    const ranked = t.players.slice().sort((a, b) => b.v[r.goal] - a.v[r.goal]), k = maxProt(t);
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
    const L = r.likely && P[r.likely.id], safeT = (r.safe || []).filter(id => P[id]);
    if (r.best !== "shield" && r.regret > 0.05 && (L || safeT.length)) why += `${L && r.likely.p >= 0.05 ? ` On that list the likeliest to go is ${esc(L.n)} (${pct(r.likely.p)}, ${m(L.v[r.goal])} to you).` : ""}${safeT.length ? ` It can leave ${nm(safeT)} exposed because the expansion teams won't take ${safeT.length > 1 ? "them" : "him"} (under 5%).` : ""}`;
    const risk = !r.shield && top.length ? ` From your list, the expansion GM wanted ${top.map(p => `${esc(P[p.id].n)} (${pct(r.odds[p.id])})`).join(" and ")} most.` : "";
    const read = r.goal === t.tier ? `Graded as ${GOAL_AS[r.goal]}, the model's read.` : `Graded as ${GOAL_AS[r.goal]}, your call (the model says ${GOAL_AS[t.tier]}).`;
    const done = Object.keys(st.res).length === 30;
    app.innerHTML = `${board()}<div class="pl-deck"><aside class="pl-side">${teamHead(t)}
      <section class="pl-night${live ? " live" : ""}">${!r.shield ? (() => { const any = Object.values(r.odds).reduce((a, b) => a + b, 0); return `<p class="pl-clock">${any < 0.5 ? `Good chance they take nobody: ${pct(any)} they take anyone` : `${pct(any)} they take someone`}${top.length ? ` · likeliest ${esc(P[top[0].id].n)}, ${pct(r.odds[top[0].id])}` : ""}</p>`; })() : ""}${night}</section>
      <section class="pl-verdict${live ? " live" : ""}">
        <div class="pl-stamp ${gcls(r.grade)}">${r.grade}</div>
        <div class="pl-nums">
          <p><span>Your call</span><b>${m(r.cost)}</b></p><p><span>Best call</span><b>${m(r.bestCost)}</b></p><p><span>Given away</span><b class="${r.regret > 0.5 ? "neg" : "pos"}">${r.regret > 0.05 ? m(r.regret) : "None"}</b></p>
        </div>
        <p class="pl-why">${why}${risk}</p>
        ${modelBox(t, r, P, bestP, nm)}
        <p class="pl-read">${read} Costs are expected losses: what each player is worth to you (surplus plus what you couldn't replace), times the chance he goes.</p>
      </section>
      <div class="pl-bar">${st.i > 0 ? `<button class="pl-btn ghost" data-go="${st.i - 1}">Back</button>` : "<span></span>"}
        ${done ? `<button class="pl-btn go" data-act="report">Report card</button>` : `<button class="pl-btn go" data-go="${nextOpen()}">Next team</button>`}</div>
      </aside><div class="pl-main"><div class="pl-rank">
        <div class="pl-rh"><span>Player ${r.shield ? "· dotted line: where the eight-man cutoff would have been" : ""}</span><span class="pl-rhc"><span>To you</span><span>To them</span><span>Chance taken</span></span></div>
        ${ranked.map((p, i) => {
          const o = r.odds[p.id] || 0, mine = r.shield || prot.has(p.id), taken = r.pick === p.id;
          const cut = i === k - 1 ? (r.shield ? " cut dotted" : " cut") : "";
          return `<div class="pl-row click${taken ? " gone" : ""}${cut}" data-card="${esc(p.id)}" role="button" tabindex="0">
            <span class="pl-lk ${mine ? "on" : ""}" title="${mine ? "You locked him" : "Exposed"}">${mine ? LOCK : OPEN}</span>${face(p, t, 30)}
            <span class="pl-who"><b>${esc(p.n)}${!r.shield && r.best !== "shield" && bestP.has(p.id) && !prot.has(p.id) ? ` <em class="tag">lock him</em>` : ""}${taken ? ` <em class="tag lost">taken</em>` : ""}</b><small>${esc(p.pos)} · ${p.age} · ${contract(p)}</small></span>
            <span class="pl-mid"><small class="pa">${esc(p.pos)} · ${p.age} · ${dealLine(p)}</small><span class="pl-line">${p.ppg != null && p.gp ? `<span><b>${p.ppg}</b> pts</span><span><b>${p.mpg}</b> min</span>` : "<span>No games</span>"}</span></span>
            ${salCells(t, p)}
            <span class="pl-val ${p.v[r.goal] < 0 ? "neg" : ""}">${m(p.v[r.goal])}</span>
            <span class="pl-them ${p.w < 0 ? "neg" : ""}" title="What he's worth to an expansion team: to keep, or to flip to whoever values him most">${m(p.w)}</span>
            <span class="pl-odds"><i style="width:${Math.round(o * 100)}%"></i><b>${mine ? "–" : pct(o)}</b></span></div>`;
        }).join("")}
        ${t.shield ? `<div class="pl-row sh"><span class="pl-lk gold">${SHIELD}</span><span class="pl-who"><b>The shield</b><small>${t.shield.picks.map(x => esc(x.label)).join(" · ")}</small></span><span class="pl-val">${m(r.shieldCost)}</span><span class="pl-them"></span><span class="pl-odds"></span></div>` : ""}
      </div></div><aside class="pl-info three">${books(t)}${outlook(t)}${picks(t)}</aside></div>`;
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
      <div class="pl-go"><button class="pl-btn go" data-act="copy" data-share="${esc(share)}">Copy result</button><button class="pl-btn ghost" data-act="new">Play again</button><a class="pl-btn ghost" href="../?lists=mine">Draft Seattle against your lists</a></div>
    </section>`;
  }

  /* ---------- a player's card ---------- */
  function playerCard(t, p, r) {
    const dlg = document.getElementById("pcard"), body = document.getElementById("pcardBody");
    const o = r && r.odds ? r.odds[p.id] || 0 : null, mine = r && (r.shield || r.prot.includes(p.id));
    body.innerHTML = `<div class="pc-top" style="--tc:${esc(t.color)}">${face(p, t, 72)}<div><p class="pl-kick">${esc(t.name)}</p><h2>${esc(p.n)}</h2>
        <p class="pc-meta">${esc(p.pos)} · age ${p.age} in 27-28 · ${dealLine(p)}${p.rfa ? " · restricted free agent" : ""}</p></div></div>
      <div class="pc-sec"><h3>Contract</h3>${salCells(t, p)}</div>
      <div class="pc-sec"><h3>This season</h3><span class="pl-line">${statLine(p)}</span>${p.rpg != null && p.gp ? "" : ""}</div>
      <div class="pc-sec"><h3>What he's worth</h3><div class="pc-vals">
        ${GOALS.map(([g, l]) => `<p class="${r && r.goal === g ? "on" : ""}"><span>To ${esc(t.short)}, ${l.toLowerCase()}</span><b class="${p.v[g] < 0 ? "neg" : ""}">${m(p.v[g])}</b>${p.gap && p.gap[g] >= 0.05 ? `<small>incl. ${m(p.gap[g])} they couldn't replace</small>` : ""}</p>`).join("")}
        ${p.L ? (() => { const g = r ? r.goal : t.tier, i = TI[g], xs = MODELS.filter(([k]) => p.L[k]).map(([k, l]) => [l, p.L[k][i]]); const lo = Math.min(...xs.map(x => x[1])), hi = Math.max(...xs.map(x => x[1])); return `<p class="pc-models"><span>The ${xs.length} models, ${GOAL[g].toLowerCase()}: ${m(lo)} to ${m(hi)}</span><small>${xs.map(([l, v]) => `${esc(l)} ${m(v)}`).join(" · ")}</small></p>`; })() : ""}
        <p><span>To an expansion team</span><b class="${p.w < 0 ? "neg" : ""}">${m(p.w)}</b><small>to keep, or to flip</small></p>
        ${r ? `<p><span>Chance he's taken</span><b>${mine ? "Locked" : pct(o)}</b><small>${r.pick === p.id ? "taken on draft night" : "with your list"}</small></p>` : ""}
      </div></div>
      <p class="pl-sub">To a team: the average of five models of contract surplus (production minus salary in full) through its lane, plus production it couldn't buy back, and never below what a trade would bring.</p>`;
    dlg.showModal();
  }
  document.addEventListener("click", e => { const d = document.getElementById("pcard"); if (e.target.closest("[data-close]") || e.target === d) d.close(); });

  /* ---------- taps ---------- */
  app.addEventListener("click", e => {
    const cardEl = e.target.closest("[data-card]");
    if (cardEl && st) { const t0 = BY[st.order[st.i]], p0 = t0.players.find(q => q.id === cardEl.dataset.card); if (p0) playerCard(t0, p0, st.res[t0.code]); return; }
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    const t = st && BY[st.order[st.i]];
    if (b.dataset.exp) { cur = { exp: +b.dataset.exp }; app.querySelectorAll(".pl-modebtn").forEach(x => x.classList.toggle("on", x === b)); return; }
    if (b.dataset.go != null) { go(+b.dataset.go); return scrollTo(0, 0); }
    const deciding = cur && cur.prot;
    if (b.dataset.view && deciding) { cur.view = b.dataset.view; return decide(t); }
    if (b.dataset.layout && deciding) { layout = b.dataset.layout; try { localStorage.setItem(LAYOUT_KEY, layout); } catch (er) { /* */ } return decide(t); }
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

  app.addEventListener("change", e => {
    const sel = e.target.closest("[data-goalsel]"); if (!sel || !cur || !cur.prot) return;
    cur.goal = sel.value; decide(BY[st.order[st.i]]);
  });

  fetch("data.json", { cache: "no-cache" }).then(r => r.json()).then(d => {
    D = d; D.teams.forEach(t => { BY[t.code] = t; });
    st = load();
    if (st && st.order.some(c => !BY[c])) st = null;
    start();
  }).catch(() => { app.innerHTML = `<p class="pl-load">The rosters didn't load. Try a refresh.</p>`; });
})();

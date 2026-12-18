/* Protected List: the other side of The 31st Franchise's expansion draft.

   You run all 30 NBA teams. For each one, pick the (up to) eight players it protects, or pay the shield: three real
   second-round picks to protect the whole roster (the NBA's Dec. 17, 2026 proposal). Then you're graded.

   The grade: every player's value to his own team from 2027-28 on comes from the NBA hub's surplus model (H.teamPV,
   built nightly by tools/protect_build.cjs). The expansion team takes the most valuable player you leave exposed (one
   from each expansion team if there are two). Protecting eight costs what you lose; shielding costs what the three
   seconds are worth to the team. The best call is the cheaper of the two, and your grade is how much more your call
   cost than that. What a player or a pick is worth depends on what the team is trying to do (a contender counts this
   season's play and its playoffs for more and picks for less; a rebuilding team the reverse), so you set each
   team's goal first. It starts at the model's read, from the team's playoff odds. */
(function () {
  "use strict";
  const KEY = "dsolar-protect-v1";
  const app = document.getElementById("app");
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const m = v => (v < 0 ? "-$" : "$") + Math.abs(v).toFixed(1) + "M";
  const GOALS = [["contend", "Win now"], ["middle", "In between"], ["rebuild", "Rebuild"]];
  const GOAL = Object.fromEntries(GOALS);
  const GOAL_AS = { contend: "a contender", middle: "a team in the middle", rebuild: "a rebuilding team" };
  // Grade by how much more your call cost than the best one ($M). Within half a million is a coin flip: an A.
  const SCALE = [[0.5, "A", 4], [1.5, "A-", 3.7], [3, "B+", 3.3], [5, "B", 3], [7.5, "B-", 2.7], [10, "C+", 2.3], [15, "C", 2], [25, "D", 1], [Infinity, "F", 0]];
  const gradeOf = r => SCALE.find(x => r <= x[0] + 1e-9);
  const gpaGrade = g => g >= 3.85 ? "A" : g >= 3.5 ? "A-" : g >= 3.15 ? "B+" : g >= 2.85 ? "B" : g >= 2.5 ? "B-" : g >= 2.15 ? "C+" : g >= 1.85 ? "C" : g >= 1 ? "D" : "F";
  const gcls = g => "g-" + g[0].toLowerCase();

  let D = null, BY = {}, st = null, cur = null;
  const logo = (t, size) => `<img class="pl-logo" src="https://a.espncdn.com/combiner/i?img=/i/teamlogos/nba/500/${esc(t.espn)}.png&w=${size * 2}&h=${size * 2}" alt="" width="${size}" height="${size}" loading="lazy" onerror="this.style.visibility='hidden'">`;
  const face = (p, t, size) => window.DSFaces ? DSFaces.html({ sport: "nba", id: p.espn, name: p.n, color: t.color, size }) : "";

  function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { /* private mode */ } }
  function load() { try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); return v && v.order && v.res ? v : null; } catch (e) { return null; } }

  /* ---------- the grade ---------- */
  const maxProt = t => Math.max(0, Math.min(D.protect, t.players.length - 1));
  // What a protected list costs: the best `exp` players left exposed (a player worth less than nothing is a gift)
  function lossOf(t, goal, prot, exp) {
    const out = t.players.filter(p => !prot.has(p.id)).map(p => p.v[goal]).sort((a, b) => b - a);
    return out.slice(0, exp).reduce((s, v) => s + Math.max(0, v), 0);
  }
  function evaluate(t, goal, shield, prot, exp) {
    const ranked = t.players.slice().sort((a, b) => b.v[goal] - a.v[goal]), k = maxProt(t);
    const bestSet = new Set(ranked.slice(0, k).map(p => p.id)), protBest = lossOf(t, goal, bestSet, exp);
    const shieldCost = t.shield ? t.shield.cost[goal] : null;
    const best = shieldCost != null && shieldCost < protBest ? "shield" : "protect", bestCost = Math.min(protBest, shieldCost ?? Infinity);
    const cost = shield ? shieldCost : lossOf(t, goal, prot, exp), regret = Math.max(0, Math.round((cost - bestCost) * 10) / 10);
    const exposed = ranked.filter(p => !prot.has(p.id)), taken = shield ? [] : exposed.slice(0, exp).filter(p => p.v[goal] > 0);
    const lostBest = ranked.slice(k, k + exp).filter(p => p.v[goal] > 0);
    const [, g, pts] = gradeOf(regret);
    return { goal, shield, prot: [...prot], exp, cost, best, bestCost, protBest, shieldCost, regret, grade: g, pts, taken: taken.map(p => p.id), lostBest: lostBest.map(p => p.id) };
  }

  /* ---------- screens ---------- */
  function start() {
    const done = st ? Object.keys(st.res).length : 0;
    app.innerHTML = `<section class="pl-hero">
      <p class="pl-kick">The 31st Franchise · the other side</p>
      <h1>Protected List</h1>
      <p class="pl-lede">It's June 2027 and Seattle is about to draft. You run all 30 NBA teams. For each one, protect eight players or pay three second-round picks to protect everyone. Then find out what each call cost.</p>
      <div class="pl-rules">
        <div><b>Protect eight</b><span>The expansion team takes the most valuable player you leave exposed. Leave out a bad contract and losing him is a gift.</span></div>
        <div><b>Or shield the roster</b><span>The NBA's proposal: send three real seconds and nobody can be taken. It's worth it only when the player you'd lose is worth more than the picks.</span></div>
        <div><b>Say what you're doing</b><span>A contender and a rebuilding team value the same player, and the same picks, differently. Set each team's goal; it starts at the model's read.</span></div>
      </div>
      <fieldset class="pl-set"><legend>Expansion teams</legend>
        <label><input type="radio" name="exp" value="1" ${st && st.exp === 1 ? "checked" : ""}> One (Seattle): a team loses at most one player</label>
        <label><input type="radio" name="exp" value="2" ${!st || st.exp === 2 ? "checked" : ""}> Two (Seattle and Las Vegas): a team that doesn't shield can lose one to each</label>
      </fieldset>
      <div class="pl-go">
        ${done && done < 30 ? `<button class="pl-btn go" data-act="resume">Pick up at team ${done + 1} of 30</button><button class="pl-btn" data-act="new">Start over</button>` : `<button class="pl-btn go" data-act="new">Start with the ${esc(D.teams[0].short)}</button>`}
        ${done === 30 ? `<button class="pl-btn" data-act="report">See your report card</button>` : ""}
      </div>
      <p class="pl-fine">Values are the NBA hub's surplus model: each player's worth to his own team from 2027-28 on, minus what he's paid, and each pick's worth in the same dollars. Updated ${esc(D.updated)}.</p>
    </section>`;
  }
  function begin(fresh, prev) {
    const exp = +((app.querySelector("input[name=exp]:checked") || {}).value || prev || 2);
    if (fresh || !st) st = { exp, order: D.teams.map(t => t.code), res: {}, i: 0 };
    else st.exp = st.exp || exp;
    save(); go(firstOpen());
  }
  const firstOpen = () => { const i = st.order.findIndex(c => !st.res[c]); return i < 0 ? 0 : i; };

  function strip() {
    return `<div class="pl-strip" role="list">${st.order.map((c, i) => {
      const t = BY[c], r = st.res[c];
      return `<button role="listitem" class="pl-chip${i === st.i ? " on" : ""}${r ? " done" : ""}" data-go="${i}" title="${esc(t.name)}">${logo(t, 22)}${r ? `<i class="${gcls(r.grade)}">${r.grade}</i>` : ""}</button>`;
    }).join("")}</div>`;
  }
  function go(i) {
    st.i = Math.max(0, Math.min(29, i)); save();
    const c = st.order[st.i], t = BY[c];
    if (st.res[c]) return reveal(t);
    cur = { goal: t.tier, shield: false, prot: new Set() };
    decide(t);
  }

  function teamHead(t) {
    const pay = t.pay, band = pay >= t.a2 ? "over the second apron" : pay >= t.a1 ? "over the first apron" : pay >= t.tax ? "over the tax" : pay >= t.tax - 15 ? "just under the tax" : "under the tax";
    return `<header class="pl-team" style="--tc:${esc(t.color)};--tc2:${esc(t.color2 || t.color)}">
      ${logo(t, 56)}<div><p class="pl-kick">Team ${st.i + 1} of 30</p><h2>${esc(t.name)}</h2>
      <p class="pl-facts"><span><b>${t.w}-${t.l}</b> now</span><span><b>${t.po}%</b> playoff odds</span><span><b>${m(pay)}</b> 2027-28 payroll, ${band}</span></p></div></header>`;
  }
  function goalRow(t, goal, locked) {
    return `<div class="pl-goal"><span>Goal</span>${GOALS.map(([k, l]) => `<button class="pl-seg${goal === k ? " on" : ""}" data-goal="${k}" ${locked ? "disabled" : ""}>${l}${k === t.tier ? "<small>model's read</small>" : ""}</button>`).join("")}</div>`;
  }
  const contract = p => p.rfa ? "RFA: his rights" : `${m(p.s)} thru ${esc(p.thru)}`;
  const line = p => p.ppg != null && p.gp ? `${p.ppg} pts · ${p.rpg} reb · ${p.apg} ast · ${p.mpg} min · ${p.gp} gp` : "No games this season";

  function decide(t) {
    const k = maxProt(t), n = cur.prot.size, list = t.players.slice().sort((a, b) => b.ovr - a.ovr || b.s - a.s);
    app.innerHTML = `${strip()}${teamHead(t)}${goalRow(t, cur.goal)}
      <div class="pl-list${cur.shield ? " shielded" : ""}">
        <div class="pl-lh"><span>${t.players.length} players he could lose · ages and ratings for 2027-28</span><b>${cur.shield ? "All protected" : `${n} of ${k} protected`}</b></div>
        ${list.map(p => {
          const on = cur.shield || cur.prot.has(p.id), full = !on && n >= k;
          return `<button class="pl-p${on ? " on" : ""}" data-p="${esc(p.id)}" ${cur.shield || full ? "disabled" : ""} aria-pressed="${on}">
            <span class="pl-box" aria-hidden="true"></span>${face(p, t, 40)}
            <span class="pl-who"><b>${esc(p.n)}</b><small>${esc(p.pos)} · ${p.age} · ${contract(p)}${p.rook ? " · rookie deal" : ""}</small><small class="pl-line">${line(p)}</small></span>
            <span class="pl-ovr"><b>${p.ovr}</b><small>rating</small></span></button>`;
        }).join("")}
      </div>
      <div class="pl-shield${cur.shield ? " on" : ""}">
        ${t.shield ? `<label><input type="checkbox" data-shield ${cur.shield ? "checked" : ""}> <b>Shield the whole roster</b></label>
          <p>Send ${t.shield.picks.map(x => esc(x.label)).join(", ")}.</p>`
          : `<p><b>No shield available.</b> The ${esc(t.short)} don't own three qualifying seconds (unprotected, or the better side of a swap).</p>`}
      </div>
      <div class="pl-bar"><span>${cur.shield ? "Shielding: three seconds" : `${n} of ${k} protected`}</span><button class="pl-btn go" data-act="lock">Lock it in</button></div>`;
  }

  function reveal(t) {
    const r = st.res[t.code], P = Object.fromEntries(t.players.map(p => [p.id, p])), prot = new Set(r.prot);
    const ranked = t.players.slice().sort((a, b) => b.v[r.goal] - a.v[r.goal]), k = maxProt(t);
    const name = id => esc(P[id].n), nm = ids => ids.map(name).join(" and ");
    const bestLine = r.best === "shield"
      ? `Best call: <b>shield</b>. Three seconds (${m(r.shieldCost)} to ${GOAL_AS[r.goal]}) cost less than losing ${nm(r.lostBest)} (${m(r.protBest)}).`
      : r.protBest <= 0.05 ? `Best call: <b>protect eight</b>. Nobody past the top ${k} is worth anything to ${GOAL_AS[r.goal]}${r.shieldCost != null ? `, so the shield's ${m(r.shieldCost)} buys nothing` : ""}.`
      : `Best call: <b>protect eight</b> and lose ${nm(r.lostBest)} (${m(r.protBest)})${r.shieldCost != null ? `, cheaper than the shield's ${m(r.shieldCost)} in picks` : ", since the shield isn't open to them"}.`;
    const gap = r.shieldCost != null ? Math.abs(r.shieldCost - r.protBest) : 99;
    let mine;
    if (r.shield) mine = r.best === "shield" ? `You shielded. ${gap <= 1.5 ? "A close call either way." : "Right call."}` : `You shielded: ${m(r.shieldCost)} in picks to keep players worth ${m(r.protBest)} to you.`;
    else if (r.regret <= 0.05) mine = r.best === "shield" ? `You protected eight and lost ${r.taken.length ? nm(r.taken) : "nobody of value"} (${m(r.cost)}). ${gap <= 1.5 ? "A close call either way." : ""}` : `You protected the right eight.`;
    else mine = r.taken.length ? `You left ${nm(r.taken)} exposed (${m(r.cost)}).` : `You protected eight.`;
    const read = r.goal === t.tier ? `Graded as ${GOAL_AS[r.goal]}, the model's read (${t.po}% playoff odds).` : `Graded as ${GOAL_AS[r.goal]}, your call. The model reads them as ${GOAL_AS[t.tier]} (${t.po}% playoff odds).`;
    const last = st.i === 29 || Object.keys(st.res).length === 30;
    app.innerHTML = `${strip()}${teamHead(t)}
      <section class="pl-verdict">
        <div class="pl-grade ${gcls(r.grade)}">${r.grade}</div>
        <div class="pl-nums">
          <p><span>Your call cost</span><b>${m(r.cost)}</b></p><p><span>Best call cost</span><b>${m(r.bestCost)}</b></p><p><span>Given away</span><b class="${r.regret > 0.5 ? "neg" : ""}">${m(r.regret)}</b></p>
        </div>
        <p class="pl-why">${mine} ${bestLine}</p>
        <p class="pl-read">${read}</p>
      </section>
      <div class="pl-list pl-rank">
        <div class="pl-lh"><span>Value to ${GOAL_AS[r.goal]}, 2027-28 on</span><b>${r.shield ? "Shielded" : `${prot.size} protected`}</b></div>
        ${ranked.map((p, i) => {
          const tag = r.taken.includes(p.id) ? `<em class="lost">Taken</em>` : r.shield || prot.has(p.id) ? `<em class="kept">Protected</em>` : `<em>Exposed</em>`;
          return `<div class="pl-p ro${i === k - 1 ? " cut" : ""}${r.taken.includes(p.id) ? " gone" : ""}">
            <span class="pl-rk">${i + 1}</span>${face(p, t, 32)}
            <span class="pl-who"><b>${esc(p.n)}</b><small>${esc(p.pos)} · ${p.age} · ${contract(p)}</small></span>
            ${tag}<span class="pl-val ${p.v[r.goal] < 0 ? "neg" : ""}">${m(p.v[r.goal])}</span></div>`;
        }).join("")}
        ${t.shield ? `<div class="pl-p ro sh"><span class="pl-rk">S</span><span class="pl-who"><b>The shield</b><small>${t.shield.picks.map(x => esc(x.label)).join(" · ")}</small></span><span class="pl-val">${m(r.shieldCost)}</span></div>` : ""}
      </div>
      <div class="pl-bar">${st.i > 0 ? `<button class="pl-btn" data-go="${st.i - 1}">Back</button>` : "<span></span>"}
        ${Object.keys(st.res).length === 30 ? `<button class="pl-btn go" data-act="report">Report card</button>` : `<button class="pl-btn go" data-go="${last ? firstOpen() : nextOpen()}">Next team</button>`}</div>`;
  }
  const nextOpen = () => { for (let j = 1; j <= 30; j++) { const i = (st.i + j) % 30; if (!st.res[st.order[i]]) return i; } return st.i; };

  function report() {
    const rows = st.order.map(c => ({ t: BY[c], r: st.res[c] })).filter(x => x.r);
    const gpa = rows.reduce((s, x) => s + x.r.pts, 0) / rows.length, lost = rows.reduce((s, x) => s + x.r.regret, 0);
    const g = gpaGrade(gpa), perfect = rows.filter(x => x.r.regret <= 0.5).length;
    const mineSh = rows.filter(x => x.r.shield).map(x => x.t.short), bestSh = rows.filter(x => x.r.best === "shield").map(x => x.t.short);
    const worst = rows.slice().sort((a, b) => b.r.regret - a.r.regret).filter(x => x.r.regret > 0.5).slice(0, 3);
    const share = `Protected List: ${g} (${gpa.toFixed(2)}), ${perfect}/30 best calls, ${m(lost)} given away`;
    app.innerHTML = `${strip()}<section class="pl-card">
      <p class="pl-kick">Report card · ${st.exp === 2 ? "two expansion teams" : "one expansion team"}</p>
      <div class="pl-cardtop"><div class="pl-grade big ${gcls(g)}">${g}</div>
        <div class="pl-nums"><p><span>GPA</span><b>${gpa.toFixed(2)}</b></p><p><span>Best calls</span><b>${perfect} of 30</b></p><p><span>Value given away</span><b>${m(lost)}</b></p></div></div>
      <p class="pl-why"><b>You shielded:</b> ${mineSh.length ? esc(mineSh.join(", ")) : "nobody"}. <b>The model would shield:</b> ${bestSh.length ? esc(bestSh.join(", ")) : "nobody"}.</p>
      ${worst.length ? `<p class="pl-why"><b>Costliest calls:</b> ${worst.map(x => `${esc(x.t.short)} (${m(x.r.regret)})`).join(", ")}.</p>` : ""}
      <div class="pl-table">${rows.map(({ t, r }) => `<button class="pl-tr" data-go="${st.order.indexOf(t.code)}">${logo(t, 24)}<span>${esc(t.short)}</span><small>${GOAL[r.goal]} · ${r.shield ? "Shield" : "Protect " + r.prot.length}</small><b class="${r.regret > 0.5 ? "neg" : ""}">${r.regret > 0.05 ? "-" + m(r.regret) : "best"}</b><i class="${gcls(r.grade)}">${r.grade}</i></button>`).join("")}</div>
      <div class="pl-go"><button class="pl-btn go" data-act="copy" data-share="${esc(share)}">Copy result</button><button class="pl-btn" data-act="new">Play again</button></div>
    </section>`;
  }

  /* ---------- taps ---------- */
  app.addEventListener("click", e => {
    const b = e.target.closest("button,input[data-shield]");
    if (!b) return;
    const c = st && st.order[st.i], t = c && BY[c];
    if (b.dataset.go != null) return go(+b.dataset.go), scrollTo(0, 0);
    if (b.dataset.goal && cur) { cur.goal = b.dataset.goal; return decide(t); }
    if (b.dataset.p && cur) { const id = b.dataset.p; cur.prot.has(id) ? cur.prot.delete(id) : cur.prot.add(id); return decide(t); }
    if (b.matches("input[data-shield]")) { cur.shield = b.checked; return decide(t); }
    const a = b.dataset.act;
    if (a === "new") { const prev = st && st.exp; st = null; try { localStorage.removeItem(KEY); } catch (er) { /* */ } return begin(true, prev); }
    if (a === "resume") return begin(false);
    if (a === "report") return report(), scrollTo(0, 0);
    if (a === "lock") {
      st.res[c] = evaluate(t, cur.goal, cur.shield, cur.shield ? new Set(t.players.map(p => p.id)) : cur.prot, st.exp);
      save(); reveal(t); return scrollTo(0, 0);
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

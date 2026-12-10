/* Fantasy Kit: the pre-draft lobby, the draft room's first tab until the draft starts (play.html, live.js).

   What it shows: when the draft starts (with a countdown, a calendar file and a Google Calendar link), the draft
   order with who has each team and who's ready, the league's rules in a few lines, and the buttons for what comes
   next: I'm ready, a practice mock with these exact settings, the invite link, and for the commissioner, drawing the
   order live, setting it by hand, setting the draft time and starting the draft.

   A live draw (FK.draft.drawOrder) stamps D.drawn.at. For the first seconds after that, revealed(D, now) says how many
   slots every page shows, last pick first, so everyone in the room watches the same reveal. Buttons carry
   data-live="<action>" and live.js handles them. No network here. */
(function (root, factory) {
  const m = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = m;
  else (root.FK = root.FK || {}).lobby = m;
})(this, function () {
  "use strict";
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const STEP = 900;      // ms between slots in a live draw

  // how many slots of a live draw are showing (all of them once it's done, or with no draw)
  function revealed(D, now) {
    const n = (D.round1 || []).length;
    if (!D.drawn || !D.drawn.at) return n;
    const k = Math.floor((now - D.drawn.at) / STEP);
    return k < 0 ? 0 : Math.min(n, k);
  }
  const drawing = (D, now) => !!(D.drawn && D.drawn.at && revealed(D, now) < (D.round1 || []).length);
  const readyOf = (D) => D.ready || {};
  // "Starts in 26 hours", "Starts in 1 hr 12 min", "Starts in 40 sec"
  function countdown(left) {
    if (left <= 0) return "Starting now";
    if (left < 60e3) return `Starts in ${Math.ceil(left / 1000)} sec`;
    if (left < 3 * 3600e3) { const h = Math.floor(left / 3600e3), m = Math.ceil((left % 3600e3) / 60e3); return `Starts in ${h ? h + " hr " : ""}${m} min`; }
    if (left < 48 * 3600e3) return `Starts in ${Math.round(left / 3600e3)} hours`;
    return `Starts in ${Math.round(left / 864e5)} days`;
  }
  // the room redraws the lobby every 20-30 seconds; the countdown keeps its own second hand
  if (typeof document !== "undefined" && typeof setInterval !== "undefined") setInterval(() => {
    document.querySelectorAll(".lb-cd[data-at]").forEach((el) => { const left = +el.dataset.at - Date.now(), t = countdown(left); if (el.textContent !== t) el.textContent = t; el.classList.toggle("soon", left < 3600e3); });
  }, 1000);
  const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");

  // who's in: claimed teams (a manager), how many of them are ready, open teams (bots until claimed)
  function counts(D, seats) {
    const claimed = D.teams.filter((t) => seats[t.id] != null).map((t) => t.id);
    const ready = claimed.filter((t) => readyOf(D)[t]);
    return { claimed: claimed.length, ready: ready.length, open: D.teams.length - claimed.length, all: claimed.length > 0 && ready.length === claimed.length };
  }

  /* ---------- calendar ---------- */
  const icsDate = (t) => new Date(t).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const icsText = (s) => String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
  // a draft lasts roughly its picks times the clock, at least an hour, at most four
  const lengthOf = (D) => Math.max(36e5, Math.min(4 * 36e5, (D.order || []).length * Math.min(90, D.clock || 60) * 1000 * 0.7));
  function ics(D, name, url) {
    const end = D.startAt + lengthOf(D);
    return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//davidsolar.dev//Draft Lab//EN", "BEGIN:VEVENT",
      `UID:draft-${D.seed}-${D.startAt}@davidsolar.dev`, `DTSTAMP:${icsDate(Date.now())}`, `DTSTART:${icsDate(D.startAt)}`, `DTEND:${icsDate(end)}`,
      `SUMMARY:${icsText(`${name} draft`)}`, `DESCRIPTION:${icsText(`The draft room: ${url}`)}`, `URL:${icsText(url)}`,
      "BEGIN:VALARM", "TRIGGER:-PT15M", "ACTION:DISPLAY", `DESCRIPTION:${icsText(`${name} draft in 15 minutes`)}`, "END:VALARM",
      "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  }
  const gcal = (D, name, url) => `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(`${name} draft`)}&dates=${icsDate(D.startAt)}/${icsDate(D.startAt + lengthOf(D))}&details=${encodeURIComponent(`The draft room: ${url}`)}`;

  /* ---------- rules: "Key: value" lines as two columns; an object { k, v, more: [names] } folds a long list away ---------- */
  function rulesHtml(rules) {
    return `<ul class="lb-rules">${rules.map((r) => {
      if (r && typeof r === "object") return `<li><span class="lb-rk">${esc(r.k)}</span><span>${esc(r.v)}${r.more && r.more.length ? `<details class="lb-more"><summary>See all ${r.more.length}</summary><span class="lb-names">${r.more.map((x) => `<i>${esc(x)}</i>`).join("")}</span></details>` : ""}</span></li>`;
      const m = /^([^:,]{2,16}): (.+)$/.exec(String(r));
      return m ? `<li><span class="lb-rk">${esc(m[1])}</span><span>${esc(m[2])}</span></li>` : `<li class="full"><span>${esc(r)}</span></li>`;
    }).join("")}</ul>`;
  }

  /* ---------- the hero over the league's front page before the draft: the countdown, a date tile, the settings as
     chips and the way into the draft room. o: { D, now, commish, name, url, kicker, title, chips: [..] } ---------- */
  function hero(o) {
    const { D, now } = o, at = D.startAt, left = at ? at - now : null;
    const d = at ? new Date(at) : null;
    const tile = d
      ? `<div class="lbh-tile" aria-hidden="true"><span class="lbh-mo">${esc(d.toLocaleString("en-US", { month: "short" }))}</span><b>${d.getDate()}</b><span class="lbh-tm">${esc(d.toLocaleString("en-US", { weekday: "short" }))} ${esc(d.toLocaleString("en-US", { hour: "numeric", minute: "2-digit" }).replace(":00", ""))}</span></div>`
      : `<div class="lbh-tile off" aria-hidden="true"><span class="lbh-mo">Draft</span><b>TBD</b><span class="lbh-tm">${o.commish ? "You start it" : "Commish starts it"}</span></div>`;
    const title = at
      ? `<span class="lb-cd lbh-cd${left < 3600e3 ? " soon" : ""}" role="timer" data-at="${at - (now - Date.now())}">${esc(countdown(left))}</span>`
      : esc(o.title || "No draft time yet");
    const line = at
      ? `${esc(d.toLocaleString("en-US", { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }))}. It starts on its own, and anyone who isn't here drafts from his queue.`
      : o.commish ? "Set a time so everyone gets a reminder an hour before, or start it from the draft room." : "The commissioner starts it from the draft room. Build your queue so you're ready.";
    const cal = at ? `<button type="button" class="btn ghost" data-live="ics">Add to calendar</button><a class="btn ghost" href="${esc(gcal(D, o.name, o.url))}" target="_blank" rel="noopener">Google Calendar</a>`
      : o.commish ? `<button type="button" class="btn ghost" data-live="league">Set a draft time</button>` : "";
    return `<section class="lbh fk-band">
      <div class="lbh-body"><span class="lbh-k">${esc(o.kicker || "Before the draft")}</span><h1 class="lbh-t disp">${title}</h1><p class="lbh-line">${line}</p>
        ${o.chips && o.chips.length ? `<ul class="lbh-chips">${o.chips.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
        <div class="lbh-go"><a class="btn go" href="#draft">Enter the draft room</a>${cal}</div></div>
      ${tile}</section>`;
  }

  /* ---------- the draft board before it starts: teams down the side in draft order, rounds across, each cell the
     overall pick; your picks marked, a keeper's slot shown as kept ---------- */
  function boardHtml(o, me, live) {
    const { D } = o, n = D.round1.length;
    if (live || !Array.isArray(D.order) || !D.order.length || D.type === "auction" || D.type === "mystery" || !n) return "";
    const rounds = Math.ceil(D.order.length / n), show = Math.min(rounds, 20);
    const cell = {}; D.order.forEach((t, k) => { const r = Math.floor(k / n); if (r < show) (cell[t] = cell[t] || {})[r] = k; });
    const head = Array.from({ length: show }, (_, r) => `<th scope="col">R${r + 1}</th>`).join("");
    const rows = D.round1.map((t) => {
      const team = D.teams[t], cs = cell[t] || {};
      return `<tr class="${t === me ? "me" : ""}"><th scope="row"><span class="lb-bt">${o.teamAv(team)}<b>${esc(team.name)}</b></span></th>${Array.from({ length: show }, (_, r) => {
        const k = cs[r]; if (k == null) return "<td></td>";
        const kp = D.board && D.board[k] && D.board[k].keeper;
        return `<td class="${kp ? "kp" : ""}"><span>${k + 1}</span><small>${r + 1}.${String((k % n) + 1).padStart(2, "0")}</small></td>`;
      }).join("")}</tr>`;
    }).join("");
    return `<section class="lb-card lb-board"><div class="lb-h"><b>Draft board</b><span class="ps">${rounds} rounds${show < rounds ? `, first ${show} shown` : ""}${me != null && cell[me] ? ". Your picks are highlighted" : ""}</span></div>
      <div class="lb-bwrap"><table class="lb-btab"><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table></div></section>`;
  }

  /* ---------- the tab ---------- */
  // o: { D, now, me, commish, seats: { team: manager name }, invite, rules: [lines], teamAv(t), canDraw, name }
  function html(o) {
    const { D, now, me } = o, seats = o.seats || {}, ready = readyOf(D), c = counts(D, seats);
    const n = D.round1.length, shown = revealed(D, now), live = drawing(D, now);
    // the countdown: days and hours while it's far off, minutes inside the last hours, seconds in the last minute
    const left = D.startAt ? D.startAt - now : null, cd = left == null ? "" : countdown(left);
    const when = D.startAt
      ? `<b>${esc(new Date(D.startAt).toLocaleString("en-US", { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))}</b><span class="lb-cd${left != null && left < 3600e3 ? " soon" : ""}" role="timer" data-at="${D.startAt - (now - Date.now())}">${esc(cd)}</span><span class="ps">It starts on its own. Anyone who isn't here drafts from his queue.</span>`
      : `<b>When the commissioner starts it</b><span class="ps">No time is set yet${o.commish ? ": set one so everyone gets a reminder an hour before" : ""}.</span>`;
    const cal = D.startAt ? `<div class="lb-cal"><button type="button" class="btn sm" data-live="ics">Add to calendar</button><a class="btn sm ghost" href="${esc(gcal(D, o.name, o.url))}" target="_blank" rel="noopener">Google Calendar</a></div>` : "";
    const mine = me != null && seats[me] != null;
    const imReady = mine && !!ready[me];
    // a team's first few overall picks, from the draft's order (snake and linear drafts)
    const picksOf = (t) => {
      if (!Array.isArray(D.order) || !D.order.length || D.type === "auction" || D.type === "mystery" || live) return "";
      const ks = []; for (let k = 0; k < D.order.length && ks.length < 4; k++) if (D.order[k] === t) ks.push(k + 1);
      return ks.length ? `<span class="lb-pk" title="Overall picks">${ks.map((k) => `<i>${k}</i>`).join("")}${D.order.length > ks[ks.length - 1] ? "<i class=\"more\">…</i>" : ""}</span>` : "";
    };
    const rows = D.round1.map((t, i) => {
      // a live draw fills in from the last pick up
      const hidden = live && i < n - shown;
      const team = D.teams[t], who = seats[t] != null ? esc(seats[t]) : `<span class="ps">Open, a bot until claimed</span>`;
      const tag = seats[t] == null ? "" : ready[t] ? `<span class="tag win">Ready</span>` : `<span class="tag">Not yet</span>`;
      return `<li class="lb-row${t === me && !hidden ? " me" : ""}${hidden ? " hid" : ""}${live && i === n - shown ? " now" : ""}"><span class="lb-n">${D.type === "auction" ? "" : i + 1}</span>${hidden ? `<span class="lb-q">?</span><b class="grow ps">${i === n - shown - 1 ? "Drawing…" : ""}</b>` : `${o.teamAv(team)}<span class="grow lb-t"><b>${esc(team.name)}</b><small>${who}</small></span>${o.home ? picksOf(t) : ""}${tag}`}</li>`;
    }).join("");
    const head = D.auction && D.auction.dutch ? "Teams" : D.type === "auction" ? "Nomination order" : D.type === "mystery" ? "Teams" : "Draft order";
    const mineBtns = mine ? `<button type="button" class="btn${imReady ? "" : " go"}" data-live="ready">${imReady ? "I'm not ready" : "I'm ready"}</button>` : "";
    const commish = o.commish ? `<div class="lb-cm"><b class="ps">${o.part === "commish" ? "Draft order and invites" : "Commissioner"}</b><div class="lb-acts">
        ${o.canDraw ? `<button type="button" class="btn sm" data-live="draw"${live ? " disabled" : ""}>Draw the order live</button><button type="button" class="btn sm ghost" data-live="draft-order">Set it by hand</button>` : ""}
        <button type="button" class="btn sm ghost" data-live="league">${D.startAt ? "Change the draft time" : "Set a draft time"}</button>
        ${o.invite && c.open ? `<button type="button" class="btn sm ghost" data-live="invite">Invite (${c.open} open)</button>` : ""}
      </div><p class="ps" style="margin:6px 0 0">${c.all ? `Everyone with a team is ready. Start the draft from ${o.home ? "the draft room" : "the top bar"}.` : me == null && !c.claimed ? "No one has joined yet." : me == null && c.claimed === 1 ? "One manager has joined." : c.claimed <= 1 ? (c.ready ? "You're ready. No one else has joined yet." : "No one else has joined yet.") : `${c.ready} of ${c.claimed} managers ready.`}${c.open ? ` ${c.open} team${c.open > 1 ? "s are" : " is"} open and will be bots.` : ""}</p></div>` : "";
    if (o.part === "commish") return commish;
    const slot = mine && D.type !== "auction" && !(D.auction && D.auction.dutch) && D.type !== "mystery" && D.round1.indexOf(me) >= 0 && !live ? D.round1.indexOf(me) : -1;
    const practiceNote = `The practice mock is this draft, these rules and your slot, against bots. Only you see it, and nothing counts.${o.resume ? " Yours is saved where you left off." : ""}`;
    const practiceBtn = `<button type="button" class="btn${mine && imReady ? " go" : ""}" data-live="practice">${o.resume ? "Resume practice mock" : "Practice mock"}</button>`;
    const orderCard = `<section class="lb-card lb-order"><div class="lb-h"><b>${head}</b><span class="ps">${live ? "Drawing now…" : me == null ? `${c.claimed} of ${D.teams.length} claimed` : c.claimed <= 1 ? "Just you so far" : `${c.ready} of ${c.claimed} ready`}</span></div>${o.home && !live ? `<div class="lb-bar" role="img" aria-label="${c.claimed} of ${D.teams.length} teams claimed, ${c.ready} ready"><i class="rd" style="width:${(100 * c.ready) / D.teams.length}%"></i><i class="cl" style="width:${(100 * (c.claimed - c.ready)) / D.teams.length}%"></i></div>` : ""}<ol class="lb-l">${rows}</ol></section>`;
    // on the front page the hero's chips already carry the first line (format, teams, rounds, clock)
    const rl = (o.rules || []).slice(o.home ? 1 : 0);
    const rulesCard = rl.length ? `<section class="lb-card"><div class="lb-h"><b>The rules</b></div>${rulesHtml(rl)}</section>` : "";
    if (o.home) {
      const you = `<section class="lb-card lb-you">
        ${slot >= 0 ? `<div class="lb-you-n"><b>${ordinal(slot + 1)}</b><span>Your pick<small>of ${n}${D.type === "snake" || D.type === "3rr" ? `, then No. ${2 * n - slot} in round 2` : ""}</small></span></div>` : `<div class="lb-h"><b>${mine ? "Your team" : o.commish ? "You're the commissioner" : "Get ready"}</b></div>${!mine && o.commish ? `<p class="ps lb-fine">You run this league without a team. Practice the draft from any slot, or open the room to watch.</p>` : ""}`}
        <div class="lb-acts">${mineBtns}${practiceBtn}${o.invite && c.open && !o.commish ? `<button type="button" class="btn ghost" data-live="invite">Invite</button>` : ""}</div>
        <p class="ps lb-fine">${practiceNote}</p></section>`;
      const m = o.mods || {};
      return `<div class="lobby lb-home">${commish ? `<div class="lb-cmbar">${commish}</div>` : ""}
        <div class="lb-dash">
          <div class="lb-left"><div class="lb-col a">${orderCard}${m.roster || ""}</div><div class="lb-col c">${you}${m.queue || ""}${rulesCard}</div></div>
          ${m.top ? `<div class="lb-col b">${m.top}</div>` : ""}
        </div>${boardHtml(o, me, live)}</div>`;
    }
    return `<div class="lobby">
      <section class="lb-card lb-when"><span class="ps lb-k">The draft</span>${when}${cal}</section>
      <section class="lb-card lb-go">
        <div class="lb-acts">${mineBtns}${practiceBtn}${o.invite && c.open && !o.commish ? `<button type="button" class="btn ghost" data-live="invite">Invite</button>` : ""}</div>
        ${slot >= 0 ? `<p class="lb-slot">You pick <b>${ordinal(slot + 1)}</b> of ${n}${D.type === "snake" || D.type === "3rr" ? `, and No. ${2 * n - slot} overall in round 2` : ""}.</p>` : ""}
        <p class="ps" style="margin:6px 0 0">${practiceNote}</p>
      </section>
      ${commish}
      ${orderCard}
      ${rulesCard}
    </div>`;
  }

  return { STEP, revealed, drawing, counts, ics, gcal, html, hero, lengthOf };
});

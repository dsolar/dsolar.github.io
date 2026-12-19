/* Dynasty Mode page. The rules live in engine.js; this file draws the front office in the hubs' shared frame
   (assets/hub.css), with the shared player card (assets/pcard.js) and faces (assets/faces.js). */
'use strict';
const E = Dynasty, $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KEY = 'dsolar-dynasty-v1', HAND = 'dsolar-expansion-handoff-v1';
let state = null, tab = 'desk', mkFilter = '';
const money = n => '$' + (Math.round(n * 10) / 10).toFixed(1) + 'M';
const yy = y => `${y}-${String(y + 1).slice(-2)}`;
const RAW = new Map(PLAYERS.map(p => [p.key || p.t + '|' + p.n, p]));
const COLORS = { SEA: '#00653A', LV: '#1A1A1A' };

let msgT = 0;
function message(s) { $('message').textContent = s || ''; clearTimeout(msgT); if (s) msgT = setTimeout(() => { $('message').textContent = ''; }, 6000); }
function persist() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { message('Browser storage is unavailable. Download your save before leaving.'); } }
function install(s) { E.validate(s, PLAYERS); s.slotId = s.slotId || ('f' + Date.now().toString(36)); state = E.migrateTrim(E.migrate(s, PLAYERS)); tab = 'desk'; persist(); render(); window.scrollTo({ top: 0 }); }
// Starting or loading another franchise keeps the one you're playing: it goes to Your franchises first
function confirmedReplace() { return true; }
/* ---------- your franchises: more than one save in this browser, each compressed ---------- */
const SLOTS = 'dsolar-dynasty-slots-v1', slotKey = id => 'dsolar-dynasty-slot-' + id;
const slotList = () => { try { const l = JSON.parse(localStorage.getItem(SLOTS) || '[]'); return Array.isArray(l) ? l : []; } catch (e) { return []; } };
async function pack(obj) {
  const txt = JSON.stringify(obj); if (!window.CompressionStream) return 'j:' + txt;
  const buf = new Uint8Array(await new Response(new Blob([txt]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return 'g:' + btoa(bin);
}
async function unpack(str) {
  if (str.startsWith('j:')) return JSON.parse(str.slice(2));
  const bin = atob(str.slice(2)), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return JSON.parse(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
}
async function stash(s) {
  if (!s) return true;
  s.slotId = s.slotId || ('f' + Date.now().toString(36));
  try {
    const data = await pack(s); localStorage.setItem(slotKey(s.slotId), data);
    const meta = { id: s.slotId, name: s.teams[s.user].name, year: s.year, phase: s.phase, w: (s.history.at(-1) || { records: {} }).records[s.user] || null, updated: Date.now(), kb: Math.round(data.length / 1024) };
    localStorage.setItem(SLOTS, JSON.stringify([meta].concat(slotList().filter(x => x.id !== s.slotId))));
    return true;
  } catch (e) { message('Browser storage is full. Download a franchise and delete it from this list to make room.'); return false; }
}
async function switchTo(next, note) { if (state && !(await stash(state))) return; install(next); message(note || (slotList().length ? 'Your last franchise is saved under Your franchises.' : '')); }
async function loadSlot(id) {
  try { const str = localStorage.getItem(slotKey(id)); if (!str) throw Error('That save is missing.'); const s = await unpack(str); E.validate(s, PLAYERS); s.slotId = id; await switchTo(s, `Back to the ${s.teams[s.user].name}, ${yy(s.year)}.`); }
  catch (e) { message('Could not load it: ' + e.message); }
}
function slotsHTML() {
  const l = slotList(); if (!l.length && !state) return '';
  const cur = state && state.slotId, phase = x => x.phase === 'results' ? 'season over' : x.phase === 'deadline' ? 'trade deadline' : 'offseason';
  return `<section class="panel dy-pad dy-slots"><h3 class="dy-h">Your franchises</h3>${l.length ? `<ul>${l.map(x => `<li${x.id === cur ? ' class="on"' : ''}><div><b>${esc(x.name)}</b><span class="note">${yy(x.year)}, ${phase(x)}${x.w ? ` · last season ${x.w.w}-${x.w.l}` : ''} · saved ${new Date(x.updated).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}${x.id === cur ? ' · playing now' : ''}</span></div><div class="dy-go">${x.id === cur ? '' : `<button class="btn" type="button" data-slot="${esc(x.id)}">Play</button>`}<button class="btn" type="button" data-slotdel="${esc(x.id)}" aria-label="Delete ${esc(x.name)}">Delete</button></div></li>`).join('')}</ul>` : '<p class="note">Only the franchise you\'re playing. Save it here to keep it when you start another.</p>'}${state ? `<div class="dy-go"><button class="btn" type="button" data-slotsave>Save this franchise here</button></div>` : ''}<p class="note">Starting a new franchise or loading one keeps the one you're playing here. Saves stay in this browser; Download save makes a file you can keep or send to a friend.</p></section>`;
}
function bindSlots(root) {
  root.querySelectorAll('[data-slot]').forEach(b => b.onclick = () => loadSlot(b.dataset.slot));
  root.querySelectorAll('[data-slotdel]').forEach(b => b.onclick = () => { const x = slotList().find(y => y.id === b.dataset.slotdel); if (!x || !confirm(`Delete the ${x.name} save (${yy(x.year)})? This can't be undone.`)) return; localStorage.removeItem(slotKey(x.id)); localStorage.setItem(SLOTS, JSON.stringify(slotList().filter(y => y.id !== x.id))); if (state && state.slotId === x.id) { delete state.slotId; persist(); } drawSlots(); });
  const sv = root.querySelector('[data-slotsave]'); if (sv) sv.onclick = async () => { if (await stash(state)) { persist(); drawSlots(); message('Saved to Your franchises.'); } };
}
function drawSlots() { document.querySelectorAll('.dy-slots-host').forEach(el => { el.innerHTML = slotsHTML(); bindSlots(el); }); }
function loadExpansion() {
  try {
    const raw = JSON.parse(localStorage.getItem(HAND) || 'null');
    if (!raw || raw.version !== 1 || !raw.teams || !raw.teams[raw.user]) throw Error('No finished expansion season found. Play one in The 31st Franchise first.');
    const ns = E.seed(PLAYERS, TEAMS, raw); ns.handoffTs = raw.ts || 0; switchTo(ns);
  } catch (e) { message(e.message); }
}
function action(result) { persist(); render(); message(result && result.why || ''); }

/* ---------- small pieces ---------- */
const tierClass = r => r >= 90 ? 'T-Elite' : r >= 84 ? 'T-Strong' : r >= 72 ? 'T-Average' : r >= 66 ? 'T-Weak' : 'T-Fringe';
// Hidden ratings (a setting): you judge players by age, stats and contract, like a real front office. Scouting ranges for
// draft prospects still show; that's what the scouts are for.
const HID = () => !!(state && state.settings && state.settings.hide);
const rn = p => HID() ? '?' : E.display(p);
const chip = p => { if (HID()) return `<span class="dy-r dy-hid" title="Ratings are hidden">?</span>`; const r = E.display(p); return `<span class="dy-r ${tierClass(r)}" title="${esc(E.tier(p))}">${r}</span>`; };
const face = (p, size) => window.DSFaces ? DSFaces.html({ sport: 'nba', name: p.name, size: size || 28, color: COLORS[p.team] || '#002244' }) : '';
const pl = (p, size) => `<button type="button" class="pl dy-pl" data-card="${esc(p.id)}">${face(p, size)}<span class="nm">${esc(p.name)}</span></button>`;
const teamName = c => state.teams[c] ? state.teams[c].name : c;
const nick = c => teamName(c).split(' ').pop();
function table(head, rows, cls) { return `<div class="scroll"><table class="t ${cls || ''}"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${head.length}" class="note">Nothing here.</td></tr>`}</tbody></table></div>`; }
const yrsLeft = p => `${p.years} yr${p.years === 1 ? '' : 's'}`;
// option tags: PO (player option) or TO (team option) on the seasons that carry one
const optOf = (p, y) => p.opt && p.opt[y];
const optTag = k => k ? ` <span class="dy-opt" title="${k === 'PO' ? 'Player option' : 'Team option'}">${k}</span>` : '';
const optText = p => p.opt ? Object.entries(p.opt).map(([y, k]) => `${k === 'PO' ? 'Player' : 'Team'} option ${yy(+y)}`).join(', ') : '';
// decisions that hold up the offseason: your team options and qualifying offers
const pendingOpts = s => (E.waiting(s), (s.options || []).map(o => s.players.find(p => p.id === o.player)).filter(Boolean));
const pendingQOs = s => s.players.filter(p => p.qoPending && p.rights === s.user && !p.team);
function decisionsHTML(s) {
  const o = pendingOpts(s), q = pendingQOs(s);
  if (!o.length && !q.length) return '';
  const row = (p, what, yes, no, note) => `<div class="dy-dec"><div>${pl(p, 28)}<span class="note">${esc(p.pos)} · age ${p.age} · ${chip(p)} · ${note}</span></div><div class="dy-go">${yes}${no}</div></div>`;
  return `<div class="dy-decide"><p class="kicker">Decide before free agency</p>` +
    o.map(p => row(p, 'TO', `<button class="btn red" type="button" data-opt="${esc(p.id)}" data-pick="1">Pick up ${money(p.salary)}</button>`, `<button class="btn" type="button" data-opt="${esc(p.id)}" data-pick="0">Decline</button>`, `Team option for ${yy(s.year)}. Decline it and he's an unrestricted free agent, off your books.`)).join('') +
    (q.length > 1 ? `<div class="dy-go"><button class="btn red" type="button" data-qoall="1">Qualify all ${q.length}</button><button class="btn" type="button" data-qoall="0">Let all ${q.length} go</button></div>` : '') +
    q.map(p => row(p, 'QO', `<button class="btn red" type="button" data-qo="${esc(p.id)}" data-yes="1">Qualify him (${money(p.qo)})</button>`, `<button class="btn" type="button" data-qo="${esc(p.id)}" data-yes="0">Let him be unrestricted</button>`, `Restricted free agent. A qualifying offer lets you match any offer sheet; if no one signs him, he can take it for one year.`)).join('') + `</div>`;
}
// Too many players, or a full roster with cap room you can't use: who to cut, and what it costs
function roomHTML(s) {
  const c = s.user, n = E.roster(s, c).length, room = Math.max(0, E.limits(s.year).cap - E.capUsed(s, c));
  if (s.phase !== 'offseason' || E.draftOn(s)) return '';
  const over = n > 15, stuck = n >= 15 && room >= 8;
  if (!over && !stuck) return '';
  const list = E.cutList(s, c).slice(0, over ? Math.max(3, n - 15 + 2) : 3);
  return `<div class="dy-decide"><p class="kicker">${over ? `Make room: ${n} players, 15 max` : `Full roster, ${money(room)} in cap room`}</p><p class="note">${over ? `Cut ${n - 15} to play the season.` : 'Cut someone to use the room on a free agent.'}${list.some(x => x.free) ? ' This summer, players you took in the expansion draft come off your cap for free when waived.' : ' Waived players are still paid.'}</p>` +
    list.map(x => `<div class="dy-dec"><div><b>${esc(x.name)}</b><span class="note">${x.ovr} rating · ${money(x.salary)} · ${x.years} yr${x.years === 1 ? '' : 's'} · ${x.free ? 'free to cut' : `${money(x.owed)} still owed`}</span></div><div class="dy-go"><button class="btn${x.free ? ' red' : ''}" type="button" data-cut="${esc(x.id)}">Waive</button></div></div>`).join('') + `</div>`;
}
function expiringHTML(s) {
  const r = E.roster(s, s.user), ex = r.filter(p => p.years === 1);
  if ((s.phase !== 'offseason' && s.phase !== 'deadline') || ex.length < 5) return '';
  return `<div class="callout"><b>${ex.length} of your ${r.length} contracts end after this season.</b> Extend the players you want before they reach free agency: open a player's card, or tap Extend on the roster. ${ex.slice(0, 5).map(p => esc(p.name)).join(', ')}${ex.length > 5 ? ` and ${ex.length - 5} more` : ''}.</div>`;
}
function bindDecisions() {
  $('content').querySelectorAll('[data-cut]').forEach(b => b.onclick = () => { const x = E.cutList(state, state.user).find(z => z.id === b.dataset.cut); if (x && confirm(x.free ? `Waive ${x.name}? He comes off your cap for free.` : `Waive ${x.name}? ${money(x.owed)} stays on your books.`)) action(E.release(state, state.user, x.id)); });
  const s = state;
  $('content').querySelectorAll('[data-opt]').forEach(b => b.onclick = () => action(E.optionDecide(s, b.dataset.opt, b.dataset.pick === '1')));
  $('content').querySelectorAll('[data-qoall]').forEach(b => b.onclick = () => action(E.qualifyEvery(state, b.dataset.qoall === '1')));
  $('content').querySelectorAll('[data-qo]').forEach(b => b.onclick = () => action(E.qualify(s, b.dataset.qo, b.dataset.yes === '1')));
}
const avail = p => Math.round((p.h ?? 0.85) * 82);
const target = s => { const t = s.teams[s.user]; return t.spend === 'tax' ? 'Stay under the tax' : t.spend === 'all-in' ? 'Spend past the apron' : 'Stay under the second apron'; };




/* ---------- injuries ---------- */
function injuryHTML(s) {
  if (s.phase !== 'deadline' || !s.season) return '';
  const mine = E.injuries(s, s.user), news = (s.season.injNews || []).filter(x => !mine.some(m => m.id === x.id)).slice(-3);
  const big = Object.keys(s.teams).filter(c => c !== s.user).flatMap(c => E.injuries(s, c).map(x => ({ ...x, team: c }))).filter(x => { const p = s.players.find(q => q.id === x.id); return p && E.display(p) >= 84 && x.games >= 6; }).slice(0, 3);
  if (!mine.length && !news.length && !big.length) return '';
  return `<div class="dy-decide dy-inj"><p class="kicker">Injury report</p>${mine.length ? mine.map(x => `<div class="dy-dec"><div><b>${esc(x.name)}</b><span class="note"><span class="dy-out">Out</span> ${esc(x.what)} · ${esc(x.when)} · ${x.missed} game${x.missed === 1 ? '' : 's'} missed so far</span></div></div>`).join('') : '<p class="note">Your team is healthy.</p>'}${news.length ? `<p class="note">Back now: ${news.map(x => `${esc(x.name)} (${esc(x.what)}, ${x.games} games)`).join('; ')}.</p>` : ''}${big.length ? `<p class="note">Around the league: ${big.map(x => `${esc(x.name)}, ${esc(nick(x.team))}, ${esc(x.what)} (${esc(x.when)})`).join('; ')}.</p>` : ''}</div>`;
}
// a player's injury, for his card and the roster
const outNow = (s, p) => { const S = s.season; return S && S.inj && S.inj[p.id] && S.injLeft && S.injLeft[p.id] ? { what: (S.injWhat || {})[p.id] || 'injury', when: E.injLabel(S.injLeft[p.id]), missed: S.missed[p.id] || 0 } : null; };

/* ---------- awards ---------- */
// honors on the player card: the big awards by year, team honors counted
function honorChips(p) {
  const h = p.honors || []; if (!h.length) return [];
  const big = h.filter(([, a]) => !/team$/.test(a)).map(([y, a]) => [`${yy(y)} ${a === 'Defensive Player of the Year' ? 'DPOY' : a === 'Rookie of the Year' ? 'ROY' : a === 'Sixth Man of the Year' ? 'Sixth Man' : a === 'Most Improved Player' ? 'MIP' : a}`, 'tag']);
  const cnt = {}; h.filter(([, a]) => /team$/.test(a)).forEach(([, a]) => { const k = a.replace(/ (1st|2nd|3rd) team$/, ''); cnt[k] = (cnt[k] || 0) + 1; });
  return big.concat(Object.entries(cnt).map(([k, n]) => [`${n}× ${k}`, 'tag']));
}
const AWK = [['mvp', 'MVP'], ['roy', 'Rookie of the Year'], ['dpoy', 'Defensive Player'], ['smoy', 'Sixth Man'], ['mip', 'Most Improved']];
const awName = x => x ? `<span><b>${esc(x.name)}</b> <span class="note">${esc(nick(x.team))}</span></span>` : '<span class="note">none</span>';
function awardsHTML(s, a, open) {
  if (!a) return '';
  const mine = x => x && state.teams[x.team] && x.team === s.user, yours = [];
  AWK.forEach(([k, l]) => { if (mine(a[k])) yours.push(`${a[k].name}, ${l}`); });
  ['1st', '2nd', '3rd'].forEach((t, i) => (a.allnba[i] || []).forEach(x => { if (mine(x)) yours.push(`${x.name}, All-NBA ${t} team`); }));
  (a.alldef || []).forEach((tm, i) => tm.forEach(x => { if (mine(x)) yours.push(`${x.name}, All-Defense ${i ? '2nd' : '1st'} team`); }));
  (a.allrookie || []).forEach((tm, i) => tm.forEach(x => { if (mine(x)) yours.push(`${x.name}, All-Rookie ${i ? '2nd' : '1st'} team`); }));
  const team = (t, lbl) => t && t.length ? `<p class="note"><b>${lbl}:</b> ${t.map(x => `${mine(x) ? '<b>' : ''}${esc(x.name)}${mine(x) ? '</b>' : ''}`).join(', ')}</p>` : '';
  return `<div class="dy-decide dy-awards"><p class="kicker">${yy(a.year || s.year)} awards</p><ul class="dy-awl">${AWK.map(([k, l]) => `<li><span>${l}</span>${awName(a[k])}</li>`).join('')}</ul>${yours.length ? `<p><b>Your honors:</b> ${yours.map(esc).join('; ')}.</p>` : ''}<details${open ? ' open' : ''}><summary>All-NBA, All-Defense and All-Rookie teams</summary>${team(a.allnba[0], 'All-NBA 1st')}${team(a.allnba[1], 'All-NBA 2nd')}${team(a.allnba[2], 'All-NBA 3rd')}${team(a.alldef[0], 'All-Defense 1st')}${team(a.alldef[1], 'All-Defense 2nd')}${team(a.allrookie[0], 'All-Rookie 1st')}${team(a.allrookie[1], 'All-Rookie 2nd')}</details><p class="note">Voted with the same model as the <a href="../nba/#/awards">NBA Hub's award odds</a>. Stat lines are estimated from ratings and minutes.</p></div>`;
}
let racesKey = '', racesVal = null;
function racesHTML(s) {
  if (s.phase !== 'deadline' || !s.season) return '';
  const k = `${s.year}:${s.season.i}`; if (racesKey !== k) { racesKey = k; racesVal = E.awardOdds(s, 400); }
  const o = racesVal; if (!o) return '';
  const pc = x => x >= .995 ? '>99%' : x < .005 ? '<1%' : Math.round(x * 100) + '%';
  const top = (key, n) => o.filter(x => x[key] > .004).sort((a, b) => b[key] - a[key]).slice(0, n);
  const row = (x, key) => `<li class="${x.team === s.user ? 'dy-you' : ''}"><span><b>${esc(x.name)}</b> <span class="note">${esc(nick(x.team))} · ${x.ppg.toFixed(1)} pts, ${x.rpg.toFixed(1)} reb, ${x.apg.toFixed(1)} ast</span></span><b>${pc(x[key])}</b></li>`;
  const mine = o.filter(x => x.team === s.user && (x.allnba > .02 || x.roy > .02 || x.allrookie > .3)).sort((a, b) => b.allnba - a.allnba).slice(0, 3);
  return `<div class="dy-decide dy-races"><p class="kicker">Award races at the break</p><p class="note"><b>MVP</b></p><ol class="dy-awl">${top('mvp', 3).map(x => row(x, 'mvp')).join('')}</ol><p class="note"><b>Rookie of the Year</b></p><ol class="dy-awl">${top('roy', 3).map(x => row(x, 'roy')).join('')}</ol><p class="note"><b>Defensive Player of the Year</b></p><ol class="dy-awl">${top('dpoy', 2).map(x => row(x, 'dpoy')).join('')}</ol>${mine.length ? `<p class="note">Yours: ${mine.map(x => `${esc(x.name)}, ${[x.allnba > .02 ? `All-NBA ${pc(x.allnba)}` : '', x.roy > .02 ? `Rookie of the Year ${pc(x.roy)}` : '', x.allrookie > .3 ? `All-Rookie ${pc(x.allrookie)}` : ''].filter(Boolean).join(', ')}`).join('; ')}.</p>` : ''}<p class="note">Odds from 400 simulated finishes, the same model as the <a href="../nba/#/awards">NBA Hub's award odds</a>.</p></div>`;
}
// your players in the last year of a rookie-scale deal: extend now, or they're restricted free agents next summer
function rookieExtHTML(s) {
  if (s.phase !== 'offseason') return '';
  const r = E.roster(s, s.user).filter(p => p.rookieScale && p.years === 1).sort((a, b) => E.impact(b) - E.impact(a));
  if (!r.length) return '';
  return `<div class="dy-decide"><p class="kicker">Rookie extensions</p>${r.map(p => { const y = p.age <= 23 ? 5 : 4, a = Math.ceil(E.extAsk(s, p, y) * 10) / 10, ok = E.extendPreview(s, s.user, p, a, y).ok;
    return `<div class="dy-dec"><div>${pl(p, 28)}<span class="note">${chip(p)} · age ${p.age} ${HID() ? '' : ` · ceiling ${Math.max(E.display(p), E.display({ o: (p.potential - 70) / 3.6, d: 0 }))}`} · asks ${money(a)} × ${y}${E.roseRule(s, p) ? ' · Rose Rule: up to 30%' : ''}</span></div><div class="dy-go">${ok ? `<button class="btn red" type="button" data-rext="${esc(p.id)}" data-sal="${a}" data-y="${y}">Extend</button>` : ''}<button class="btn" type="button" data-xcard="${esc(p.id)}">Negotiate</button></div></div>`; }).join('')}<p class="note">Rookie-scale extensions close when the season starts. Wait and he's a restricted free agent: you can match any offer, but the price may be higher. A max extension rises from 25% to 30% of the cap if he makes All-NBA this season (the Rose Rule).</p></div>`;
}

/* ---------- the locker room, the fans, the rivalry, the assistant ---------- */
const rivNote = (s, r, sofar) => r && r.team ? `Season series with the ${esc(nick(r.team))}: ${r.w}-${r.l}${sofar ? ' so far' : ''}${sofar && s.user === 'SEA' && r.team === 'OKC' && s.year === 2027 ? ' (the franchise that left Seattle in 2008)' : ''}.` : '';
const fanLine = s => { const f = E.fansOf(s); return `fans <b>${f}</b> (${esc(E.fanLabel(f))})`; };
const moodTag = p => p.wantsOut ? ` <span class="dy-mood bad">Wants out</span>` : Number.isFinite(p.mood) && p.mood < 45 ? ` <span class="dy-mood">Unhappy</span>` : '';
function lockerHTML(s) {
  if (s.phase !== 'offseason' && s.phase !== 'deadline') return '';
  const r = E.roster(s, s.user).filter(p => p.wantsOut || Number.isFinite(p.mood) && p.mood < 45).sort((a, b) => (b.wantsOut - a.wantsOut) || a.mood - b.mood).slice(0, 4);
  if (!r.length) return '';
  const row = p => { const why = (p.moodWhy || []).join(', '), t = E.traitOf(p), role = (p.moodWhy || []).some(w => /bigger role/.test(w)) && !p.promise;
    return `<div class="dy-dec"><div>${pl(p, 28)}<span class="note">${p.wantsOut ? '<b>Wants a trade</b>' : `${esc(E.moodLabel(p.mood))}`}${why ? ' · ' + esc(why) : ''}${t ? ' · ' + t : ''}${p.promise ? ' · you promised him a bigger role' : ''}</span></div><div class="dy-go">${p.wantsOut && (s.phase === 'deadline' || !E.draftOn(s)) ? `<button class="btn red" type="button" data-shopc="${esc(p.id)}">Shop him</button>` : ''}${p.wantsOut && p.talked !== s.year ? `<button class="btn" type="button" data-talk="${esc(p.id)}">Talk to him</button>` : ''}${role ? `<button class="btn" type="button" data-promise="${esc(p.id)}">Promise a bigger role</button>` : ''}</div></div>`; };
  return `<div class="dy-decide"><p class="kicker">Locker room</p>${r.map(row).join('')}<p class="note">A player who wants out plays a little worse, won't extend or re-sign, and costs you with the owner and the fans every season you keep him.</p></div>`;
}
function assistHTML(s) {
  const a = s.assist; if (!a || a.year !== s.year || a.day !== s.day || s.phase !== 'offseason' || a.seen) return '';
  const did = a.did.map(x => `<li>${esc(x[0].toUpperCase() + x.slice(1))}</li>`);
  return `<div class="dy-decide dy-assist"><p class="kicker">Your assistant's report</p>${did.length ? `<ul>${did.slice(0, 5).join('')}</ul>${did.length > 5 ? `<details><summary>${did.length - 5} more</summary><ul>${did.slice(5).join('')}</ul></details>` : ''}` : '<p class="note">Nothing routine to do.</p>'}${a.left.length ? `<p><b>Your calls:</b> ${a.left.map(esc).join('; ')}.</p>` : '<p class="note">Nothing left that needs you. Play when ready.</p>'}<div class="dy-go"><button class="btn" type="button" data-assistok>Got it</button></div></div>`;
}
// something routine the assistant could take off your hands
function routine(s) {
  if (s.phase !== 'offseason') return false;
  const c = s.user, n = E.roster(s, c).length;
  if (pendingOpts(s).length || pendingQOs(s).length) return true;
  if (E.draftOn(s)) { const x = E.onClock(s); return x.owner !== c || x.round === 2; }
  return n < 14 || n > 15 || s.players.some(p => !p.team && p.rights === c && !p.twoWay && !s.offers.some(o => o.player === p.id));
}

/* ---------- what to do next ---------- */
// The offseason in order. Each step knows whether it's done and where to go to do it.
function steps(s) {
  const c = s.user, r = E.roster(s, c), rights = s.players.filter(p => !p.team && p.rights === c && !p.twoWay);
  const offers = s.offers.filter(o => o.owner === c);
  const d = s.draft && s.draft.year === s.year ? s.draft : null, mine = d ? d.order.filter(x => x.owner === c) : [];
  const nOpt = pendingOpts(s).length, nQO = pendingQOs(s).length;
  return [
    { id: 'draft', label: `${s.year} draft`, show: !!d, done: !E.draftOn(s), req: true, why: !d ? '' : E.draftOn(s) ? (!mine.length ? 'You have no picks this year.' : mine.every(x => d.made.some(m => m.slot === x.slot)) ? `Your picks are in: ${d.made.filter(m => m.owner === c).map(m => m.name).join(', ')}. Sim the rest.` : `You pick ${mine.filter(x => !d.made.some(m => m.slot === x.slot)).map(x => 'No. ' + x.slot).join(', ')}.`) : `Done. ${d.made.filter(m => m.owner === c).map(m => m.name).join(', ') || 'You had no picks.'}`, tab: 'desk' },
    { id: 'decide', label: 'Options and qualifying offers', show: nOpt + nQO > 0, done: false, req: true, why: [nOpt ? `${nOpt} team option${nOpt === 1 ? '' : 's'}` : '', nQO ? `${nQO} qualifying offer${nQO === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ') + ' to decide.', tab: 'desk' },
    { id: 'offers', label: 'Answer offer sheets', show: offers.length > 0, done: !offers.length, req: true, why: `${offers.length} restricted free agent${offers.length === 1 ? '' : 's'} signed elsewhere. Match or let go.`, tab: 'desk' },
    { id: 'rights', label: 'Your free agents', show: rights.length > 0 || !!(s.recap && s.recap.year === s.year), done: !rights.length, req: false, why: rights.length ? `${rights.length} player${rights.length === 1 ? '' : 's'} whose deals ran out. Re-sign the ones you want; let the rest go to free up their cap holds.` : 'Done.', tab: 'desk' },
    { id: 'roster', label: 'Fill the roster', show: true, done: r.length >= 14 && r.length <= 15, req: true, why: r.length < 14 ? `${r.length} under contract. You need 14 to play, 15 at most.` : r.length > 15 ? `${r.length} under contract. Trade or waive down to 15.` : `${r.length} under contract.`, tab: 'desk' },
    { id: 'fa', label: 'Free agency', show: !E.draftOn(s), done: false, req: false, opt: true, why: r.length < 15 ? `${15 - r.length} open spot${15 - r.length === 1 ? '' : 's'} and ${money(Math.max(0, E.limits(s.year).cap - E.capUsed(s, c)))} in cap room.` : `Roster is full. Waive or trade someone to sign a free agent.${s.teams[c].expansion && s.year === 2027 ? ' This summer, waived expansion players come off your cap.' : ''}`, tab: 'desk' },
    { id: 'trades', label: 'Trades', show: !E.draftOn(s), done: false, req: false, opt: true, why: 'Open now: players and picks, with any team. Again at the midseason deadline.', tab: 'trades' },
    { id: 'play', label: `Play ${yy(s.year)}`, show: true, done: false, req: true, why: '82 games, then the playoffs.', tab: null }
  ].filter(x => x.show);
}
// Free agents you could sign right now at their asking price
function signable(s) {
  const c = s.user;
  return s.players.filter(p => !p.team && !p.twoWay && !s.offers.some(o => o.player === p.id)).filter(p => { const y = p.rfa && p.rights !== c ? Math.max(2, defYrs(p)) : defYrs(p); return E.preview(s, c, p, Math.ceil(E.ask(s, p, c, y) * 10) / 10, y).ok; });
}
// standings at the deadline: wins, then fewest losses
const standingsNow = s => Object.entries(s.season ? s.season.records : {}).sort((a, b) => b[1].w - a[1].w || a[1].l - b[1].l);
function nextAction(s) {
  if (s.phase === 'deadline') return { label: 'Play the rest of the season', run: () => { const r = E.simulate(state); tab = 'desk'; action(r.ok ? { why: 'Season played. Here’s how it went.' } : r); } };
  if (s.phase === 'results') return { label: `Open the ${s.year + 1} offseason`, run: () => { E.rollover(state); tab = 'desk'; action({ why: `The ${state.year} offseason is open. ${E.draftOn(state) ? 'The draft comes first, then free agency.' : 'Start with your free agents.'}` }); } };
  if (E.draftOn(s)) {
    const x = E.onClock(s), left = s.draft.order.slice(s.draft.made.length).filter(o => o.owner === s.user);
    if (x.owner === s.user) return { label: `You're on the clock: pick No. ${x.slot}`, go: 'desk', at: /on the clock/i };
    if (left.length) return { label: `Sim to your pick (No. ${left[0].slot})`, run: () => { E.draftSim(state, false, false); tab = 'desk'; action({ why: `You're on the clock at No. ${left[0].slot}.` }); } };
    return { label: 'Sim the rest of the draft', run: () => { E.draftSim(state, true, false); action({ why: 'The draft is done. Free agency is open.' }); } };
  }
  if (pendingOpts(s).length || pendingQOs(s).length) return { label: 'Decide your options and qualifying offers', go: 'desk', at: /decide before free agency/i };
  const st = steps(s), blocking = st.find(x => x.req && !x.done && x.id !== 'play'), rights = st.find(x => x.id === 'rights' && !x.done);
  if (blocking && blocking.id === 'offers') return { label: 'Answer offer sheets', go: 'desk', at: /offer sheet/i };
  const n = E.roster(s, s.user).length, out = s.offers.filter(o => o.bidder === s.user).length;
  if (out && n + out >= 14) return { label: `Move free agency along: ${out} offer sheet${out === 1 ? '' : 's'} pending`, run: () => action(E.advanceStage(state)) };
  if (n < 14 && !signable(s).length) return { label: `Fill ${14 - n} spot${14 - n === 1 ? '' : 's'} at the minimum`, run: () => action(E.autofill(state, state.user)) };
  if (rights && n < 14 && signable(s).some(p => p.rights === s.user)) return { label: 'Re-sign your free agents', go: 'desk', at: /your free agents/i };
  if (blocking) return blocking.id === 'roster' && E.roster(s, s.user).length > 15 ? { label: 'Cut down to 15', go: 'desk', at: /make room/i } : { label: `Sign players (${14 - E.roster(s, s.user).length} more)`, go: 'desk' };
  return { label: `Play to the trade deadline`, play: true, run: () => { const r = E.simulate(state, 'deadline'); tab = 'desk'; action(r); } };
}
function renderNext() {
  const s = state, n = nextAction(s);
  let body;
  if (s.phase === 'deadline') {
    const st = standingsNow(s), i = st.findIndex(x => x[0] === s.user), r = st[i][1];
    body = `<div><p class="kicker">${yy(s.year)} trade deadline</p><h2 class="dy-h2">${esc(nick(s.user))} ${r.w}-${r.l}, ${i + 1}${i + 1 === 1 ? 'st' : i + 1 === 2 ? 'nd' : i + 1 === 3 ? 'rd' : 'th'} of ${st.length}</h2><p class="note">${(() => { const gb = (a, b) => ((a.w - b.w) + (b.l - a.l)) / 2, x = i < 16 ? gb(r, st[16] ? st[16][1] : r) : gb(st[15][1], r), g = v => `${v} game${v === 1 ? '' : 's'}`; return i < 16 ? `In playoff position, ${g(x)} ahead of 17th.` : `${g(x)} out of 16th.`; })()} Trades are open until you play on: buy for a run, or sell veterans for picks.</p>${s.season.riv ? `<p class="note">${rivNote(s, s.season.riv, true)}</p>` : ''}</div>`;
  } else if (s.phase === 'results') {
    const h = s.history.at(-1), rec = h.records[s.user], po = h.playoffs;
    body = `<div><p class="kicker">${yy(h.year)} is over</p><h2 class="dy-h2">${esc(nick(s.user))} ${rec.w}-${rec.l}${po ? `, ${esc(playoffLine(po, s.user))}` : ''}</h2>${po ? `<p class="note">${esc(teamName(po.champ))} won the title.${h.riv ? ' ' + rivNote(s, h.riv) : ''}${h.rivPO ? ` You met in the playoffs and ${h.rivPO.w > h.rivPO.l ? 'won' : 'lost'} the series, ${h.rivPO.w}-${h.rivPO.l}.` : ''}</p>` : ''}</div>`;
  } else {
    const st = steps(s);
    body = `<ol class="dy-steps">${st.map(x => `<li class="${x.done ? 'done' : x.opt ? 'opt' : ''}"><button type="button" ${x.tab ? `data-go="${x.tab}"` : 'data-go-play'}><b>${esc(x.label)}</b><span>${esc(x.why)}</span></button></li>`).join('')}</ol>`;
  }
  $('next').innerHTML = `${body}<div class="dy-go"><button class="btn red dy-primary" type="button" id="primary">${esc(n.label)} →</button>${n.play ? `<button class="btn" type="button" id="whole">Play the whole season</button>` : ''}${s.phase === 'deadline' ? `<button class="btn" type="button" data-go="trades">Make a trade</button>` : ''}${routine(s) ? `<button class="btn" type="button" id="assist" title="Options, qualifying offers, second-round picks, lesser free agents, cuts and minimum fills">Assistant: handle the routine</button>` : ''}${s.phase === 'offseason' && !E.draftOn(s) ? (() => { const m = E.marketStage(s); return `${m.next ? `<button class="btn" type="button" id="day" title="Other teams sign players and asking prices fall">Free agency: on to ${esc(m.next.label)}</button>` : ''}<span class="note">Free agency: ${esc(m.label)}${m.drop ? `, prices down ${m.drop}%` : ''}</span>`; })() : ''}</div>`;
  // a button that sends you to the Desk lands on the card that needs you, and flashes it
  $('primary').onclick = () => { if (n.run) n.run(); else { tab = n.go; render(); const k = n.at && [...$('content').querySelectorAll('.kicker')].find(e => n.at.test(e.textContent)), box = k && k.closest('.dy-decide, .dy-card, section, div'); if (box) { box.scrollIntoView({ block: 'start', behavior: 'smooth' }); box.classList.remove('dy-flash'); void box.offsetWidth; box.classList.add('dy-flash'); } else $('tabs').scrollIntoView({ block: 'start', behavior: 'smooth' }); } };
  if ($('day')) $('day').onclick = () => action(E.advanceStage(state));
  if ($('assist')) $('assist').onclick = () => { const r = E.assistant(state); tab = 'desk'; action(r); };
  if ($('whole')) $('whole').onclick = () => { let r = E.simulate(state, 'deadline'); if (r.ok) r = E.simulate(state); tab = 'desk'; action(r.ok ? { why: 'Season played. Here’s how it went.' } : r); };
  $('next').querySelectorAll('[data-go]').forEach(b => b.onclick = () => { tab = b.dataset.go; render(); });
  $('next').querySelectorAll('[data-go-play]').forEach(b => b.onclick = () => $('primary').click());
}
function playoffLine(po, c) {
  if (!po || !po.seeds.includes(c)) return 'missed the playoffs';
  const seed = po.seeds.indexOf(c) + 1, names = ['lost in the first round', 'lost in the second round', 'lost in the conference finals', 'lost in the Finals'];
  if (po.champ === c) return `won the title as the No. ${seed} seed`;
  for (let i = 0; i < po.rounds.length; i++) { const m = po.rounds[i].find(x => x[0] === c || x[1] === c); if (m && (m[0] === c ? m[3] === 4 : m[2] === 4)) return `${names[i] || 'lost'} as the No. ${seed} seed`; }
  return `made the playoffs as the No. ${seed} seed`;
}

/* ---------- frame ---------- */
function render() {
  $('start').hidden = !!state; $('game').hidden = !state;
  drawSlots();
  if (!state) return;
  const s = state, c = s.user, l = E.limits(s.year);
  $('user').innerHTML = Object.entries(s.teams).sort((a, b) => a[1].name.localeCompare(b[1].name)).map(([k, t]) => `<option value="${esc(k)}" ${k === c ? 'selected' : ''}>${esc(t.name)}</option>`).join('');
  $('season').innerHTML = `<b>${yy(s.year)}</b><span>${s.phase === 'results' ? 'Season complete' : s.phase === 'deadline' ? 'Trade deadline' : 'Offseason'}</span>`;
  renderNext();
  const room = Math.max(0, l.cap - E.capUsed(s, c));
  $('metrics').innerHTML = [
    [money(E.payroll(s, c)), `Payroll · ${E.financial(s, c)}`],
    [money(room), 'Cap room, after holds'],
    [money(E.tax(s, c)), `Tax bill · line ${money(l.tax)}`],
    [`${E.roster(s, c).length} / 15`, 'Under contract'],
    E.planYear(s) ? [E.PLANS[s.plan.kind].name, `Owner's plan, year ${E.planYear(s)} of 3 · ${target(s).charAt(0).toLowerCase() + target(s).slice(1)}`] : [E.outlook(s, c), `Owner: ${target(s)}`]
  ].map(v => `<div><b>${esc(v[0])}</b><span>${esc(v[1])}</span></div>`).join('');
  document.querySelectorAll('#tabs [data-tab]').forEach(a => { if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  $('content').onclick = null;   // a tab's delegated clicks don't carry over to the next tab
  ({ draft: renderDraft, desk: renderDesk, roster: renderRoster, contracts: renderContracts, league: renderLeague, trades: renderTrades, market: renderMarket, history: renderHistory })[tab]();
  $('wire').innerHTML = s.log.slice(0, 12).map(x => `<li><span class="note">${esc(x.year)}${x.day ? ' · day ' + esc(x.day) : ''}</span> ${esc(x.text)}</li>`).join('');
  $('load-handoff').hidden = !localStorage.getItem(HAND);
}

/* ---------- desk ---------- */
/* ---------- the decision feed: everything due now, with its buttons, on the Desk ---------- */
const pn = k => { if (k.startsWith('cur:')) return `No. ${k.slice(4)}`; const [y, r, o] = k.split('-'); return `${y} ${r === '1' ? '1st' : '2nd'}${o === state.user ? '' : ' (' + nick(o) + ')'}`; };
function quickYears(s, p) { const c = s.user; return p.rfa && p.rights && p.rights !== c ? Math.max(2, defYrs(p)) : defYrs(p); }
function feedHTML(s) {
  const c = s.user; let h = '';
  const card = (kick, body) => `<div class="dy-decide"><p class="kicker">${kick}</p>${body}</div>`;
  const row = (left, right) => `<div class="dy-dec"><div>${left}</div><div class="dy-go">${right}</div></div>`;
  if (s.phase === 'offseason' && E.draftOn(s)) {
    const x = E.onClock(s);
    if (x.owner === c) {
      // your board: the five best by what your scouts know
      const av = E.draftAvail(s).map(p => ({ p, v: E.scoutView(s, p) })).sort((a, b) => b.v.score - a.v.score).slice(0, 5), offs = E.draftOffers(s); persist();
      const span = r => r[0] === r[1] ? r[0] : `${r[0]}-${r[1]}`;
      h += card(`You're on the clock: No. ${x.slot}`, `<p class="note">Your board, by what your scouts know.</p>` + av.map(({ p, v }) => row(`<b>${esc(p.n)}</b>${v.flag ? ` <span class="dy-flag ${v.flag === 'Sleeper' ? 'up' : 'down'}">${esc(v.flag)}</span>` : ''}<span class="note">#${p.rank} on the board · ${esc([p.pos, 'age ' + Math.round(p.age), p.school].filter(Boolean).join(' · '))} · now ${span(v.now)}, ceiling ${span(v.ceil)}${v.level ? '' : ' · not scouted'}</span>`, `<button class="btn red" type="button" data-fpick="${esc(p.id)}">Draft</button>`)).join('') +
        offs.map((o, i) => row(`<b>Trade down: ${esc(nick(o.team))} offer No. ${o.slot} + ${o.picks.map(pn).map(esc).join(' + ')}</b><span class="note">${money(o.value)} in pick value for your ${money(o.mine)}${o.target ? `. They want ${esc(o.target)}` : ''}.</span>`, `<button class="btn" type="button" data-ftd="${i}">Take it</button>`)).join('') +
        `<div class="dy-go">${s.draft.order.slice(s.draft.made.length + 1).some(o => o.owner === c) ? `<button class="btn" type="button" data-fauto>Auto-pick the rest of mine</button>` : ''}<a class="btn" href="#draft" data-go="draft">Full board</a></div>`);
    } else {
      const ups = E.draftUpOffers(s).slice(0, 2);
      if (ups.length) h += card('Trade up before your pick', ups.map(o => row(`<b>Move up to No. ${o.slot} (${esc(nick(o.team))})</b><span class="note">Costs No. ${o.give} + ${o.picks.map(pn).map(esc).join(' + ')}.</span>`, `<button class="btn" type="button" data-fup="${o.slot}">Do it</button>`)).join(''));
    }
    return h + decisionsHTML(s);
  }
  const calls = E.cpuOffers(s); if (calls.length) persist();
  const callsHTML = calls.length ? card('Trade calls', calls.map(o => row(offerLine(s, o), `<button class="btn red" type="button" data-facc="${calls.indexOf(o)}">Accept</button>`)).join('') + `<p class="note">New calls come with each stage of free agency and at the deadline. Shop any player from his card.</p>`) : '';
  if (s.phase === 'deadline') return callsHTML;
  if (s.phase !== 'offseason') return '';
  h += decisionsHTML(s) + roomHTML(s);
  const sheets = s.offers.filter(o => o.owner === c);
  if (sheets.length) h += card('Offer sheets: match or let go', sheets.map(o => { const p = s.players.find(x => x.id === o.player); return row(`<b>${esc(p.name)}</b><span class="note">${esc(nick(o.bidder))} offered ${money(o.salary)} a year for ${o.years} years. Decide by day ${o.expires}.</span>`, `<button class="btn red" type="button" data-fmatch="${esc(o.player)}">Match</button><button class="btn" type="button" data-fdecline="${esc(o.player)}">Let go</button>`); }).join(''));
  const own = s.players.filter(p => !p.team && p.rights === c && !p.twoWay && !p.qoPending && !s.offers.some(o => o.player === p.id)).sort((a, b) => E.impact(b) - E.impact(a)).slice(0, 5);
  if (own.length) h += card('Your free agents', own.map(p => { const y = quickYears(s, p), a = Math.ceil(E.ask(s, p, c, y) * 10) / 10, ok = E.preview(s, c, p, a, y).ok;
    return row(`${pl(p, 24)}<span class="note">${chip(p)} · age ${p.age} · asks ${money(a)} × ${y}${p.rfa ? ' · restricted' : ''}</span>`, `${ok ? `<button class="btn red" type="button" data-fsign="${esc(p.id)}" data-sal="${a}" data-y="${y}">Re-sign</button>` : ''}<button class="btn" type="button" data-offer="${esc(p.id)}">Negotiate</button><button class="btn" type="button" data-frenounce="${esc(p.id)}">Let go</button>`); }).join(''));
  h += callsHTML;
  const n = E.roster(s, c).length;
  if (n < 15) {
    const targets = signable(s).filter(p => p.rights !== c).sort((a, b) => E.impact(b) - E.impact(a)).slice(0, 5);
    const m = E.marketStage(s);
    h += card(`Free agency · ${esc(m.label)}${m.drop ? ` · prices down ${m.drop}%` : ''}`, (targets.length ? targets.map(p => { const y = quickYears(s, p), a = Math.ceil(E.ask(s, p, c, y) * 10) / 10;
      return row(`${pl(p, 24)}<span class="note">${chip(p)} · age ${p.age} · ${esc(p.pos)} · asks ${money(a)} × ${y}${p.rfa ? ` · restricted (${esc(nick(p.rights))} can match)` : ''}</span>`, `<button class="btn red" type="button" data-fsign="${esc(p.id)}" data-sal="${a}" data-y="${y}">Sign</button><button class="btn" type="button" data-offer="${esc(p.id)}">Negotiate</button>`); }).join('') : `<p class="note">No one you can afford at his ask right now. Prices drop as free agency moves along.</p>`) +
      `<div class="dy-go">${n < 14 ? `<button class="btn red" type="button" data-fneeds>Fill my needs</button><button class="btn" type="button" data-ffill>Fill to 14 at the minimum</button>` : ''}<a class="btn" href="#market" data-go="market">Everyone on the market</a></div>`);
  }
  return h;
}
// one trade offer, in a line: what they send for what of yours
function offerLine(s, o) {
  const nm = id => { const p = s.players.find(x => x.id === id); return p ? `${esc(p.name)} (${HID() ? `age ${p.age}` : E.display(p)}, ${money(p.salary)})` : ''; };
  const got = o.get.map(nm).concat((o.picks || []).map(k => esc(pn(k)))).join(' + ') || (o.saves ? `${money(o.saves)} off your payroll` : 'cap relief'), sent = o.give.map(nm).concat((o.pay || []).map(k => esc(pn(k)))).join(' + ');
  return `<b>${esc(nick(o.team))}: ${got}</b><span class="note">for ${sent}${o.saves ? '' : o.gain > 3 ? ' · a good return' : o.gain < -3 ? ' · they come out ahead' : ' · about even'}</span>`;
}
function bindFeed() {
  const s = state, c = s.user, Q = sel => $('content').querySelectorAll(sel);
  Q('[data-facc]').forEach(b => b.onclick = () => { const o = E.cpuOffers(s)[+b.dataset.facc]; if (o) action(E.acceptOffer(s, o)); });
  Q('[data-fpick]').forEach(b => b.onclick = () => action(E.draftPick(s, b.dataset.fpick)));
  Q('[data-fauto]').forEach(b => b.onclick = () => action(E.draftSim(s, true, true)));
  Q('[data-ftd]').forEach(b => b.onclick = () => action(E.tradeDown(s, +b.dataset.ftd)));
  Q('[data-fup]').forEach(b => b.onclick = () => action(E.tradeUp(s, +b.dataset.fup)));
  Q('[data-fmatch]').forEach(b => b.onclick = () => action(E.resolve(s, b.dataset.fmatch, true)));
  Q('[data-fdecline]').forEach(b => b.onclick = () => action(E.resolve(s, b.dataset.fdecline, false)));
  Q('[data-frenounce]').forEach(b => b.onclick = () => action(E.renounce(s, c, b.dataset.frenounce)));
  Q('[data-offer]').forEach(b => b.onclick = () => openCard(b.dataset.offer, 'offer'));
  Q('[data-ffill]').forEach(b => b.onclick = () => action(E.autofill(s, c)));
  Q('[data-fneeds]').forEach(b => b.onclick = () => action(E.fillNeeds(s, c)));
  Q('[data-rext]').forEach(b => b.onclick = () => { const p = s.players.find(x => x.id === b.dataset.rext), r = E.extend(s, c, p.id, Number(b.dataset.sal), Number(b.dataset.y)); action(r.ok ? r : r.counter ? { why: r.why + ' Tap Negotiate to answer.' } : r); });
  Q('[data-xcard]').forEach(b => b.onclick = () => openCard(b.dataset.xcard, 'extend'));
  Q('[data-talk]').forEach(b => b.onclick = () => action(E.talk(s, b.dataset.talk)));
  Q('[data-promise]').forEach(b => b.onclick = () => action(E.promise(s, b.dataset.promise)));
  Q('[data-shopc]').forEach(b => b.onclick = () => openCard(b.dataset.shopc, 'shop'));
  Q('[data-assistok]').forEach(b => b.onclick = () => { s.assist.seen = true; persist(); render(); });
  Q('[data-plan]').forEach(b => b.onclick = () => action(E.choosePlan(s, b.dataset.plan)));
  Q('[data-unfire]').forEach(b => b.onclick = () => { s.fired = false; s.trust = 25; action({ why: 'One more year. Make it count.' }); });
  Q('[data-fsign]').forEach(b => b.onclick = () => { const id = b.dataset.fsign, sal = b.dataset.sal, y = b.dataset.y, p = s.players.find(x => x.id === id), r = E.sign(s, c, id, Number(sal), Number(y));
    action(r.ok ? { why: p.rfa && p.rights !== c ? `Offer sheet sent to ${p.name}: ${y} years at ${money(Number(sal))}.` : `${p.name} signed: ${y} year${y === '1' ? '' : 's'} at ${money(Number(sal))}.` } : r); });
}
// The owner: what he expects this season, and how secure your job is
function ownerHTML(s) {
  const t = s.trust ?? 60, mood = t >= 75 ? 'Secure' : t >= 45 ? 'Steady' : t >= 25 ? 'Hot seat' : 'On thin ice';
  if (s.phase === 'results') {
    const g = s.goal && s.goal.year === s.year && s.goal.result ? s.goal : null; if (!g) return '';
    const r = g.result, verdict = s.fired ? 'You\'re fired.' : r.plan && !r.plan.hit && r.delta >= 0 ? 'A good season, but the plan fell short.' : r.plan && r.plan.hit && r.delta < 0 ? 'A rough season, but the plan came through.' : r.delta >= 8 ? 'The owner is thrilled.' : r.delta >= 0 ? 'The owner is satisfied.' : r.delta >= -6 ? 'The owner expected more.' : 'The owner is unhappy.';
    return `<div class="dy-decide"><p class="kicker">Owner's review</p><p><b>${esc(verdict)}</b> ${r.w} wins against a target of ${g.target}. Job security ${r.before} → <b>${r.after}</b>.</p>${r.plan ? `<p class="dy-planend ${r.plan.hit ? 'hit' : 'miss'}"><b>${esc(r.plan.name)} plan, year three.</b> ${esc(r.plan.by)}: ${r.plan.hit ? 'done' : 'missed'} (${r.plan.bonus > 0 ? '+' : ''}${r.plan.bonus} job security). He'll ask for a new plan this summer.</p>` : ''}${r.fans ? `<p class="note">Fans ${r.fans.before} → <b>${r.fans.after}</b> (${esc(E.fanLabel(r.fans.after))}): ${r.fans.parts.map(([t, v]) => `${esc(t)} ${v > 0 ? '+' : ''}${v}`).join(', ')}.${r.crowd ? ` The crowd counts with the owner: ${r.crowd > 0 ? '+' : ''}${r.crowd}.` : ''}${r.unhappy ? ` Keeping ${r.unhappy === 1 ? 'a player who wants out' : r.unhappy + ' players who want out'} cost you ${3 * r.unhappy}.` : ''}</p>` : ''}${s.fired ? `<p class="note">Pick another team under Running to keep going as a new GM, or play on here: the owner gives you one more year.</p><div class="dy-go"><button class="btn" type="button" data-unfire>Stay one more year</button></div>` : ''}</div>`;
  }
  if (s.phase !== 'offseason') return planLine(s) ? `<p class="note dy-owner">${planLine(s)}</p>` : '';
  const proj = E.projWins(s, s.user), offer = E.planOffer(s);
  if (offer) return `<div class="dy-decide dy-plan"><p class="kicker">The owner wants a three-year plan</p><p>Projected <b>${proj} wins</b> as the roster stands${yearOneNote(s)}. Pick how he'll judge you through ${yy(s.year + 2)}. Job security <b>${t}</b> (${mood}).</p><div class="dy-plans">${offer.options.map(o => `<div class="dy-plancard p-${o.kind}"><p class="kicker">${esc(o.name)}</p><p><b>${esc(o.pitch)}</b></p><ul><li>This season: <b>${o.first} wins</b></li><li>${esc(o.years)}</li><li>By year three: ${esc(o.by.charAt(0).toLowerCase() + o.by.slice(1))} (${o.bonus > 0 ? '±' : ''}${o.bonus} job security)</li><li>Spending: ${esc(SPEND[o.spend])}</li></ul><button class="btn red" type="button" data-plan="${o.kind}">${esc(o.name)}</button></div>`).join('')}</div><p class="note">Skip it and he picks a steady climb when the season starts.</p></div>`;
  const g = s.plan ? E.PLANS[s.plan.kind] : null, target = g ? (s.plan.kind === 'rebuild' ? Math.max(12, E.planYear(s) < 3 ? proj - 7 : proj - 2) : s.plan.kind === 'win' ? Math.max(44, proj) : Math.max(12, proj - 2)) : Math.max(12, proj - 2);
  return `<p class="note dy-owner">Projected <b>${proj} wins</b> as the roster stands${yearOneNote(s)} · the owner will expect about ${target} · job security <b>${t}</b> (${mood}) · ${fanLine(s)}</p>${planLine(s) ? `<p class="note dy-owner">${planLine(s)}</p>` : ''}`;
}
// a first-year expansion team plays about three points worse (the report's Vegas line counts the same hit)
const yearOneNote = s => { const t = s.teams[s.user]; return t && t.expansion && s.year === (t.since ?? 2027) ? ' (year one, so 3 points worse for a roster that has never played together)' : ''; };
const SPEND = { tax: 'stay under the tax', apron: 'stay under the second apron', 'all-in': 'spend past the apron' };
// The plan in one line: which year, what's due, and how the seasons so far went
function planLine(s) {
  const y = E.planYear(s); if (!y) return '';
  const p = s.plan, P = E.PLANS[p.kind];
  return `Owner's plan: <b>${esc(P.name)}</b>, year ${y} of 3 · by ${yy(p.start + 2)}: ${esc(P.by.charAt(0).toLowerCase() + P.by.slice(1))}${p.hit ? ' (done)' : ''}${p.log.length ? ' · ' + p.log.map(l => `${yy(l.year)} ${l.w} wins vs ${l.target}`).join(', ') : ''}`;
}
// Summer development: who got better and worse since last season, yours first
function devHTML(s) {
  const d = s.dev; if (!d || d.year !== s.year || s.phase !== 'offseason') return '';
  const ch = x => { const v = x.after - x.before; return `<span class="dy-chg ${v > 0 ? 'up' : 'down'}">${v > 0 ? '+' : ''}${v}</span>`; };
  const line = x => `<li><b>${esc(x.name)}</b> <span class="note">${x.before} → ${x.after}, age ${x.age}${x.team && x.team !== s.user ? ', ' + esc(nick(x.team)) : ''}</span> ${ch(x)}</li>`;
  const mine = d.mine.slice(0, 4).concat(d.mine.length > 4 ? d.mine.slice(-2).filter(x => x.after < x.before) : []);
  return `<div class="dy-decide dy-dev"><p class="kicker">Summer development</p>${mine.length ? `<ul>${mine.map(line).join('')}</ul>` : '<p class="note">No change on your roster.</p>'}${d.risers.length ? `<p class="note">Around the league, up: ${d.risers.slice(0, 3).map(x => `${esc(x.name)} ${ch(x)}`).join(', ')}${d.fallers.length ? `. Down: ${d.fallers.slice(0, 2).map(x => `${esc(x.name)} ${ch(x)}`).join(', ')}` : ''}.</p>` : ''}</div>`;
}
function renderDesk() {
  const s = state, c = s.user, r = E.roster(s, c).sort((a, b) => E.impact(b) - E.impact(a));
  let html = '';
  const rc = s.recap && s.recap.year === s.year && s.recap.user === c && s.phase === 'offseason' ? s.recap : null;
  if (rc) {
    const last = s.history.at(-1), rec = last && last.records[c];
    const all = rc.expiring.map(id => s.players.find(p => p.id === id)).filter(Boolean), gone = all.filter(p => !p.twoWay), tw = all.length - gone.length;
    const still = gone.filter(p => !p.team && p.rights === c), back = gone.filter(p => p.team === c);
    html += `<div class="callout"><b>Since last season.</b> ${rec ? `You went ${rec.w}-${rec.l} and ${esc(playoffLine(last.playoffs, c))}. ` : ''}${gone.length ? `${gone.length} contract${gone.length === 1 ? '' : 's'} ran out${back.length ? `; ${back.length} re-signed` : ''}${tw ? `, plus ${tw} two-way deal${tw === 1 ? '' : 's'}` : ''}. ` : 'No contracts ran out. '}${still.length ? `You still hold the rights to ${still.slice(0, 4).map(p => esc(p.name)).join(', ')}${still.length > 4 ? ` and ${still.length - 4} more` : ''}: re-sign them before other teams can, or let them go to clear their cap holds.` : ''}</div>`;
  }
  html += ownerHTML(s) + assistHTML(s) + lockerHTML(s) + rookieExtHTML(s) + injuryHTML(s) + feedHTML(s) + racesHTML(s) + devHTML(s) + expiringHTML(s);
  if (s.phase === 'results') { const h = s.history.at(-1), m = (s.mine || []).at(-1); if (m && m.year === h.year && m.lost && m.lost.length) html += `<p class="note dy-lost"><b>Games lost to injury: ${m.injuries}.</b> ${m.lost.map(x => `${esc(x.name)} ${x.missed}`).join(', ')}.</p>`; if (h && h.awards) html += awardsHTML(s, { ...h.awards, year: h.year }); }
  if (s.phase === 'results') html += renderPlayoffs(s.history.at(-1));
  if (s.phase === 'deadline') { const st = standingsNow(s); html += `<h3 class="dy-h">Standings at the deadline</h3><p class="note">Job security <b>${s.trust ?? 60}</b> · ${fanLine(s)}</p>` + table(['#', 'Team', 'W-L'], st.map(([k, r], i) => `<tr class="${k === c ? 'dy-you' : ''}${i === 15 ? ' dy-cut' : ''}"><td>${i + 1}</td><td>${esc(teamName(k))}</td><td>${r.w}-${r.l}</td></tr>`), 'dy-left'); }
  html += `<h3 class="dy-h">Your rotation</h3>` + table(['Player', 'Rating', 'Contract'], r.slice(0, 10).map(p => `<tr><td>${pl(p)}<span class="note dy-sub">${esc(p.pos)} · age ${p.age}${moodTag(p)}${outNow(s, p) ? ' <span class="dy-mood bad">Out</span>' : ''}</span></td><td>${chip(p)}</td><td>${money(p.salary)}${optTag(optOf(p, s.year))}<span class="note dy-sub">${yrsLeft(p)}</span></td></tr>`), 'dy-tight');
  if (r.length > 10) html += `<p class="note"><a href="#roster" data-go="roster">See all ${r.length} players</a></p>`;
  $('content').innerHTML = html;
  bindCommon(); bindDecisions(); bindFeed();
}
function renderPlayoffs(h) {
  const po = h && h.playoffs; if (!po) return '';
  const rn = ['First round', 'Second round', 'Conference finals', 'Finals'];
  return `<h3 class="dy-h">${yy(h.year)} playoffs</h3><div class="dy-bracket">${po.rounds.map((r, i) => `<div><p class="kicker">${rn[i] || 'Round ' + (i + 1)}</p>${r.map(m => { const aw = m[2] === 4; return `<div class="dy-ser${m[0] === state.user || m[1] === state.user ? ' you' : ''}"><span class="${aw ? 'w' : ''}">${esc(nick(m[0]))}</span><b>${m[2]}-${m[3]}</b><span class="${aw ? '' : 'w'}">${esc(nick(m[1]))}</span></div>`; }).join('')}</div>`).join('')}</div><p class="note">Champion: <b>${esc(teamName(po.champ))}</b>. Seeds are the top 16 records; the better seed has home court.</p>`;
}

/* ---------- roster ---------- */
function renderRoster() {
  const s = state, c = s.user, r = E.roster(s, c).sort((a, b) => E.impact(b) - E.impact(a));
  $('content').innerHTML = `<p class="note">${HID() ? 'Ratings are hidden (Settings): judge players by age, stats and contract. Tap a player for his card.' : `Rating is the same scale as The 31st Franchise: 84 is All-Star level, 72 average, 66 bench. Tap a player for his card.`}</p>` +
    table(['Player', 'Rating', 'Contract', ''], r.map(p => `<tr><td>${pl(p)}<span class="note dy-sub">${esc(p.pos)} · age ${p.age} · ${avail(p)} games</span></td><td>${chip(p)}</td><td>${money(p.salary)}${optTag(optOf(p, s.year))}<span class="note dy-sub">${yrsLeft(p)}${p.opt ? ` · ${esc(optText(p))}` : ''}</span></td><td class="dy-acts">${p.years === 1 && (s.phase === 'offseason' || s.phase === 'deadline') ? `<button class="btn red" type="button" data-ext="${esc(p.id)}">Extend</button>` : ''}<button class="btn" type="button" data-waive="${esc(p.id)}" ${s.phase !== 'offseason' ? 'disabled' : ''}>Waive</button></td></tr>`), 'dy-tight') +
    `<p class="note">Games is how many he's expected to play. Waived players' guaranteed money stays on your books.</p>`;
  bindCommon();
  $('content').querySelectorAll('[data-ext]').forEach(b => b.onclick = () => openCard(b.dataset.ext, 'extend'));
  $('content').querySelectorAll('[data-waive]').forEach(b => b.onclick = () => {
    const p = s.players.find(x => x.id === b.dataset.waive), owed = E.contractSchedule(p).reduce((a, v) => a + v, 0);
    if (confirm(`Waive ${p.name}? ${money(owed)} guaranteed over ${yrsLeft(p)} stays on your books. It doesn't clear cap room.`)) action(E.release(s, c, p.id));
  });
}

/* ---------- books ---------- */
function renderContracts() {
  const s = state, c = s.user, players = E.roster(s, c).sort((a, b) => b.salary - a.salary), years = [0, 1, 2, 3, 4], dead = s.teams[c].deadContracts || [];
  const deadAt = i => dead.reduce((n, d) => n + (i < d.years ? (i === 0 ? d.salary : d.schedule?.[i - 1] ?? d.salary) : 0), 0);
  const cells = fn => years.map(i => `<td>${money(fn(i))}</td>`).join('');
  $('content').innerHTML = table(['Player', ...years.map(i => yy(s.year + i))], players.map(p => `<tr><td>${pl(p, 22)}</td>${years.map(i => `<td>${i < p.years ? money(E.contractSchedule(p)[i]) + optTag(optOf(p, s.year + i)) : '<span class="note">FA</span>'}</td>`).join('')}</tr>`).concat([
    dead.length ? `<tr><td>Waived players</td>${cells(deadAt)}</tr>` : '',
    `<tr class="tot"><td>Committed</td>${cells(i => players.reduce((n, p) => n + (E.contractSchedule(p)[i] || 0), 0) + deadAt(i))}</tr>`,
    `<tr><td class="note">Cap</td>${cells(i => E.limits(s.year + i).cap)}</tr>`,
    `<tr><td class="note">Tax line</td>${cells(i => E.limits(s.year + i).tax)}</tr>`,
    `<tr><td class="note">Second apron</td>${cells(i => E.limits(s.year + i).second)}</tr>`]), 'dy-books') + tpeHTML(s, c) +
    `<h3 class="dy-h">Spending and settings</h3><div class="dy-form"><label>Spending <select id="spend"><option value="tax">Stay under the tax</option><option value="apron">Stay under the second apron</option><option value="all-in">Spend past the apron (contenders only)</option></select></label><button class="btn" type="button" id="booksSettings">Game settings: GMs, owner, injuries, cap, ratings</button></div>` +
    `<h3 class="dy-h">Draft picks you own</h3>${picksList(s, c)}<p class="note">PO is a player option, TO a team option: the season he or you can walk away from. Future caps grow 5% a year, a projection. Contracts and options come from the NBA hub's contract feed.</p>`;
  bindCommon();
  { const R = { tax: 0, apron: 1, 'all-in': 2 }, cap = E.spendCap(s); [...$('spend').options].forEach(o => { o.disabled = R[o.value] > R[cap]; }); if (cap !== 'all-in') $('spend').insertAdjacentHTML('afterend', `<span class="note">Your ${esc(E.PLANS[s.plan.kind].name.toLowerCase())} plan caps this at ${esc(SPEND[cap])}.</span>`); }
  $('spend').value = s.teams[c].spend; $('spend').onchange = e => { s.teams[c].spend = e.target.value; action({ why: 'Owner’s plan updated.' }); };
  $('booksSettings').onclick = openSettings;
}
// trade exceptions: what each can absorb in a trade, and when it runs out
const tpeWhen = x => x.phase === 'offseason' ? `before the ${yy(x.year + 1).slice(0, 4)} offseason` : `before the ${yy(x.year + 1)} deadline`;
function tpeHTML(s, c) {
  const t = E.tpesOf(s, c);
  return `<h3 class="dy-h">Trade exceptions</h3>` + (t.length ? `<ul class="dy-tpe">${t.map(x => `<li><b>${money(x.amt)}</b> from trading ${esc(x.from)} <span class="note">· use it ${esc(tpeWhen(x))}</span></li>`).join('')}</ul><p class="note">A trade exception takes in a player's salary without sending matching salary back (up to its amount plus $0.25M). It can't be combined with another exception, and using it to take back more than you send hard-caps you at the first apron.</p>` : `<p class="note">None. When you're over the cap and send out more salary than you take back, you get one for the difference.</p>`);
}
function picksList(s, c) {
  const a = E.ownedPicks(s, c);
  if (!a.length) return '<p class="note">None.</p>';
  const yrs = [...new Set(a.map(x => x.year))];
  return `<div class="dy-pickgrid">${yrs.map(y => `<div><b>${y}</b>${[1, 2].map(r => a.filter(x => x.year === y && x.round === r).map(x => `<span class="pill${r === 1 ? ' dy-p1' : ''}">${r === 1 ? '1st' : '2nd'}${x.orig === c ? '' : ' · ' + esc(nick(x.orig))}</span>`).join('')).join('')}</div>`).join('')}</div><p class="note">Real ownership from the NBA hub's pick tracker, plus every pick you collected on expansion draft day. Protections and swaps are simplified: a pick goes to whoever holds it.</p>`;
}

/* ---------- draft ---------- */
function renderDraft() {
  const s = state, c = s.user, d = s.draft && s.draft.year === s.year ? s.draft : null;
  if (!d) { $('content').innerHTML = scoutHTML(s, false) + `<h3 class="dy-h">Your picks</h3>${picksList(s, c)}`; bindCommon(); bindScout(); return; }
  const on = E.draftOn(s), x = E.onClock(s), mine = x && x.owner === c, made = d.made.slice().reverse();
  let html = '';
  if (d.lottery && d.lottery.length) html += `<div class="callout"><b>Lottery.</b> ${d.lottery.map(l => `${esc(nick(l.c))} ${l.to < l.from ? `jumped from ${l.from} to ${l.to}` : `stayed at ${l.to}`}`).join(' · ')}${d.lottery.some(l => l.c === c) ? '' : ''}</div>`;
  else if (d.year === 2027) html += `<div class="callout"><b>The 2027 draft.</b> The projected order, with the expansion teams at 4 and 5 as the league proposed. Their round-two picks at the same spots are this game's assumption; the proposal doesn't cover the second round.</div>`;
  html += `<div class="dy-clock${mine ? ' you' : ''}">${on ? `<div><p class="kicker">${mine ? 'You\'re on the clock' : 'On the clock'}</p><h2 class="dy-h2">No. ${x.slot} · ${esc(teamName(x.owner))}</h2>${x.orig !== x.owner ? `<p class="note">From the ${esc(nick(x.orig))}</p>` : ''}</div><div class="dy-go">${mine ? `<button class="btn" type="button" id="d-auto">Auto-pick for me</button>` : `<button class="btn red" type="button" id="d-sim">${d.order.slice(d.made.length).some(o => o.owner === c) ? 'Sim to my pick' : 'Sim the rest'}</button>`}<button class="btn" type="button" id="d-all">Sim to the end${d.order.slice(d.made.length).some(o => o.owner === c) ? ' (auto-pick mine)' : ''}</button></div>` : `<div><p class="kicker">Done</p><h2 class="dy-h2">The ${d.year} draft is in the books</h2><p class="note">Your rookies are on the roster. Free agency is open.</p></div>`}</div>`;
  const yours = d.order.filter(o => o.owner === c);
  if (yours.length) html += `<p class="dy-yours">Your picks: ${yours.map(o => { const m = d.made.find(z => z.slot === o.slot); return `<span class="pill${m ? '' : ' dy-p1'}">No. ${o.slot}${o.orig !== c ? ' (' + esc(nick(o.orig)) + ')' : ''}${m ? ': ' + esc(m.name) : ''}</span>`; }).join(' ')}</p>`;
  const pn = k => { if (k.startsWith('cur:')) return `No. ${k.slice(4)}`; const [y, r, o] = k.split('-'); return `${y} ${r === '1' ? '1st' : '2nd'}${o === c ? '' : ' (' + nick(o) + ')'}`; };
  if (on && !mine) {
    // the teams picking ahead of you will swap spots, for your pick plus future picks
    const ups = E.draftUpOffers(s);
    if (ups.length) html += `<h3 class="dy-h">Trade up</h3><div class="dy-tds">${ups.map(o => `<div class="dy-td"><p class="kicker">${esc(teamName(o.team))}${o.now ? ' · on the clock' : ''}</p><p><b>Move up to No. ${o.slot}</b></p><p class="note">Costs No. ${o.give} + ${o.picks.map(pn).map(esc).join(' + ')}. Best available now: ${esc((E.draftAvail(s)[0] || {}).n || '')}.</p><button class="btn red" type="button" data-up="${o.slot}">Move up to No. ${o.slot}</button></div>`).join('')}</div><p class="note">Pick trades follow the Stepien rule: no team can go without a first-round pick in back-to-back future drafts.</p>`;
  }
  if (on && mine) {
    // teams picking later call to move up
    const offs = E.draftOffers(s); persist();
    html += `<h3 class="dy-h">Offers to move down</h3>` + (offs.length ? `<div class="dy-tds">${offs.map((o, i) => `<div class="dy-td"><p class="kicker">${esc(teamName(o.team))}</p><p><b>No. ${o.slot}${o.picks.length ? ' + ' + o.picks.map(pn).map(esc).join(' + ') : ''}</b> for No. ${x.slot}</p><p class="note">${o.target ? `They want to move up for ${esc(o.target)}. ` : ''}Worth about ${money(o.value)} on the pick curve, against ${money(o.mine)} for yours.</p><button class="btn red" type="button" data-td="${i}">Trade down to No. ${o.slot}</button></div>`).join('')}</div>` : `<p class="note">No one is calling to move up right now.</p>`);
  }
  if (on) html += scoutHTML(s, mine);
  if (made.length) html += `<h3 class="dy-h">Picks so far</h3>` + table(['Pick', 'Team', 'Player'], made.map(m => { const pl = s.players.find(z => z.id === m.player); return `<tr${m.owner === c ? ' class="dy-you"' : ''}><td>${m.round === 1 ? '' : 'R2 · '}${m.slot}</td><td>${esc(nick(m.owner))}${m.orig !== m.owner ? ` <span class="note">via ${esc(nick(m.orig))}</span>` : ''}</td><td>${pl ? `<button type="button" class="pl dy-pl" data-card="${esc(pl.id)}"><span class="nm">${esc(pl.name)}</span></button>` : esc(m.name)}</td></tr>`; }), 'dy-left');
  if (!on) html += scoutHTML(s, false);
  $('content').innerHTML = html;
  bindCommon(); bindScout();
  const go = r => action(r);
  if ($('d-sim')) $('d-sim').onclick = () => go(E.draftSim(s, false, false));
  if ($('d-all')) $('d-all').onclick = () => go(E.draftSim(s, true, true));
  if ($('d-auto')) $('d-auto').onclick = () => { const best = E.bestScouted(s); go(E.draftPick(s, best.id)); };
  $('content').querySelectorAll('[data-up]').forEach(b => b.onclick = () => { const o = E.draftUpOffers(s).find(z => z.slot === +b.dataset.up); if (o && confirm(`Send No. ${o.give} and ${o.picks.length} future pick${o.picks.length === 1 ? '' : 's'} to the ${teamName(o.team)} for No. ${o.slot}?`)) go(E.tradeUp(s, o.slot)); });
  $('content').querySelectorAll('[data-td]').forEach(b => b.onclick = () => { const o = E.draftOffers(s)[+b.dataset.td]; if (o && confirm(`Trade No. ${E.onClock(s).slot} to the ${teamName(o.team)} for No. ${o.slot} and ${o.picks.length} future pick${o.picks.length === 1 ? '' : 's'}?`)) go(E.tradeDown(s, +b.dataset.td)); });
  $('content').querySelectorAll('[data-dpick]').forEach(b => b.onclick = () => { const p = E.draftAvail(s).find(z => z.id === b.dataset.dpick); if (p && confirm(`Draft ${p.n} at No. ${E.onClock(s).slot}?`)) go(E.draftPick(s, p.id)); });
}
// Scouting: the class on the board, each prospect's range (narrower the more you've seen him) and your scouts' take.
// While the draft is on, it's the best-available board; otherwise it's next year's class.
function scoutHTML(s, mine) {
  const sc = s.scout, cls = E.scoutClass(s); if (!sc || !cls) return '';
  const drafting = E.draftOn(s) && s.draft.year === sc.year, taken = new Set(drafting ? s.draft.made.map(m => m.pid) : []);
  const left = cls.filter(p => !taken.has(p.id)), shown = left.filter((p, i) => i < 40 || sc.seen[p.id]);
  const rng = ([a, b], mid) => a === b ? `<span class="dy-r ${tierClass(a)}">${a}</span>` : `<span class="dy-rng ${tierClass(mid)}">${a}-${b}</span>`;
  const dots = n => `<span class="dy-dots" aria-label="${n} of 3 visits">${[1, 2, 3].map(i => `<i class="${i <= n ? 'on' : ''}"></i>`).join('')}</span>`;
  const row = p => { const v = E.scoutView(s, p), can = sc.left > 0 && v.level < 3;
    const acts = `${drafting && mine ? `<button class="btn red" type="button" data-dpick="${esc(p.id)}">Draft</button>` : ''}${can ? `<button class="btn" type="button" data-scout="${esc(p.id)}">Scout</button>` : ''}`;
    return `<tr${v.flag === 'Sleeper' ? ' class="dy-sleep"' : ''}><td>${p.rank}</td><td><span class="dy-prs"><b>${esc(p.n)}</b><span class="note">${esc([p.pos, 'age ' + Math.round(p.age), p.school, p.ht].filter(Boolean).join(' · '))}</span>${v.level ? `<span class="dy-take">${dots(v.level)} ${esc(v.take)}${v.flag ? ` <span class="dy-flag ${v.flag === 'Sleeper' ? 'up' : 'down'}">${esc(v.flag)}</span>` : ''}</span>` : ''}${acts ? `<span class="dy-acts">${acts}</span>` : ''}</span></td><td>${rng(v.now, v.mid.now)}</td><td>${rng(v.ceil, v.mid.ceil)}</td></tr>`; };
  const top = left.map(p => ({ p, v: E.scoutView(s, p) })).filter(x => x.v.level).sort((a, b) => b.v.score - a.v.score).slice(0, 3);
  return `<div class="dy-scouthead"><div><p class="kicker">${drafting ? 'Best available' : `Scouting the ${sc.year} class`}</p><p><b>${sc.left} of ${E.SCOUT_N} visits left.</b> Each visit narrows a prospect's range; three and you know him. The other teams' scouts know some of it too.</p>${top.length ? `<p class="note">Your scouts' top ${top.length === 1 ? 'name' : top.length}: ${top.map(x => esc(x.p.n)).join(', ')}.</p>` : ''}</div></div>` +
    table(['#', 'Prospect', 'Now', 'Ceiling'], shown.map(row), 'dy-board') +
    `<p class="note">Order is the consensus Big Board${sc.year <= 2028 ? '' : '; classes past 2028 are invented'}. Ranges come from his board spot until you scout him${drafting ? '; auto-pick takes the best one by what your scouts know' : ''}.</p>`;
}
function bindScout() { $('content').querySelectorAll('[data-scout]').forEach(b => b.onclick = () => action(E.scout(state, b.dataset.scout))); }
const rk = v => { const r = E.display({ o: v, d: 0 }); return `<span class="dy-r ${tierClass(r)}">${r}</span>`; };

/* ---------- league ---------- */
function renderLeague() {
  const s = state, l = E.limits(s.year), h = s.history.at(-1);
  const rows = Object.keys(s.teams).map(c => ({ c, rec: h && h.records[c], pay: E.payroll(s, c) })).sort((a, b) => (b.rec ? b.rec.w : 0) - (a.rec ? a.rec.w : 0) || b.pay - a.pay);
  $('content').innerHTML = `<p class="note">${h ? `${yy(h.year)} records.` : ''} Cap ${money(l.cap)} · tax ${money(l.tax)} · first apron ${money(l.first)} · second apron ${money(l.second)}.</p>` +
    table(['Team', h ? 'Record' : '', 'Direction', 'Players', 'Payroll', 'Tax', 'Status'], rows.map(x => `<tr class="dy-row${x.c === s.user ? ' dy-you' : ''}" data-lteam="${esc(x.c)}" tabindex="0"><td>${esc(teamName(x.c))}</td><td>${x.rec ? `${x.rec.w}-${x.rec.l}` : ''}</td><td>${esc(E.outlook(s, x.c))}</td><td>${E.roster(s, x.c).length}</td><td>${money(x.pay)}</td><td>${money(E.tax(s, x.c))}</td><td>${esc(E.financial(s, x.c))}</td></tr>`)) + `<div id="lg-team"><p class="note">Tap a team to see its roster. Tap a player for his card, and "Trade for him" to see what he'd cost.</p></div>`;
  const show = code => { const r = E.roster(s, code).sort((a, b) => E.impact(b) - E.impact(a));
    $('lg-team').innerHTML = `<h3 class="dy-h">${esc(teamName(code))}</h3>` + table(['Player', 'Rating', 'Contract'], r.map(p => `<tr><td>${pl(p)}<span class="note dy-sub">${esc(p.pos)} · age ${p.age}${moodTag(p)}${outNow(s, p) ? ' <span class="dy-mood bad">Out</span>' : ''}</span></td><td>${chip(p)}</td><td>${money(p.salary)}${optTag(optOf(p, s.year))}<span class="note dy-sub">${yrsLeft(p)}</span></td></tr>`), 'dy-tight');
    bindCommon(); $('lg-team').scrollIntoView({ block: 'start', behavior: 'smooth' }); };
  $('content').querySelectorAll('[data-lteam]').forEach(tr => { tr.onclick = () => show(tr.dataset.lteam); tr.onkeydown = e => { if (e.key === 'Enter') show(tr.dataset.lteam); }; });
}

/* ---------- archive ---------- */
function renderHistory() {
  const s = state, c = s.user;
  $('content').innerHTML = franchiseHTML(s, c) + `<h3 class="dy-h">Every season</h3>` + (s.history.slice().reverse().map(h => {
    const ranked = Object.entries(h.records).sort((a, b) => b[1].w - a[1].w), me = h.records[s.user];
    return `<section class="panel dy-pad"><h3 class="dy-h">${yy(h.year)}${h.playoffs ? ` · ${esc(teamName(h.playoffs.champ))} won the title` : ''}</h3>${me ? `<p>${esc(teamName(s.user))}: <b>${me.w}-${me.l}</b>, ${esc(playoffLine(h.playoffs, s.user))}.</p>${h.riv && h.riv.w + h.riv.l ? `<p class="note">${rivNote(s, h.riv)}</p>` : ''}` : ''}${h.awards ? `<details><summary>Awards</summary>${awardsHTML(s, { ...h.awards, year: h.year })}</details>` : ''}<details><summary>All records</summary>${table(['Team', 'W', 'L'], ranked.map(([c, r]) => `<tr${c === s.user ? ' class="dy-you"' : ''}><td>${esc(teamName(c))}</td><td>${r.w}</td><td>${r.l}</td></tr>`))}</details></section>`;
  }).join('') || '<p class="note">No seasons yet.</p>');
}
// The franchise: what it has done, its draft picks and how they turned out, its trades graded with what's known now,
// and its leaders (from the seasons this save has recorded)
function franchiseHTML(s, c) {
  const seasons = s.history.filter(h => h.records && h.records[c] && Object.keys(h.records).length > 2);
  const W = seasons.reduce((n, h) => n + h.records[c].w, 0), L = seasons.reduce((n, h) => n + h.records[c].l, 0);
  const po = seasons.filter(h => h.playoffs && h.playoffs.seeds.includes(c)).length, titles = seasons.filter(h => h.playoffs && h.playoffs.champ === c).length;
  const best = seasons.slice().sort((a, b) => b.records[c].w - a.records[c].w)[0];
  const riv = seasons.reduce((n, h) => h.riv && h.riv.team ? { w: n.w + h.riv.w, l: n.l + h.riv.l, team: h.riv.team } : n, { w: 0, l: 0, team: null });
  const honors = [];
  seasons.forEach(h => { const a = h.awards; if (!a) return; AWK.forEach(([k, l]) => { if (a[k] && a[k].team === c) honors.push(`${yy(h.year)} ${l}: ${a[k].name}`); }); (a.allnba || []).forEach((t, i) => t.forEach(x => { if (x.team === c) honors.push(`${yy(h.year)} All-NBA ${['1st', '2nd', '3rd'][i]}: ${x.name}`); })); });
  const tiles = [[seasons.length, 'Seasons'], [`${W}-${L}`, 'Record'], [po, 'Playoff trips'], [titles, titles === 1 ? 'Title' : 'Titles'], [best ? `${best.records[c].w}-${best.records[c].l}` : '—', best ? `Best, ${yy(best.year)}` : 'Best season'], [riv.team ? `${riv.w}-${riv.l}` : '—', riv.team ? `vs. the ${nick(riv.team)}` : 'Rivalry']];
  let h = `<section class="dy-fr"><p class="kicker">${esc(teamName(c))}</p><div class="dy-fr-tiles">${tiles.map(([v, l]) => `<div><b>${esc(String(v))}</b><span>${esc(l)}</span></div>`).join('')}</div>`;
  if (honors.length) h += `<p class="note"><b>Honors:</b> ${honors.slice(-8).map(esc).join(' · ')}</p>`;
  // draft picks: who you took and where he is now
  const picks = s.players.filter(p => p.rookie && p.origin === c).sort((a, b) => b.rookie.year - a.rookie.year || a.rookie.slot - b.rookie.slot);
  if (picks.length) h += `<h3 class="dy-h">Your draft picks</h3><ul class="dy-picks">` + picks.slice(0, 16).map(p => { const r = rn(p), tag = HID() ? '' : r >= 80 ? ' <span class="dy-grade gA">Hit</span>' : r < 64 && s.year - p.rookie.year >= 2 ? ' <span class="dy-grade gF">Miss</span>' : ''; return `<li><span class="dy-pk-n">${p.rookie.year}<small>No. ${p.rookie.slot}</small></span>${pl(p, 26)}<span class="dy-pk-r">${chip(p)}${tag}</span><span class="note">${p.team === c ? 'With you' : p.team ? esc(nick(p.team)) : 'Free agent'}</span></li>`; }).join('') + `</ul>`;
  // trades, graded now: what you got against what you gave, by what those players are worth today
  const deals = (s.deals || []).slice().reverse();
  if (deals.length) {
    const now = id => s.players.find(p => p.id === id), worth = x => { const p = now(x[0]); return p ? Math.pow(Math.max(0, E.display(p) - 64), 1.35) : 0; };
    const pickW = ks => (ks || []).length * 6;
    h += `<h3 class="dy-h">Your trades, graded now</h3><ul class="dy-deals">` + deals.slice(0, 12).map(d => {
      const got = d.got.reduce((n, x) => n + worth(x), 0) + pickW(d.gotPicks), gave = d.sent.reduce((n, x) => n + worth(x), 0) + pickW(d.sentPicks), diff = got - gave, fresh = d.year === s.year;
      const g = fresh ? ['—', 'gN'] : diff >= 25 ? ['A', 'gA'] : diff >= 8 ? ['B', 'gB'] : diff > -8 ? ['C', 'gC'] : diff > -25 ? ['D', 'gD'] : ['F', 'gF'];
      const who = xs => xs.map(x => { const p = now(x[0]); return `${esc(x[1])} <small>${HID() ? '' : x[2]}${p ? (HID() ? '' : ` → ${E.display(p)}`) : ', retired'}</small>`; }).join(', ');
      return `<li><span class="dy-grade ${g[1]}">${g[0]}</span><div><b>${yy(d.year)}${d.phase === 'deadline' ? ' deadline' : ''}, with the ${esc(nick(d.with))}</b><span class="note">Got ${who(d.got) || ''}${d.gotPicks && d.gotPicks.length ? `${d.got.length ? ' + ' : ''}${d.gotPicks.length} pick${d.gotPicks.length > 1 ? 's' : ''}` : ''}${!d.got.length && !(d.gotPicks || []).length ? 'cap relief' : ''}</span><span class="note">Gave ${who(d.sent) || ''}${d.sentPicks && d.sentPicks.length ? `${d.sent.length ? ' + ' : ''}${d.sentPicks.length} pick${d.sentPicks.length > 1 ? 's' : ''}` : ''}</span></div></li>`;
    }).join('') + `</ul><p class="note">Graded by what the players are rated today (the rating when traded → now), with each pick counted the same. A trade made this season is too new to grade.</p>`;
  }
  // leaders, from the seasons this save has recorded
  const tot = {};
  (s.mine || []).filter(m => m.team === c).forEach(m => m.lines.forEach(([id, name, gp, pts, reb, ast]) => { const t = tot[id] || (tot[id] = { name, gp: 0, pts: 0, reb: 0, ast: 0, yrs: 0 }); t.gp += gp; t.pts += pts * gp; t.reb += reb * gp; t.ast += ast * gp; t.yrs++; }));
  const lead = (k, l) => { const x = Object.values(tot).sort((a, b) => b[k] - a[k])[0]; return x && x[k] > 0 ? `<div><span>${l}</span><b>${esc(x.name)}</b><small>${Math.round(x[k]).toLocaleString()}</small></div>` : ''; };
  if (Object.keys(tot).length) h += `<h3 class="dy-h">Franchise leaders</h3><div class="dy-leaders">${lead('pts', 'Points')}${lead('reb', 'Rebounds')}${lead('ast', 'Assists')}${lead('gp', 'Games')}</div><p class="note">Totals from the estimated stat lines, for seasons played since this feature started.</p>`;
  return h + `</section>`;
}

/* ---------- trades ---------- */
function finderHTML(s) {
  const open = s.phase === 'deadline' || (s.phase === 'offseason' && !E.draftOn(s));
  if (!open) return `<div class="callout">Trades open after the draft and at the midseason deadline.</div>`;
  return `<div class="dy-decide"><p class="kicker">Trade finder</p><p class="note">Pick a goal and get deals their GMs would accept, cheapest for you first.</p><div class="dy-go dy-find">${['PG', 'SG', 'SF', 'PF', 'C'].map(x => `<button class="btn" type="button" data-find="upgrade:${x}">Better ${x}</button>`).join('')}<button class="btn" type="button" data-find="young">Get younger</button><button class="btn" type="button" data-find="picks">Veterans for picks</button><button class="btn" type="button" data-find="cap">Clear cap space</button></div><div id="find-out"></div></div>`;
}
function bindFinder(s) {
  $('content').querySelectorAll('[data-find]').forEach(b => b.onclick = () => {
    $('content').querySelectorAll('[data-find]').forEach(x => x.classList.toggle('on', x === b));
    const out = $('find-out'); out.innerHTML = '<p class="note">Calling around the league…</p>';
    setTimeout(() => { const res = E.tradeFinder(s, b.dataset.find);
      out.innerHTML = res.length ? res.map((o, i) => `<div class="dy-dec"><div>${offerLine(s, o)}</div><div class="dy-go"><button class="btn red" type="button" data-fdo="${i}">Make the trade</button></div></div>`).join('') : '<p class="note">No deal for that works for both teams right now. Try another goal, or wait for the deadline.</p>';
      out.querySelectorAll('[data-fdo]').forEach(x => x.onclick = () => { const o = res[+x.dataset.fdo]; if (confirm('Make this trade?')) action(o.pay ? E.makePackage(s, o) : E.acceptOffer(s, o)); }); }, 30);
  });
}
function renderTrades() {
  const s = state, c = s.user;
  const partners = Object.entries(s.teams).filter(([k]) => k !== c).sort((a, b) => a[1].name.localeCompare(b[1].name));
  $('content').innerHTML = finderHTML(s) + `<h3 class="dy-h">Build your own</h3><p class="note">Players and picks. Both sides must pass salary matching and the apron rules; their GM weighs talent, age, contract, payroll and what the picks project to be worth (rebuilding teams like picks more). Trades are open after the draft and again at the midseason deadline.</p>` +
    (E.tpesOf(s, c).length ? `<p class="note">Your trade exceptions: ${E.tpesOf(s, c).map(x => `${money(x.amt)} (${esc(x.from)})`).join(', ')}. They're used automatically when a deal needs one.</p>` : '') + `<label class="dy-form">Trade with <select id="partner">${partners.map(([k, t]) => `<option value="${k}">${esc(t.name)}</option>`).join('')}</select></label>` +
    `<div class="dy-two"><div class="panel dy-pad"><h3 class="dy-h">You send</h3><div id="out" class="dy-choices"></div></div><div class="panel dy-pad"><h3 class="dy-h">You get</h3><div id="in" class="dy-choices"></div></div></div>` +
    `<div class="callout" id="trade-impact" hidden></div><div class="dy-go"><button class="btn red" id="evaluate" type="button" ${s.phase !== 'offseason' && s.phase !== 'deadline' ? 'disabled' : ''}>Ask their GM</button><button class="btn" id="execute" type="button" disabled>Make the trade</button></div><p id="trade-verdict" role="status"></p>`;
  const choices = t => E.roster(s, t).sort((a, b) => E.impact(b) - E.impact(a)).map(p => `<label class="dy-pick"><input type="checkbox" value="${esc(p.id)}">${face(p, 24)}<span class="nm">${esc(p.name)}</span>${chip(p)}<span class="note">${money(p.salary)} · ${yrsLeft(p)}</span></label>`).join('') +
    (() => { const pk = E.ownedPicks(s, t).filter(x => E.tradablePick(s, t, `${x.year}-${x.round}-${x.orig}`)); return pk.length ? `<p class="kicker dy-pk">Draft picks</p>` + pk.map(x => `<label class="dy-pick"><input type="checkbox" value="pick:${x.year}-${x.round}-${x.orig}"><span class="pill${x.round === 1 ? ' dy-p1' : ''}">${x.year} ${x.round === 1 ? '1st' : '2nd'}</span><span class="nm">${x.orig === t ? 'Own' : 'From the ' + esc(nick(x.orig))}</span></label>`).join('') : ''; })();
  const ids = id => [...$(id).querySelectorAll('input:checked')].map(n => n.value);
  const draw = () => { $('out').innerHTML = choices(c); $('in').innerHTML = choices($('partner').value); $('execute').disabled = true; $('trade-verdict').textContent = ''; $('trade-impact').hidden = true; };
  draw(); $('partner').onchange = draw;
  $('out').onchange = $('in').onchange = () => { $('execute').disabled = true; $('trade-verdict').textContent = ''; $('trade-impact').hidden = true; };
  $('evaluate').onclick = () => {
    const pt = $('partner').value, r = E.evaluateTrade(s, c, pt, ids('out'), ids('in'));
    $('trade-verdict').textContent = r.why; $('execute').disabled = !r.ok;
    const side = (who, x, pay) => x && x.rule ? `<li><b>${esc(who)}</b>: send ${money(x.os)}, take back ${money(x.ins)}${x.allowed < 1e6 ? ` (most allowed ${money(x.allowed)})` : ''}. <span class="note">${esc(x.rule)}.</span>${pay != null ? ` Payroll ${money(pay)} → <b>${money(x.after)}</b>.` : ''}${x.os - x.ins > .5 && x.after > E.limits(s.year).cap ? ` <span class="note">Creates a ${money(Math.min(x.os - x.ins, x.big || x.os - x.ins))} trade exception.</span>` : ''}</li>` : '';
    if (r.legal || (r.aa && r.aa.rule)) { $('trade-impact').hidden = false; $('trade-impact').innerHTML = `<p class="kicker">Salary math</p><ul class="dy-sal">${side('You', r.aa, E.payroll(s, c))}${side(nick(pt), r.bb, E.payroll(s, pt))}</ul>${r.aa && r.aa.hard ? `<p class="note">This hard-caps you at ${money(r.aa.hard)}.</p>` : ''}`; }
  };
  $('execute').onclick = () => action(E.trade(s, c, $('partner').value, ids('out'), ids('in')));
  bindFinder(s);
}

/* ---------- free agency ---------- */
let mkShow = 25, mkFits = true, mkKind = '', mkSort = 'best';
// his last season, in a line: the save's own season (estimated from ratings) or, before there is one, his real 2025-26
function lastLine(s, p) {
  const l = s.lines && s.lines[p.id], h = s.history.filter(x => x.records && Object.keys(x.records).length).at(-1);
  if (l && h) return { label: yy(h.year), pts: l[2], reb: l[3], ast: l[4], gp: l[0], min: l[1], est: true };
  const r = RAW.get(p.id);
  if (r && r.ppg != null) return { label: '2025-26', pts: r.ppg, reb: r.rpg, ast: r.apg, gp: r.gp, min: r.mpg };
  return null;
}
const lineText = L => L ? `${L.label}: ${(+L.pts).toFixed(1)} pts, ${(+L.reb).toFixed(1)} reb, ${(+L.ast).toFixed(1)} ast${L.gp != null ? `, ${L.gp} games` : ''}${L.min != null ? `, ${Math.round(L.min)} min` : ''}${L.est ? ' (est.)' : ''}` : 'No NBA stats last season';
// how many other teams could sign him at about his value, in words
const interest = (s, p) => { const n = E.suitors(s, p); return n === 0 ? '<span class="dy-heat h0">No market yet</span>' : n <= 3 ? `<span class="dy-heat h1">${n} team${n === 1 ? '' : 's'} could sign him</span>` : n <= 9 ? `<span class="dy-heat h2">${n} teams interested</span>` : '<span class="dy-heat h3">Strong market</span>'; };
function renderMarket() {
  const s = state, c = s.user, open = s.phase === 'offseason';
  if (open && !E.draftOn(s) && s.faSeen !== s.year) { s.faSeen = s.year; persist(); renderNext(); }
  const own = s.players.filter(p => !p.team && p.rights === c && !p.twoWay).sort((a, b) => E.impact(b) - E.impact(a));
  const sheets = s.offers.filter(o => o.owner === c || o.bidder === c);
  let html = '';
  if (!open) html += `<div class="callout">Free agency opens with the next offseason.</div>`;
  if (sheets.length) html += `<h3 class="dy-h">Offer sheets</h3>` + sheets.map(o => { const p = s.players.find(x => x.id === o.player); return `<div class="callout">${pl(p, 22)} · ${money(o.salary)} a year for ${o.years} years · decide by day ${o.expires}${o.owner === c ? `<div class="dy-go"><button class="btn red" data-match="${esc(o.player)}" type="button">Match</button><button class="btn" data-decline="${esc(o.player)}" type="button">Let him go</button></div>` : ' · waiting on his team'}</div>`; }).join('');
  html += decisionsHTML(s) + roomHTML(s);
  html += `<h3 class="dy-h">Your free agents</h3>` + (own.length ? `<p class="note">You hold their rights, so you can go over the cap to keep them. Each carries a cap hold until you re-sign him or let him go.</p>` +
    table(['Player', 'Age', 'Rating', 'Hold', 'Asking', ''], own.map(p => `<tr><td>${pl(p, 22)}${p.rfa ? ` <span class="pill" title="${p.qoMade ? `Qualifying offer: ${money(p.qo)}` : 'Restricted'}">RFA${p.qoMade ? ' · QO ' + money(p.qo) : ''}</span>` : ''}</td><td>${p.age}</td><td>${chip(p)}</td><td>${money(p.hold || 0)}</td><td>${money(E.ask(s, p, c, defYrs(p)))}<span class="note dy-optn">${defYrs(p)} yr${defYrs(p) === 1 ? '' : 's'}</span></td><td><button class="btn red" type="button" data-offer="${esc(p.id)}" ${open ? '' : 'disabled'}>Negotiate</button> <button class="btn" type="button" data-renounce="${esc(p.id)}" ${open ? '' : 'disabled'}>Let go</button></td></tr>`)) : '<p class="note">None left to decide on.</p>');
  // the market at a glance: the best one out there, the best value you can afford, and what you have to spend
  if (open && !E.draftOn(s)) {
    const st = E.marketStage(s), fas = s.players.filter(p => !p.team && p.rights !== c && !p.twoWay), best = fas.slice().sort((x, y) => E.impact(y) - E.impact(x))[0];
    const fit = signable(s).filter(p => p.rights !== c && E.display(p) >= 70), val = fit.sort((x, y) => (E.display(y) - 60) / Math.max(2, E.ask(s, y, c, defYrs(y))) - (E.display(x) - 60) / Math.max(2, E.ask(s, x, c, defYrs(x))))[0];
    const room = Math.max(0, E.limits(s.year).cap - E.capUsed(s, c)), spots = Math.max(0, 15 - E.roster(s, c).length), rfaN = fas.filter(p => p.rfa).length;
    const card = (k, p, big, sub) => p ? `<button type="button" class="dy-spot" data-card="${esc(p.id)}"><span class="kicker">${k}</span><span class="dy-spot-m">${face(p, 40)}<span><b>${esc(p.name)}</b><small>${esc(p.pos)} · age ${p.age} · ${E.display(p)}${p.rfa ? ' · restricted' : ''}</small></span></span><span class="dy-spot-big">${big}</span>${sub ? `<small>${sub}</small>` : ''}</button>` : '';
    html += `<div class="dy-market-head"><p class="kicker">Free agency · ${esc(st.label)}${st.drop ? ` · prices down ${st.drop}%` : ''}${st.next ? ` · next: ${esc(st.next.label)}` : ''}</p><div class="dy-spots">` +
      card('Best available', best, money(E.ask(s, best, c, defYrs(best))), interest(s, best)) + card('Best value you can sign', val, money(val ? E.ask(s, val, c, defYrs(val)) : 0), val ? interest(s, val) : '') +
      `<div class="dy-spot"><span class="kicker">Your room</span><span class="dy-spot-big">${money(room)}</span><small>${spots} open spot${spots === 1 ? '' : 's'} · ${E.roster(s, c).length} under contract${room < 3 ? ' · over the cap: your mid-level exception and minimum deals still work' : ''}</small></div></div>` +
      `<details class="dy-howrfa"><summary>How restricted free agency works${rfaN ? ` (${rfaN} on the market)` : ''}</summary><ol><li>When a rookie-scale deal (or a two-way) ends, his team can give him a <b>qualifying offer</b>: one year at 125% of his last salary. That makes him a <b>restricted</b> free agent.</li><li>Any other team can sign him to an <b>offer sheet</b> (two years or more). His team then has two market days to <b>match</b> it and keep him on those terms, or let him go.</li><li>If nobody signs him by the season, he can take the qualifying offer and play one year, then he's unrestricted.</li><li>Your own restricted free agents: decide on their qualifying offers on the Desk; when someone signs one to an offer sheet, you'll be asked to match. Without a qualifying offer he's unrestricted.</li></ol></details></div>`;
  }
  html += `<h3 class="dy-h">On the market</h3><div class="dy-form"><label>Search <input id="search" type="search" value="${esc(mkFilter)}" placeholder="Player name"></label><label><input type="checkbox" id="fits" ${mkFits ? 'checked' : ''}> Only players I can sign now</label>${E.roster(s, c).length < 14 && open ? `<button class="btn" type="button" id="fill">Fill to 14 at the minimum</button>` : ''}</div>` +
    `<div class="chips dy-mkchips" role="group" aria-label="Filter">${[['', 'Everyone'], ['ufa', 'Unrestricted'], ['rfa', 'Restricted'], ['PG', 'PG'], ['SG', 'SG'], ['SF', 'SF'], ['PF', 'PF'], ['C', 'C']].map(([v, l]) => `<button type="button" data-mk="${v}" aria-pressed="${mkKind === v}">${l}</button>`).join('')}<label class="dy-mksort">Sort <select id="mksort"><option value="best"${mkSort === 'best' ? ' selected' : ''}>Best players</option><option value="pts"${mkSort === 'pts' ? ' selected' : ''}>Most points last season</option><option value="cheap"${mkSort === 'cheap' ? ' selected' : ''}>Cheapest ask</option></select></label></div><div id="pool"></div>`;
  $('content').innerHTML = html;
  const pool = () => {
    const q = $('search').value.toLowerCase(); mkFilter = $('search').value;
    const ok = mkFits ? new Set(signable(s).map(p => p.id)) : null;
    const kindOk = p => !mkKind || (mkKind === 'rfa' ? p.rfa : mkKind === 'ufa' ? !p.rfa : p.pos === mkKind);
    const pts = p => { const L = lastLine(s, p); return L ? +L.pts : -1; }, cost = p => E.ask(s, p, c, quickYears(s, p));
    const by = mkSort === 'pts' ? (a, b) => pts(b) - pts(a) : mkSort === 'cheap' ? (a, b) => cost(a) - cost(b) || E.impact(b) - E.impact(a) : (a, b) => E.impact(b) - E.impact(a);
    const all = s.players.filter(p => !p.team && p.rights !== c && !p.twoWay && p.name.toLowerCase().includes(q) && (!ok || ok.has(p.id)) && kindOk(p)).sort(by), list = all.slice(0, mkShow);
    if (!all.length) { $('pool').innerHTML = `<p class="note">${!mkFits ? 'No one matches.' : E.roster(state, state.user).length >= 15 ? `Your roster is full (${E.roster(state, state.user).length} of 15), so you can't sign anyone. Waive or trade a player to open a spot, or tap Everyone to browse.` : 'Nobody you can afford at his asking price right now. Fill open spots at the minimum, clear cap room, or advance the market a day and watch prices drop.'}</p>`; return; }
    $('pool').innerHTML = `<ul class="dy-fa">${list.map(p => { const y = quickYears(s, p), a = E.ask(s, p, c, y); return `<li>${face(p, 40)}<div class="dy-fa-who"><button type="button" class="dy-fa-n" data-card="${esc(p.id)}">${esc(p.name)}</button><span class="note">${esc(p.pos)} · age ${p.age}${p.rfa ? ` · <span class="pill up" title="Restricted: the ${esc(nick(p.rights))} can match any offer sheet">RFA · ${esc(nick(p.rights))} can match</span>` : ''}</span><span class="dy-fa-st">${esc(lineText(lastLine(s, p)))}</span><span class="dy-int">${interest(s, p)}</span></div>${chip(p)}<div class="dy-fa-ask"><b>${money(a)}</b><small>× ${y} yr${y === 1 ? '' : 's'}</small></div><button class="btn${ok && ok.has(p.id) ? ' red' : ''}" type="button" data-offer="${esc(p.id)}" ${open ? '' : 'disabled'}>${p.rfa ? 'Offer sheet' : 'Negotiate'}</button></li>`; }).join('')}</ul>` +
      (all.length > list.length ? `<p><button class="btn" type="button" id="more">Show more (${all.length - list.length} left)</button></p>` : '') +
      `<p class="note">Asking prices fall through free agency, 2% a market day. Players often take less than they ask, most of all your own free agents; offer what you like and they'll sign or counter. A restricted free agent's team gets two days to match.</p>`;
    if ($('more')) $('more').onclick = () => { mkShow += 25; pool(); };
  };
  $('content').querySelectorAll('[data-mk]').forEach(b => b.onclick = () => { mkKind = b.dataset.mk; mkShow = 25; $('content').querySelectorAll('[data-mk]').forEach(x => x.setAttribute('aria-pressed', x === b)); pool(); });
  $('mksort').onchange = e => { mkSort = e.target.value; mkShow = 25; pool(); };
  pool(); $('search').oninput = () => { mkShow = 25; pool(); }; $('fits').onchange = e => { mkFits = e.target.checked; mkShow = 25; pool(); };
  if ($('fill')) $('fill').onclick = () => action(E.autofill(s, c));
  bindDecisions();
  $('content').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.card) return openCard(b.dataset.card);
    if (b.dataset.offer) return openCard(b.dataset.offer, 'offer');
    if (b.dataset.match) action(E.resolve(s, b.dataset.match, true));
    if (b.dataset.decline) action(E.resolve(s, b.dataset.decline, false));
    if (b.dataset.renounce) { const p = s.players.find(x => x.id === b.dataset.renounce); if (confirm(`Let ${p.name} go? His ${money(p.hold || 0)} cap hold comes off and any team can sign him.`)) action(E.renounce(s, c, p.id)); }
  };
}
// The offer form, inside a free agent's card: his ask for each length, your number, how it would land, and his counter
const defYrs = p => p.age < 28 ? 3 : p.age < 32 ? 2 : 1;
function offerPane(p) {
  const s = state, c = s.user, def = defYrs(p), max = p.rights === c && p.tenure >= 3 ? 5 : 4, minY = p.rfa && p.rights && p.rights !== c ? 2 : 1;
  const yrs = Array.from({ length: max }, (_, i) => i + 1).filter(y => y >= minY);
  return `<div class="dy-asks">${yrs.map(y => `<button type="button" class="dy-ask${y === Math.max(def, minY) ? ' on' : ''}" data-y="${y}"><b>${y} yr${y > 1 ? 's' : ''}</b><span>asks ${money(E.ask(s, p, c, y))}</span></button>`).join('')}</div>
    <div class="dy-offer"><label>Your offer, a year ($M) <input id="o-sal" type="number" min="0" step="0.1" value="${Math.ceil(E.ask(s, p, c, Math.max(def, minY)) * 0.9 * 10) / 10}"></label><input id="o-yrs" type="hidden" value="${Math.max(def, minY)}"></div>
    <div class="dy-read" id="o-read"></div><p class="note" id="o-pv"></p>
    <div class="dy-go"><button class="btn red" type="button" id="o-go">${p.rights === c ? 'Offer to re-sign him' : 'Make the offer'}</button><button class="btn" type="button" id="o-ask">Meet his ask</button></div>
    <div id="o-counter"></div>
    <p class="note">${p.rights === c ? 'Your own free agents give a discount to stay. ' : ''}Most players take less a year for more years: they want the guaranteed money. Veterans 31 and up give the most for length; a young player on the rise wants a shorter deal, or more to sign long.${p.rfa && p.rights !== c ? ` He's a restricted free agent: the ${esc(nick(p.rights))} get two days to match.` : ''}</p>`;
}
function bindOffer(p) {
  const s = state, c = s.user; if (!$('o-sal')) return;
  const yrs = () => Number($('o-yrs').value), sal = () => Number($('o-sal').value);
  const READ = { yes: ['He\'d sign this', 'ok'], close: ['Close: expect a counter', 'mid'], low: ['Too low to start talks', 'no'] };
  const pv = () => {
    const v = E.preview(s, c, p, sal(), yrs()), r = READ[v.read] || READ.low;
    $('o-read').innerHTML = v.ok ? `<span class="dy-meter ${r[1]}">${r[0]}</span>` : '';
    $('o-pv').textContent = v.ok ? `${money(v.total)} over ${yrs()} year${yrs() === 1 ? '' : 's'}, via ${v.route}. Payroll after: ${money(v.payroll)}.` : v.why;
    $('o-go').disabled = !v.ok || s.phase !== 'offseason';
  };
  $('cardBody').querySelectorAll('.dy-ask').forEach(b => b.onclick = () => { $('cardBody').querySelectorAll('.dy-ask').forEach(x => x.classList.toggle('on', x === b)); $('o-yrs').value = b.dataset.y; $('o-counter').innerHTML = ''; pv(); });
  $('o-sal').oninput = () => { $('o-counter').innerHTML = ''; pv(); }; pv();
  $('o-ask').onclick = () => { $('o-sal').value = Math.ceil(E.ask(s, p, c, yrs()) * 10) / 10; pv(); };
  const done = (r, y) => { $('card').close(); action(r.ok ? { why: p.rfa && p.rights !== c ? `Offer sheet sent to ${p.name}.` : `${p.name} signed: ${y} year${y === 1 ? '' : 's'}.` } : r); };
  $('o-go').onclick = () => {
    const y = yrs(), r = E.sign(s, c, p.id, sal(), y);
    if (r.counter) { $('o-counter').innerHTML = `<div class="callout"><b>${esc(r.why)}</b><div class="dy-go"><button class="btn red" type="button" id="o-take">Take it: ${money(r.counter.salary)} × ${r.counter.years}</button><button class="btn" type="button" id="o-walk">Keep talking</button></div></div>`;
      $('o-take').onclick = () => done(E.sign(s, c, p.id, r.counter.salary, r.counter.years), r.counter.years);
      $('o-walk').onclick = () => { $('o-counter').innerHTML = ''; $('o-sal').focus(); }; return; }
    done(r, y);
  };
}

// Extending a player in the last year of his deal: same feel as a free-agent offer
function extendPane(p) {
  const s = state, rs = !!p.rookieScale, def = rs ? (p.age <= 23 ? 5 : 4) : Math.max(1, Math.min(4, defYrs(p)));
  return `<p class="note">${rs ? `Rookie-scale extension. Sign him now, before the season starts, or he's a restricted free agent next summer. Up to five more years and ${money(E.rookieMax(s, p))} a year (${E.roseRule(s, p) ? '30% of the cap: he qualifies under the Rose Rule' : '25% of the cap, rising to 30% if he makes All-NBA this season'}).` : `He's signed through ${yy(s.year)}. Add years now and he never reaches free agency.`} No cap room needed.</p><div class="dy-asks">${(rs ? [2, 3, 4, 5] : [1, 2, 3, 4]).map(y => `<button type="button" class="dy-ask${y === def ? ' on' : ''}" data-y="${y}"><b>+${y} yr${y > 1 ? 's' : ''}</b><span>asks ${money(E.extAsk(s, p, y))}</span></button>`).join('')}</div>
    <div class="dy-offer"><label>Your offer, a year ($M) <input id="x-sal" type="number" min="0" step="0.1" value="${Math.ceil(E.extAsk(s, p, def) * 0.9 * 10) / 10}"></label><input id="x-yrs" type="hidden" value="${def}"></div>
    <div class="dy-read" id="x-read"></div><p class="note" id="x-pv"></p>
    <div class="dy-go"><button class="btn red" type="button" id="x-go">Offer the extension</button><button class="btn" type="button" id="x-ask">Meet his ask</button></div><div id="x-counter"></div>`;
}
function bindExtend(p) {
  const s = state, c = s.user; if (!$('x-sal')) return;
  const yrs = () => Number($('x-yrs').value), sal = () => Number($('x-sal').value);
  const READ = { yes: ['He\'d sign this', 'ok'], close: ['Close: expect a counter', 'mid'], low: ['Too low to start talks', 'no'] };
  const pv = () => { const v = E.extendPreview(s, c, p, sal(), yrs()), r = READ[v.read] || READ.low; $('x-read').innerHTML = v.ok ? `<span class="dy-meter ${r[1]}">${r[0]}</span>` : ''; $('x-pv').textContent = v.ok ? `${money(v.total)} over ${yrs()} more year${yrs() === 1 ? '' : 's'}, starting ${yy(s.year + 1)}.` : v.why; $('x-go').disabled = !v.ok; };
  $('cardBody').querySelectorAll('.dy-ask').forEach(b => b.onclick = () => { $('cardBody').querySelectorAll('.dy-ask').forEach(x => x.classList.toggle('on', x === b)); $('x-yrs').value = b.dataset.y; $('x-counter').innerHTML = ''; pv(); });
  $('x-sal').oninput = () => { $('x-counter').innerHTML = ''; pv(); }; pv();
  $('x-ask').onclick = () => { $('x-sal').value = Math.ceil(E.extAsk(s, p, yrs()) * 10) / 10; pv(); };
  const done = r => { $('card').close(); action(r); };
  $('x-go').onclick = () => { const r = E.extend(s, c, p.id, sal(), yrs());
    if (r.counter) { $('x-counter').innerHTML = `<div class="callout"><b>${esc(r.why)}</b><div class="dy-go"><button class="btn red" type="button" id="x-take">Take it: ${money(r.counter.salary)} × ${r.counter.years}</button><button class="btn" type="button" id="x-walk">Keep talking</button></div></div>`;
      $('x-take').onclick = () => done(E.extend(s, c, p.id, r.counter.salary, r.counter.years)); $('x-walk').onclick = () => { $('x-counter').innerHTML = ''; }; return; }
    done(r); };
}

/* ---------- player card ---------- */
function openCard(id, want) {
  const s = state, p = s.players.find(x => x.id === id); if (!p) return;
  const raw = RAW.get(p.id) || {}, sched = E.contractSchedule(p), r = E.display(p), pot = E.display({ o: (p.potential - 70) / 3.6, d: 0 });
  const over = `<div class="dy-facts">${(HID() ? [['Age', p.age], ['Expected games', avail(p) + ' of 82']] : [['Impact', (E.impact(p) >= 0 ? '+' : '') + E.impact(p).toFixed(1) + ' per 100'], ['Level', E.tier(p)], ['Ceiling', Math.max(r, pot)], ['Expected games', avail(p) + ' of 82']]).map(x => `<div><b>${esc(x[1])}</b><span>${esc(x[0])}</span></div>`).join('')}</div>` +
    (outNow(s, p) ? (o => `<p class="note"><span class="dy-out">Out</span> <b>${esc(o.what)}</b> · ${esc(o.when)} · ${o.missed} games missed this season.</p>`)(outNow(s, p)) : '') +
    (p.team === s.user && Number.isFinite(p.mood) ? `<p class="note"><b>Mood: ${p.wantsOut ? 'wants a trade' : esc(E.moodLabel(p.mood))}</b>${p.moodWhy && p.moodWhy.length ? ' · ' + esc(p.moodWhy.join(', ')) : ''}${E.traitOf(p) ? ' · ' + E.traitOf(p) : ''}.</p>` : '') +
    (s.lines && s.lines[p.id] ? (l => `<p class="note">${yy(s.history.at(-1).year)}: ${l[2].toFixed(1)} points, ${l[3].toFixed(1)} rebounds, ${l[4].toFixed(1)} assists in ${l[0]} games, ${Math.round(l[1])} minutes a night (estimated from his ratings).</p>`)(s.lines[p.id]) : '') +
    (raw.ppg != null ? `<p class="note">2025-26: ${raw.ppg} points, ${raw.rpg} rebounds, ${raw.apg} assists in ${raw.gp} games.</p>` : '');
  const con = p.team ? table(['Season', 'Salary'], sched.map((v, i) => `<tr><td>${yy(s.year + i)}</td><td>${money(v)}${optOf(p, s.year + i) ? ` <span class="note">${optOf(p, s.year + i) === 'PO' ? 'player option' : 'team option'}</span>` : ''}</td></tr>`).concat([`<tr class="tot"><td>Total</td><td>${money(sched.reduce((a, b) => a + b, 0))}</td></tr>`])) : `<p class="note">Free agent${p.rights ? `; the ${esc(nick(p.rights))} hold his rights (cap hold ${money(p.hold || 0)})` : ''}. Asking about ${money(E.ask(s, p, s.user))} a year.</p>`;
  $('cardBody').innerHTML = window.PCard ? PCard.html({
    face: face(p, 72), name: p.name, color: COLORS[p.team] || '#002244', team: esc(p.team ? teamName(p.team) : 'Free agent'),
    meta: [p.pos, `Age ${p.age}`],
    chips: [HID() ? null : [E.tier(p), ''], p.rfa ? [p.qoMade ? `Restricted · QO ${money(p.qo)}` : 'Restricted', 'tag'] : null, p.opt ? [optText(p), 'tag'] : null, p.rookie ? [`${p.rookie.year} draft, No. ${p.rookie.slot}`, 'tag'] : null, p.wantsOut && p.team === s.user ? ['Wants out', 'tag'] : null, p.rookieScale ? ['Rookie scale', 'tag'] : null].concat(honorChips(p)),
    head: [{ v: HID() ? '?' : r, l: 'Rating' }, { v: '$' + Math.round(p.salary) + 'M', l: p.team ? 'This season' : 'Last salary' }, { v: p.team ? yrsLeft(p) : 'FA', l: 'Contract' }],
    tab: want, tabs: [!p.team && !p.twoWay && s.phase === 'offseason' ? { id: 'offer', label: p.rights === s.user ? 'Re-sign' : 'Offer', html: offerPane(p) } : null, p.team === s.user && p.years === 1 && (s.phase === 'offseason' || s.phase === 'deadline') ? { id: 'extend', label: 'Extend', html: extendPane(p) } : null, p.team === s.user && (s.phase === 'deadline' || s.phase === 'offseason' && !E.draftOn(s)) ? { id: 'shop', label: 'Shop him', html: `<div id="shop-list"><p class="note">Calling around…</p></div>` } : null, p.team && p.team !== s.user && (s.phase === 'deadline' || s.phase === 'offseason' && !E.draftOn(s)) ? { id: 'get', label: 'Trade for him', html: `<div id="get-list"><p class="note">Asking the ${esc(nick(p.team))}…</p></div>` } : null, { id: 'overview', label: 'Overview', html: over }, { id: 'contract', label: 'Contract', html: con }]
  }) : `<h3>${esc(p.name)}</h3>${over}${con}`;
  $('card').showModal(); bindOffer(p); bindExtend(p);
  // the Shop tab fills in when it's opened (it asks all 30 teams)
  const shop = () => { const el = $('shop-list'); if (!el || el.dataset.done) return; el.dataset.done = 1; const offs = E.shopOffers(s, p.id);
    el.innerHTML = offs.length ? offs.map((o, i) => `<div class="dy-dec"><div>${offerLine(s, o)}</div><div class="dy-go"><button class="btn red" type="button" data-shop="${i}">Accept</button></div></div>`).join('') : `<p class="note">No team would make a deal for him that works for both sides right now.</p>`;
    el.querySelectorAll('[data-shop]').forEach(b => b.onclick = () => { $('card').close(); action(E.acceptOffer(s, offs[+b.dataset.shop])); }); };
  if (want === 'shop') shop();
  const getHim = () => { const el = $('get-list'); if (!el || el.dataset.done) return; el.dataset.done = 1; const offs = E.packagesFor(s, p.id, 3);
    el.innerHTML = offs.length ? offs.map((o, i) => `<div class="dy-dec"><div>${offerLine(s, o)}</div><div class="dy-go"><button class="btn red" type="button" data-get="${i}">Make the trade</button></div></div>`).join('') + `<p class="note">The cheapest packages they'd take, for you.</p>` : `<p class="note">Nothing you have gets this done right now.</p>`;
    el.querySelectorAll('[data-get]').forEach(b => b.onclick = () => { $('card').close(); action(E.makePackage(s, offs[+b.dataset.get])); }); };
  $('cardBody').addEventListener('click', e => { if (e.target.closest('[data-ctab="get"]')) setTimeout(getHim, 0); });
  $('cardBody').addEventListener('click', e => { if (e.target.closest('[data-ctab="shop"]')) setTimeout(shop, 0); });
  setTimeout(() => { const el = $('shop-list'); if (el && el.offsetParent) shop(); }, 0);
}
function bindCommon() {
  $('content').querySelectorAll('[data-card]').forEach(b => b.onclick = () => openCard(b.dataset.card));
  $('content').querySelectorAll('[data-go]').forEach(a => a.onclick = e => { e.preventDefault(); tab = a.dataset.go; render(); });
}

/* ---------- wiring ---------- */
// award voting uses the weights fitted to the betting market each day (the NBA Hub's award races), when they load
fetch('../nba/data/award_weights.json', { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).then(d => { if (d && window.Awards) Awards.setWeights(d.weights); }).catch(() => {});
$('tabs').onclick = e => { const a = e.target.closest('[data-tab]'); if (a) { e.preventDefault(); tab = a.dataset.tab; render(); } };
$('card').addEventListener('click', e => { if (e.target.closest('[data-close]')) $('card').close(); });
$('sandbox').onclick = () => switchTo(E.seed(PLAYERS, TEAMS));
// ---------- game settings ----------
// Everything that changes how the game plays, in one place. Most apply right away; injuries change in the offseason
// (before a season starts), and cap growth moves every season after this one.
const SETTINGS = [
  ['difficulty', 'Other GMs', [['easy', 'Easy', 'They take fair-ish trades, and free agents sign for less.'], ['normal', 'Normal', ''], ['hard', 'Hard', 'They want clear wins, and free agents hold out for more.']]],
  ['owner', 'Owner patience', [['patient', 'Patient', 'Misses cost 40% less job security, and he fires you only below 8.'], ['normal', 'Normal', 'He fires you below 15.'], ['demanding', 'Demanding', 'Misses cost 50% more, and he fires you below 25.']]],
  ['injuries', 'Injuries', [['normal', 'Normal', 'Players miss stretches, about 8 games an injury.'], ['fewer', 'Fewer', 'Half as many, and a little shorter.'], ['off', 'Off', 'Everyone stays healthy.']]],
  ['growth', 'Player development', [['steady', 'Steady', 'Players change slowly.'], ['normal', 'Normal', ''], ['wild', 'Boom or bust', 'Big jumps and big drops.']]],
  ['cap', 'Cap growth', [['slow', '3% a year', 'Money stays tight.'], ['normal', '5% a year', 'About the league\'s projection.'], ['fast', '8% a year', 'Room opens up fast, like 2016.']]],
  ['hide', 'Ratings', [[false, 'Shown', ''], [true, 'Hidden', 'Judge players by age, stats and contract. Prospects keep their scouting ranges.']]]];
const setOf = (s, k) => k === 'injuries' ? (s.injuries || 'normal') : k === 'hide' ? !!(s.settings && s.settings.hide) : ((s.settings && s.settings[k]) || 'normal');
function openSettings() {
  const s = state; if (!s) return;
  $('settingsBody').innerHTML = `<h2 class="dy-h2">Game settings</h2><p class="note">Change these any time. Injuries switch in the offseason; cap growth moves every season after this one.</p>` +
    SETTINGS.map(([k, label, opts]) => { const cur = setOf(s, k), lock = k === 'injuries' && s.phase !== 'offseason';
      return `<fieldset class="dy-set"><legend>${esc(label)}${lock ? ' <small>(changes in the offseason)</small>' : ''}</legend>${opts.map(([v, name, why]) => `<label class="dy-opt${String(cur) === String(v) ? ' on' : ''}"><input type="radio" name="set-${k}" value="${v}" ${String(cur) === String(v) ? 'checked' : ''} ${lock ? 'disabled' : ''}><span><b>${esc(name)}</b>${why ? `<small>${esc(why)}</small>` : ''}</span></label>`).join('')}</fieldset>`; }).join('') +
    `<div class="dy-go"><button class="btn red" type="button" data-close>Done</button></div>`;
  $('settingsBody').querySelectorAll('input[type=radio]').forEach(i => i.onchange = () => {
    const k = i.name.slice(4), v = i.value; s.settings = s.settings || {};
    if (k === 'injuries') s.injuries = v; else if (k === 'hide') s.settings.hide = v === 'true'; else { s.settings[k] = v; if (k === 'difficulty' && s.cpu) s.cpu = null; if (k === 'cap') s.settings.capFrom = s.year; }
    E.configure(s); persist(); render(); openSettings();
  });
  $('settingsBody').querySelector('[data-close]').onclick = () => $('settingsDlg').close();
  if (!$('settingsDlg').open) $('settingsDlg').showModal();
}
$('openSettings').onclick = openSettings;
$('handoff').onclick = $('load-handoff').onclick = loadExpansion;
$('user').onchange = e => { state.user = e.target.value; state.fired = false; state.trust = 60; state.goal = null; state.plan = null; state.cpu = null; action({ why: 'Now running the ' + state.teams[state.user].name + '.' }); };
$('save').onclick = () => { const url = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' })); const a = document.createElement('a'); a.href = url; a.download = `dynasty-${state.user}-${state.year}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
async function importSave(e) { try { const f = e.target.files[0]; if (!f) return; if (f.size > 5000000) throw Error('Save is too large.'); const s = E.validate(JSON.parse(await f.text()), PLAYERS); switchTo(s); } catch (err) { message('Could not import: ' + err.message); } e.target.value = ''; }
$('import').onchange = $('import-game').onchange = importSave;
try {
  const saved = localStorage.getItem(KEY); if (saved) state = E.migrate(E.validate(JSON.parse(saved), PLAYERS), PLAYERS);
  const has = !!localStorage.getItem(HAND); $('handoff').hidden = !has;
  // Coming straight from The 31st Franchise with nothing saved here yet: pick the team up right away
  // Coming straight from The 31st Franchise with a team newer than this save: pick it up (asking first if a save would be replaced)
  if (has) { try { const raw = JSON.parse(localStorage.getItem(HAND)); const fresh = raw && raw.version === 1 && raw.teams && raw.teams[raw.user] && (!state || (raw.ts && (state.handoffTs || 0) < raw.ts));
    if (fresh && (!state || confirm('Start Dynasty Mode with the team you just built? This replaces the Dynasty save in this browser.'))) { state = E.seed(PLAYERS, TEAMS, raw); state.handoffTs = raw.ts || 0; persist(); }
    else if (fresh && state) { state.handoffTs = raw.ts; persist(); } } catch (e) {} }
  if (has) $('start-note').textContent = 'Your expansion team is ready. Pick up where your first season left off, or take over any NBA team in a sandbox.';
} catch (e) { message('Your saved game couldn’t be loaded. Import a backup or start over.'); }
render();

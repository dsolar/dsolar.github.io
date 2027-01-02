// A league on a phone, walked through in a real browser on the demo league (it saves in the browser, so nothing here
// reaches anyone's league or the database):
//   1. the roster: the lineup starts on the first screen, long names fit, games played gives way to the stats that score
//   2. the matchup: both lineups side by side fit a small phone (360 px) without scrolling sideways
//   3. the week as a picture: the recap's "Share as a picture" draws the 1080 by 1350 image and offers to save it
// Screenshots of each step land in PAGE_SHOTS.
//
//   node tests/e2e/league-phone.mjs
import assert from "node:assert/strict";
import { start } from "./lib.mjs";

const site = await start(), done = [];
async function demo(sport, size) {
  const p = await site.open(`/fantasy/demo/?s=${sport}`, Object.assign({ phone: true }, size));
  await p.waitForFunction(() => document.body && !/Setting up the league/.test(document.body.innerText) && document.querySelector(".fk-tabbar"), null, { timeout: 45000 });
  return p;
}
const go = async (p, hash) => { await p.evaluate((h) => { location.hash = h; window.scrollTo(0, 0); }, hash); await p.waitForTimeout(900); };
const clean = (p, what) => { assert.deepEqual(p.errors, [], `${what}: a script threw`); assert.deepEqual([...new Set(p.missing)], [], `${what}: a file of the site's is missing`); };
async function walk(name, fn) {
  try { await fn(); done.push(name); console.log(`ok      ${name}`); }
  catch (e) { console.log(`FAILED  ${name}\n        ${String(e.message || e).split("\n").join("\n        ")}`); process.exitCode = 1; }
}

await walk("roster on a phone: the lineup starts on the first screen, names fit, no games-played column", async () => {
  const p = await demo("nba", { width: 375, height: 812 });
  await go(p, "#team/roster");
  const m = await p.evaluate(() => {
    const bar = document.querySelector(".fk-tabbar"), limit = bar ? bar.getBoundingClientRect().top : innerHeight;
    const rows = [...document.querySelectorAll("table.t.roster tbody tr")].filter((r) => !r.classList.contains("sec") && r.querySelector("td.nm .pn"));
    return {
      first: rows[0] ? Math.round(rows[0].getBoundingClientRect().top) : null,
      shown: rows.filter((r) => r.getBoundingClientRect().bottom <= limit).length,
      cut: [...document.querySelectorAll("table.t.roster td.nm .pn")].filter((e) => e.getClientRects().length && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent),
      gp: [...document.querySelectorAll("table.t.roster thead th")].some((th) => getComputedStyle(th).display !== "none" && /^G(P)?$/.test(th.textContent.trim())),
    };
  });
  await site.shot(p, "league-phone-roster");
  assert.ok(m.first != null && m.first < 600, `the first starter is ${m.first}px down`);
  assert.ok(m.shown >= 3, `only ${m.shown} starters show above the tab bar`);
  assert.deepEqual(m.cut, [], "names cut off");
  assert.ok(!m.gp, "games played still takes a column");
  clean(p, "roster");
  await p.context().close();
});

await walk("matchup on a 360 px phone: both lineups fit side by side", async () => {
  const p = await demo("nfl", { width: 360, height: 780 });
  await go(p, "#matchup");
  const over = await p.evaluate(() => [...document.querySelectorAll("table.t.vs")].map((t) => { const w = t.closest(".table-wrap") || t.parentElement; return w.scrollWidth - w.clientWidth; }));
  await site.shot(p, "league-phone-matchup");
  assert.ok(over.length > 0, "no head-to-head lineup on the page");
  assert.ok(over.every((x) => x <= 1), `a lineup runs past the screen by ${Math.max(...over)}px`);
  assert.ok(await site.sideways(p) <= 1, "the page scrolls sideways");
  clean(p, "matchup");
  await p.context().close();
});

await walk("the week as a picture: drawn, previewed and ready to save", async () => {
  const p = await demo("nba", { width: 390, height: 844 });
  await go(p, "#league/recap");
  await p.locator("[data-weekimg]").first().click();
  await p.locator(".wi-prev img").waitFor({ timeout: 20000 });
  const m = await p.evaluate(async () => {
    const img = document.querySelector(".wi-prev img"); if (!img.complete) await new Promise((r) => { img.onload = r; });
    const a = document.querySelector(".wi-acts a[download]");
    return { w: img.naturalWidth, h: img.naturalHeight, png: /^data:image\/png/.test(img.src), file: a ? a.getAttribute("download") : null, fits: img.getBoundingClientRect().width <= innerWidth };
  });
  await site.shot(p, "league-phone-picture");
  assert.equal(`${m.w}x${m.h}`, "1080x1350");
  assert.ok(m.png, "not a PNG");
  assert.match(m.file || "", /-week-\d+\.png$/, "no Save image link");
  assert.ok(m.fits, "the preview is wider than the screen");
  clean(p, "picture");
  await p.context().close();
});

await site.stop();
console.log(`\n${done.length} of 3 league phone walks passed.`);

// The draft room, walked through in a real browser the way someone at a draft would use it:
//   1. on a phone, a quick mock opens the room on the first tap, the draft starts and picks come in
//   2. on a laptop, an auction: on the block, then in person, where the commissioner records a sale
//   3. on a TV (1920 by 1080), TV mode shows the whole board with nothing to scroll
// Mock drafts save in the browser, and each walk gets its own fresh browser profile, so nothing here reaches anyone's
// saved draft or the database. Screenshots of each step land in PAGE_SHOTS.
//
//   node tests/e2e/draft-room.mjs
import assert from "node:assert/strict";
import { start } from "./lib.mjs";

const site = await start(), done = [];
const top = (p) => p.evaluate(() => ((document.querySelector(".dr-top .otc, .tv-otc") || {}).innerText || "").replace(/\s+/g, " ").trim());
const clean = async (p, what) => {
  assert.deepEqual(p.errors, [], `${what}: a script threw`);
  assert.deepEqual([...new Set(p.missing)], [], `${what}: a file of the site's is missing`);
  const over = await site.sideways(p); assert.ok(over <= 1, `${what}: scrolls sideways by ${over}px`);
};
const menu = async (p, act) => { await p.locator(".dr-top .acts details summary").click(); await p.locator(`[data-act="${act}"]`).click(); await p.waitForTimeout(500); };
// from the mock page to a seat in an auction's lobby
async function auction(size) {
  const p = await site.open("/fantasy/mock/", size);
  await p.getByText("Customize your draft").first().click();
  await p.locator("button", { hasText: /^Auction/ }).first().click();
  await p.getByText("Take your seat").first().click();
  await p.locator(".droom").waitFor({ timeout: 15000 });
  return p;
}
async function walk(name, fn) {
  try { await fn(); done.push(name); console.log(`ok      ${name}`); }
  catch (e) { console.log(`not ok  ${name}: ${String(e.message).split("\n").slice(0, 3).join(" | ")}`); console.log(`::error title=Draft room check::${name}: ${String(e.message).split("\n")[0]}`); process.exitCode = 1; }
}

try {
  await walk("phone: a quick mock opens on the first tap, and the draft runs", async () => {
    const p = await site.open("/fantasy/mock/", { width: 390, height: 844, phone: true });
    await p.getByText("Start a quick mock").first().click();
    await p.locator(".droom").waitFor({ timeout: 15000 });
    assert.match(await top(p), /Draft room is open/i);
    await clean(p, "the lobby"); await site.shot(p, "room.phone.1-lobby");
    await p.getByText("Start the draft").first().click();
    assert.match(await top(p), /Round 1, pick 1\b/);
    // the first pick comes in: a bot's, or the clock's for the seat we're in
    await p.waitForFunction(() => !/Round 1, pick 1\b|Draft room is open/i.test(((document.querySelector(".dr-top .otc") || {}).innerText || "").replace(/\s+/g, " ")), null, { timeout: 60000 });
    assert.match(await top(p), /pick [2-9]|your pick|you're up/i);
    await clean(p, "the live draft"); await site.shot(p, "room.phone.2-live");
    await p.context().close();
  });

  await walk("laptop: an auction, then in person with a sale recorded", async () => {
    const p = await auction({ width: 1366, height: 768 });
    assert.match(await p.locator(".dr-top .lg small").innerText(), /Auction, 10 teams, \$200 budgets/);
    await clean(p, "the auction lobby"); await site.shot(p, "room.laptop.1-auction-lobby");
    await p.getByText("Start the draft").first().click();
    await p.waitForFunction(() => /on the block|nominat/i.test((document.querySelector(".dr-top .otc") || {}).innerText || ""), null, { timeout: 30000 });
    await clean(p, "the live auction"); await site.shot(p, "room.laptop.2-auction-live");
    await menu(p, "inperson");
    assert.match(await top(p), /In-person auction.*Bid out loud.*0 of \d+ bought/i);
    assert.equal(await p.locator("#fk-ring").count(), 0, "no clock in person");
    await site.shot(p, "room.laptop.3-in-person");
    await p.locator("[data-sold]").first().click();
    await p.getByText("Record the sale").waitFor({ timeout: 5000 });
    assert.match(await p.locator("#fk-dlg").innerText(), /Sold: .*Record who won him and the price/s);
    await site.shot(p, "room.laptop.4-sold");
    await p.getByText("Record the sale").click(); await p.waitForTimeout(500);
    assert.match(await top(p), /1 of \d+ bought/);
    await clean(p, "the in-person auction");
    await p.context().close();
  });

  await walk("tv: TV mode shows the whole board at 1080p with nothing to scroll", async () => {
    const p = await auction({ width: 1920, height: 1080 });
    await p.getByText("Start the draft").first().click(); await p.waitForTimeout(800);
    await menu(p, "inperson");
    await p.locator("[data-sold]").first().click(); await p.getByText("Record the sale").click(); await p.waitForTimeout(400);
    await menu(p, "tv"); await p.locator(".droom.tv").waitFor({ timeout: 5000 }); await p.waitForTimeout(1200);
    assert.match(await top(p), /Live auction.*1 of \d+ bought/i);
    const fit = await p.evaluate(() => { const b = document.querySelector(".droom.tv .board"), r = b && b.getBoundingClientRect(); return { tall: document.documentElement.scrollHeight - innerHeight, board: r ? Math.round(r.bottom) : null, rows: document.querySelectorAll(".droom.tv .board tbody tr, .droom.tv .board .row").length }; });
    assert.ok(fit.tall <= 1, `the page is ${fit.tall}px taller than the TV`);
    assert.ok(fit.board && fit.board <= 1080, `the board ends at ${fit.board}px, past the bottom of the TV`);
    await clean(p, "TV mode"); await site.shot(p, "room.tv.1-auction");
    await p.context().close();
  });
} finally { await site.stop(); }
console.log(`\n${done.length} of 3 draft room walks passed.`);

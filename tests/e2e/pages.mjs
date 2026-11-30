// Page checks: every page on the site, opened in a real browser at a phone's width and a laptop's.
// A page fails if a script throws, one of the site's own files is missing, it comes up blank, or it scrolls sideways.
// Every page is checked signed out (see lib.mjs). Screenshots land in PAGE_SHOTS; the workflow keeps them for two weeks.
//
//   node tests/e2e/pages.mjs                 every page
//   node tests/e2e/pages.mjs /nba/ /pools/   just these
import fs from "node:fs";
import path from "node:path";
import { ROOT, start } from "./lib.mjs";

const SIZES = [{ name: "phone", width: 390, height: 844, phone: true }, { name: "laptop", width: 1280, height: 800 }];
// Folders of working files, not pages of the site.
const SKIP = [/^\/node_modules\//, /^\/src\//, /^\/supabase\//, /^\/extensions\//, /^\/tests\//, /^\/tools\//, /^\/docs\//];
// Known and accepted, each with its reason. Keep this short: an entry here is a check that isn't running.
const ALLOW = {
  // "/some-page/": { overflow: "why sideways scroll is fine here", blank: "why", errors: [/pattern/], missing: [/pattern/] },
};

function pages() {
  const out = [];
  const walk = (dir, url) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith(".")) continue;
      if (e.isDirectory()) { const u = `${url}${e.name}/`; if (!SKIP.some((re) => re.test(u))) walk(path.join(dir, e.name), u); }
      else if (e.name === "index.html") out.push(url);
    }
  };
  walk(ROOT, "/");
  return out.sort();
}

const site = await start(), want = process.argv.slice(2), list = want.length ? want : pages(), fails = [];
let checked = 0;
try {
  for (const url of list) for (const { name, ...size } of SIZES) {
    const allow = ALLOW[url] || {}, bad = [];
    let page;
    try {
      page = await site.open(url, size);
      await page.waitForTimeout(900);
      const over = await site.sideways(page), text = await page.evaluate(() => (document.body.innerText || "").trim().length);
      const errs = page.errors.filter((m) => !(allow.errors || []).some((re) => re.test(m))), miss = page.missing.filter((m) => !(allow.missing || []).some((re) => re.test(m)));
      if (errs.length) bad.push(`script error: ${errs[0].slice(0, 160)}${errs.length > 1 ? ` (and ${errs.length - 1} more)` : ""}`);
      if (miss.length) bad.push(`missing file: ${[...new Set(miss)].slice(0, 3).join(", ")}`);
      if (over > 1 && !allow.overflow) { const who = await site.culprits(page); bad.push(`scrolls sideways by ${over}px${who.length ? ` (${who.join("; ")})` : ""}`); }
      if (text < 40 && !allow.blank) bad.push(`came up blank (${text} characters of text)`);
      // part of the site's app: what makes it installable from any page, as one app with one icon
      const app = await page.evaluate(() => ({ man: (document.querySelector('link[rel="manifest"]') || {}).getAttribute?.("href") || null, icon: !!document.querySelector('link[rel="apple-touch-icon"]') }));
      if (app.man !== "/site.webmanifest" && !allow.app) bad.push(app.man ? `links its own app manifest (${app.man}), not the site's` : "isn't part of the site's app (no manifest link)");
      else if (!app.icon && !allow.app) bad.push("has no home screen icon (apple-touch-icon)");
      await site.shot(page, `${url === "/" ? "home" : url.replace(/^\/|\/$/g, "").replace(/\//g, "_")}.${name}`);
    } catch (e) { bad.push(`didn't load: ${String(e.message).split("\n")[0].slice(0, 160)}`); }
    if (page) await page.context().close();
    checked++;
    if (bad.length) { fails.push({ url, name, bad }); console.log(`not ok  ${url} (${name}): ${bad.join("; ")}`); }
    else console.log(`ok      ${url} (${name})`);
  }
} finally { await site.stop(); }

console.log(`\n${checked - fails.length} of ${checked} page checks passed (${list.length} pages, ${SIZES.length} sizes).`);
if (fails.length) { for (const f of fails) console.log(`::error title=Page check::${f.url} at ${f.name} width: ${f.bad.join("; ")}`); process.exit(1); }

// Shared by the browser checks in this folder: the site served from this checkout on localhost, and a Chrome to open
// it in. Calls off the site (sign-in, live scores, logos, fonts) are blocked, so a page is checked signed out and a run
// doesn't depend on anyone else's servers. Nothing here touches the live site or anyone's account.
//
// Needs playwright-core (npm i --no-save playwright-core) and Chrome. PW_CHROMIUM points at the browser; otherwise the
// one the machine already has is used.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const SHOTS = process.env.PAGE_SHOTS || "";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".txt": "text/plain", ".wasm": "application/wasm", ".mp3": "audio/mpeg" };

export async function start() {
  const { chromium } = require("playwright-core");
  const server = http.createServer((req, res) => {
    let file = path.join(ROOT, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end("not found"); }
    res.writeHead(200, { "content-type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const exe = process.env.PW_CHROMIUM || ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((f) => fs.existsSync(f));
  const browser = await chromium.launch(exe ? { executablePath: exe, args: ["--no-sandbox"] } : {});
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

  // a page at a given size, in its own fresh browser profile (nothing saved carries from one to the next)
  async function open(url, { width = 1280, height = 800, phone = false } = {}) {
    const ctx = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, reducedMotion: "reduce" });
    await ctx.route((u) => !u.href.startsWith(base), (r) => r.abort());
    const page = await ctx.newPage();
    page.errors = []; page.missing = []; page.width = width; page.height = height;
    page.on("pageerror", (e) => page.errors.push(e.message));
    page.on("response", (r) => { if (r.status() === 404 && r.url().startsWith(base)) page.missing.push(r.url().slice(base.length)); });
    page.on("dialog", (d) => d.dismiss().catch(() => {}));
    await page.goto(base + url, { waitUntil: "load", timeout: 30000 });
    return page;
  }
  // How far the page runs past the width it was given. Measured against that width, not the window's: a phone zooms
  // out to fit a page that's too wide, so the window's own width grows with the overflow and can't be the yardstick.
  const sideways = (page) => page.evaluate((w) => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - w, page.width);
  // What's sticking out: the outermost things whose right edge is past the page's width and that nothing clips or scrolls.
  const culprits = (page) => page.evaluate((w) => {
    const out = [];
    for (const el of document.querySelectorAll("body *")) {
      const b = el.getBoundingClientRect(); if (!b.width || b.right <= w + 1) continue;
      let par = el.parentElement, held = false;
      while (par && par !== document.body) { if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(par).overflowX)) { held = true; break; } par = par.parentElement; }
      if (held || out.some((o) => o.el.contains(el))) continue;
      out.push({ el, say: `<${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : ""}> ends at ${Math.round(b.right)}px${(el.innerText || "").trim() ? `, "${el.innerText.trim().replace(/\s+/g, " ").slice(0, 40)}"` : ""}` });
    }
    return out.slice(0, 3).map((o) => o.say);
  }, page.width);
  const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => {}); };
  const stop = async () => { await browser.close(); server.close(); };
  return { base, open, sideways, culprits, shot, stop };
}

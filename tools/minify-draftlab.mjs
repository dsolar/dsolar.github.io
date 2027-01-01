// Minifies Draft Lab's and Pools' scripts and stylesheets (fantasy-kit/ and fantasy/) in place, for the Pages deploy
// (.github/workflows/pages-deploy.yml). Only the deploy's copy is minified: the repo keeps the readable source, and
// the tests run against the source.
//
// Each file is minified on its own: nothing is bundled, and names at the top of a script are never renamed (the pages'
// scripts share globals such as window.FK and top-level functions). A file already minified (*.min.js, *.min.css) is
// skipped. A file that fails to minify, or whose minified script no longer parses, is left exactly as it was and named
// in the output.
//
//   node tools/minify-draftlab.mjs [--root DIR] [--hash FILE]
//     --root  the site's folder (default: the current folder)
//     --hash  also write a hash of every minified file (path and bytes) to FILE, so a deploy can tell whether the
//             minified code changed since the last one
//
// Needs esbuild (the deploy installs a pinned version outside the checkout and points NODE_PATH at it).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const root = path.resolve(opt("--root") || ".");
const hashOut = opt("--hash");
const DIRS = ["fantasy-kit", "fantasy"];

// esbuild from NODE_PATH (the deploy's install) or a normal resolve
const esbuild = (() => {
  const tries = [...(process.env.NODE_PATH || "").split(path.delimiter).filter(Boolean).map((d) => path.join(d, "esbuild")), "esbuild"];
  for (const t of tries) { try { return createRequire(import.meta.url)(t); } catch (e) { /* next */ } }
  console.error("esbuild isn't installed: npm i esbuild, and set NODE_PATH to its node_modules");
  process.exit(2);
})();

const files = [];
const walk = (dir) => {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f);
    else if (e.isFile() && /\.(m?js|css)$/.test(e.name) && !/\.min\.(js|css)$/.test(e.name)) files.push(f);
  }
};
for (const d of DIRS) walk(path.join(root, d));
files.sort();

let before = 0, after = 0;
const kept = [], hash = crypto.createHash("sha256");
for (const f of files) {
  const rel = path.relative(root, f).split(path.sep).join("/");
  const src = fs.readFileSync(f, "utf8");
  const css = f.endsWith(".css");
  let out;
  try {
    // no target: modern syntax stays as written; no format: a script stays a script (and a module a module)
    out = esbuild.transformSync(src, { loader: css ? "css" : "js", minify: true, legalComments: "none", charset: "utf8", sourcefile: rel }).code;
    // the minified script must still parse the same way: esbuild reads it back (it throws on a syntax error)
    if (!css) esbuild.transformSync(out, { loader: "js", sourcefile: rel });
    if (!out.trim() && src.trim()) throw new Error("came out empty");
  } catch (e) {
    kept.push(`${rel}: ${String(e.message || e).split("\n")[0]}`);
    out = src;
  }
  before += Buffer.byteLength(src);
  after += Buffer.byteLength(out);
  if (out !== src) fs.writeFileSync(f, out);
  hash.update(rel + "\0" + out + "\0");
}

const kb = (n) => `${Math.round(n / 1024).toLocaleString("en-US")} KB`;
console.log(`Minified ${files.length - kept.length} of ${files.length} files in ${DIRS.join(", ")}: ${kb(before)} to ${kb(after)} (${Math.round((1 - after / before) * 100)}% smaller).`);
for (const k of kept) console.log(`Left as written: ${k}`);
if (hashOut) fs.writeFileSync(hashOut, hash.digest("hex") + "\n");

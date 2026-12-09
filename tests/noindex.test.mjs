// Every page on the site stays out of search engines (see robots.txt): each served .html file must carry
// <meta name="robots" content="noindex">. Supabase email templates aren't pages, so they're skipped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SKIP = new Set([".git", "node_modules", "supabase"]);

function htmlFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...htmlFiles(path));
    else if (entry.name.endsWith(".html")) out.push(path);
  }
  return out;
}

test("every page carries a noindex robots tag", () => {
  const tag = /<meta[^>]+name=["']robots["'][^>]*content=["'][^"']*noindex/i;
  const missing = htmlFiles(ROOT)
    .filter((file) => !tag.test(readFileSync(file, "utf8")))
    .map((file) => relative(ROOT, file));
  assert.deepEqual(missing, [], "Pages missing <meta name=\"robots\" content=\"noindex\">:\n" + missing.join("\n"));
});

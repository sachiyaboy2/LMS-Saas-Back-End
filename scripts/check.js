/**
 * npm run check
 *
 * Syntax-check every JS file. The server has no build step, so this is the
 * closest analogue of "building". Run with: npm run check.
 */
import { execFile } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, relative, resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const dirs = ["src", "scripts"];
const ignore = new Set(["node_modules", ".git", ".uploads", "coverage", "uploads", "web"]);

async function files(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (ignore.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await files(full)));
    else if (entry.isFile() && entry.name.endsWith(".js")) out.push(full);
  }
  return out;
}

const all = [];
for (const dir of dirs) {
  const full = join(root, dir);
  try {
    await stat(full);
    all.push(...(await files(full)));
  } catch {
    console.warn(`[check] skipped missing dir: ${dir}`);
  }
}

// The root entry is src/index.js.
const entry = join(root, "src", "index.js");
if ((await stat(entry).catch(() => null)) && !all.includes(entry)) all.push(entry);

let failed = 0;
console.log(`[check] checking ${all.length} files`);
for (const file of all) {
  const relativeName = relative(root, file);
  try {
    await execFileAsync(process.execPath, ["--check", file]);
    console.log(`  ok    ${relativeName}`);
  } catch (error) {
    failed += 1;
    console.error(`  FAIL  ${relativeName}`);
    console.error(String(error.stderr || error.message).trim());
  }
}
console.log(failed ? `[check] ${failed} failure(s)` : `[check] all clean`);
process.exit(failed ? 1 : 0);

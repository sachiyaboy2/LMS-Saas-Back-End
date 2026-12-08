/**
 * npm run build
 *
 * The server has no bundling step. This script exists so the command the team
 * expects ("build") is available: it syntax-checks every file and, when the
 * front end is built, it is the place that additionally builds web/.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const script = fileURLToPath(new URL("./check.js", import.meta.url));
const check = spawnSync(process.execPath, [script], { stdio: "inherit" });
process.exit(check.status ?? 1);

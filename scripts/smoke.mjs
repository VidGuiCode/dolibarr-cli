#!/usr/bin/env node
/**
 * Build, pack, install and run the package exactly as a user would get it.
 *
 * The tests run against `src/`, but users get `dist/` from a tarball, and `dist/` is not
 * in git. This is the only check that sees what actually ships.
 *
 * Run through npm (`npm run smoke`), which supplies the path of its own CLI.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const windows = process.platform === "win32";
const npmCli = process.env.npm_execpath;
if (!npmCli) {
  console.error("Run this with: npm run smoke");
  process.exit(1);
}

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const tmp = mkdtempSync(join(tmpdir(), "dolibarr-cli-smoke-"));
const home = join(tmp, "home");
const app = join(tmp, "app");
mkdirSync(home);
mkdirSync(app);

/** Running npm's JS through node avoids npm.cmd, which Windows cannot spawn directly. */
function npm(...args) {
  return execFileSync(process.execPath, [npmCli, ...args], { encoding: "utf8" });
}

function check(ok, message) {
  if (!ok) throw new Error(message);
  console.log(`  ok  ${message}`);
}

try {
  // From scratch: a file left in dist/ by an older build would otherwise be shipped.
  npm("run", "clean");
  npm("run", "build");
  npm("pack", "--pack-destination", tmp);
  const tarball = `${pkg.name}-${pkg.version}.tgz`;
  check(existsSync(join(tmp, tarball)), `packed ${tarball}`);

  npm("install", "--prefix", app, "--no-audit", "--no-fund", join(tmp, tarball));
  const installed = join(app, "node_modules", pkg.name);
  const expected = ["LICENSE", "README.md", "dist", "package.json"];
  const contents = readdirSync(installed).filter((f) => f !== "node_modules").sort();
  check(contents.join() === expected.join(), `contains only ${expected.join(", ")}`);

  // The published tarball is what leaked in v0.1.0, so scan it and not only the sources.
  execFileSync(process.execPath, [resolve("scripts/scrub.mjs"), installed], { stdio: "inherit" });

  // The installed launcher, not dist/cli.js, so the bin entry and shebang are tested too.
  const bin = join(app, "node_modules", ".bin", windows ? "dolibarr.cmd" : "dolibarr");
  const env = { ...process.env, HOME: home, USERPROFILE: home, DOLIBARR_NO_UPDATE_CHECK: "1" };
  const run = (arg) =>
    execFileSync(windows ? `"${bin}"` : bin, [arg], { encoding: "utf8", env, shell: windows });

  check(run("--version").trim() === pkg.version, `dolibarr --version prints ${pkg.version}`);
  check(run("--help").includes("invoices"), "dolibarr --help lists commands");
  console.log("Smoke test passed.");
} catch (err) {
  console.error(`Smoke test failed: ${err.message}`);
  if (err.stdout) console.error(String(err.stdout));
  process.exitCode = 1;
} finally {
  rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
}

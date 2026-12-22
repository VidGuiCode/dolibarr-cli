#!/usr/bin/env node
/**
 * Fail when a personal value is about to be published.
 *
 * v0.1.0 had to be deleted because its tarball contained a real instance URL. This
 * matches PATTERNS, never the values themselves: listing what must not leak would leak it.
 * Anything that looks like a host, an email or an IP address is reported unless it is a
 * reserved placeholder or a public site this project really links to.
 *
 *   npm run scrub              every file git tracks or would add
 *   node scripts/scrub.mjs DIR every file under DIR (the smoke test passes the unpacked tarball)
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";

/** Public sites the docs and code link to. Add a host here only if any user may see it. */
const PUBLIC_HOSTS = new Set([
  "github.com",
  "api.github.com",
  "www.dolibarr.org",
  "docs.github.com",
  "json.schemastore.org",
]);

/** `test.com` is a stand-in address in long-standing test fixtures. */
const PLACEHOLDER_EMAIL_DOMAINS = new Set(["test.com"]);

/** Lockfiles are generated, and full of registry and funding URLs. */
const SKIPPED_FILES = new Set(["package-lock.json"]);

const URL_PATTERN = /\bhttps?:\/\/(?:[^\s/@"'`]+@)?([A-Za-z0-9.-]+\.[A-Za-z0-9-]+)/g;
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})\b/g;
const IPV4_PATTERN = /(?<![\d.])(\d{1,3}(?:\.\d{1,3}){3})(?![\d.])/g;

/** Domains RFC 2606 and RFC 6761 reserve, so they can never belong to anyone. */
function isReservedDomain(host) {
  return /(^|\.)(example\.(com|net|org)|example|test|invalid|localhost)$/.test(host);
}

/** Loopback, unspecified and the RFC 5737 documentation ranges. Private LANs do count. */
function isPlaceholderIp(ip) {
  return /^(127\.|0\.0\.0\.0$|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)/.test(ip);
}

function isIp(host) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
}

/**
 * @param {string} text
 * @returns {{ line: number, kind: string, value: string }[]}
 */
export function findPersonalValues(text) {
  const found = [];
  text.split("\n").forEach((content, i) => {
    const report = (kind, value) => found.push({ line: i + 1, kind, value });
    for (const [, raw] of content.matchAll(URL_PATTERN)) {
      const host = raw.toLowerCase();
      if (!isIp(host) && !isReservedDomain(host) && !PUBLIC_HOSTS.has(host)) report("URL", host);
    }
    for (const [email, rawDomain] of content.matchAll(EMAIL_PATTERN)) {
      const domain = rawDomain.toLowerCase();
      if (!isReservedDomain(domain) && !PLACEHOLDER_EMAIL_DOMAINS.has(domain)) {
        report("email", email);
      }
    }
    for (const [, ip] of content.matchAll(IPV4_PATTERN)) {
      if (!isPlaceholderIp(ip)) report("IP address", ip);
    }
  });
  return found;
}

function trackedFiles() {
  const out = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    encoding: "utf8",
  });
  return out.split("\0").filter((f) => f && existsSync(f));
}

function filesUnder(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

/** @returns {string[]} one human-readable line per finding; empty means clean */
export function scrubFiles(files) {
  return files
    .filter((f) => !SKIPPED_FILES.has(basename(f)))
    .flatMap((file) =>
      findPersonalValues(readFileSync(file, "utf8")).map(
        ({ line, kind, value }) => `${file}:${line}  ${kind}: ${value}`,
      ),
    );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = process.argv[2] ? filesUnder(process.argv[2]) : trackedFiles();
  const problems = files.length === 0 ? ["no files found to check"] : scrubFiles(files);
  if (problems.length > 0) {
    console.error("Scrub check failed. Replace these with placeholders such as erp.example.com:");
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log(`Scrub check passed (${files.length} files).`);
}

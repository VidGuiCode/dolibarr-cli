import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { loadConfig, saveConfig } from "../../src/core/config-store.js";

const posix = process.platform !== "win32";
const config = { baseUrl: "https://your-dolibarr.example.com", apiKey: "test-key" };

function modeOf(target: string): number {
  return fs.statSync(target).mode & 0o777;
}

describe.skipIf(!posix)("config file permissions", () => {
  let tmp: string;
  let configPath: string;
  const previous = process.env.DOLIBARR_CONFIG;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dolibarr-cli-config-"));
    configPath = path.join(tmp, "nested", "config.json");
    process.env.DOLIBARR_CONFIG = configPath;
  });

  afterEach(() => {
    if (previous === undefined) delete process.env.DOLIBARR_CONFIG;
    else process.env.DOLIBARR_CONFIG = previous;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("writes a new config file as 0600", () => {
    saveConfig(config);
    expect(modeOf(configPath)).toBe(0o600);
    expect(loadConfig()).toEqual(config);
  });

  it("tightens an existing config file on save", () => {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, "{}", { mode: 0o644 });
    fs.chmodSync(configPath, 0o644);
    saveConfig(config);
    expect(modeOf(configPath)).toBe(0o600);
  });

  it("tightens a config file left readable by an older version on load", () => {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(config));
    fs.chmodSync(configPath, 0o644);
    expect(loadConfig()).toEqual(config);
    expect(modeOf(configPath)).toBe(0o600);
  });

  it("does not change the mode of a folder chosen with DOLIBARR_CONFIG", () => {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.chmodSync(path.dirname(configPath), 0o755);
    saveConfig(config);
    expect(modeOf(path.dirname(configPath))).toBe(0o755);
  });
});

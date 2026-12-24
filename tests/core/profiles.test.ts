import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  createClient,
  currentInstance,
  loadConfig,
  loadStoredConfig,
  profilePrefix,
  resolveTarget,
  saveConfig,
  saveStoredConfig,
} from "../../src/core/config-store.js";
import { auditEntry } from "../../src/core/audit.js";
import { ValidationError } from "../../src/core/errors.js";
import { buildExplanation, renderExplanation } from "../../src/core/explain.js";
import { findDuplicate, readLedger, recordMovement } from "../../src/core/idempotency.js";
import {
  describeProfiles,
  getProfile,
  instanceId,
  normalizeBaseUrl,
  planRemoval,
  profileNames,
  selectProfile,
  setProfileFlag,
  validateProfileName,
  withActiveProfile,
  withProfile,
} from "../../src/core/profiles.js";
import type { StoredConfig } from "../../src/core/types.js";

const FLAT = { baseUrl: "https://main.example.com", apiKey: "main-key" };
const ACME = { baseUrl: "https://acme.example.com", apiKey: "acme-key" };
const STORED: StoredConfig = { ...FLAT, profiles: { acme: ACME } };

const ENV_KEYS = ["DOLIBARR_CONFIG", "DOLIBARR_PROFILE", "DOLIBARR_URL", "DOLIBARR_API_KEY"];
let tmp: string;
let configPath: string;
let savedEnv: Record<string, string | undefined>;

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dolibarr-cli-profiles-"));
  configPath = path.join(tmp, "config.json");
  process.env.DOLIBARR_CONFIG = configPath;
  setProfileFlag(undefined);
});

afterEach(() => {
  setProfileFlag(undefined);
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  vi.unstubAllGlobals();
});

function write(config: unknown): void {
  fs.writeFileSync(configPath, JSON.stringify(config));
}

describe("an existing single-instance config", () => {
  it("loads unchanged, with no migration written to disk", () => {
    write(FLAT);
    expect(loadConfig()).toEqual(FLAT);
    expect(JSON.parse(fs.readFileSync(configPath, "utf-8"))).toEqual(FLAT);
  });

  it("keeps its flat shape when saved", () => {
    saveConfig(FLAT);
    expect(JSON.parse(fs.readFileSync(configPath, "utf-8"))).toEqual(FLAT);
  });

  it("is the profile called default", () => {
    expect(getProfile(FLAT, "default")).toEqual(FLAT);
    expect(profileNames(FLAT)).toEqual(["default"]);
  });
});

describe("precedence: flag > env > active profile > default", () => {
  const all = { ...STORED, activeProfile: "active-one" };

  it("tests exactly the config init inputs with partial or full environment overrides", () => {
    write(STORED);
    process.env.DOLIBARR_URL = "https://env.example.com";
    expect(resolveTarget(ACME)).toEqual(ACME);
    process.env.DOLIBARR_API_KEY = "env-key";
    expect(resolveTarget(ACME)).toEqual(ACME);
    delete process.env.DOLIBARR_URL;
    expect(resolveTarget(ACME)).toEqual(ACME);
  });

  it("resolves each level in turn", () => {
    expect(selectProfile(STORED, {})).toEqual({ name: "default", source: "default" });
    expect(selectProfile(all, {})).toEqual({ name: "active-one", source: "active" });
    const env = { DOLIBARR_PROFILE: "env-one" };
    expect(selectProfile(all, env)).toEqual({ name: "env-one", source: "env" });
    setProfileFlag("flag-one");
    expect(selectProfile(all, env)).toEqual({ name: "flag-one", source: "flag" });
  });

  it("ignores a blank DOLIBARR_PROFILE", () => {
    expect(selectProfile(STORED, { DOLIBARR_PROFILE: "  " }).source).toBe("default");
  });

  it("lets DOLIBARR_URL and DOLIBARR_API_KEY override a profile, but never --profile", () => {
    write(STORED);
    process.env.DOLIBARR_URL = "https://env.example.com";
    process.env.DOLIBARR_API_KEY = "env-key";
    process.env.DOLIBARR_PROFILE = "acme";
    expect(resolveTarget().baseUrl).toBe("https://env.example.com");
    setProfileFlag("acme");
    expect(resolveTarget()).toEqual({ ...ACME, profile: "acme" });
  });

  it("does not send a profile's request with another instance's key", () => {
    write(STORED);
    process.env.DOLIBARR_API_KEY = "env-key";
    setProfileFlag("acme");
    expect(resolveTarget().apiKey).toBe("acme-key");
  });
});

describe("a profile that does not exist", () => {
  it("is an error from the flag, the environment and the saved active profile", () => {
    write(STORED);
    setProfileFlag("nope");
    expect(() => createClient()).toThrow(ValidationError);
    setProfileFlag(undefined);
    process.env.DOLIBARR_PROFILE = "nope";
    expect(() => createClient()).toThrow(/Saved profiles: default, acme/);
    delete process.env.DOLIBARR_PROFILE;
    write({ ...STORED, activeProfile: "gone" });
    expect(() => createClient()).toThrow(/"gone" does not exist/);
  });

  it("does not resolve names inherited from Object", () => {
    expect(getProfile({ profiles: {} }, "constructor")).toBeUndefined();
  });

  it("explains itself when only named profiles exist and none is active", () => {
    write({ profiles: { acme: ACME } });
    expect(() => createClient()).toThrow(/No profile is selected.*acme/);
  });
});

describe("saving", () => {
  it("writes to the selected profile and leaves the others alone", () => {
    write(STORED);
    setProfileFlag("acme");
    saveConfig({ ...ACME, apiKey: "rotated" });
    expect(loadStoredConfig()).toEqual({
      ...FLAT,
      profiles: { acme: { ...ACME, apiKey: "rotated" } },
    });
  });

  it("refuses to overwrite a config file it cannot parse", () => {
    fs.writeFileSync(configPath, "{broken");
    expect(() => saveConfig(FLAT)).toThrow(/not valid JSON/);
    expect(fs.readFileSync(configPath, "utf-8")).toBe("{broken");
  });

  it.skipIf(process.platform === "win32")("keeps the file owner-only", () => {
    saveStoredConfig(STORED);
    expect(fs.statSync(configPath).mode & 0o777).toBe(0o600);
  });
});

describe("managing profiles", () => {
  it("never exposes an API key in list rows", () => {
    const rows = describeProfiles(STORED);
    expect(JSON.stringify(rows)).not.toContain("-key");
    expect(rows.map((r) => [r.name, r.active])).toEqual([
      ["default", true],
      ["acme", false],
    ]);
  });

  it("refuses to remove the active profile while others remain", () => {
    expect(() => planRemoval(STORED, "default")).toThrow(/is active/);
    expect(() => planRemoval(withActiveProfile(STORED, "acme"), "acme")).toThrow(/is active/);
  });

  it("removes an inactive profile, and the last one", () => {
    expect(planRemoval(STORED, "acme")).toEqual(FLAT);
    expect(planRemoval({ activeProfile: "acme", profiles: { acme: ACME } }, "acme")).toEqual({});
  });

  it("does not mutate its input", () => {
    const before = structuredClone(STORED);
    withProfile(STORED, "other", ACME);
    planRemoval(STORED, "acme");
    expect(STORED).toEqual(before);
  });

  it("rejects unsafe names and URLs", () => {
    for (const bad of ["", " ", "a b", "__proto__", "-x", "a/b", "x".repeat(65)]) {
      expect(() => validateProfileName(bad), bad).toThrow(ValidationError);
    }
    expect(validateProfileName("acme-2.eu_x")).toBe("acme-2.eu_x");
    for (const bad of ["", "acme.example.com", "ftp://acme.example.com"]) {
      expect(() => normalizeBaseUrl(bad), bad).toThrow(ValidationError);
    }
    expect(normalizeBaseUrl("https://erp.example.com/dolibarr//")).toBe(
      "https://erp.example.com/dolibarr",
    );
  });
});

describe("telling instances apart", () => {
  it("identifies an instance by host and path, never by credentials", () => {
    expect(instanceId("https://ERP.example.com/doli/")).toBe("erp.example.com/doli");
    expect(instanceId("http://user:pass@erp.example.com")).toBe("erp.example.com");
    expect(instanceId("")).toBeUndefined();
  });

  it("names the profile only when it is not the default", () => {
    write(STORED);
    expect(currentInstance()?.label).toBe("main.example.com");
    expect(profilePrefix()).toBe("");
    setProfileFlag("acme");
    expect(currentInstance()?.label).toBe("acme.example.com (profile acme)");
    expect(profilePrefix()).toBe("[profile acme] ");
  });

  /** Invoice 42 on two servers is two different invoices. */
  it("does not treat the same payment on another instance as a duplicate", () => {
    const file = path.join(tmp, "ledger.json");
    const now = new Date("2026-01-02T00:00:00Z");
    recordMovement("invoices pay", "fp", now, file, "a.example.com");
    const records = readLedger(file);
    expect(findDuplicate(records, "fp", now, 30, "a.example.com")).toBeDefined();
    expect(findDuplicate(records, "fp", now, 30, "b.example.com")).toBeUndefined();
  });

  it("still blocks when either side's instance is unknown", () => {
    const now = new Date("2026-01-02T00:00:00Z");
    const old = { fingerprint: "fp", ts: now.toISOString(), command: "invoices pay" };
    expect(findDuplicate([old], "fp", now, 30, "a.example.com")).toBeDefined();
    expect(findDuplicate([{ ...old, instance: "a.example.com" }], "fp", now)).toBeDefined();
  });

  it("records the instance in the audit log and in --explain", () => {
    const entry = auditEntry("POST", "invoices", {}, "success", { instance: "a.example.com" });
    expect(entry.instance).toBe("a.example.com");
    const e = buildExplanation("invoices pay", "Pay", [], {}, { instance: "a.example.com" });
    expect(renderExplanation(e).join("\n")).toContain("Instance:       a.example.com");
  });

  it("sends the profile's own key to the profile's own host", async () => {
    write(STORED);
    setProfileFlag("acme");
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await createClient().get("status");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://acme.example.com/api/index.php/status");
    expect((init.headers as Record<string, string>).DOLAPIKEY).toBe("acme-key");
  });
});

import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import type { DolibarrConfig, StoredConfig } from "./types.js";
import { DolibarrApiClient } from "./api-client.js";
import { DolibarrConfigError } from "./errors.js";
import {
  DEFAULT_PROFILE,
  getProfile,
  instanceId,
  profileNames,
  requireProfile,
  selectProfile,
  withProfile,
} from "./profiles.js";

// The config file holds the API key: owner read/write only.
const CONFIG_DIR_MODE = 0o700;
const CONFIG_FILE_MODE = 0o600;

export function getConfigDir(): string {
  return path.join(os.homedir(), ".config", "dolibarr-cli");
}

export function getConfigPath(): string {
  if (process.env.DOLIBARR_CONFIG) {
    return process.env.DOLIBARR_CONFIG;
  }
  return path.join(getConfigDir(), "config.json");
}

export function getUpdateCachePath(): string {
  if (process.env.DOLIBARR_UPDATE_CACHE) {
    return process.env.DOLIBARR_UPDATE_CACHE;
  }
  return path.join(getConfigDir(), "update-check.json");
}

export function readJson<T = unknown>(filePath: string): T | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf-8")) as T;
  } catch {
    return null;
  }
}

export function writeJson(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf-8");
}

function restrictPermissions(targetPath: string, mode: number): void {
  if (process.platform === "win32") return;
  try {
    fs.chmodSync(targetPath, mode);
  } catch {
    // Some filesystems do not support POSIX permissions.
  }
}

// Config files written by older versions are readable by other users.
// Tighten them the next time the CLI reads them.
function tightenExistingConfig(configPath: string): void {
  if (process.platform === "win32") return;
  try {
    if ((fs.statSync(configPath).mode & 0o077) !== 0) {
      restrictPermissions(configPath, CONFIG_FILE_MODE);
    }
  } catch {
    // Ignore: the read below reports a missing or unreadable file.
  }
}

/** Parse the config file. Null when it is missing; `undefined` when it is unusable. */
function parseConfigFile(): StoredConfig | null | undefined {
  const configPath = getConfigPath();
  if (!fs.existsSync(configPath)) return null;
  tightenExistingConfig(configPath);
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(configPath, "utf-8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    return parsed as StoredConfig;
  } catch {
    return undefined;
  }
}

/** The whole config file, every profile included. Empty when there is nothing to read. */
export function loadStoredConfig(): StoredConfig {
  return parseConfigFile() ?? {};
}

/**
 * The whole config file, for a caller about to write it back.
 *
 * Unlike a read, this must not treat an unreadable file as an empty one: saving over it
 * would silently discard every other profile's API key.
 */
export function loadStoredConfigForUpdate(): StoredConfig {
  const stored = parseConfigFile();
  if (stored === undefined) {
    throw new DolibarrConfigError(
      `The config file at ${getConfigPath()} is not valid JSON, so it was left untouched.\n` +
        `  Fix it, or move it away and run: dolibarr config init`,
    );
  }
  return stored ?? {};
}

/**
 * Credentials for the selected profile, or null when nothing is configured.
 * A profile that was asked for by name but does not exist is an error, never a silent
 * fallback: falling back would run the command against a different company.
 */
export function loadConfig(): DolibarrConfig | null {
  const stored = loadStoredConfig();
  const { name, source } = selectProfile(stored);
  if (source === "default") return getProfile(stored, name) ?? null;
  return requireProfile(stored, name);
}

/** Save credentials to the selected profile, leaving every other profile alone. */
export function saveConfig(config: DolibarrConfig): void {
  const stored = loadStoredConfigForUpdate();
  saveStoredConfig(withProfile(stored, selectProfile(stored).name, config));
}

export function saveStoredConfig(config: StoredConfig): void {
  const configPath = getConfigPath();
  const dir = path.dirname(configPath);
  // Only restrict the CLI's own folder, never a folder chosen with DOLIBARR_CONFIG.
  const isDefaultDir = path.resolve(dir) === path.resolve(getConfigDir());
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: CONFIG_DIR_MODE });
  }
  if (isDefaultDir) {
    restrictPermissions(dir, CONFIG_DIR_MODE);
  }
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2), {
    encoding: "utf-8",
    mode: CONFIG_FILE_MODE,
  });
  // writeFileSync only applies mode to a new file, so also fix an existing one.
  restrictPermissions(configPath, CONFIG_FILE_MODE);
}

export function configExists(): boolean {
  return fs.existsSync(getConfigPath());
}

export interface InstanceTarget extends DolibarrConfig {
  /** The profile the credentials came from; absent when the environment supplied them. */
  profile?: string;
}

/**
 * Decide which instance this run talks to.
 *
 * `--profile` is the most specific request there is, so it beats DOLIBARR_URL and
 * DOLIBARR_API_KEY. Otherwise those two override the selected profile, as they always have.
 */
export function resolveTarget(config?: DolibarrConfig): InstanceTarget {
  if (process.env.DOLIBARR_REPLAY) {
    // A recorded status response cannot validate credentials for config init.
    if (config) throw new DolibarrConfigError("Unset DOLIBARR_REPLAY to test a connection.");
    return { baseUrl: "https://replay.invalid", apiKey: "" };
  }
  // config init must test exactly the URL and key it is about to save.
  if (config) return config;
  const stored = loadStoredConfig();
  const flagged = selectProfile(stored, {}).source === "flag";
  const envUrl = flagged ? undefined : process.env.DOLIBARR_URL;
  const envKey = flagged ? undefined : process.env.DOLIBARR_API_KEY;

  if (envUrl && envKey) return { baseUrl: envUrl, apiKey: envKey };

  const cfg = loadConfig();
  if (!cfg) {
    const known = profileNames(stored);
    throw new DolibarrConfigError(
      known.length > 0
        ? `No profile is selected. Saved profiles: ${known.join(", ")}\n` +
            `  Choose one with \`dolibarr config profiles use <name>\` or \`--profile <name>\`.`
        : "No configuration found. Run `dolibarr config init` to set up the CLI.",
    );
  }

  return {
    baseUrl: envUrl ?? cfg.baseUrl,
    apiKey: envKey ?? cfg.apiKey,
    profile: envUrl ? undefined : selectProfile(stored).name,
  };
}

export function createClient(config?: DolibarrConfig): DolibarrApiClient {
  const { baseUrl, apiKey } = resolveTarget(config);
  return new DolibarrApiClient({ baseUrl, apiKey });
}

/**
 * `[profile acme] ` when a named profile is in use, otherwise empty. Prefixes the
 * confirmation prompts, where acting on the wrong instance is the mistake to catch.
 */
export function profilePrefix(): string {
  try {
    const { profile } = resolveTarget();
    return profile && profile !== DEFAULT_PROFILE ? `[profile ${profile}] ` : "";
  } catch {
    return "";
  }
}

/**
 * The instance this run would talk to, or undefined when that cannot be determined.
 * Never throws: it labels output and records, and the command itself reports bad config.
 */
export function currentInstance(): { id: string; label: string } | undefined {
  try {
    const { baseUrl, profile } = resolveTarget();
    const id = instanceId(baseUrl);
    if (!id) return undefined;
    return { id, label: profile && profile !== DEFAULT_PROFILE ? `${id} (profile ${profile})` : id };
  } catch {
    return undefined;
  }
}

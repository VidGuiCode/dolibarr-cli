import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import type { DolibarrConfig } from "./types.js";
import { DolibarrApiClient } from "./api-client.js";
import { DolibarrConfigError } from "./errors.js";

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

export function loadConfig(): DolibarrConfig | null {
  const configPath = getConfigPath();
  if (!fs.existsSync(configPath)) {
    return null;
  }
  tightenExistingConfig(configPath);
  try {
    return JSON.parse(fs.readFileSync(configPath, "utf-8")) as DolibarrConfig;
  } catch {
    return null;
  }
}

export function saveConfig(config: DolibarrConfig): void {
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

export function createClient(config?: DolibarrConfig): DolibarrApiClient {
  const envUrl = process.env.DOLIBARR_URL;
  const envKey = process.env.DOLIBARR_API_KEY;

  if (envUrl && envKey) {
    return new DolibarrApiClient({ baseUrl: envUrl, apiKey: envKey });
  }

  const cfg = config ?? loadConfig();
  if (!cfg) {
    throw new DolibarrConfigError(
      "No configuration found. Run `dolibarr config init` to set up the CLI.",
    );
  }

  return new DolibarrApiClient({
    baseUrl: envUrl ?? cfg.baseUrl,
    apiKey: envKey ?? cfg.apiKey,
  });
}

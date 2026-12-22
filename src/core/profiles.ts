import type { DolibarrConfig, StoredConfig } from "./types.js";
import { ValidationError } from "./errors.js";

/**
 * Multi-profile configuration (v0.7.0): which saved instance a run talks to.
 *
 * The flat `{ baseUrl, apiKey }` file every earlier version wrote IS the `default`
 * profile. Named profiles live beside it under `profiles`, so there is no migration:
 * an existing file is already valid, and an older CLI can still read a newer file.
 *
 * Everything here is pure; reading and writing the file belongs to `config-store.ts`.
 */

export const DEFAULT_PROFILE = "default";

const PROFILE_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

/** Where the selected profile name came from, highest precedence first. */
export type ProfileSource = "flag" | "env" | "active" | "default";

export interface ProfileSelection {
  name: string;
  source: ProfileSource;
}

let flagProfile: string | undefined;

/**
 * Record `--profile`. Called from `cli.ts` while commander parses, so it is set before
 * any action runs and therefore before any client can be constructed.
 */
export function setProfileFlag(name: string | undefined): void {
  flagProfile = name;
}

export function validateProfileName(name: string): string {
  const trimmed = name.trim();
  if (!PROFILE_NAME.test(trimmed)) {
    throw new ValidationError(
      `Invalid profile name: "${name}". Use letters, digits, dots, dashes and underscores, ` +
        `starting with a letter or digit (64 characters at most).`,
    );
  }
  return trimmed;
}

/** Precedence: `--profile` > `DOLIBARR_PROFILE` > the saved active profile > `default`. */
export function selectProfile(
  stored: StoredConfig,
  env: NodeJS.ProcessEnv = process.env,
): ProfileSelection {
  if (flagProfile !== undefined) {
    return { name: validateProfileName(flagProfile), source: "flag" };
  }
  const fromEnv = (env.DOLIBARR_PROFILE ?? "").trim();
  if (fromEnv !== "") return { name: validateProfileName(fromEnv), source: "env" };
  if (stored.activeProfile) return { name: stored.activeProfile, source: "active" };
  return { name: DEFAULT_PROFILE, source: "default" };
}

export function getProfile(stored: StoredConfig, name: string): DolibarrConfig | undefined {
  if (name === DEFAULT_PROFILE) {
    if (!stored.baseUrl && !stored.apiKey) return undefined;
    return { baseUrl: stored.baseUrl ?? "", apiKey: stored.apiKey ?? "" };
  }
  // Own keys only: "constructor" is a legal profile name and must not find Object's.
  if (!stored.profiles || !Object.hasOwn(stored.profiles, name)) return undefined;
  const profile = stored.profiles[name];
  return { baseUrl: profile.baseUrl ?? "", apiKey: profile.apiKey ?? "" };
}

/** Every saved profile, `default` first, then alphabetical. */
export function profileNames(stored: StoredConfig): string[] {
  const named = Object.keys(stored.profiles ?? {})
    .filter((n) => n !== DEFAULT_PROFILE)
    .sort();
  return getProfile(stored, DEFAULT_PROFILE) ? [DEFAULT_PROFILE, ...named] : named;
}

export function withProfile(
  stored: StoredConfig,
  name: string,
  config: DolibarrConfig,
): StoredConfig {
  const { baseUrl, apiKey } = config;
  if (name === DEFAULT_PROFILE) return { ...stored, baseUrl, apiKey };
  return { ...stored, profiles: { ...stored.profiles, [name]: { baseUrl, apiKey } } };
}

export function withActiveProfile(stored: StoredConfig, name: string): StoredConfig {
  const next = { ...stored };
  // `default` is what an absent key already means; storing it would add nothing.
  if (name === DEFAULT_PROFILE) delete next.activeProfile;
  else next.activeProfile = name;
  return next;
}

export function withoutProfile(stored: StoredConfig, name: string): StoredConfig {
  const next: StoredConfig = { ...stored };
  if (name === DEFAULT_PROFILE) {
    delete next.baseUrl;
    delete next.apiKey;
  } else {
    const profiles = { ...stored.profiles };
    delete profiles[name];
    if (Object.keys(profiles).length > 0) next.profiles = profiles;
    else delete next.profiles;
  }
  if (next.activeProfile === name) delete next.activeProfile;
  return next;
}

export function requireProfile(stored: StoredConfig, name: string): DolibarrConfig {
  const profile = getProfile(stored, name);
  if (profile) return profile;
  const known = profileNames(stored);
  throw new ValidationError(
    `Profile "${name}" does not exist.\n` +
      (known.length > 0
        ? `  Saved profiles: ${known.join(", ")}`
        : `  No profiles are saved yet. Run: dolibarr config init`),
  );
}

export function normalizeBaseUrl(raw: string): string {
  const url = raw.trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ValidationError(`Invalid URL: "${raw}". Expected e.g. https://erp.example.com`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new ValidationError(`Invalid URL: "${raw}". It must start with https:// or http://`);
  }
  return url;
}

/**
 * Identify an instance by host and path, ignoring scheme, case and trailing slashes.
 *
 * Deliberately not the profile name: two profiles pointing at one server are the same
 * instance, and a payment repeated through the other one is still a duplicate.
 * Reading host and path only also means credentials embedded in a URL never escape.
 */
export function instanceId(baseUrl: string): string | undefined {
  try {
    const u = new URL(baseUrl);
    return `${u.host}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return undefined;
  }
}

/** The profile used when neither `--profile` nor `DOLIBARR_PROFILE` is given. */
function savedActive(stored: StoredConfig): string {
  return stored.activeProfile ?? DEFAULT_PROFILE;
}

/**
 * Rows for `config profiles list`. The API key is left out entirely rather than masked,
 * so no output format, projection or template can reach it.
 */
export function describeProfiles(stored: StoredConfig): Record<string, unknown>[] {
  const active = savedActive(stored);
  return profileNames(stored).map((name) => ({
    name,
    baseUrl: requireProfile(stored, name).baseUrl,
    active: name === active,
  }));
}

/**
 * The config left after removing `name`. Refuses to remove the active profile while
 * others remain: later commands would silently start talking to a different instance.
 */
export function planRemoval(stored: StoredConfig, name: string): StoredConfig {
  const others = profileNames(stored).filter((n) => n !== name);
  if (name === savedActive(stored) && others.length > 0) {
    throw new ValidationError(
      `Profile "${name}" is active. Switch first, then remove it:\n` +
        `  dolibarr config profiles use <name>   (saved: ${others.join(", ")})`,
    );
  }
  return withoutProfile(stored, name);
}

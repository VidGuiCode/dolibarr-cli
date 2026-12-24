import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DolibarrConfigError } from "./errors.js";

// Positive projection only. Unknown fields (including custom fields), free text,
// arbitrary object keys, headers and request bodies must never reach the file.
const numeric = new Set([
  "id",
  "socid",
  "fk_project",
  "fk_user_author",
  "client",
  "status",
  "statut",
  "type",
  "country_id",
  "total_ht",
  "total_ttc",
  "qty",
  "code",
  "access_locked",
]);
const containers = new Set(["success", "error", "lines"]);
const scratchText = new Set(["name", "ref", "title", "label", "note_public"]);

function project(value: unknown, key = ""): unknown {
  if (Array.isArray(value)) return value.map((item) => project(item));
  if (value && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [field, item] of Object.entries(value)) {
      if (containers.has(field)) result[field] = project(item, field);
      else if (
        numeric.has(field) ||
        scratchText.has(field) ||
        field === "dolibarr_version" ||
        field === "currency_code"
      ) {
        result[field] = projectScalar(item, field);
      }
    }
    return result;
  }
  return projectScalar(value, key);
}

function projectScalar(value: unknown, key: string): unknown {
  if (value === null || value === "" || typeof value === "boolean") return value;
  if (
    (!key || numeric.has(key)) &&
    (typeof value === "number" ||
      (typeof value === "string" && /^-?\d{1,12}(\.\d{1,8})?$/.test(value)))
  )
    return value;
  if (typeof value === "string") {
    if (key === "dolibarr_version" && /^\d+\.\d+\.\d+$/.test(value)) return value;
    if (key === "currency_code" && /^[A-Z]{3}$/.test(value)) return value;
    if (
      scratchText.has(key) &&
      /^(Scratch (customer|invoice|order|bank|project|task|expense)|SCRATCH(-[PT])?)$/.test(value)
    )
      return value;
    if (key === "ref" && /^(\(PROV\d+\)|\d+)$/.test(value)) return value;
  }
  return "[redacted]";
}

async function sanitize(response: Response, apiKey: string): Promise<unknown> {
  const text = await response.clone().text();
  if (!text.trim()) return null;
  let data: unknown;
  try {
    data = project(JSON.parse(text));
  } catch {
    return "[redacted]";
  }
  if (apiKey && JSON.stringify(data).includes(apiKey)) {
    throw new Error("Refusing to record a response containing the API key.");
  }
  return data;
}

/** One final HTTP result per exact request, independent of host and credentials. */
export async function fixtureRequest(
  method: string,
  path: string,
  body: string | undefined,
  baseUrl: string,
  apiKey: string,
  send: () => Promise<Response>,
): Promise<Response> {
  const { DOLIBARR_RECORD: record, DOLIBARR_REPLAY: replay } = process.env;
  const dir = replay || record;
  if (!dir) return send();
  if (record && replay)
    throw new DolibarrConfigError("Choose either DOLIBARR_RECORD or DOLIBARR_REPLAY.");

  const hash = createHash("sha256")
    .update(JSON.stringify([method, path.replace(/^\//, ""), body]))
    .digest("hex");
  const file = join(dir, hash + ".json");
  if (replay) {
    try {
      const fixture = JSON.parse(await readFile(file, "utf8"));
      if (!Number.isInteger(fixture.status) || !Object.hasOwn(fixture, "data")) throw new Error();
      const payload = fixture.data === null ? null : JSON.stringify(fixture.data);
      return new Response(payload, { status: fixture.status });
    } catch {
      throw new DolibarrConfigError(`Missing or invalid replay fixture: ${file}`);
    }
  }

  if (!["127.0.0.1", "[::1]", "localhost"].includes(new URL(baseUrl).hostname)) {
    throw new DolibarrConfigError("Record fixtures only on a local scratch instance.");
  }
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const response = await send();
  const data = await sanitize(response, apiKey);
  await writeFile(file, JSON.stringify({ status: response.status, data }, null, 2) + "\n", {
    mode: 0o600,
  });
  return response;
}

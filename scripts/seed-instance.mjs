/* global fetch, AbortSignal, URL */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

// This script never uses CLI profiles, DOLIBARR_URL or a developer's API key.
const baseUrl = "http://127.0.0.1:18080";

async function bootstrap() {
  const port = execFileSync("docker", ["compose", "port", "dolibarr", "80"], {
    encoding: "utf8",
  }).trim();
  if (`http://${port}` !== baseUrl) throw new Error("Expected the local scratch Compose service");
  // The image starts Apache only after finishing its initial database import.
  for (let attempt = 0; attempt < 120; attempt++) {
    const response = await fetch(baseUrl, {
      redirect: "manual",
      signal: AbortSignal.timeout(2000),
    }).catch(() => null);
    if (response) {
      await response.body?.cancel();
      if (response.status < 500) {
        const output = execFileSync(
          "docker",
          ["compose", "exec", "-T", "-w", "/var/www/html", "dolibarr", "php"],
          {
            input: readFileSync(new URL("./bootstrap-scratch.php", import.meta.url)),
            encoding: "utf8",
          },
        );
        try {
          return JSON.parse(output);
        } catch {
          throw new Error("Scratch setup failed. Check docker compose logs dolibarr.");
        }
      }
    }
    await delay(2000);
  }
  throw new Error("Timed out waiting for Dolibarr. Check docker compose logs.");
}

export async function seed({ id, key }) {
  if (!id || !key) throw new Error("Missing scratch credentials");
  async function request(path, body) {
    const res = await fetch(`${baseUrl}/api/index.php/${path}`, {
      method: body ? "POST" : "GET",
      headers: { DOLAPIKEY: key, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 404 && !body) return [];
    if (!res.ok)
      throw new Error(`${path}: HTTP ${res.status} ${JSON.stringify((await res.json()).error)}`);
    return res.json();
  }

  // Use stable markers so interrupted setup can be resumed without duplicating drafts.
  async function ensure(resource, field, body) {
    const rows = await request(`${resource}?limit=100&page=0`);
    const match = rows.find((row) => row[field] === body[field]);
    if (!match && rows.length >= 100)
      throw new Error(`Reset the scratch instance before seeding ${resource}`);
    const result = Number(match ? match.id : await request(resource, body));
    if (!Number.isSafeInteger(result) || result <= 0) throw new Error(`Invalid ${resource} ID`);
    console.log(`${resource} #${result} ${match ? "present" : "created"}`);
    return result;
  }

  const date = Date.parse("2025-01-15T12:00:00Z") / 1000;
  const socid = await ensure("thirdparties", "name", {
    name: "Scratch customer",
    client: 1,
    code_client: "auto",
  });
  await ensure("invoices", "note_public", { socid, date, type: 0, note_public: "Scratch invoice" });
  await ensure("orders", "note_public", { socid, date, note_public: "Scratch order" });
  await ensure("bankaccounts", "ref", {
    ref: "SCRATCH",
    label: "Scratch bank",
    type: 1,
    currency_code: "EUR",
    country_id: 1,
  });
  const project = await ensure("projects", "ref", {
    ref: "SCRATCH-P",
    title: "Scratch project",
    socid,
    public: 1,
  });
  await ensure("tasks", "ref", { ref: "SCRATCH-T", label: "Scratch task", fk_project: project });
  await ensure("expensereports", "note_public", {
    fk_user_author: id,
    date_debut: date,
    date_fin: date,
    note_public: "Scratch expense",
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const admin = await bootstrap();
  await seed(admin);
  if (process.argv.includes("--record")) {
    execFileSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "tests/integration"], {
      env: { ...process.env, DOLIBARR_TEST_SCRATCH_KEY: admin.key },
      stdio: "inherit",
    });
  }
  if (!process.env.CI) console.log(`DOLIBARR_URL=${baseUrl}\nDOLIBARR_API_KEY=${admin.key}`);
}

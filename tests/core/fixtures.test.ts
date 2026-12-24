import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DolibarrApiClient } from "../../src/core/api-client.js";
import { createClient } from "../../src/core/config-store.js";
import { DolibarrAuthError, DolibarrConfigError, ReadOnlyError } from "../../src/core/errors.js";

describe("HTTP fixtures", () => {
  const options = { baseUrl: "http://127.0.0.1:18080", apiKey: "test-key", retries: 0 };
  const client = new DolibarrApiClient(options);
  let dir: string;
  let send: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "dolibarr-fixtures-"));
    send = vi.fn();
    vi.stubGlobal("fetch", send);
    vi.stubEnv("DOLIBARR_RECORD", dir);
  });

  function replay() {
    vi.stubEnv("DOLIBARR_RECORD", undefined);
    vi.stubEnv("DOLIBARR_REPLAY", dir);
    send.mockClear();
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes only projected data and leaves the live result intact", async () => {
    const row = {
      id: "12",
      name: "Private name",
      api_key: options.apiKey,
      email: "private@example.com",
      lines: [{ qty: "2", label: options.apiKey, note_public: "Private note" }],
      array_options: { private_field: "Private" },
      ref: "Private-ref",
    };
    send.mockResolvedValue(Response.json(row, { headers: { "Set-Cookie": "Private" } }));
    const path = "invoices?sqlfilters=Private";
    const body = { note: "Private request" };
    expect(await client.post(path, body)).toEqual(row);
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^[a-f0-9]{64}\.json$/);
    const text = readFileSync(join(dir, files[0]), "utf8");
    expect(text).not.toMatch(/private|test-key|api_key|email|127\.0\.0\.1|cookie/i);
    replay();
    expect(await createClient().post("/" + path, body)).toMatchObject({
      id: "12",
      name: "[redacted]",
      lines: [{ qty: "2", label: "[redacted]" }],
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("distinguishes method, query and body and never falls through on a miss or invalid file", async () => {
    send.mockResolvedValue(Response.json(42));
    await client.put("orders?mode=1", { status: 0 });
    replay();
    await expect(client.post("orders?mode=1", { status: 0 })).rejects.toThrow(DolibarrConfigError);
    await expect(client.put("orders?mode=2", { status: 0 })).rejects.toThrow(DolibarrConfigError);
    await expect(client.put("orders?mode=1", { status: 1 })).rejects.toThrow(DolibarrConfigError);
    expect(await client.put("orders?mode=1", { status: 0 })).toBe(42);
    writeFileSync(join(dir, readdirSync(dir)[0]), "{");
    await expect(client.put("orders?mode=1", { status: 0 })).rejects.toThrow(DolibarrConfigError);
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps error statuses, empty deletes and raw responses without leaking text", async () => {
    send
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response("Private", { status: 401 }))
      .mockResolvedValueOnce(new Response("Private", { status: 403 }))
      .mockResolvedValueOnce(
        Response.json({ error: { code: 503, message: "Private" } }, { status: 503 }),
      );
    await client.delete("orders/1");
    await expect(client.get("users")).rejects.toThrow(DolibarrAuthError);
    await client.requestRaw("GET", "setup");
    await expect(client.get("orders")).rejects.toMatchObject({ status: 503 });
    replay();
    expect(await client.delete("orders/1")).toBeUndefined();
    await expect(client.get("users")).rejects.toThrow(DolibarrAuthError);
    expect(await client.requestRaw("GET", "setup")).toEqual({
      ok: false,
      status: 403,
      data: "[redacted]",
    });
    await expect(client.get("orders")).rejects.toMatchObject({ status: 503 });
    expect(send).not.toHaveBeenCalled();
    for (const file of readdirSync(dir))
      expect(readFileSync(join(dir, file), "utf8")).not.toContain("Private");
  });

  it("blocks remote recording, conflicting modes and read-only writes before I/O", async () => {
    const remote = new DolibarrApiClient({ ...options, baseUrl: "https://erp.example.com" });
    await expect(remote.get("status")).rejects.toThrow(DolibarrConfigError);
    vi.stubEnv("DOLIBARR_REPLAY", dir);
    await expect(client.get("status")).rejects.toThrow(DolibarrConfigError);
    vi.stubEnv("DOLIBARR_READ_ONLY", "1");
    await expect(client.post("orders", {})).rejects.toThrow(ReadOnlyError);
    expect(send).not.toHaveBeenCalled();
    expect(readdirSync(dir)).toEqual([]);
  });

  it("only records the final response after a retry", async () => {
    send
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(Response.json([{ id: "1" }]));
    const retrying = new DolibarrApiClient({ ...options, retries: 1, retryDelay: 0 });
    await retrying.get("invoices");
    expect(send).toHaveBeenCalledTimes(2);
    expect(readdirSync(dir)).toHaveLength(1);
    replay();
    expect(await retrying.get("invoices")).toEqual([{ id: "1" }]);
    expect(send).not.toHaveBeenCalled();
  });

  it("cannot validate new credentials with a recorded success", () => {
    replay();
    expect(() => createClient(options)).toThrow(/test a connection/);
    expect(send).not.toHaveBeenCalled();
  });
});

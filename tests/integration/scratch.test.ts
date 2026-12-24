import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStatusCommand } from "../../src/commands/status.js";
import { createThirdpartiesCommand } from "../../src/commands/thirdparties.js";
import { createInvoicesCommand } from "../../src/commands/invoices.js";
import { createOrdersCommand } from "../../src/commands/orders.js";
import { createBankCommand } from "../../src/commands/bank.js";
import { createProjectsCommand } from "../../src/commands/projects.js";
import { createTasksCommand } from "../../src/commands/tasks.js";
import { createExpenseReportsCommand } from "../../src/commands/expensereports.js";

describe("Dolibarr 20 scratch instance", () => {
  beforeEach(() => {
    const key = process.env.DOLIBARR_TEST_SCRATCH_KEY;
    if (key) {
      vi.stubEnv("DOLIBARR_CONFIG", "tests/fixtures/unused-config.json");
      vi.stubEnv("DOLIBARR_URL", "http://127.0.0.1:18080");
      vi.stubEnv("DOLIBARR_API_KEY", key);
      vi.stubEnv("DOLIBARR_RECORD", "tests/fixtures");
    } else {
      vi.stubEnv("DOLIBARR_REPLAY", process.env.DOLIBARR_TEST_FIXTURES || "tests/fixtures");
      vi.stubGlobal(
        "fetch",
        vi.fn(() => {
          throw new Error("Unexpected network access");
        }),
      );
    }
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("reports the server version", async () => {
    await createStatusCommand().parseAsync(["--json"], { from: "user" });
    const data = JSON.parse(vi.mocked(console.log).mock.calls[0][0]);
    expect(data.success.dolibarr_version).toBe("20.0.4");
  });

  it.each([
    [createThirdpartiesCommand, { name: "Scratch customer", client: "1" }],
    [createInvoicesCommand, { note_public: "Scratch invoice", status: "0" }],
    [createOrdersCommand, { note_public: "Scratch order", status: "0" }],
    [createBankCommand, { ref: "SCRATCH", type: "1", currency_code: "EUR", country_id: "1" }],
    [createProjectsCommand, { ref: "SCRATCH-P", title: "Scratch project" }],
    [createTasksCommand, { ref: "SCRATCH-T", label: "Scratch task" }],
    [createExpenseReportsCommand, { note_public: "Scratch expense" }],
  ] as const)("%s list returns the seeded row", async (create, expected) => {
    await create().parseAsync(["list", "--json"], { from: "user" });
    const rows = JSON.parse(vi.mocked(console.log).mock.calls[0][0]);
    expect(rows).toEqual([expect.objectContaining(expected)]);
  });
});

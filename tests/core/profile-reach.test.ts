import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import type { Command } from "commander";
import { walkLeaves } from "../../src/core/command-tree.js";

const root = path.resolve(__dirname, "../../src");
const commandModules = import.meta.glob<Record<string, (arg?: unknown) => Command>>(
  "../../src/commands/*.ts",
);

/**
 * `--profile` is a program-level option, so it reaches every command unless one declares
 * its own `--profile`, and it is honoured unless one builds a client by another route.
 */
describe("--profile reach", () => {
  it("is not shadowed by any command", async () => {
    const shadowed: string[] = [];
    let leaves = 0;
    for (const load of Object.values(commandModules)) {
      for (const [name, factory] of Object.entries(await load())) {
        if (!/^create\w+Command$/.test(name)) continue;
        for (const { path: p, cmd } of walkLeaves(factory(() => undefined))) {
          leaves += 1;
          if (cmd.options.some((o) => o.long === "--profile")) shadowed.push(p);
        }
      }
    }
    expect(leaves).toBeGreaterThan(200);
    expect(shadowed).toEqual([]);
  });

  it("covers every command, because none constructs an API client itself", () => {
    const dir = path.join(root, "commands");
    const direct = fs
      .readdirSync(dir)
      .filter((f) => fs.readFileSync(path.join(dir, f), "utf-8").includes("new DolibarrApiClient"));
    expect(direct).toEqual([]);
  });

  it("is declared and wired in cli.ts", () => {
    const cli = fs.readFileSync(path.join(root, "cli.ts"), "utf-8");
    expect(cli).toContain('"--profile <name>"');
    expect(cli).toContain('program.on("option:profile"');
  });
});

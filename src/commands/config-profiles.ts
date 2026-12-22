import { Command } from "commander";
import {
  loadStoredConfig,
  loadStoredConfigForUpdate,
  saveStoredConfig,
} from "../core/config-store.js";
import { NonInteractiveError, ValidationError, exitWithError } from "../core/errors.js";
import { printInfo, printNotice } from "../core/output.js";
import {
  describeProfiles,
  getProfile,
  normalizeBaseUrl,
  planRemoval,
  profileNames,
  requireProfile,
  selectProfile,
  validateProfileName,
  withActiveProfile,
  withProfile,
} from "../core/profiles.js";
import { ask } from "../core/prompt.js";
import { addGetOptions, dryRunJson, renderList, resolveOutput } from "../core/resource-helpers.js";
import { isNonInteractiveMode } from "../core/runtime.js";

export function createConfigProfilesCommand(): Command {
  const cmd = new Command("profiles").description("Manage saved Dolibarr instances");

  cmd
    .command("add")
    .description("Save another instance as a named profile")
    .argument("<name>", "Profile name, e.g. acme")
    .option("--url <url>", "Dolibarr base URL (prompted for when omitted)")
    .option("--api-key <key>", "API key (prompted for when omitted, which keeps it out of shell history)")
    .action(async (rawName: string, opts) => {
      try {
        const name = validateProfileName(rawName);
        const stored = loadStoredConfigForUpdate();
        if (getProfile(stored, name)) {
          throw new ValidationError(
            `Profile "${name}" already exists. Change it with: ` +
              `dolibarr --profile ${name} config set <key> <value>`,
          );
        }
        const baseUrl = normalizeBaseUrl(
          opts.url ?? (await ask("Dolibarr base URL (e.g. https://erp.example.com)")),
        );
        const apiKey = String(opts.apiKey ?? (await ask("API key"))).trim();
        if (!apiKey) throw new ValidationError("API key is required.");

        // With nothing saved before it, the new profile is the only thing to use.
        const first = profileNames(stored).length === 0;
        if (dryRunJson("add-profile", { name, baseUrl, active: first })) return;

        const next = withProfile(stored, name, { baseUrl, apiKey });
        saveStoredConfig(first ? withActiveProfile(next, name) : next);
        printInfo(`Profile "${name}" saved${first ? " and set as active" : ""}.`);
        printInfo(`Test it with: dolibarr --profile ${name} status`);
      } catch (err) {
        exitWithError(err);
      }
    });

  addGetOptions(
    cmd.command("list").description("List saved profiles and mark the active one"),
  ).action((opts) => {
    try {
      const stored = loadStoredConfig();
      renderList(describeProfiles(stored), {
        columns: [
          { key: "active", label: "Active", format: (p) => (p.active ? "*" : "") },
          { key: "name", label: "Name" },
          { key: "baseUrl", label: "Base URL" },
        ],
        opts,
      });
      const selected = selectProfile(stored);
      if (selected.source === "flag" || selected.source === "env") {
        const by = selected.source === "flag" ? "--profile" : "DOLIBARR_PROFILE";
        printNotice(`(This run uses "${selected.name}", selected by ${by}.)`);
      }
    } catch (err) {
      exitWithError(err, resolveOutput(opts) === "json");
    }
  });

  cmd
    .command("use")
    .description("Make a profile the active one for every later command")
    .argument("<name>", "Profile name")
    .action((rawName: string) => {
      try {
        const name = validateProfileName(rawName);
        const stored = loadStoredConfigForUpdate();
        const { baseUrl } = requireProfile(stored, name);
        if (dryRunJson("use-profile", { name, baseUrl })) return;
        saveStoredConfig(withActiveProfile(stored, name));
        printInfo(`Now using profile "${name}" (${baseUrl}).`);
      } catch (err) {
        exitWithError(err);
      }
    });

  cmd
    .command("remove")
    .description("Delete a saved profile and its API key from the config file")
    .argument("<name>", "Profile name")
    .option("--confirm", "Skip confirmation prompt")
    .action(async (rawName: string, opts) => {
      try {
        const name = validateProfileName(rawName);
        const stored = loadStoredConfigForUpdate();
        const { baseUrl } = requireProfile(stored, name);
        const next = planRemoval(stored, name);
        if (dryRunJson("remove-profile", { name, baseUrl })) return;
        if (!opts.confirm) {
          if (isNonInteractiveMode()) {
            throw new NonInteractiveError(
              `Refusing to remove profile "${name}" without --confirm in non-interactive mode.`,
            );
          }
          const answer = await ask(`Remove profile "${name}" (${baseUrl})? (yes/no)`);
          if (answer !== "yes") {
            printInfo("Cancelled.");
            return;
          }
        }
        saveStoredConfig(next);
        printInfo(`Profile "${name}" removed.`);
      } catch (err) {
        exitWithError(err);
      }
    });

  return cmd;
}

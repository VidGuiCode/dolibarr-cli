import { Command } from "commander";
import { createClient } from "../core/config-store.js";
import { printInfo, printJson } from "../core/output.js";
import { exitWithError, ValidationError } from "../core/errors.js";
import { paginateClientSide, reportClientPagination } from "../core/client-paginate.js";
import {
  addGetOptions,
  addListOptions,
  buildListQuery,
  type ColumnSpec,
  confirmOrCancel,
  dryRunJson,
  echoState,
  renderGet,
  renderList,
} from "../core/resource-helpers.js";

/** Build a bank-account body (shared by create/update) from parsed opts. */
export function buildBankAccountBody(opts: Record<string, unknown>): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (opts.ref !== undefined) body.ref = opts.ref;
  if (opts.type !== undefined) {
    if (!/^[012]$/.test(String(opts.type))) throw new ValidationError("Use --type 0, 1 or 2.");
    body.type = Number(opts.type);
  }
  if (opts.countryId !== undefined) {
    if (!/^[1-9]\d*$/.test(String(opts.countryId)) || !Number.isSafeInteger(Number(opts.countryId))) {
      throw new ValidationError("--country-id must be a positive integer.");
    }
    body.country_id = Number(opts.countryId);
  }
  if (opts.label !== undefined) body.label = opts.label;
  if (opts.bankName !== undefined) body.bank = opts.bankName;
  if (opts.number !== undefined) body.account_number = opts.number;
  if (opts.iban !== undefined) body.iban_prefix = opts.iban;
  if (opts.bic !== undefined) body.bic = opts.bic;
  if (opts.currency !== undefined) body.currency_code = opts.currency;
  return body;
}

/** Build a bank-transaction (line) body for `add-transaction`. */
export function buildBankTransactionBody(opts: Record<string, unknown>): Record<string, unknown> {
  const body: Record<string, unknown> = {
    date: parseBankTransferDate(String(opts.date)),
    type: opts.type,
    label: opts.label,
    amount: Number(opts.amount),
  };
  if (opts.category !== undefined) body.category = Number(opts.category);
  if (opts.chequeNumber !== undefined) body.cheque_number = opts.chequeNumber;
  if (opts.numReleve !== undefined) body.num_releve = opts.numReleve;
  return body;
}

export const bankAccountColumns: ColumnSpec[] = [
  { key: "id", label: "ID" },
  { key: "label", label: "Label" },
  {
    key: "account_number",
    label: "Number",
    format: (i) => String(i.account_number ?? i.number ?? ""),
  },
  { key: "currency_code", label: "Currency" },
];

export const bankAccountFields: ColumnSpec[] = [
  { key: "id", label: "ID" },
  { key: "label", label: "Label" },
  {
    key: "account_number",
    label: "Number",
    format: (i) => String(i.account_number ?? i.number ?? ""),
  },
  {
    key: "iban_prefix",
    label: "IBAN",
    format: (i) => String(i.iban_prefix ?? i.iban ?? ""),
  },
  { key: "bic", label: "BIC" },
  {
    key: "balance",
    label: "Reported Balance",
    format: (i) => String(i.balance ?? i.solde ?? ""),
  },
  { key: "currency_code", label: "Currency" },
  { key: "status", label: "Status" },
];

export function sanitizeBankAccountListItem(
  item: Record<string, unknown>,
): Record<string, unknown> {
  const safeItem = { ...item };
  delete safeItem.balance;
  delete safeItem.solde;
  return safeItem;
}

export function parseBankTransferDate(value: string): number {
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    throw new Error("Transfer date must be YYYY-MM-DD or a Unix timestamp.");
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error("Transfer date must be a valid calendar date.");
  }

  return Math.floor(date.getTime() / 1000);
}

export function createBankCommand(): Command {
  const cmd = new Command("bank").description("Manage bank accounts and transactions");

  addListOptions(
    cmd
      .command("list")
      .description("List bank accounts"),
  )
    .action(async (opts) => {
      try {
        const client = createClient();
        const items = await client.get<Record<string, unknown>[]>(
          "bankaccounts",
          buildListQuery(opts),
        );
        renderList(items.map(sanitizeBankAccountListItem), {
          opts,
          columns: bankAccountColumns,
        });
      } catch (err) { exitWithError(err, Boolean(opts.json || opts.output === "json")); }
    });

  addGetOptions(
    cmd
      .command("get")
      .description("Get bank account details")
      .argument("<id>", "Bank account ID"),
  )
    .action(async (id, opts) => {
      try {
        const client = createClient();
        const item = await client.get<Record<string, unknown>>(`bankaccounts/${id}`);
        renderGet(item, {
          opts,
          fields: bankAccountFields,
        });
      } catch (err) { exitWithError(err, Boolean(opts.json || opts.output === "json")); }
    });

  cmd
    .command("create")
    .description("Create a bank account")
    .option("--json", "Output as JSON")
    .option("--ref <ref>", "Account reference (required on Dolibarr 20)")
    .option("--type <n>", "0 savings, 1 current, 2 cash (required on Dolibarr 20)")
    .option("--country-id <id>", "Dolibarr country ID (required on Dolibarr 20)")
    .requiredOption("--label <label>", "Account label")
    .option("--bank-name <name>", "Bank name")
    .option("--number <num>", "Account number")
    .option("--iban <iban>", "IBAN")
    .option("--bic <bic>", "BIC/SWIFT")
    .option("--currency <code>", "Currency code such as EUR (required on Dolibarr 20)")
    .action(async (opts) => {
      try {
        const body = buildBankAccountBody(opts);
        if (dryRunJson("bank.create", { body })) return;
        const client = createClient();
        const result = await client.post<number>("bankaccounts", body);
        if (opts.json) { printJson(result); return; }
        printInfo(`Created bank account with ID: ${result}`);
      } catch (err) { exitWithError(err, Boolean(opts.json)); }
    });

  addGetOptions(
    cmd
      .command("update")
      .description("Update a bank account (label, number, IBAN, BIC, currency)")
      .argument("<id>", "Bank account ID"),
  )
    .option("--label <label>", "Account label")
    .option("--bank-name <name>", "Bank name")
    .option("--number <num>", "Account number")
    .option("--iban <iban>", "IBAN")
    .option("--bic <bic>", "BIC/SWIFT")
    .option("--currency <code>", "Currency code (e.g., EUR)")
    .action(async (id, opts) => {
      try {
        const body = buildBankAccountBody(opts);
        if (dryRunJson("bank.update", { id, body })) return;
        const client = createClient();
        await client.put<unknown>(`bankaccounts/${id}`, body);
        await echoState(client, `bankaccounts/${id}`, opts, bankAccountFields);
      } catch (err) { exitWithError(err, Boolean(opts.json || opts.output === "json")); }
    });

  cmd
    .command("delete")
    .description("Delete a bank account")
    .argument("<id>", "Bank account ID")
    .option("--confirm", "Skip confirmation prompt")
    .option("--json", "Output as JSON")
    .action(async (id, opts) => {
      try {
        if (!(await confirmOrCancel(`Delete bank account ${id}?`, opts))) return;
        if (dryRunJson("bank.delete", { id })) return;
        const client = createClient();
        await client.delete(`bankaccounts/${id}`);
        if (opts.json) { printJson({ deleted: id }); return; }
        printInfo(`Deleted bank account ${id}`);
      } catch (err) { exitWithError(err, Boolean(opts.json)); }
    });

  addGetOptions(
    cmd
      .command("transactions")
      .description("List transactions for a bank account")
      .argument("<account-id>", "Bank account ID")
      .option("--limit <n>", "Results per page (applied by the CLI, see below)", "50")
      .option("--page <n>", "Page number (0-indexed, applied by the CLI)", "0"),
  )
    .action(async (accountId, opts) => {
      try {
        const client = createClient();
        // Dolibarr's getLines($id, $sqlfilters) takes no limit/page — it returns
        // every line whatever we send. Sending them anyway made --limit a lie and
        // would make --all re-fetch the same full set per page. Fetch once, slice here.
        const items = await client.get<Record<string, unknown>[]>(
          `bankaccounts/${accountId}/lines`,
        );
        const paged = paginateClientSide(items ?? [], opts);
        reportClientPagination(paged);
        renderList(paged.rows, {
          opts,
          columns: [
            { key: "id", label: "ID" },
            {
              key: "dateo",
              label: "Date",
              format: (i) =>
                i.dateo
                  ? new Date(Number(i.dateo) * 1000).toISOString().split("T")[0]
                  : String(i.dateo ?? ""),
            },
            { key: "label", label: "Label" },
            { key: "amount", label: "Amount" },
            { key: "fk_type", label: "Type" },
          ],
        });
      } catch (err) { exitWithError(err, Boolean(opts.json || opts.output === "json")); }
    })
    .addHelpText(
      "after",
      "\nNote: Dolibarr's bank-lines endpoint returns every transaction in one response —" +
        "\nit has no server-side pagination. --limit/--page are therefore applied by the CLI" +
        "\nafter fetching, and a truncated result is always reported on stderr.",
    );

  cmd
    .command("transfer")
    .description("Transfer between bank accounts")
    .option("--json", "Output as JSON")
    .requiredOption("--from <id>", "Source bank account ID")
    .requiredOption("--to <id>", "Destination bank account ID")
    .requiredOption("--amount <n>", "Transfer amount")
    .requiredOption("--date <date>", "Transfer date (YYYY-MM-DD or Unix timestamp)")
    .requiredOption("--description <text>", "Transfer description")
    .action(async (opts) => {
      try {
        const body: Record<string, unknown> = {
          bankaccount_from_id: Number(opts.from),
          bankaccount_to_id: Number(opts.to),
          amount: Number(opts.amount),
          date: parseBankTransferDate(opts.date),
          description: opts.description,
        };
        if (dryRunJson("bank.transfer", { body }, { method: "POST", path: "bankaccounts/transfer", body })) return;
        const client = createClient();
        const result = await client.post<unknown>("bankaccounts/transfer", body);
        if (opts.json) { printJson(result); return; }
        printInfo("Transfer completed.");
      } catch (err) { exitWithError(err, Boolean(opts.json)); }
    });

  cmd
    .command("add-transaction")
    .description("Record a manual bank transaction (line)")
    .argument("<account-id>", "Bank account ID")
    .option("--json", "Output as JSON")
    .requiredOption("--date <date>", "Transaction date (YYYY-MM-DD or epoch)")
    .requiredOption("--type <type>", "Type code (e.g. VIR, CHQ, PRE, CB, LIQ)")
    .requiredOption("--label <text>", "Label / description")
    .requiredOption("--amount <n>", "Amount (positive=credit, negative=debit)")
    .option("--category <id>", "Category ID")
    .option("--cheque-number <n>", "Cheque number")
    .option("--num-releve <n>", "Bank statement number")
    .action(async (accountId, opts) => {
      try {
        const body = buildBankTransactionBody(opts);
        if (
          dryRunJson("bank.addTransaction", { accountId, body }, {
            method: "POST",
            path: `bankaccounts/${accountId}/lines`,
            body,
          })
        )
          return;
        const client = createClient();
        const result = await client.post<unknown>(`bankaccounts/${accountId}/lines`, body);
        if (opts.json) { printJson(result); return; }
        printInfo(`Recorded transaction on account ${accountId} (line ${result}).`);
      } catch (err) { exitWithError(err, Boolean(opts.json)); }
    });

  cmd
    .command("update-transaction")
    .description("Edit a bank transaction's label (the only field Dolibarr's API allows editing)")
    .argument("<account-id>", "Bank account ID")
    .argument("<line-id>", "Transaction (line) ID")
    .requiredOption("--label <text>", "New label")
    .option("--json", "Output as JSON")
    .addHelpText(
      "after",
      "\nNote: Dolibarr's REST API only permits editing a bank line's label. The" +
        "\noperation/value date and statement number are NOT editable via the API.",
    )
    .action(async (accountId, lineId, opts) => {
      try {
        const body = { label: opts.label };
        if (dryRunJson("bank.updateTransaction", { accountId, lineId, body })) return;
        const client = createClient();
        const result = await client.put<unknown>(
          `bankaccounts/${accountId}/lines/${lineId}`,
          body,
        );
        if (opts.json) { printJson(result); return; }
        printInfo(`Updated label of transaction ${lineId} on account ${accountId}.`);
      } catch (err) { exitWithError(err, Boolean(opts.json)); }
    });

  cmd
    .command("delete-transaction")
    .description("Delete a bank transaction (line)")
    .argument("<account-id>", "Bank account ID")
    .argument("<line-id>", "Transaction (line) ID")
    .option("--confirm", "Skip confirmation prompt")
    .option("--json", "Output as JSON")
    .action(async (accountId, lineId, opts) => {
      try {
        if (
          !(await confirmOrCancel(
            `Delete transaction ${lineId} from account ${accountId}?`,
            opts,
          ))
        )
          return;
        if (dryRunJson("bank.deleteTransaction", { accountId, lineId })) return;
        const client = createClient();
        await client.delete(`bankaccounts/${accountId}/lines/${lineId}`);
        if (opts.json) { printJson({ deleted: lineId }); return; }
        printInfo(`Deleted transaction ${lineId} from account ${accountId}.`);
      } catch (err) { exitWithError(err, Boolean(opts.json)); }
    });

  return cmd;
}

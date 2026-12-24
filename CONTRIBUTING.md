# Contributing

## Setup

```bash
git clone https://github.com/VidGuiCode/dolibarr-cli.git
cd dolibarr-cli
npm install
```

## Development

```bash
bun src/cli.ts              # run without building
npm run build               # compile TypeScript
npm run typecheck           # type check only
npm test                    # run tests
npm run lint                # lint
npm run scrub               # fail on personal URLs, emails or IP addresses
npm run smoke               # pack, install and run the package as a user would
npm run format              # format
```

CI runs all of these except `format` on Linux, Windows and macOS for every pull request.

## Disposable Dolibarr instance

After `npm ci`, start Docker with Compose v2 and run this from the repository root.

```bash
docker compose up -d && npm run seed
```

The first run can take several minutes. The seed script waits for Dolibarr 20.0.4,
enables the modules used by the CLI and generates a key for the container's admin.
It prints `DOLIBARR_URL` and `DOLIBARR_API_KEY` locally. Set both in a temporary shell
to try the CLI without changing your config. Omit `--profile`, which overrides them.

The web UI at `http://127.0.0.1:18080` uses `scratch` for both login and password.
Keep this service on loopback and use synthetic data only. MariaDB has no published port.
The seeder ignores CLI profiles and environment credentials. Running it again reuses
the customer, draft invoice and order, bank account, project, task and expense report.
Use `docker compose down -v` to discard the scratch database and documents.

### Offline tests and fixture recording

`npm test` replays the committed fixtures by default. No server or credentials are
needed. To select a different directory or try the compiled CLI in a POSIX shell, run

```bash
DOLIBARR_REPLAY=tests/fixtures npm test
npm run build
DOLIBARR_REPLAY=tests/fixtures node dist/cli.js invoices list --json
```

To refresh fixtures, start with a clean scratch instance and run `npm run seed -- --record`.
This runs the integration tests against the live API. Review the changes under
`tests/fixtures` and run `npm run scrub` before committing. CI repeats the live run
and checks for drift.

For individual CLI requests, set `DOLIBARR_RECORD=<directory>` with the scratch
credentials. Recording makes real requests, including writes. Only local servers
are accepted. The recorder keeps the final HTTP status and a limited set of JSON
fields, including numeric IDs and amounts. It strips credentials, arbitrary text
and unknown fields before writing. It replaces non-JSON content with a marker.
Never record from a database containing real data.

The filename is a hash of the method, path with query and serialized body. Use the
same arguments when replaying. Repeated recordings replace the previous response.
A missing or malformed fixture fails without contacting Dolibarr. Replay simulates
API responses only. It cannot verify current server behavior or undo local file operations.

## Adding a Command

1. Create `src/commands/{resource}.ts`
2. Export a `Command` instance
3. Register it in `src/cli.ts` via `program.addCommand()`
4. Follow the existing patterns (list/get/create/update/delete + resource-specific actions)
5. Support `--output table|json|csv` on read commands and `--dry-run` on mutations

## Conventions

- Commands are thin — put logic in `src/core/`
- Use native `fetch` — no HTTP libraries
- `commander` is the only runtime dependency
- Match the style of plane-cli and solidtime-cli

## No personal hardcoded values

This is an open-source tool. It is built for every Dolibarr user, not for any one maintainer or contributor. Do not hardcode personal values anywhere in the codebase — including source, tests, docs, examples, CHANGELOG, or prompt defaults:

- No personal URLs, instance hostnames, or IP addresses
- No personal email addresses, account IDs, API keys, or usernames
- No company names, project refs, or customer data from any real Dolibarr instance

Use placeholders like `https://erp.example.com`, leave defaults blank so the user is prompted, or read values from environment variables / config. If you find a hardcoded personal value while working on something else, remove it as part of your change.

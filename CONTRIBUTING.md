# Working on the local Callaroo MCP simulation

Work in a standalone checkout or the contents of a locally reviewed source snapshot, never in a production deployment. Use a POSIX shell, Node **24.24.0** (see `.nvmrc`) and npm **11.21.3**. On a machine with nvm already installed, `nvm use` selects the project pin if installed; check `node -v` and `npm -v`. No global npm installs, database server, API keys, provider account, or `.env` file are needed. Leave any real credentials out.

## Reproduce

In a **fresh disposable copy** of the reviewed source with no `node_modules`, run:

```sh
npm ci --ignore-scripts --engine-strict --no-audit --no-fund
npm run doctor
npm run ci:local
```

A clean install reads the exact public dependencies from the lockfile. It may download packages; it never needs registry credentials for this project. Do not run `npm ci` in a working directory with dependencies you wish to preserve: npm replaces its modules. Fully offline installs additionally require a previously populated cache for this architecture. Copying an existing module tree can exercise the program but does **not** verify a fresh install. Keep optional platform packages and development dependencies enabled. No lifecycle script from any dependency needs to run to build or test the local fixture. Do not expose its listeners to the internet.

`ci:local` is the local-only CI recipe: doctor, typed static lint, maintenance format checks, strict typechecking for the app and catalog, the aggregate compiled test suite, host manifest checks and catalog preflight. It does not push, publish, deploy or start an external CI run. Test listeners bind only to loopback; some runners must explicitly allow loopback and disposable-file writes. Aggregate counts include the sub-suites: do not add their totals together.

- `npm run lint` uses TypeScript's control-flow, unreachable-code and unused-label checks. It is not a standalone security scanner.
- `npm run format:check` verifies LF, whitespace, final newlines and canonical package JSON for the maintenance file list; no global formatter or unrelated source rewrites.
- `npm run deps:inventory` prints installed direct pins plus lock metadata/license-label totals. [Dependency review](docs/DEPENDENCIES.md) explains what this cannot prove.
- Start the read-only demo with `npm start -- --fixture ready --port 0`. Use the loopback URL printed; end only your process with Ctrl-C. See [README](README.md) for discovery and the opt-in synthetic workflow.
- If the version gate fails, select the pin rather than bypassing engine checks. If Inspector is missing, install the full development tree. If a registry or cache is unavailable, record the failing stage; do not claim fresh-install success. Running a clean local test still does not test a hosted ChatGPT integration.

## Changes, review and release

Keep fixture data fictional and changes accompanied by targeted tests. Preserve the default two-read surface, opt-in scopes, no implicit approvals, and private backend authority. Validate the precise source snapshot, not an earlier report. Source allowlist changes require review alongside the diff; unknown nested candidates should stop staging. Do not upload the working tree, local stores or private notes. Inspect only the guarded local artifacts. Never treat a version bump, passing tests, a static manifest or a local archive as proof of publication or production readiness.

Before a public push, the owner must confirm the right to distribute the exact files and the licensing decision, including any decision to share source without an open-source license. Verify the final Git tree against the reviewed file list. Source publication does not authorize publishing to npm, submitting a ChatGPT plugin or deploying a service. Version changes, dependency upgrades and a new source digest each require fresh review and tests.

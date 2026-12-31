# Local simulation acceptance and source review
This project is a local simulation. No real account, phone, paid minutes, provider, production OAuth or host review is validated here. Nothing is submitted or published. Keep fixture data on your own machine. Do not expose either listener through a proxy or tunnel.

## Run from the project directory
Use the project's pinned Node version (see `.nvmrc`) and its already-installed development dependencies. No online reinstall is required for these checks.

```sh
node --version
npm run typecheck
npm run typecheck:catalog
npm test
node catalog/preflight.ts
node dist/src/simulation/demo.js
```

- `npm start -- --fixture ready` starts the **default** loopback mock. It accepts no real credentials and exposes exactly two reads (account readiness, calling balance). Ctrl-C stops it. For port contention use `--port 0` and the actual reported local port. Do not enable a workflow flag on this entry point.
- `npm run demo:workflow -- --synthetic` is the separate opt-in, simulated profile. See [the local workflow guide](LOCAL_WORKFLOW.md) for how to link a fictional client, open the separate first-party sample review, and stop precisely that server. An expired link or approval requires a fresh link and review. Never “fix” a pending hold by deleting the store.
- Use the installed MCP Inspector with `--cli --transport http --protocol-era modern --server-url <exact loopback endpoint> --format json --method tools/list --strict` on the **default** server. A transport/legacy error is not evidence that calling works. History and transcript remain absent from the default server; the expanded opt-in fixture requires distinct grants and current privacy checks.
- `npm run test:durable`, `npm run test:workflow`, `npm run test:release` repeat portions of the aggregate; do **not** add the resulting counts to the total. The five offline lifecycle functions and the two privacy capabilities are not additional tools on the default endpoint.
- The old in-memory lab described in [SYNTHETIC_CALL_LAB.md](SYNTHETIC_CALL_LAB.md) still exists independently of the new durable profile. Its process-lifetime limits apply to that lab only.

## What the evidence can support
| Boundary | Required evidence |
|---|---|
| Default | Exact names, strict input and output descriptors, honest read-only annotations and rejected unavailable tools on actual loopback. |
| State | Interrupted local process before/during commit, lost reply after commit, independent processes, no double reserve/dispatch/settlement, states survive restart. |
| Access and review | Fresh owner/grant, distinct client, explicit browser-style POST, no effect from viewing, old links rejected. |
| Accounting | Same fictional period and store for approval, reserve and settlement; operations never cross accounts or silently move to a new period. |
| Local source | Explicit reviewed paths only, bounded text, immutable external digest, compared staged bytes; clean copied-source build with existing locked modules. |
| Not established | Native Callaroo auth/billing, real phone/audio or consent, operational/legal safety, host registration, listing or release approval. |

## Local source-review folder (no archive or distribution)
```sh
npm run review:source -- create
npm run review:source -- verify <folder-id-from-create> <64-hex-sha256-from-create>
```
The program writes an owner-private folder under `.local` with `source/` and `MANIFEST.json`. Pin the reported digest separately before comparing it later. The manifest lists each source path, byte count and SHA-256. An unreviewed file within a candidate source directory stops the operation; private reports elsewhere in the project are never opened. Neither a passing content scan nor local npm metadata is permission to publish. The package and lock root declare UNLICENSED; their dependency licenses remain unchanged. Do not publish this directory or treat it as a submission package.
No dependencies, compiled files, database, login codes or real account data belong in the review folder. Use a separate disposable working location when testing a clean copy; verification deliberately rejects build and dependency artifacts added to the staged source. If a check fails, leave the source and any retained state intact. Clean up only the exact disposable copy and listeners from that run; do not reset or delete other work.

## Portable local host boundary
OpenAI currently documents matching portable Agent Plugins 1.0.0 root manifests. The reviewed local pair uses `streamable-http`, one fixed 127.0.0.1:3334 default two-read endpoint, and no configured headers, credential, remote identity, executable, or submission metadata. The general Agent Plugins site may publish other revisions; this local pair targets the exact version in current OpenAI examples rather than guessing host support. The local preflight enforces a stricter reviewed subset of the corresponding upstream schemas, not a network validator.

Read-only check:
```sh
npm run review:host
```
It is not a host connection test. Current official public packaging rules require a verified public HTTPS service and explicit authentication setup in the server declaration; authenticated customer operations need real OAuth and consent. Those facts do not apply to the anonymous synthetic default server. This project does not generate the OpenAI-specific OAuth extension with invented URLs or values. A future approved public submission requires accurate policy and support URLs, listing and cleared assets, verified publisher identity, actual reviewer test evidence and the official portal's review process. No icons, secrets, review credentials, live deployment details or publication claim are created for this fixture. Current references (inspected December 29, 2026 UTC):
- [OpenAI package guide](https://developers.openai.com/plugins/build/plugins)
- [OpenAI submission requirements and authentication fields](https://developers.openai.com/plugins/deploy/submission)
- [OpenAI authentication](https://developers.openai.com/plugins/build/auth)
- [OpenAI connection testing](https://developers.openai.com/plugins/deploy/connect-chatgpt)
- [Agent Plugins 1.0.0 plugin schema](https://agent-plugins.org/schemas/1.0.0/plugin.schema.json)
- [Agent Plugins 1.0.0 MCP schema](https://agent-plugins.org/schemas/1.0.0/mcp.schema.json)

The historical format-4 source manifest adds the loopback account transport and tests, workflow presentation and tests, guarded local archive and its guide/tests, and maintenance files (CONTRIBUTING, SECURITY, dependency notes, the comment-only environment example, and the offline checks/tests). Formats 1, 2 and 3 remain verifiable only as historical snapshots against their original exact allowlists and digests; Format 5 adds only the separately configured authenticated read adapter, contract, documentation, and tests. Formats 1–4 keep their historical verification rules; use format 5 for current clean reproduction.
To rerun a **current** pinned local snapshot independently without registry/network installation:
```sh
npm run review:clean -- <folder-id> <manifest-sha256>
```
This is a disposable copied-source check, not a fresh installation. The copied dependency graph is compared to the existing installed graph by path, mode, size, content hash and symlink target; links outside the package tree are refused. No local credentials or npm config are passed. Test processes use a disposable HOME/TMPDIR. The strict Node version must match the snapshot. The command runs the strict local tests and preflight only, closes test listeners, and deletes the exact temporary copy. No real host/tunnel preview is attempted.

- [npm metadata license and private package guidance](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#license)

### No raw npm packing
This is not a distributable npm library. Do not run npm pack, npm publish or zip/archive the working tree. Npm normally bundles many files by default; private:true alone blocks publication, not packing. This package sets an empty optional files list and has no main, binary, exports or lifecycle packaging entrypoints. A disposable dry-run test confirms fabricated SQLite sidecars, private notes, sources, manifests and built runtime are omitted even with lifecycle scripts ignored. Npm can still include special root files such as README, package.json and a conventional license file if present. This is defense in depth, not a publication mechanism or protection for secrets placed in reserved metadata. For source, use the private source-review command and verify its pinned digest. For the separate local-only two-manifest ZIP, see [archive checks](LOCAL_MANIFEST_ARCHIVE.md). Neither artifact is a distribution or submission approval.

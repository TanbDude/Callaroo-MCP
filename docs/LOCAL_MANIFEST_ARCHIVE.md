# Inspect the local manifest ZIP, not a submission
This produces **one private local review fixture** for the anonymous, fictional two-read server. It does not contain the server or its dependencies; installing this file will not start anything. There is no upload, host connection, plugin registration, pending review or public release.

From the project directory with the pinned Node version and the project's locked dependencies installed:

```sh
npm run review:archive:build
npm run review:archive:inspect
```

The first command uses the exact reviewed root `plugin.json` and `mcp.json`, verifies their pinned SHA-256 and the local host rules, and writes `.local/LOCAL-ONLY-NOT-FOR-SUBMISSION-manifests.zip` (owner-private). Rebuilding does not overwrite an existing file; an existing identical file is inspected. The second command inspects that file without regenerating it: it refuses a missing, changed or overexposed archive. Neither accepts a pathname, URL, arbitrary file or upload destination. The npm commands compile project code first; for inspection with **no build writes**, use `node dist/src/release/local-archive.js inspect` after building once.

Both commands print the archive's SHA-256 and byte count plus the names, sizes and SHA-256 of its two actual payloads. A digest identifies these bytes, not who authored them. A legitimate manifest change requires explicit fixture review and a corresponding updated pin. The ZIP stores two regular files in fixed order with a fixed timestamp (1980-01-01), no compression, no executable modes and no extra metadata. The inspector bounds reads and accepts only a byte-identical reproduction from the approved root manifests, including both file headers, all data and the full ZIP directory. It never extracts files. Compression, links, paths, added/duplicated entries, hidden comments and trailing bytes fail even when a general ZIP application would accept the file. Private notes, source, stores, machine paths and credentials are not inputs.

For an optional independent **read-only** check with Python 3's standard library (not needed by the project):

```sh
python3 -m zipfile -l .local/LOCAL-ONLY-NOT-FOR-SUBMISSION-manifests.zip
python3 -m zipfile -t .local/LOCAL-ONLY-NOT-FOR-SUBMISSION-manifests.zip
```

Keep the ZIP on your machine. Do not upload it, publish it or ZIP the worktree. It points only at the existing loopback fixture, not at a public HTTPS endpoint. It has no real OAuth, verified publisher, listing assets or host review evidence. The independent source-review folder is different: it is an allowlisted **source** snapshot, not a plugin ZIP. The npm project remains private and unlicensed for redistribution.

[OpenAI's package guide](https://developers.openai.com/plugins/build/plugins) describes the portable root manifest and MCP server declarations. [OpenAI's submission guide](https://developers.openai.com/plugins/deploy/submission) distinguishes a package from verified identity, configured public HTTPS/auth for remote MCP, automated checks, review and publication. The [portable plugin schema](https://agent-plugins.org/schemas/1.0.0/plugin.schema.json) and [MCP schema](https://agent-plugins.org/schemas/1.0.0/mcp.schema.json) are the versions named by this fixture. A passing local check is not directory approval or evidence that the target public service exists.

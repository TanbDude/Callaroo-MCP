# Security and supported scope

This is a local-only synthetic prototype. No hosted endpoint, supported production release, public account linking, real calling, billing or vulnerability response service is promised.

- Keep the server on loopback. Do not tunnel it, supply provider credentials, expose mock identity to a network, or replace fictional examples with actual records.
- Treat operation identifiers as references, not permission. Reads and actions must enforce current account, scope, grant and consent. Reviewing is not approval; approval is not dispatch.
- Logs, local state, report files, credentials, raw telephony data, authentication headers and conversation text do not belong in source snapshots, commits, issue reports or submission files.
- If a boundary looks wrong, stop the affected local workflow. Preserve the pinned version, the tool name and a minimal fictional example; share privately with the owner through a channel already known to you. Do not post customer data or secrets, test against a real service, or use a public issue for a sensitive report.
- For private contact information, see [Callaroo’s privacy notice](https://heycallaroo.com/privacy). Keep sensitive details out of public issues. This project does not promise a response deadline or offer a bounty.

Review [contributor checks](CONTRIBUTING.md) and [dependency notices](docs/DEPENDENCIES.md). A passing mock suite or dependency query does not establish security of a live integration.

## Before putting source under version control

Use only the `source/` directory inside the exact snapshot verified with `npm run review:source -- verify <folder-id> <manifest-sha256>`, and review its file list and bytes. Do not use `git add .` in the development workspace. Ignore rules keep common local databases, their WAL/SHM/journal files, recordings, and named private reports out of normal staging; they cannot recognize an arbitrary new note, undo earlier commits, or prevent force-add. Private evidence, generated archives, `.local/` itself, and the source manifest receipt are not public source. If a Git history is later attached, check its complete refs/history separately before any push. Do not publish this snapshot without a separate ownership, licensing and disclosure review.

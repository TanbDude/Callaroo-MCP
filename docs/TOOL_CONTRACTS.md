# Version-1 design catalog and default two-read server

**Choose the right profile.** This page describes the frozen design catalog and the anonymous two-read server, not the current opt-in workflow. The separate [linked local workflow](LOCAL_WORKFLOW.md) implements seven tools on the original fixture grant and nine on the expanded grant, with simulated identity and current permission checks. Nothing here is a native Callaroo integration.

**Local simulation only.** Ask “How much calling time does this example have?” to exercise the balance read. For the ready fixture it reports **14m 30s spendable** (16m 30s available). No real account, call, paid minutes, address book or transcript is connected. No OAuth credentials are needed or accepted by the default anonymous endpoint.

## What runs on the default anonymous server

| Tool | What it does | Input → result |
|---|---|---|
| `get_account_readiness` | Checks the selected fictional account. A ready fixture does **not** grant permission to place a call. | `{}` → availability, bounded reasons, and `canPrepare: false` |
| `get_calling_balance` | Reads the selected example period, without modifying any minutes. An unavailable snapshot is not a zero balance. | `{}` → available, optional spendable, reserved, pending and settled seconds, and period end |

The local fixture models `account:read`; it does not implement external account linking. Both tools are registered read-only, closed-world, idempotent and non-destructive. Success results carry `schemaVersion: 1`, `mode: "simulation"`, an `asOf` UTC timestamp and `data`. A domain refusal is an MCP error result with structured `code`, `retryable`, a safe `message`, and `correlationRef`. An unsuccessful protocol request may instead return a JSON-RPC error.

## Designed in catalog v1; withheld on the default server

These entries have typed, offline-validated design schemas. They have **no handlers on the default two-read server**; their separate opt-in workflow implementations are tested against the scoped fictional service. The catalog is never a tool registry. Future scopes below are design requirements, not grants, and future outputs are examples of a possible contract, not verified production behavior.

| Tool | Intended behavior | Scope and release condition |
|---|---|---|
| `prepare_call` | Draft one factual question for a permitted recipient, using an opaque selection and request key. Return the exact revision for first-party review. No dial or hold. | `calls:prepare`; needs scoped identity, trusted recipient selection and first-party review. |
| `start_approved_call` | Request one operation for the exact reviewed proposal revision. Queued is not ringing or answered. | `calls:start`; explicit intent, valid human approval, current permission, sufficient allowance and proven Stop/recovery. |
| `get_call_status` | Read the state and settlement of this owner's exact operation without treating an unknown outcome as success. | `calls:read`; authoritative owner-scoped operation projection. |
| `cancel_call` | Request Stop for an exact operation and revision. A Stop request is not proof the call ended or cost nothing. | `calls:stop`; explicit intent, tested queued and active stop, duplicate prevention and reconciliation. |
| `get_call_result` | Return a short redacted verified answer or a reason no answer can be shown. No summary on pending, failed or withheld results. | `calls:read`; evidence tied to the operation, verified ownership, privacy and retention. |

For the proposed writes, preserve the same request key and content when recovering a receipt; a changed request must not reuse a previous authorization. A connection timeout is never permission to dial again. Conservative design annotations do **not** promise idempotent writes before that guarantee is measured. The candidate review URL is a relative navigation path; a future approved client must resolve it only against its trusted, fixed first-party origin. Merely navigating to it must never approve or dispatch. Draft schemas bound string sizes; validation alone cannot assess factual purpose, consent or redact speech.

## Deferred in catalog v1; opt-in on the expanded fixture

- `list_recent_calls` (v1 design: `calls:read`; expanded working fixture: distinct `calls:history`): up to 20 masked summaries per page (default 10). Requires ownership, deletion and cursor isolation, with no fallback to broader history.
- `get_permitted_transcript` (`calls:transcript`): up to 25 already-retained and redacted segments per page, only after separate permission, jurisdiction, deletion and retention review. Withheld responses contain no segments. No audio URL, recording activation or search.

## Run and verify locally

From the project directory, use the project-pinned Node 24 runtime on your PATH. No new install is necessary on the prepared checkout.

```sh
node --version
npm run build
node dist/src/cli.js --fixture ready --port 3334
```

Stop the demo with Ctrl-C. It binds to loopback only. In another terminal from the same directory and runtime:

```sh
node catalog/contracts.ts
node catalog/preflight.ts
node --test catalog/contracts.test.ts catalog/parity.test.ts
```

The first command prints JSON Schema for all nine contracts. The second verifies the pinned dependency tree, that npm publishing is disabled, and that the compiled design catalog matches the frozen `catalog/tool-contracts.v1.json`. The tests exercise the actual loopback endpoint on their own ephemeral port, not on port 3334. The optional `--check-stage <directory>` verifies an existing documentation packet: exactly this guide (named `TOOL_CONTRACTS.md`) and the identical golden JSON (named `tool-contracts.v1.json`), nothing else. It writes no files.

A documentation packet is **not** a submission ZIP. No manifest, public server, credentials, automated calls, closed-beta qualification, real-user billing proof or directory listing is delivered by this preflight. Do not package the working directory.

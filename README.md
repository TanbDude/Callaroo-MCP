# Callaroo MCP · Local simulation
A standalone TypeScript MCP adapter you can run and inspect before connecting the private Callaroo backend.

**Local development only.** All sample accounts, seconds, recipients, answers and transcript text are fictional. No telephone network, production account, real payment or public plugin is connected. The local mock is not a substitute for production consent or security review.

## Quick start

Use Node 24.24.0 and npm 11.21.3. This project does not require a service account, API keys or an environment file. From the project directory with the pinned toolchain on PATH:

```sh
# Fresh disposable checkout only (skip if pinned dev dependencies are already installed):
npm ci --ignore-scripts --engine-strict --no-audit --no-fund
npm run doctor
npm run ci:local
```

See [contributor setup and troubleshooting](CONTRIBUTING.md), [security boundaries](SECURITY.md) and [dependency notices](docs/DEPENDENCIES.md).

### 1. Default two-read server

```sh
npm start -- --fixture ready
```

In another terminal, from this project and with the same pinned PATH:

```sh
./node_modules/.bin/mcp-inspector --cli --transport http --protocol-era modern --server-url http://127.0.0.1:3334/mcp --format json --method tools/list --strict
```

Discover only `get_account_readiness` and `get_calling_balance`. The server is not authenticated and cannot place a call or access an actual account. Stop the exact process with Ctrl-C. If port 3334 is busy, use `npm start -- --fixture ready --port 0` and substitute the actual printed loopback endpoint in Inspector; do not change the local manifest to an external address.

### 2. Optional authenticated synthetic workflow

```sh
npm run demo:workflow -- --synthetic
```

In its terminal, type `help`. Use a one-time, randomly generated 32–100-character base64url pairing secret (not a password). For the original seven-tool test link use `link ONE_USE_SECRET` or for the explicit nine-tool test profile use `link-full ONE_USE_SECRET`. Input is intentionally hidden. Open the **printed local review address** only in your browser, enter that same one-time secret and choose a fictional recipient. Follow the [step-by-step workflow](docs/LOCAL_WORKFLOW.md) for `prepare`, deliberate approval of the exact revision, then explicit `start` and `status`. Use `stop` or trusted operator fixture-only evidence. This endpoint uses its own ephemeral loopback port; it is not in the portable plugin manifest.

The complete opt-in fixture contains:
| Tool | Purpose |
|---|---|
| `get_account_readiness` | Synthetic eligibility and preparation readiness |
| `get_calling_balance` | Current fixture period, available/reserved/pending/settled seconds |
| `prepare_call` | One fixed question to an authorized fictional selection; no hold |
| `start_approved_call` | Admit an explicitly approved exact revision; no real dial |
| `get_call_status` | Observed status and execution revision |
| `cancel_call` | Exact local Stop; request is not terminal evidence |
| `get_call_result` | Evidence-projected fixed fictional answer or bounded status |
| `list_recent_calls` | Bounded masked history for this exact authorized grant |
| `get_permitted_transcript` | Fixed fictional text only with additional scope, capture consent, evidence and current permission |

The last two do not appear in the original grant. No transcript or recording is created by discovery or reading; synthetic operator control and current authorization decide what may be returned. Read-only links still see only two. No raw phone numbers are accepted. Opening or reloading review does not approve; explicit approval does not reserve; only a separate Start may reserve fixture seconds. Current approval, recipient, consent, grant, request and operation revision checks are essential. Results may stay unknown or withheld. Don't redial after ambiguity. End the exact demo with Ctrl-C; retain `.local/synthetic-workflow-v1` for recovery rather than deleting a pending hold. No public tunnel.

## Local package, reproducible evidence and diagnosis

```sh
npm run review:host
node catalog/preflight.ts
npm run review:source -- create
# Use the folder and SHA-256 printed by create, exactly:
npm run review:source -- verify <folder-id> <manifest-sha256>
npm run review:clean -- <folder-id> <manifest-sha256>
```

- `plugin.json` and `mcp.json` follow the OpenAI-documented portable Agent Plugins 1.0.0 layout, with one **fixed default read-only loopback** server. The deliberately guarded source snapshot lives in `.local/source-review-…/source/`; it is not a submission ZIP. Do not upload or install it to an external host.
- Clean-review checks a pinned source manifest, copies exactly the existing installed dependencies into a temporary directory (no install/download), reruns strict builds, tests, preflight and the original offline walkthrough, and removes only that temporary copy. Keep the pinned source and its receipt unchanged.
- See [local acceptance](docs/LOCAL_ACCEPTANCE.md), [fixture walkthrough](docs/LOCAL_WORKFLOW.md) and [frozen baseline contracts](docs/TOOL_CONTRACTS.md). The old offline lab remains separate. Scope-specific test scripts may repeat subsets; never add their counts to the aggregate.

### What a successful local test proves

The pinned Inspector and the default simulator speak MCP revision `2026-07-28` (modern, per-request version). A client starting with the legacy `2025-11-25` initialization handshake is deliberately refused and told which revision is supported. The default fixture does not silently downgrade. The separate opt-in authenticated adapter supports both the 2025 stateless handshake and the 2026 per-request protocol. A passing Inspector run does **not** show that ChatGPT, Codex, or any particular host has negotiated this revision or linked an account.

### Connecting a future staging server to ChatGPT

1. **Do not forward either fixture in this project.** First prepare a separate, approved two-read staging service backed by disposable accounts. It needs standard [MCP OAuth discovery and authorization](https://developers.openai.com/plugins/build/auth), an audience-bound grant, and server-side scope and owner checks. The public demo has none of this; the opt-in workflow simulates it.
2. With owner approval, use a controlled HTTPS endpoint with streamable HTTP, or an authorized [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) to that staging service. A tunnel provides connectivity, not user authorization. It is not the public HTTPS endpoint required for remote directory submission.
3. In an eligible web workspace, an authorized developer follows [OpenAI's connection guide](https://developers.openai.com/plugins/deploy/connect-chatgpt): Plugins → **+** → **Add custom MCP server**. Review authentication, scopes, and discovered tool names before installing the test plugin. [Workspace plan and role restrictions](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) apply.
4. On the actual target host, record the negotiated protocol, discovery of only the two approved reads, successful reads for each of two test accounts, rejection of unauthorized access, then revocation and denial. Until these pass, host compatibility is **not verified**. Never fix a host mismatch by disabling a guard or uploading the local two-manifest ZIP.

## Before real integration and public release

Connect the **private** service only in a later authorized phase: actual identity, authoritative entitlements and current grant/approval, provider/telephony and exact settlement, retention/privacy/consent, production HTTPS and OAuth, host tests and legal qualification. Public submission also needs verified ownership and publisher, reviewed icons and policy/support links, reviewer evidence, and owner authorization. No production service or ChatGPT connector has been configured by these commands.

Never run raw npm pack or archive the working tree. Optional npm pack content is disabled with an empty files list, and the local app has no npm import or binary entry point. Npm can still include mandatory metadata such as package.json and README; use the guarded source-review route for source, or the [two-manifest local ZIP](docs/LOCAL_MANIFEST_ARCHIVE.md) for inspecting the local fixture; neither is a public release.

**Distribution:** This is source for the local simulator, not an npm release, a hosted service or a ChatGPT listing. The package is marked `private: true` to prevent npm publication and `UNLICENSED`; no open-source license is included. See [dependency notices](docs/DEPENDENCIES.md) for third-party packages.

## Optional authenticated reads

The demo and its manifests are unchanged. A separate [authenticated read adapter](docs/AUTHENTICATED_READS.md) can be explicitly embedded by a trusted host. It has no endpoint or credentials by default, no simulated fallback, and no calling tools.

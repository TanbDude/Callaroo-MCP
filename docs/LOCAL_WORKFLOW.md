# Local synthetic workflow

The regular `npm start -- --fixture ready` still exposes exactly two fictional reads. The separate opt-in program and local acceptance tests use only sample owners, sample recipients and an isolated allowance ledger. Nothing dials, spends money or retrieves real call history.

## Fixture profile

The original five-scope grant has seven tools; an explicitly extended grant has nine:
- `get_account_readiness` checks synthetic eligibility but does not authorize Start.
- `get_calling_balance` reads the same fictional ledger that Start reserves against.
- `prepare_call` proposes one fixed question, a 60–120-second cap and one short-lived selection reference from the local review page. It does not reserve time.
- `start_approved_call` consumes only the separately approved revision. The result is a queued fake operation and a hold.
- `get_call_status` reads observed state and the stored operation revision. A lost acknowledgment means unknown, not connected.
- `cancel_call` releases an undispatched operation, or requests a stop on an already dispatched one. A requested stop is not evidence of termination.
- `get_call_result` returns a short fixed fictional answer only after matching fixture evidence; otherwise it returns a status.
- `list_recent_calls` reads only current grant’s bounded masked synthetic history with the separate `calls:history` scope. No account override, recipient search, or phone list; the local history window is 24 synthetic hours.
- `get_permitted_transcript` needs a distinct `calls:transcript` grant **and** separately enabled fictional capture consent before admission; only verified connected fixture evidence and a positive settled duration may produce two fixed invented text segments. No recording or media. Retention is at most 120 synthetic seconds; page cursors expire at most 30 seconds after issuance and cannot move between grants, queries or operations.

Read-only grants cannot discover or call write tools. No tool approves, selects an arbitrary destination, enables capture consent, emits provider events, deletes data or returns real recordings/history. A read-only grant may request specific history/transcript scopes without acquiring prepare/start/stop. The fixture reader client permits only account:read. This profile has no real credentials, remote issuer, billing service or provider capability.

## Human review

An operator pairs the exact already-linked fixture grant with a local browser, separate from the client bearing an OAuth token. Open the printed loopback origin at `/review` and enter the one-time operator secret via the password field. Do not put that secret, bearer, or cookie in a URL, chat, screenshots or logs. Choose a fictional entry, then give only its bounded selection reference and one fixed fictional question to the local client. The shop question is “When does the demo shop close?”; the workshop question is “Is the demo workshop open?”.

After Prepare, visit its relative review URL in the paired browser. Read the masked recipient, purpose, question, maximum hold, available seconds, expiry and exact revision. Reopening the page does not approve the proposal. Approve or Decline by deliberately pressing a button. Approval creates no hold. Start is a separate, scoped tool call with its own exact proposal revision and retry key. Stop uses the **operationRevision** returned by Start or Status, not the proposal's revision.

Linking a second time as the same fixture client replaces the previous grant. A process restart replaces the synthetic issuer; stale bearer tokens, review sessions and approvals cannot be transferred to a new grant. Retained operations belong to the original grant and are reconciled by the exact trusted fixture operator only. No new grant inherits old operations. Loopback HTTP is deliberate and is not proof of production HTTPS cookie behavior or any ChatGPT host registration.

## Start it on the Mac

```sh
cd "$HOME/callaroo-MCP"
export PATH="$HOME/callaroo-mcp-references/toolchain/node-v24.24.0-darwin-arm64/bin:$PATH"
export npm_config_offline=true npm_config_update_notifier=false
npm run test:workflow
npm run demo:workflow -- --synthetic
```

The second command opens an ephemeral 127.0.0.1 listener, not an external service. In the terminal running it, enter `link ONE_USE_SECRET` (input intentionally hidden; use a fresh randomly generated 32–100-character base64url value, never a personal password). The in-process sample client goes through the actual local PKCE endpoints without printing its bearer. In the browser at the printed `/review` URL enter the same one-time secret, choose **Fictional shop**, and copy its selection reference. Type `prepare SELECTION_REF` in the running console. Open the returned relative review URL on the printed local origin and make a decision. Then type `start` deliberately, `status`, and either `stop` to cancel the queued operation or `fixture-finish` to supply fixed operator-only evidence for a simulated completion. Use `result` and `balance` to see the outcome. `fixture-finish` is an operator command, not an MCP tool. `help` reprints the steps. An independently connected local fixture client can instead be paired via `pair CLIENT FIXTURE_GRANT ONE_USE_SECRET`.

The synthetic token lasts 120 seconds and the setup/CSRF ticket 60 seconds at most. Do not print, copy into chat, or save real or demo secrets. Refusals do not trigger an automated retry. On expiry, relink and choose and review a fresh proposal; relinking is not a way to adopt the old operation. Stop the exact demo with Ctrl-C. Its owner-only `.local/synthetic-workflow-v1` is retained to preserve any fake hold; do not clear ambiguous state. The normal two-tool demo has a separate entrypoint and cannot turn into this seven- or nine-tool profile with a flag.

The protocol tests include a real OS-process SIGKILL and restart, an exact trusted operator recovery, same-owner/different-client isolation, short-lived one-use form tickets, a declined/edited proposal, zero allowance, and a full 180 → 120 → 155 fictional seconds journey. These are local scripted HTTP and storage exercises, not proof of real human consent, a real call, phone minutes or a public app launch.

For a retained operation after issuer restart, a trusted operator may type `fixture-recover-stop OPERATION_REF` in the local console. A queued operation can release without dispatch; a previously dispatched operation remains pending until actual synthetic terminal evidence. This is not a model tool and never manufactures a result or re-dials.

## Optional nine-tool walkthrough

Use the separate explicit `link-full ONE_USE_SECRET` console command rather than `link` to request the two optional privacy scopes. The ordinary link maintains exactly seven tools. An unauthenticated or invalid-token discovery challenge asks for only `account:read`; it never requests Start, history, or transcript automatically. Actual remote-host scope step-up is not implemented.

1. Pair the local browser with the exact extended fixture grant via `/review`. Choose **Fictional shop**, copy its selection reference, and run `prepare SELECTION_REF`.
2. The review shows consent OFF by default. If you deliberately want to exercise fictional transcript evidence, enter the trusted local operator command `fixture-consent shop on` **before Start**. Reload the exact draft to see the status. Scope alone, approval alone, and turning consent on after Start cannot backfill permission. `fixture-consent shop off` withdraws the separate capture permission.
3. Deliberately approve the draft in your paired browser. No reserve yet. Run `readiness` and `balance` if desired, then `start`. Run `status` and `history` to inspect the created synthetic operation.
4. To see an in-flight Stop, run `fixture-connect` in the console (a trusted, fixed connected/answer evidence action), then `status` and `stop`. Stop is pending until terminal evidence. Run `fixture-finish` to apply fixed terminal evidence (25 synthetic seconds). `result` shows the fixed answer; `balance` shows settlement.
5. `history` and `history-next` read bounded pages; `transcript` and `transcript-next` read at most one fictional segment each from the last admitted operation. An unavailable response is honest: capture defaults off, may be withheld, not retained, or expired, and cannot survive grant replacement. `fixture-delete-transcript OPERATION_REF` or `fixture-hide-history OPERATION_REF` are deliberate operator-only exact-grant commands. They remove the corresponding projection without changing reserved/settled accounting. No MCP deletion or consent tools exist.

A fresh test profile may show 180 available before Start, 120 after its 60-second hold, then 155 after final 25-second settlement. Existing synthetic stores retain their previous state; do not reset them to reproduce sample arithmetic. Relaunching or relinking never gives the model a previous grant's history or transcript. The durable migration preserves prior accounting and does not invent history timestamps or transcript evidence for prior records.

The responsive review UI has only native HTML forms, semantic headings/labels, a visible focus outline, explicit scope/consent status and a static CSS sheet restricted by its exact CSP hash. No script, remote font, image or asset is requested. Capture consent is displayed read-only in the browser. Stale browser sessions report expiry and reconnect steps. Scripted HTTP and terminal tests are functional local evidence; actual human approval and production accessibility/usability/host acceptance require independent review.

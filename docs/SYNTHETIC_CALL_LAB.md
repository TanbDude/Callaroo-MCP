# Isolated synthetic call lifecycle lab

This is a deterministic **offline test harness**, not the public MCP registry or a phone app. No network, phone number, real recipients, providers, accounts, OAuth tokens, recordings, or charges. All data is fabricated and disappears when the process exits. The regular local MCP endpoint still discovers only its two read-only mock tools.

## Run

Use the project's pinned Node 24, as in the original local setup. From the project folder:

```sh
npm run build
node dist/src/simulation/demo.js
node --import tsx --test tests/simulation/lab.test.ts
node --test catalog/simulation-parity.test.ts
```

The demo accepts no arguments. It prints a fictional proposal, separate trusted fixture review and approval, one reserve, admission, unknown fake dispatch acceptance, one Stop request, verified fictional answer and end, and settlement. Expected example: 180 included seconds → draft and review still 180 available → reserve 60 (120 available) → fake end consumes 25 (155 available). A duplicate end is ignored; one fake dispatch and one fake Stop are recorded, with zero real calls.

## What is implemented in the isolated lab

| Operation | Accepted fixture behavior |
|---|---|
| Draft | Only allowlisted fictional selection and fixed factual questions, bound to opaque fixture owner+grant. Exact request replay; changed content under that key conflicts. No hold. |
| Trusted review | Separate opaque handle issued by an isolated test-only first-party capability. Opening/reloading does not approve. Approve or decline the exact displayed revision; edits invalidate old approvals. |
| Admission | Recheck grant, policy, recipient permission, eligibility, funding period, expiry, cap and available seconds. One consumed approval maps to one operation and one reserve. Different client may not reuse it. |
| Fake dispatch | Recheck policy at dispatch. Accept, refuse or model lost acknowledgement without redialing. Unknown acceptance is not connected or completed. |
| Status | Distinguish queued, dispatching, unknown acceptance, evidence-backed ringing/connected, stopping, reconciling and terminal. Settlement is separate. |
| Stop | Queued operation releases its hold without sending; active/unknown sends one simulated Stop command and preserves reserve until evidence. Refusal of Stop reconciles; a separately authorized fixture operator can stop after grant revocation. |
| Result | A terminal operation's verified fictional evidence can yield a fixed synthetic answer. Missing, contradictory or withdrawn permission yields no answer text. Late contradictory evidence can withhold a previous result without reopening terminal state or settling twice. |
| Accounting | Append-only private journal records reserve, release and one settlement by original account and funding period. Transactions clone, check invariants then swap; same-key/same-digest receipts survive recreation of the command facade **within this process**. |
| Failures | Before-commit failure rolls back; after-commit lost receipt replays; duplicate/conflicting/out-of-order events are tested; missing or contradictory duration keeps the reserve pending; rollover preserves original period entries. |

The two deferred tools (history and transcript) remain unimplemented. The five synthetic command/projection methods are NOT exposed to MCP, even on loopback. Offline tests validate their successful wire envelopes against the proposed frozen catalog; the lab throws bounded local refusal codes for invalid or denied requests instead of constructing a public MCP error result.

## Intentional gaps

- The fixture principal/review handles exist in private WeakMaps, with one dedicated test-owned factory. They are not real browser sessions, first-party human consent, signed provider events or connected-account identity.
- This is one synchronous in-memory state owner, not a distributed queue/database, native billing ledger or proof of atomicity across parallel workers/processes. Facade recreation is not crash durability across OS restart.
- The provider event channel is an explicit test-only control object. There is no carrier or webhook authentication. Ambiguous late/out-of-order evidence can conservatively leave an unresolved hold; no claim of a complete reconciliation service.
- The operation reference binds an immutable fixture execution at revision 1. An eventual external cancel contract must deliver a verified operation revision to the client; do not infer it or treat this constant as a production state version.
- The fake authority is deliberately disjoint from the separate synthetic OAuth/account projection harness. Native grant, approval, ledger and provider behavior must later be integrated and independently tested; none is qualified by these mocks.
- No public endpoint, submission package, deployment, live outbound action or real phone functionality is present. Keep withheld tools absent from MCP discovery until all release gates and separate permissions are satisfied.

import type { AccountSnapshot, DemoPrincipal, ReadOnlyDemoDomain, SnapshotResult } from "../domain-client.js";
import { balanceData } from "../contracts/v1.js";

const asOf = "2026-12-01T12:00:00Z";
const periodEndsAt = "2027-01-01T00:00:00Z";
export const fixtureNames = ["ready", "other", "unpaid", "no-line", "exhausted", "unavailable", "no-scope"] as const;
export type FixtureName = typeof fixtureNames[number];
type Seed = Readonly<{ principal: DemoPrincipal; snapshot: AccountSnapshot | null; initialIncluded?: number }>;

function seed(name: FixtureName, state: Omit<AccountSnapshot, "asOf"> | null, initialIncluded?: number): Seed {
  const account = Object.freeze({
    subject: "fictional-owner-" + name,
    accountRef: "fictional-account-" + name,
    scope: name === "no-scope" ? "none" : "account:read",
  } as const);
  const snapshot = state === null ? null : Object.freeze({
    ...state,
    asOf,
    ...(state.balance ? { balance: Object.freeze(balanceData.parse(state.balance)) } : {}),
  });
  if (snapshot?.balance) {
    const b = snapshot.balance;
    if (initialIncluded === undefined ||
        b.availableSeconds !== Math.max(0, initialIncluded - b.settledSeconds - b.pendingSeconds - b.reservedSeconds) ||
        (b.spendableSeconds ?? b.availableSeconds) > b.availableSeconds) {
      throw new Error("Invalid synthetic ledger fixture");
    }
  }
  return Object.freeze({ principal: account, snapshot, ...(initialIncluded === undefined ? {} : { initialIncluded }) });
}
const readyState = {
  paid: true, dedicatedLineActive: true,
  balance: { availableSeconds: 990, spendableSeconds: 870, reservedSeconds: 120, pendingSeconds: 90, settledSeconds: 600, periodEndsAt },
};
const seeds: Readonly<Record<FixtureName, Seed>> = Object.freeze({
  ready: seed("ready", readyState, 1800),
  other: seed("other", { paid: true, dedicatedLineActive: true,
    balance: { availableSeconds: 375, reservedSeconds: 25, pendingSeconds: 0, settledSeconds: 100, periodEndsAt } }, 500),
  unpaid: seed("unpaid", { paid: false, dedicatedLineActive: false }),
  "no-line": seed("no-line", { ...readyState, dedicatedLineActive: false }, 1800),
  exhausted: seed("exhausted", { paid: true, dedicatedLineActive: true,
    balance: { availableSeconds: 60, spendableSeconds: 0, reservedSeconds: 60, pendingSeconds: 0, settledSeconds: 300, periodEndsAt } }, 420),
  unavailable: seed("unavailable", null),
  "no-scope": seed("no-scope", readyState, 1800),
});
export function isFixtureName(name: string): name is FixtureName {
  return (fixtureNames as readonly string[]).includes(name);
}
export function fixturePrincipal(name: FixtureName): DemoPrincipal {
  return seeds[name].principal;
}
export class FakeDomain implements ReadOnlyDemoDomain {
  readonly mode = "simulation" as const;
  #reads = 0;
  get readCount(): number { return this.#reads; }
  /** Deterministic test witness: the entire immutable fake ledger snapshot. Never exposed by MCP. */
  ledgerFingerprint(): string { return JSON.stringify(seeds); }
  readAccount(principal: DemoPrincipal): SnapshotResult {
    this.#reads++;
    const own = Object.values(seeds).find(s =>
      s.principal.subject === principal.subject &&
      s.principal.accountRef === principal.accountRef);
    if (!own) return { ok: false, code: "NOT_FOUND" };
    if (own.principal.scope !== "account:read" || principal.scope !== "account:read") {
      return { ok: false, code: "SCOPE_REQUIRED" };
    }
    if (!own.snapshot) return { ok: false, code: "TEMPORARILY_UNAVAILABLE" };
    return { ok: true, snapshot: own.snapshot };
  }
}

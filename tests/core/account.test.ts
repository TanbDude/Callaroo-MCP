import assert from "node:assert/strict";
import { test } from "node:test";
import { balanceOutput, emptyInput, errorOutput, readinessOutput } from "../../src/contracts/v1.js";
import { FakeDomain, fixturePrincipal } from "../../src/testing/fake-domain.js";
import { formatSeconds, getAccountReadiness, getCallingBalance } from "../../src/tools/account.js";

test("ready fixture reads exact seconds and immutable snapshot, no preparation", () => {
  const domain = new FakeDomain();
  const before = domain.ledgerFingerprint();
  const principal = fixturePrincipal("ready");
  const ready = readinessOutput.parse(getAccountReadiness(domain, principal).structuredContent);
  assert.equal(ready.data.availability, "simulation_ready");
  assert.equal(ready.data.canPrepare, false);
  const result = getCallingBalance(domain, principal);
  assert.deepEqual(balanceOutput.parse(result.structuredContent), {
    schemaVersion: 1, mode: "simulation", asOf: "2026-12-01T12:00:00Z",
    data: { availableSeconds: 990, spendableSeconds: 870, reservedSeconds: 120, pendingSeconds: 90,
      settledSeconds: 600, periodEndsAt: "2027-01-01T00:00:00Z" },
  });
  assert.match(result.content[0]!.text, /Simulation only: 14m 30s spendable/);
  assert.equal(domain.ledgerFingerprint(), before);
  assert.equal(domain.readCount, 2);
});
test("different synthetic owner: no account selectors or shared snapshot", () => {
  const domain = new FakeDomain();
  const a = fixturePrincipal("ready"); const b = fixturePrincipal("other");
  const data = balanceOutput.parse(getCallingBalance(domain, b).structuredContent).data;
  assert.equal(data.availableSeconds, 375);
  assert.equal(data.spendableSeconds, undefined);
  assert.match(getCallingBalance(domain, b).content[0]!.text, /spendable time was not supplied/);
  const foreign = { ...a, accountRef: b.accountRef };
  const missing = { ...a, accountRef: "nonexistent" };
  const deny = errorOutput.parse(getCallingBalance(domain, foreign).structuredContent).error;
  const notFound = errorOutput.parse(getCallingBalance(domain, missing).structuredContent).error;
  assert.equal(deny.code, "NOT_FOUND");
  assert.deepEqual({ ...deny, correlationRef: "" }, { ...notFound, correlationRef: "" });
});
test("positive gross balance without a spendable projection does not report readiness", () => {
  const domain = new FakeDomain();
  const principal = fixturePrincipal("other");
  const result = getAccountReadiness(domain, principal);
  assert.deepEqual(readinessOutput.parse(result.structuredContent).data, {
    availability: "unavailable", reasons: ["SIMULATION_ONLY", "DEPENDENCY_UNAVAILABLE"], canPrepare: false,
  });
  assert.match(result.content[0]!.text, /could not be verified/);
  const balance = getCallingBalance(domain, principal);
  assert.equal(balanceOutput.parse(balance.structuredContent).data.availableSeconds, 375);
  assert.match(balance.content[0]!.text, /spendable time was not supplied/);
});
test("scope is checked against actual fixture as well as caller context", () => {
  const domain = new FakeDomain();
  const noScope = fixturePrincipal("no-scope");
  for (const p of [noScope, { ...noScope, scope: "account:read" as const }, { ...fixturePrincipal("ready"), scope: "none" as const }]) {
    assert.equal(errorOutput.parse(getCallingBalance(domain, p).structuredContent).error.code, "SCOPE_REQUIRED");
  }
});
test("unpaid/no dedicated line/exhausted are not ready", () => {
  const domain = new FakeDomain();
  const unpaid = fixturePrincipal("unpaid");
  assert.equal(readinessOutput.parse(getAccountReadiness(domain, unpaid).structuredContent).data.availability, "not_eligible");
  assert.equal(errorOutput.parse(getCallingBalance(domain, unpaid).structuredContent).error.code, "NOT_ELIGIBLE");
  assert.equal(readinessOutput.parse(getAccountReadiness(domain, fixturePrincipal("no-line")).structuredContent).data.availability, "not_eligible");
  const exhausted = fixturePrincipal("exhausted");
  assert.equal(readinessOutput.parse(getAccountReadiness(domain, exhausted).structuredContent).data.availability, "insufficient_allowance");
  const data = balanceOutput.parse(getCallingBalance(domain, exhausted).structuredContent).data;
  assert.equal(data.availableSeconds, 60); assert.equal(data.spendableSeconds, 0);
});
test("unavailable is not a zero balance or entitlement refusal", () => {
  const domain = new FakeDomain();
  for (const fn of [getAccountReadiness, getCallingBalance]) {
    const result = fn(domain, fixturePrincipal("unavailable"));
    const value = errorOutput.parse(result.structuredContent);
    assert.equal(value.error.code, "TEMPORARILY_UNAVAILABLE");
    assert.equal(value.error.retryable, true);
    assert.equal("data" in value, false);
  }
});
test("strict schemas and exact seconds formatting", () => {
  assert.equal(emptyInput.safeParse({}).success, true);
  for (const bad of [null, [], 1, { accountRef: "x" }, { approved: true }, { token: "synthetic" }]) {
    assert.equal(emptyInput.safeParse(bad).success, false);
  }
  assert.equal(formatSeconds(0), "0m 0s"); assert.equal(formatSeconds(59), "0m 59s"); assert.equal(formatSeconds(61), "1m 1s");
  const fixture = balanceOutput.parse(getCallingBalance(new FakeDomain(), fixturePrincipal("ready")).structuredContent);
  for (const bad of [-1, 0.1, Infinity, 999999999]) {
    assert.equal(balanceOutput.safeParse({ ...fixture, data: { ...fixture.data, spendableSeconds: bad } }).success, false);
  }
  assert.equal(balanceOutput.safeParse({ ...fixture, accountRef: "should-not-export" }).success, false);
});

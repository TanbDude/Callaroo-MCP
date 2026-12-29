import { randomBytes } from "node:crypto";
import { balanceOutput, errorOutput, readinessOutput, type ErrorCode, type ErrorOutput, type ReadinessData } from "../contracts/v1.js";
import type { AccountSnapshot, DemoPrincipal, ReadOnlyDemoDomain, SnapshotResult } from "../domain-client.js";

const messages: Record<ErrorCode, string> = {
  NOT_FOUND: "No matching account is available.",
  NOT_ELIGIBLE: "This example account has no eligible calling allowance.",
  SCOPE_REQUIRED: "Account read permission is not available.",
  TEMPORARILY_UNAVAILABLE: "The example account information is temporarily unavailable. No balance was verified.",
};
function refusal(code: ErrorCode): { isError: true; content: [{ type: "text"; text: string }]; structuredContent: ErrorOutput } {
  const data = errorOutput.parse({
    schemaVersion: 1, mode: "simulation",
    error: { code, retryable: code === "TEMPORARILY_UNAVAILABLE", message: messages[code],
      correlationRef: "demo-" + randomBytes(8).toString("hex") },
  });
  return { isError: true, content: [{ type: "text", text: "Simulation only: " + messages[code] }], structuredContent: data };
}
function readinessFor(s: AccountSnapshot): ReadinessData {
  if (!s.paid) return { availability: "not_eligible", reasons: ["SIMULATION_ONLY", "NO_PAID_ENTITLEMENT"], canPrepare: false };
  if (!s.dedicatedLineActive) return { availability: "not_eligible", reasons: ["SIMULATION_ONLY", "NO_DEDICATED_LINE"], canPrepare: false };
  if (!s.balance) return { availability: "unavailable", reasons: ["SIMULATION_ONLY", "DEPENDENCY_UNAVAILABLE"], canPrepare: false };
  if ((s.balance.spendableSeconds ?? s.balance.availableSeconds) === 0) {
    return { availability: "insufficient_allowance", reasons: ["SIMULATION_ONLY", "NO_SPENDABLE_ALLOWANCE"], canPrepare: false };
  }
  // Gross time alone does not establish spendability in this read-only projection.
  if (s.balance.spendableSeconds === undefined) {
    return { availability: "unavailable", reasons: ["SIMULATION_ONLY", "DEPENDENCY_UNAVAILABLE"], canPrepare: false };
  }
  return { availability: "simulation_ready", reasons: ["SIMULATION_ONLY"], canPrepare: false };
}
export function formatSeconds(value: number): string {
  return Math.floor(value / 60) + "m " + (value % 60) + "s";
}
function readinessText(data: ReadinessData): string {
  const description = {
    simulation_ready: "The fictional account meets the mock eligibility checks.",
    not_eligible: "The fictional account does not meet eligibility checks.",
    insufficient_allowance: "The fictional account has no spendable calling allowance.",
    unavailable: "The fictional account's current allowance could not be verified.",
  }[data.availability];
  return "Simulation only: " + description + " Call preparation and real calling are disabled.";
}
export function getAccountReadiness(domain: ReadOnlyDemoDomain, principal: DemoPrincipal) {
  return renderReadiness(domain.readAccount(principal));
}
export function renderReadiness(r: SnapshotResult) {
  if (!r.ok) return refusal(r.code);
  const value = readinessOutput.parse({
    schemaVersion: 1, mode: "simulation", asOf: r.snapshot.asOf, data: readinessFor(r.snapshot),
  });
  return { content: [{ type: "text" as const, text: readinessText(value.data) }], structuredContent: value };
}
export function getCallingBalance(domain: ReadOnlyDemoDomain, principal: DemoPrincipal) {
  return renderBalance(domain.readAccount(principal));
}
export function renderBalance(r: SnapshotResult) {
  if (!r.ok) return refusal(r.code);
  if (!r.snapshot.paid) return refusal("NOT_ELIGIBLE");
  if (!r.snapshot.balance) return refusal("TEMPORARILY_UNAVAILABLE");
  const value = balanceOutput.parse({
    schemaVersion: 1, mode: "simulation", asOf: r.snapshot.asOf, data: r.snapshot.balance,
  });
  const b = value.data;
  const amount = b.spendableSeconds === undefined
    ? formatSeconds(b.availableSeconds) + " available; spendable time was not supplied"
    : formatSeconds(b.spendableSeconds) + " spendable (" + formatSeconds(b.availableSeconds) + " available)";
  return { content: [{ type: "text" as const, text: "Simulation only: " + amount + " in the fictional snapshot. No real Callaroo account or call is connected." }], structuredContent: value };
}

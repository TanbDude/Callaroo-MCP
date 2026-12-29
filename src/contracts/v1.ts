import { z } from "zod/v4";

/** These are synthetic local wire contracts. A simulated pass never grants permission to call. */
export const emptyInput = z.strictObject({});
const utc = z.iso.datetime({ offset: false });
const seconds = z.int().min(0).max(31_536_000);
const envelope = {
  schemaVersion: z.literal(1),
  mode: z.literal("simulation"),
  asOf: utc,
};
export const readinessData = z.strictObject({
  availability: z.enum(["simulation_ready", "not_eligible", "insufficient_allowance", "unavailable"]),
  reasons: z.array(z.enum([
    "SIMULATION_ONLY", "NO_PAID_ENTITLEMENT", "NO_DEDICATED_LINE",
    "NO_SPENDABLE_ALLOWANCE", "DEPENDENCY_UNAVAILABLE",
  ])).min(1).max(5),
  canPrepare: z.literal(false), // Phase 1 has no proposal or start operation.
});
export const balanceData = z.strictObject({
  availableSeconds: seconds,
  spendableSeconds: seconds.optional(),
  reservedSeconds: seconds,
  pendingSeconds: seconds,
  settledSeconds: seconds,
  periodEndsAt: utc,
});
export const readinessOutput = z.strictObject({ ...envelope, data: readinessData });
export const balanceOutput = z.strictObject({ ...envelope, data: balanceData });
export const errorOutput = z.strictObject({
  schemaVersion: z.literal(1),
  mode: z.literal("simulation"),
  error: z.strictObject({
    code: z.enum(["NOT_FOUND", "NOT_ELIGIBLE", "SCOPE_REQUIRED", "TEMPORARILY_UNAVAILABLE"]),
    retryable: z.boolean(),
    message: z.string().min(1).max(240),
    correlationRef: z.string().regex(/^demo-[a-f0-9]{16}$/),
  }),
});
export type ReadinessData = z.infer<typeof readinessData>;
export type BalanceData = z.infer<typeof balanceData>;
export type ReadinessOutput = z.infer<typeof readinessOutput>;
export type BalanceOutput = z.infer<typeof balanceOutput>;
export type ErrorCode = z.infer<typeof errorOutput>["error"]["code"];
export type ErrorOutput = z.infer<typeof errorOutput>;

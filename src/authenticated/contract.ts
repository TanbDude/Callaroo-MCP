/** Public v1 read projection. The trusted host decides eligibility; this schema never computes it. */
import { z } from "zod/v4";

export const scopes = Object.freeze({
  get_account_readiness: "callaroo:account:readiness:read",
  get_calling_balance: "callaroo:account:balance:read",
} as const);
export type Tool = keyof typeof scopes;
export type Scope = typeof scopes[Tool];
export const names = Object.freeze(Object.keys(scopes) as Tool[]);
export const empty = z.strictObject({});
const utc = z.iso.datetime({ offset: false }).max(35);
const seconds = z.int().min(0).max(2147483647);
const base = { schemaVersion: z.literal(1), asOf: utc };
const notReady = z.enum(["calling_paused", "service_disabled", "missions_disabled", "no_period",
  "expired_period", "current_operation", "unsupported_funding", "outbound_unavailable",
  "line_unavailable", "spendable_unknown", "insufficient_window"]);
export const readiness = z.strictObject({ ...base, data: z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("ready"), reason: z.literal("meets_native_review_criteria"), connectorCanCall: z.literal(false) }),
  z.strictObject({ state: z.literal("not_ready"), reason: notReady, connectorCanCall: z.literal(false) }),
]) });
const period = { source: z.enum(["paid","trial","complimentary"]), endsAt: utc, includedSeconds: seconds,
  availableSeconds: seconds, reservedSeconds: seconds, pendingSeconds: seconds, settledSeconds: seconds };
export const balance = z.strictObject({ ...base, data: z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("no_period"), source: z.literal("none") }),
  z.strictObject({ state: z.literal("current"), ...period, spendableSeconds: seconds.nullable() }),
  z.strictObject({ state: z.literal("expired"), ...period, spendableSeconds: z.literal(0).nullable() }),
]) });
export type Projection = z.infer<typeof readiness> | z.infer<typeof balance>;
export type HostError = "invalid_token" | "insufficient_scope" | "rate_limited" | "temporarily_unavailable";
export type ReadResult = { ok: true; value: Projection } | { ok: false; error: HostError };
export interface AdapterOptions<H extends object> {
  enabled: true; resource: string; issuer: string;
  authenticate(input: { bearer: string; resource: string; signal: AbortSignal }): Promise<H | null>;
  read(input: { handle: H; tool: Tool; scope: Scope; signal: AbortSignal }): Promise<ReadResult>;
}
// The schema permits UTC minute/second precision and bounded fractional seconds.
// Compare all declared digits, not Date.parse()'s lossy millisecond truncation.
function utcKey(value: string): string {
  const [whole,fraction = ""] = value.slice(0,-1).split(".");
  const seconds = whole!.length === 16 ? whole + ":00" : whole!;
  return seconds + "." + fraction.padEnd(16,"0");
}
export function project(tool: Tool, value: unknown): Projection | null {
  if (tool === "get_account_readiness") return readiness.safeParse(value).data ?? null;
  const result = balance.safeParse(value).data;
  if (!result) return null;
  if (result.data.state !== "no_period") {
    const {state,endsAt,spendableSeconds,availableSeconds} = result.data;
    // Expired describes release-time state: the period may have ended after the snapshot
    // was acquired. It can never carry positive spendable allowance.
    if (state === "current" && utcKey(endsAt) <= utcKey(result.asOf)) return null;
    if (spendableSeconds !== null && spendableSeconds > availableSeconds) return null;
  }
  return result;
}

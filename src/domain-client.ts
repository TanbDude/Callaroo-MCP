import type { BalanceData, ErrorCode } from "./contracts/v1.js";

/**
 * Injected by the local server operator, never supplied by a tool or HTTP header.
 * This is NOT real OAuth, authenticated user identity, or production authorization.
 */
export type DemoPrincipal = Readonly<{
  subject: string;
  accountRef: string;
  scope: "account:read" | "none";
}>;

export type AccountSnapshot = Readonly<{
  asOf: string;
  paid: boolean;
  dedicatedLineActive: boolean;
  balance?: Readonly<BalanceData>;
}>;
export type SnapshotResult =
  | { ok: true; snapshot: AccountSnapshot }
  | { ok: false; code: ErrorCode };
/** Read surface accepted by the MCP registry; linked fixtures may resolve over loopback. */
export interface DemoAccountReader {
  readonly mode: "simulation";
  readAccount(principal: DemoPrincipal): SnapshotResult | Promise<SnapshotResult>;
}
/** The sole domain capability in this phase is a read. No mutation or network method. */
export interface ReadOnlyDemoDomain {
  readonly mode: "simulation";
  readAccount(principal: DemoPrincipal): SnapshotResult;
}

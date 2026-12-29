import type { McpServer } from "@modelcontextprotocol/server";
import { balanceOutput, emptyInput, readinessOutput } from "./contracts/v1.js";
import type { DemoPrincipal, DemoAccountReader } from "./domain-client.js";
import { renderReadiness, renderBalance } from "./tools/account.js";

export const phase1ToolNames = Object.freeze(["get_account_readiness", "get_calling_balance"] as const);
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
export function registerPhase1(server: McpServer, domain: DemoAccountReader, principal: DemoPrincipal): void {
  if (domain.mode !== "simulation") throw new Error("Only the synthetic domain is supported");
  server.registerTool(phase1ToolNames[0], {
    title: "Check demo account readiness",
    description: "Read a fixed fictional Personal account; no real account or calling. Reports mock eligibility only. Cannot prepare or start a call. Takes no arguments.",
    inputSchema: emptyInput, outputSchema: readinessOutput, annotations,
  }, async () => renderReadiness(await domain.readAccount(principal)));
  server.registerTool(phase1ToolNames[1], {
    title: "Check demo calling allowance",
    description: "Read fictional usage in seconds from the selected local fixture; does not read or modify any real account, hold allowance or make calls. Takes no arguments.",
    inputSchema: emptyInput, outputSchema: balanceOutput, annotations,
  }, async () => renderBalance(await domain.readAccount(principal)));
}

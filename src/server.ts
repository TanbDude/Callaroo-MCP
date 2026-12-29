import { McpServer } from "@modelcontextprotocol/server";
import { registerPhase1 } from "./registry.js";
import type { DemoPrincipal, DemoAccountReader } from "./domain-client.js";

export function makeServer(domain: DemoAccountReader, principal: DemoPrincipal): McpServer {
  const server = new McpServer({ name: "callaroo-local-demo", version: "1.0.0" });
  registerPhase1(server, domain, principal);
  return server;
}

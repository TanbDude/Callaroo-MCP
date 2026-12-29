import { startDemo } from "./transport/http.js";
import { fixtureNames, isFixtureName, type FixtureName } from "./testing/fake-domain.js";

function parse(args: string[]): { fixture: FixtureName; port: number } {
  let fixture: FixtureName = "ready";
  let port = 3334;
  const used = new Set<string>();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i]; const value = args[i + 1];
    if (!key || !value || used.has(key)) throw new Error("Invalid or repeated argument");
    used.add(key);
    if (key === "--fixture" && isFixtureName(value)) fixture = value;
    else if (key === "--port" && /^\d{1,5}$/.test(value) && Number(value) <= 65535) port = Number(value);
    else throw new Error("Use --fixture <name> or --port <0–65535> only");
  }
  return { fixture, port };
}
async function main() {
  if (process.argv.slice(2).join(" ") === "--help") {
    console.log("Local synthetic MCP. npm start -- [--fixture " + fixtureNames.join("|") + "] [--port 3334]");
    return;
  }
  const config = parse(process.argv.slice(2));
  const demo = await startDemo(config.fixture, config.port);
  console.log("Callaroo simulation ONLY — no accounts, credentials or actual calls.");
  console.log("Fixture: " + config.fixture + "; MCP endpoint: " + demo.endpoint.href);
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => {
    void demo.close().catch(() => { process.exitCode = 1; });
  });
}
void main().catch(error => {
  console.error("Local demo could not start: " + (error instanceof Error ? error.message : "unknown error"));
  process.exitCode = 1;
});

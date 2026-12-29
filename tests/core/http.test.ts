import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve } from "node:path";
import { startDemo, MAX_REQUEST_BYTES } from "../../src/transport/http.js";
import type { RunningDemo } from "../../src/transport/http.js";
import { balanceOutput, errorOutput, readinessOutput } from "../../src/contracts/v1.js";

const exec = promisify(execFile);
const version = "2026-07-28";
let requestId = 0;
async function wire(demo: RunningDemo, method: string, params: Record<string, unknown> = {}, extraHeaders: Record<string, string> = {}) {
  const body = { jsonrpc: "2.0", id: ++requestId, method, params: {
    ...params, _meta: {
      "io.modelcontextprotocol/protocolVersion": version,
      "io.modelcontextprotocol/clientInfo": {name:"callaroo-wire-test",version:"1.0.0"},
      "io.modelcontextprotocol/clientCapabilities": {},
    },
  } };
  return fetch(demo.endpoint, {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": version, "Mcp-Method": method, ...(typeof params.name === "string" ? {"Mcp-Name":params.name} : {}), ...extraHeaders },
    body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
  });
}
const expectedTools = ["get_account_readiness", "get_calling_balance"];
test("wire discovery from actual v2 HTTP runtime and strict schemas", async t => {
  const demo = await startDemo("ready");
  t.after(() => demo.close());
  assert.equal(demo.endpoint.hostname, "127.0.0.1");
  const r = await wire(demo, "tools/list");
  assert.equal(r.status, 200);
  const out = await r.json() as any;
  assert.deepEqual(out.result.tools.map((v: any) => v.name), expectedTools);
  for (const tool of out.result.tools) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.annotations.destructiveHint, false);
    assert.equal(tool.annotations.idempotentHint, true);
    assert.equal(tool.annotations.openWorldHint, false);
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.equal(tool.outputSchema.additionalProperties, false);
  }
  assert.equal(demo.domain.readCount, 0);
});
test("raw v2 invocations return projected owner-only snapshots; extra fields/unknown tools denied", async t => {
  const demo = await startDemo("ready"); const other = await startDemo("other");
  t.after(() => Promise.all([demo.close(), other.close()]));
  const a = await wire(demo, "tools/call", {name: expectedTools[1], arguments: {}});
  const b = await wire(other, "tools/call", {name: expectedTools[1], arguments: {}});
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  const ra = balanceOutput.parse((await a.json() as any).result.structuredContent);
  const rb = balanceOutput.parse((await b.json() as any).result.structuredContent);
  assert.equal(ra.data.availableSeconds, 990); assert.equal(rb.data.availableSeconds, 375);
  const snapshot = demo.domain.ledgerFingerprint();
  for (const args of [{accountRef: "fictional-account-other"}, {approved: true}, {token: "fake"}, {recipientRef: "fake"}]) {
    const invalid = await wire(demo, "tools/call", {name: expectedTools[1], arguments: args});
    const body = await invalid.json() as any;
    assert.ok(body.error || body.result?.isError === true, JSON.stringify(body));
  }
  for (const name of ["prepare_call", "start_approved_call", "get_call_status", "cancel_call", "get_call_result", "list_recent_calls", "get_permitted_transcript"]) {
    const denied = await wire(demo, "tools/call", {name, arguments: {}});
    const body = await denied.json() as any;
    assert.ok(body.error || body.result?.isError === true, JSON.stringify(body));
  }
  assert.equal(demo.domain.readCount, 1);
  assert.equal(demo.domain.ledgerFingerprint(), snapshot);
});
test("runtime returns bounded structured refusal and does not substitute balance", async t => {
  const demo = await startDemo("unavailable");
  t.after(() => demo.close());
  const result = await wire(demo, "tools/call", {name: expectedTools[1], arguments: {}});
  const body = await result.json() as any;
  assert.equal(body.result.isError, true);
  assert.equal(errorOutput.parse(body.result.structuredContent).error.code, "TEMPORARILY_UNAVAILABLE");
});
test("route, host, origin, credentials, legacy version, malformed and oversized body guards", async t => {
  const demo = await startDemo("ready");
  t.after(() => demo.close());
  assert.equal((await fetch(new URL("/not-mcp", demo.endpoint))).status, 404);
  assert.equal((await fetch(demo.endpoint)).status, 405);
  assert.equal((await wire(demo, "tools/list", {}, {origin:"https://example.invalid"})).status, 403);
  // Node fetch may override Host; use actual HTTP raw host header in a separate local request.
  const { request } = await import("node:http");
  const badHost = await new Promise<number>((done, fail) => {
    const req = request(demo.endpoint, {method:"POST",headers:{host:"example.invalid","content-length":"2"}}, res => {res.resume(); done(res.statusCode!);});
    req.on("error",fail); req.end("{}");
  });
  assert.equal(badHost, 403);
  assert.equal((await wire(demo, "tools/list", {}, {authorization:"Bearer fictional-only"})).status, 400);
  const malformed = await fetch(demo.endpoint, {method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream"},body:"{"});
  assert.equal(malformed.status, 400);
  const oversized = await fetch(demo.endpoint, {method:"POST",headers:{"content-type":"application/json"},body:"x".repeat(MAX_REQUEST_BYTES + 1)});
  assert.equal(oversized.status, 413);
  const legacy = await fetch(demo.endpoint, {
    method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream"},
    body:JSON.stringify({jsonrpc:"2.0",id:88,method:"tools/list",params:{}}),
  });
  const legacyBody = await legacy.json() as any;
  assert.ok(legacy.status >= 400 || legacyBody.error);
  assert.equal(demo.domain.readCount, 0);
});
test("legacy initialize advertises the supported modern revision without starting a session or reading data", async t => {
  const demo = await startDemo("ready");
  t.after(() => demo.close());
  const legacyVersion = "2025-11-25";
  const response = await fetch(demo.endpoint, {
    method: "POST",
    headers: {"content-type": "application/json", accept: "application/json, text/event-stream"},
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: {protocolVersion: legacyVersion, capabilities: {}, clientInfo: {name: "local-compatibility-check", version: "1.0"}},
    }),
    signal: AbortSignal.timeout(5_000),
  });
  const body = await response.json() as {result?: unknown; error?: {code: number; data?: unknown}};
  assert.equal(response.status, 400);
  assert.equal(body.result, undefined);
  assert.equal(body.error?.code, -32022);
  assert.deepEqual(body.error?.data, {supported: [version], requested: legacyVersion});
  assert.equal(response.headers.get("mcp-session-id"), null);
  assert.equal(demo.domain.readCount, 0);
});

test("installed Inspector CLI lists strict runtime schemas and invokes both tools", {timeout:40_000}, async t => {
  const demo = await startDemo("ready");
  t.after(() => demo.close());
  const inspector = resolve("node_modules/.bin/mcp-inspector");
  const run = async (...tail: string[]) => {
    const {stdout} = await exec(process.execPath, [inspector,"--cli","--transport","http","--protocol-era","modern","--server-url",demo.endpoint.href,"--format","json",...tail],{
      timeout:12_000,maxBuffer:128*1024,encoding:"utf8",
      env:{PATH:process.env.PATH,HOME:process.env.HOME,TMPDIR:process.env.TMPDIR},
    });
    const parsed=JSON.parse(stdout);
    assert.ok(parsed.result);
    return parsed;
  };
  const listed = await run("--method","tools/list","--strict");
  assert.deepEqual(listed.result.tools.map((tool: any)=>tool.name),expectedTools);
  assert.equal((listed.schemaFindings ?? []).flatMap((i: any)=>i.findings ?? []).filter((i: any)=>i.severity==="error").length,0);
  const ready = await run("--method","tools/call","--tool-name","get_account_readiness","--tool-args-json","{}");
  assert.equal(readinessOutput.parse(ready.result.structuredContent).data.canPrepare,false);
  const balance = await run("--method","tools/call","--tool-name","get_calling_balance","--tool-args-json","{}");
  assert.equal(balanceOutput.parse(balance.result.structuredContent).data.spendableSeconds,870);
  assert.equal(demo.domain.readCount,2);
});

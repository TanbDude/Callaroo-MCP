import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { localhostHostValidation, localhostOriginValidation, toNodeHandler } from "@modelcontextprotocol/node";
import { FakeDomain, fixturePrincipal, type FixtureName } from "../testing/fake-domain.js";
import { makeServer } from "../server.js";

export const MAX_REQUEST_BYTES = 16 * 1024;
const BIND_HOST = "127.0.0.1";
export type RunningDemo = Readonly<{ endpoint: URL; http: Server; domain: FakeDomain; close: () => Promise<void> }>;
/** No arbitrary hostname, upstream URL, token or real identity. Local fixture only. */
export async function startDemo(fixture: FixtureName, port = 0): Promise<RunningDemo> {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid local port");
  const principal = fixturePrincipal(fixture);
  const domain = new FakeDomain();
  const handler = createMcpHandler(() => makeServer(domain, principal), {
    responseMode: "json", legacy: "reject", maxRequestBodySize: MAX_REQUEST_BYTES,
    onerror: () => {}, // No raw request or error contents logged by the application.
  });
  const nodeHandler = toNodeHandler(handler, { maxRequestBodySize: MAX_REQUEST_BYTES });
  const validateHost = localhostHostValidation();
  const validateOrigin = localhostOriginValidation();
  const http = createServer({ requestTimeout: 8_000, headersTimeout: 5_000, keepAliveTimeout: 2_000, maxHeaderSize: 8192 }, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.url !== "/mcp") { res.writeHead(404).end(); return; }
    if (!validateHost(req, res) || !validateOrigin(req, res)) return;
    // These synchronous tools use POST only. No SSE, long-lived sessions, listeners or progress.
    if (req.method !== "POST") { res.writeHead(405, { Allow: "POST" }).end(); return; }
    if (req.headers.authorization || req.headers.cookie) {
      res.writeHead(400).end("This local fixture does not accept credentials.");
      return;
    }
    // Provide the bounded, validated request shape; no middleware auth is injected.
    void nodeHandler({ method: "POST", url: "/mcp", headers: req.headers,
      [Symbol.asyncIterator]: req[Symbol.asyncIterator].bind(req) }, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      if (!res.writableEnded) res.end();
    });
  });
  http.setTimeout(8000, socket => socket.destroy());
  http.listen(port, BIND_HOST);
  await once(http, "listening");
  const address = http.address();
  if (!address || typeof address === "string" || address.address !== BIND_HOST) throw new Error("Unexpected demo bind address");
  let closing: Promise<void> | undefined;
  return Object.freeze({
    endpoint: new URL("http://" + BIND_HOST + ":" + address.port + "/mcp"), http, domain,
    close: () => closing ??= new Promise<void>((done, fail) => {
      http.close(error => error ? fail(error) : done());
      http.closeAllConnections();
    }),
  });
}

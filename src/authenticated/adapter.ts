/** Opt-in Fetch handler. No listener, simulator, database, outbound HTTP, or ambient configuration. */
import { McpServer, createMcpHandler, isLegacyRequest, WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import { balance, empty, names, project, readiness, scopes,
  type AdapterOptions, type HostError, type Tool } from "./contract.js";
export type { AdapterOptions, HostError, Projection, ReadResult, Scope, Tool } from "./contract.js";

const MAX_BODY = 16 * 1024, MAX_WORK = 16, DEADLINE_MS = 5000;
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
type Denial = HostError | "missing_token" | "invalid_arguments";
const status = { missing_token: 401, invalid_token: 401, insufficient_scope: 403, invalid_arguments: 400,
  rate_limited: 429, temporarily_unavailable: 503 } as const;
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const isTool = (x: unknown): x is Tool => typeof x === "string" && Object.hasOwn(scopes, x);
function address(value: string) {
  if (typeof value !== "string" || value.length > 1024 || /[\s"\\]/.test(value)) throw Error("Invalid adapter URL");
  const u = new URL(value);
  if (u.username || u.password || u.search || u.hash || (u.href !== value && u.origin !== value) ||
    !(u.protocol === "https:" || (u.protocol === "http:" && ["127.0.0.1","[::1]"].includes(u.hostname)))) throw Error("Invalid adapter URL");
  return u;
}
function response(data: unknown, code: number, headers: Record<string,string> = {}) {
  return Response.json(data, { status: code, headers: { "cache-control": "no-store", ...headers } });
}
function failure(code: number) { return response({ error: "request_refused" }, code); }
function bearerChallenge(meta: string, err: Denial, tool?: Tool) {
  let text = 'Bearer resource_metadata="' + meta + '"';
  if (tool) text += ', scope="' + scopes[tool] + '"';
  if (err === "invalid_token" || err === "insufficient_scope") text += ', error="' + err + '"';
  return text;
}
function denied(err: Denial, meta: string, id: string | number | null, tool?: Tool) {
  const headers: Record<string,string> = {};
  const relink = ["invalid_token","missing_token","insufficient_scope"].includes(err);
  const challenge = bearerChallenge(meta,err,tool);
  if (relink) headers["www-authenticate"] = challenge;
  if (tool && id !== null) return response({ jsonrpc: "2.0", id, result: { isError: true,
    content: [{ type: "text", text: err }], ...(relink ? { _meta: { "mcp/www_authenticate": [challenge] } } : {}) } },status[err],headers);
  return response({ jsonrpc: "2.0", id, error: { code: -32000, message: err } },status[err],headers);
}
function cancelled<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((done, fail) => {
    const stop = () => fail(Error("Request ended"));
    signal.addEventListener("abort",stop,{once:true});
    work.then(done,fail).finally(() => signal.removeEventListener("abort",stop));
  });
}
class InputError extends Error { constructor(readonly status: number) { super("Invalid request"); } }
async function body(req: Request, signal: AbortSignal) {
  const length = req.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BODY)) throw new InputError(413);
  const reader = req.body?.getReader();
  if (!reader) throw new InputError(400);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) { const {done,value} = await cancelled(reader.read(),signal); if (done) break;
      size += value.length; if (size > MAX_BODY) throw new InputError(413); chunks.push(value); }
    return new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks,size));
  } catch (e) { void reader.cancel().catch(() => {}); throw e; }
  finally { reader.releaseLock(); }
}
/** Host callbacks must be trusted, cancellable, and re-authorize the exact grant/scope at release. */
export function createAuthenticatedAdapter<H extends object>(options: AdapterOptions<H>) {
  if (options?.enabled !== true || typeof options.authenticate !== "function" || typeof options.read !== "function")
    throw Error("Authenticated adapter requires explicit configuration");
  const resource = address(options.resource); address(options.issuer);
  if (resource.pathname === "/") throw Error("Expected resource path");
  const resourceId = resource.href, issuerId = options.issuer;
  const metadata = new URL("/.well-known/oauth-protected-resource" + resource.pathname, resource.origin).href;
  const {authenticate,read} = options;
  // Bound both in-flight requests and host promises; a host which ignores abort cannot fill an unbounded queue.
  let requests = 0, operations = 0;
  function run<T>(fn: () => Promise<T>, signal: AbortSignal): Promise<T> {
    signal.throwIfAborted(); if (operations >= MAX_WORK) throw Error("Host capacity");
    operations++;
    return cancelled(Promise.resolve().then(() => { signal.throwIfAborted(); return fn(); }).finally(() => { operations--; }),signal);
  }
  return Object.freeze({ async fetch(request: Request): Promise<Response> {
    if (request.url !== metadata && request.url !== resourceId) return failure(404);
    if ((request.headers.has("host") && request.headers.get("host") !== resource.host) ||
        (request.headers.has("origin") && request.headers.get("origin") !== resource.origin)) return failure(403);
    if (request.url === metadata) return request.method === "GET" ? response({ resource: resourceId,
      authorization_servers: [issuerId], scopes_supported: Object.values(scopes), bearer_methods_supported: ["header"] },200) : failure(405);
    if (request.method !== "POST") return failure(405);
    if (request.headers.has("cookie")) return failure(400);
    if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return failure(415);
    if (requests >= MAX_WORK || operations >= MAX_WORK) return denied("rate_limited", metadata, null);
    const signal = AbortSignal.any([request.signal,AbortSignal.timeout(DEADLINE_MS)]);
    let id: string|number|null = null; let tool: Tool|undefined;
    requests++;
    try {
      let text: string, message: unknown;
      try { text = await body(request,signal); message = JSON.parse(text); }
      catch (e) { return signal.aborted ? denied("temporarily_unavailable",metadata,id) : failure(e instanceof InputError ? e.status : 400); }
      if (!object(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") return failure(400);
      if (typeof message.id === "string" && message.id.length <= 128 || typeof message.id === "number" && Number.isSafeInteger(message.id)) id = message.id;
      else if (Object.hasOwn(message,"id")) return failure(400);
      const params = object(message.params) ? message.params : {};
      if (message.method === "tools/call" && isTool(params.name)) tool = params.name;
      const authorization = request.headers.get("authorization");
      if (!authorization) return denied("missing_token",metadata,id,tool);
      const token = authorization.length <= 8192 && /^Bearer ([A-Za-z0-9._~+\/-]+=*)$/i.exec(authorization);
      if (!token) return denied("invalid_token",metadata,id,tool);
      const handle = await run(() => authenticate({bearer:token[1]!,resource:resourceId,signal}),signal);
      if (!handle || typeof handle !== "object") return denied("invalid_token",metadata,id,tool);
      if (message.method === "tools/call" && (!tool || !empty.safeParse(Object.hasOwn(params,"arguments") ? params.arguments : {}).success))
        return denied("invalid_arguments",metadata,id,tool);
      let refusal: HostError | undefined;
      if (!["initialize","notifications/initialized","server/discover","ping","tools/list","tools/call"].includes(message.method))
        return response({jsonrpc:"2.0",id,error:{code:-32601,message:"method_not_found"}},400);
      const makeServer = () => {
        const server = new McpServer({name:"callaroo-authenticated-readonly",version:"1.0.0"});
        for (const name of names) {
          const schemes = [{ type: "oauth2", scopes: [scopes[name]] }];
          server.registerTool(name, { title: name === "get_account_readiness" ? "Check account readiness" : "Read calling balance",
            description: name === "get_account_readiness" ? "Read your account's preparation readiness. Cannot make a call." :
              "Read your calling allowance in seconds. Does not reserve or spend balance.",
            inputSchema: empty, outputSchema: name === "get_account_readiness" ? readiness : balance,
            annotations, _meta: {securitySchemes:schemes} }, async () => {
              try {
                const result = await run(() => read({handle,tool:name,scope:scopes[name],signal}),signal);
                if (result.ok === false) refusal = ["invalid_token","insufficient_scope","rate_limited","temporarily_unavailable"].includes(result.error)
                  ? result.error : "temporarily_unavailable";
                else {
                  const value = result.ok === true && project(name,result.value);
                  if (value) return { structuredContent:value, content:[{type:"text" as const,text:JSON.stringify(value)}] };
                  refusal = "temporarily_unavailable";
                }
              } catch { refusal = "temporarily_unavailable"; }
              return {isError:true,content:[{type:"text" as const,text:refusal}]};
            });
        }
        return server;
      };
      // Give the SDK transport only protocol headers. Credentials never enter SDK request headers or a downstream fetch.
      const headers = new Headers();
      for (const name of ["accept","content-type","mcp-protocol-version","mcp-method","mcp-name"])
        if (request.headers.has(name)) headers.set(name,request.headers.get(name)!);
      const wire = new Request(resourceId,{method:"POST",headers,body:text,signal});
      let result: Response;
      // Use the maintained classifier and transports. 2025 clients negotiate at initialize;
      // the JSON-mode stateless transport emits bounded replies without any SSE/session state.
      if (await isLegacyRequest(wire,message)) {
        const server = makeServer();
        const transport = new WebStandardStreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
        try { await server.connect(transport); result = await cancelled(transport.handleRequest(wire,{parsedBody:message}),signal); }
        finally { await server.close(); }
      } else {
        const handler = createMcpHandler(makeServer,{responseMode:"json",legacy:"reject",maxRequestBodySize:MAX_BODY,
          onerror:() => {},logger:{}});
        result = await cancelled(handler.fetch(wire),signal);
      }
      if (refusal) return denied(refusal,metadata,id,tool);
      if (!result.headers.get("content-type")?.includes("application/json")) {
        if (result.ok && [202,204].includes(result.status)) return new Response(null,{status:result.status,headers:{"cache-control":"no-store"}});
        return failure(result.ok ? 503 : result.status);
      }
      const payload: unknown = await cancelled(result.json(),signal);
      if (!object(payload) || payload.error || (object(payload.result) && payload.result.isError))
        return response({jsonrpc:"2.0",id,error:{code:-32602,message:"request_refused"}},result.status);
      if (message.method === "tools/list" && object(payload.result) && Array.isArray(payload.result.tools)) {
        const tools = payload.result.tools;
        if (tools.length !== names.length || new Set(tools.map(d => object(d) && d.name)).size !== names.length) return failure(503);
        for (const d of tools) { if (!object(d) || !isTool(d.name)) return failure(503);
          d.securitySchemes = [{type:"oauth2",scopes:[scopes[d.name]]}]; }
      }
      return response(payload,result.status);
    } catch { return denied("temporarily_unavailable",metadata,id,tool); }
    finally { requests--; }
  } });
}

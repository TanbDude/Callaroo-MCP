import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
// The existing pinned Inspector includes this independent client; it is never a runtime adapter dependency.
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createAuthenticatedAdapter, type AdapterOptions, type Projection } from "../../src/authenticated/adapter.js";
import { names, scopes, project } from "../../src/authenticated/contract.js";

const resource = "https://resource.example.test/mcp", issuer = "https://issuer.example.test";
const meta = "https://resource.example.test/.well-known/oauth-protected-resource/mcp";
const modern = "2026-07-28", time = "2026-01-01T00:00:00Z";
const balance: Projection = { schemaVersion:1,asOf:time,data:{state:"current",source:"trial",endsAt:"2026-02-01T00:00:00Z",
  includedSeconds:1000,availableSeconds:600,reservedSeconds:10,pendingSeconds:14,settledSeconds:376,spendableSeconds:600} };
const ready: Projection = { schemaVersion:1,asOf:time,data:{state:"ready",reason:"meets_native_review_criteria",connectorCanCall:false} };
type Opt = AdapterOptions<{permitted:string}>;
function fixture(opts: Partial<Opt> = {}) {
  let reads = 0;
  const adapter = createAuthenticatedAdapter({
    enabled:true,resource,issuer,
    authenticate: async ({bearer,resource:actual,signal}) => {
      assert.equal(actual,opts.resource ?? resource); assert.equal(signal.aborted,false);
      return ["balance","ready"].includes(bearer) ? {permitted:bearer} : null;
    },
    read: async ({handle,scope,tool,signal}) => { reads++; assert.equal(scope,scopes[tool]); assert.equal(signal.aborted,false);
      return (tool === "get_calling_balance") !== (handle.permitted === "balance") ? {ok:false,error:"insufficient_scope"}
        : {ok:true,value:tool === "get_calling_balance" ? balance : ready}; }, ...opts,
  });
  return { adapter,reads:() => reads };
}
function request(method:string,params:Record<string,unknown> = {},bearer:string|null="balance", url=resource, extra:Record<string,string>={}) {
  return new Request(url,{method:"POST",headers:{accept:"application/json, text/event-stream","content-type":"application/json",
    "mcp-protocol-version":modern,"mcp-method":method,...(typeof params.name === "string" ? {"mcp-name":params.name} : {}),
    ...(bearer === null ? {} : {authorization:"Bearer "+bearer}),...extra},body:JSON.stringify({jsonrpc:"2.0",method,id:1,
      params:{...params,_meta:{"io.modelcontextprotocol/protocolVersion":modern,"io.modelcontextprotocol/clientInfo":{name:"example-reader",version:"1"},
        "io.modelcontextprotocol/clientCapabilities":{}}}})});
}
const call = (name:string,args:unknown={},bearer:string|null="balance") => request("tools/call",{name,arguments:args},bearer);
test("real HTTP SDK discovery has exactly the two scoped read-only descriptors",async t => {
  let handle: ReturnType<typeof toNodeHandler>;
  const server=createServer((req,res) => { void handle({method:req.method??"GET",url:req.url??"/",headers:req.headers,
    [Symbol.asyncIterator]:req[Symbol.asyncIterator].bind(req)},res).catch(() => res.destroy()); });
  server.listen(0,"127.0.0.1"); await once(server,"listening");
  t.after(() => new Promise<void>((done,fail) => {server.close(e=>e?fail(e):done()); server.closeAllConnections();}));
  const address=server.address(); assert.ok(address && typeof address!=="string");
  const endpoint="http://127.0.0.1:"+address.port+"/mcp", f=fixture({resource:endpoint});
  handle=toNodeHandler(f.adapter,{maxRequestBodySize:16*1024});
  const r=await fetch(request("tools/list",{},"balance",endpoint)); assert.equal(r.status,200);
  const json=await r.json() as any; assert.deepEqual(json.result.tools.map((x:any)=>x.name),names);
  for (const x of json.result.tools) {
    assert.deepEqual(x.securitySchemes,[{type:"oauth2",scopes:[scopes[x.name as keyof typeof scopes]]}]);
    assert.deepEqual(x._meta.securitySchemes,x.securitySchemes); assert.equal(x.annotations.readOnlyHint,true);
    assert.equal(x.annotations.destructiveHint,false); assert.equal(x.inputSchema.additionalProperties,false);
    assert.equal(x.outputSchema.additionalProperties,false);
  }
  assert.equal(f.reads(),0);
  for (const mode of ["legacy","auto",{pin:modern}] as const) {
  const client=new Client({name:"example-independent-client",version:"1"},{versionNegotiation:{mode}});
  const transport=new StreamableHTTPClientTransport(new URL(endpoint),{authProvider:{token:async()=>"balance"}});
  try {
    await client.connect(transport);assert.equal(transport.protocolVersion,mode==="legacy"?"2025-11-25":modern);
    assert.deepEqual((await client.listTools()).tools.map(d=>d.name),names);
    for (const params of [{name:"get_calling_balance"}, {name:"get_calling_balance",arguments:{}}]) {
      const result=await client.callTool(params);assert.deepEqual(result.structuredContent,balance);
    }
  } finally {await client.close();}
  }
  assert.equal(f.reads(),6);
});
test("metadata is canonical, public and read-only; factory is disabled unless explicitly configured",async () => {
  const f=fixture(); const r=await f.adapter.fetch(new Request(meta)); assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{resource,authorization_servers:[issuer],scopes_supported:Object.values(scopes),bearer_methods_supported:["header"]});
  assert.throws(()=>fixture({enabled:false as true})); assert.throws(()=>fixture({issuer:"http://example.test"}));
  assert.throws(()=>fixture({read:null as any})); assert.throws(()=>fixture({resource:resource+"?key=any"}));
  for (const url of [resource+"/",resource+"?token=x","https://other.example.test/mcp"]) assert.equal((await f.adapter.fetch(new Request(url))).status,404);
  for (const headers of [{origin:"https://untrusted.example.test"},{host:"other.example.test"}] as Record<string,string>[])
    assert.equal((await f.adapter.fetch(request("tools/list",{},"balance",resource,headers))).status,403);
  assert.equal((await f.adapter.fetch(new Request(resource))).status,405); assert.equal(f.reads(),0);
});
test("omitted and empty arguments are equivalent; schemas refuse extra selectors, null and withheld tools",async () => {
  const f=fixture();
  for (const req of [call("get_calling_balance"),request("tools/call",{name:"get_calling_balance"}),call("get_account_readiness",{},"ready")]) {
    const r=await f.adapter.fetch(req); assert.equal(r.status,200);const j=await r.json() as any;
    assert.deepEqual(j.result.structuredContent,j.result.structuredContent.data.state==="ready"?ready:balance);
    assert.deepEqual(JSON.parse(j.result.content[0].text),j.result.structuredContent);
  }
  for(const args of [null,[],true,{account:"another"},{account:""},JSON.parse('{"__proto__":{}}')])
    assert.equal((await f.adapter.fetch(call("get_calling_balance",args))).status,400);
  for(const n of ["prepare_call","start_approved_call","get_call_status","get_call_result","list_recent_calls","cancel_call","get_permitted_transcript","constructor"])
    assert.equal((await f.adapter.fetch(call(n))).status,400);
  assert.equal(f.reads(),3);
});
test("401 and 403 include bounded scope-specific transport and tool challenges; no success data",async () => {
  const f=fixture();
  for(const [token,status] of [[null,401],["unknown",401],["ready",403]] as const) {
    const r=await f.adapter.fetch(call("get_calling_balance",{},token));assert.equal(r.status,status);
    const challenge=r.headers.get("www-authenticate")!; assert.ok(challenge.includes('resource_metadata="'+meta+'"'));
    assert.ok(challenge.includes('scope="'+scopes.get_calling_balance+'"'));
    const j=await r.json() as any; assert.equal(j.result.isError,true);assert.deepEqual(j.result._meta["mcp/www_authenticate"],[challenge]);
    assert.equal(j.result.structuredContent,undefined);assert.ok(!JSON.stringify(j).includes("availableSeconds"));
  }
  assert.equal(f.reads(),1);
});
test("invalid backend output or exceptions are scrubbed, rate limiting is distinct and no fictional fallback",async () => {
  const sentinel="private-value-not-for-output";
  for(const opt of [{authenticate:async()=>{throw Error(sentinel);}},
    {read:async()=>{throw Error(sentinel);}}, {read:async()=>({ok:true,value:{...balance,data:{...balance.data,note:sentinel}}})},
    {read:async()=>({ok:false,error:sentinel})}]) {
    const f=fixture(opt as any);const r=await f.adapter.fetch(call("get_calling_balance"));
    assert.equal(r.status,503);const text=await r.text();assert.ok(!text.includes(sentinel)&&!text.includes("availableSeconds"));
  }
  const f=fixture({read:async()=>({ok:false,error:"rate_limited"})});
  assert.equal((await f.adapter.fetch(call("get_calling_balance"))).status,429);
});
test("authenticated projection distinguishes unknown, zero, expired; never invents an allowance or dial permission",() => {
  for(const [state,source,spendable,positive] of [
    ["current","paid",null,true],["current","trial",0,true],["current","complimentary",null,true],
    ["expired","paid",0,true],["expired","trial",null,true],["expired","trial",1,false],
    ["current","paid",-1,false],["current","unknown",0,false],["current","paid",601,false],
    ["current","paid",Infinity,false],["current","paid",0.5,false],
  ] as const) assert.equal(!!project("get_calling_balance",{...balance,data:{...balance.data,state,source,endsAt:state==="expired"?time:"2026-02-01T00:00:00Z",spendableSeconds:spendable}}),positive);
  assert.ok(project("get_calling_balance",{schemaVersion:1,asOf:time,data:{state:"no_period",source:"none"}}));
  assert.equal(project("get_account_readiness",{...ready,data:{...ready.data,connectorCanCall:true}}),null);
  assert.equal(project("get_account_readiness",{...ready,data:{...ready.data,state:"not_ready"}}),null);
});
test("wire checks the deadline and cancellation; previous readiness cannot escape after a release-time denial",async () => {
  let wake!: () => void, entered!: () => void;
  const pending=new Promise<void>(r=>{wake=r;}), started=new Promise<void>(r=>{entered=r;}); let revoked=false;
  const f=fixture({read:async()=>{entered();await pending;return revoked ? {ok:false,error:"invalid_token"} : {ok:true,value:ready};}});
  const out=f.adapter.fetch(call("get_account_readiness",{},"ready")); await started;revoked=true;wake();
  const r=await out;assert.equal(r.status,401);assert.ok(!(await r.text()).includes("meets_native_review_criteria"));
  const ctl=new AbortController(); const broken=fixture({authenticate:async({signal})=>{
    return new Promise(resolve=>signal.addEventListener("abort",()=>resolve(null),{once:true}));}});
  const late=broken.adapter.fetch(new Request(call("get_calling_balance"),{signal:ctl.signal}));ctl.abort();
  assert.equal((await late).status,503);
});
test("oversized chunks, bad content type and credentials in alternate channels are refused",async () => {
  const f=fixture();
  assert.equal((await f.adapter.fetch(new Request(resource,{method:"POST",headers:{"content-type":"application/json"},body:"x".repeat(17000)}))).status,413);
  assert.equal((await f.adapter.fetch(new Request(resource,{method:"POST",body:"{}"}))).status,415);
  assert.equal((await f.adapter.fetch(request("tools/list",{},"balance",resource,{cookie:"fixture=yes"}))).status,400);
  assert.equal(f.reads(),0);
});

test("2025 stateless initialization, discovery and both read/error paths use actual SDK JSON framing",async () => {
  const f=fixture();
  async function legacy(method:string,params:Record<string,unknown>,token="balance") {
    return f.adapter.fetch(new Request(resource,{method:"POST",headers:{authorization:"Bearer "+token,
      accept:"application/json, text/event-stream","content-type":"application/json","mcp-protocol-version":"2025-11-25"},
      body:JSON.stringify({jsonrpc:"2.0",id:33,method,params})}));
  }
  const init=await legacy("initialize",{protocolVersion:"2025-11-25",clientInfo:{name:"example-reader",version:"1"},capabilities:{}});
  assert.equal(init.status,200);assert.equal((await init.json() as any).result.protocolVersion,"2025-11-25");
  const l=await legacy("tools/list",{});assert.deepEqual((await l.json() as any).result.tools.map((t:any)=>t.name),names);
  const ok=await legacy("tools/call",{name:"get_calling_balance"});assert.equal(ok.status,200);
  assert.deepEqual((await ok.json() as any).result.structuredContent,balance);
  assert.equal((await legacy("tools/call",{name:"get_account_readiness",arguments:{}})).status,403);
  assert.equal((await legacy("subscriptions/listen",{})).status,400);
});

test("period state must agree with snapshot timestamp at full UTC precision, or the wire fails closed",async () => {
  const shape=(state:"current"|"expired",asOf:string,endsAt:string)=>({...balance,asOf,data:{...balance.data,state,endsAt,spendableSeconds:0}} as Projection);
  for (const [state,asOf,end,valid] of [
    ["current","2026-01-01T00:00Z",time,false],["expired",time,time,true],
    ["current","2026-01-01T00:00:00.0000001Z","2026-01-01T00:00:00.0000002Z",true],
    ["current","2026-01-01T00:00:00.0000002Z","2026-01-01T00:00:00.0000001Z",false],
    ["expired","2026-01-01T00:00:00.0001Z","2026-01-01T00:00:00.00010Z",true],
    ["expired","2026-01-01T00:00:00.0001Z","2026-01-01T00:00:00.00011Z",true],
  ] as const) assert.equal(!!project("get_calling_balance",shape(state,asOf,end)),valid);
  for(const value of [shape("current",time,time),shape("current",time,"2025-12-31T23:59:59.999999Z")]) {
    const r=await fixture({read:async()=>({ok:true,value})}).adapter.fetch(call("get_calling_balance"));
    assert.equal(r.status,503);assert.ok(!(await r.text()).includes("spendableSeconds"));
  }
});

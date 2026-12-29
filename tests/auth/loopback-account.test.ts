import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { randomBytes } from "node:crypto";
import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { startProjectedAccountFixture } from "../../src/auth/fixture-http.js";
import { pkceChallenge, type FixtureClientId } from "../../src/auth/fixture-authorization.js";
import { accountRoute } from "../../src/auth/scoped-account-client.js";
import { balanceOutput, errorOutput, readinessOutput } from "../../src/contracts/v1.js";

type Harness = Awaited<ReturnType<typeof startProjectedAccountFixture>>;
type Handler = (q:IncomingMessage,s:ServerResponse)=>void;
const refused={ok:false,code:"TEMPORARILY_UNAVAILABLE"};
const denied={ok:false,code:"SCOPE_REQUIRED"};
const anchor=Date.parse("2026-12-01T12:01:00Z");
const random=()=>randomBytes(32).toString("base64url");
async function setup(t:TestContext,timeout=2000){
  let now=anchor;const h=await startProjectedAccountFixture(()=>now,timeout);
  t.after(()=>h.close());return {h,advance:(ms:number)=>{now+=ms;}};
}
async function link(h:Harness,client:FixtureClientId){
  const verifier=random(),q=new URLSearchParams({response_type:"code",client_id:client,redirect_uri:h.auth.callback,resource:h.endpoint.href,
    scope:"account:read",state:random(),code_challenge:pkceChallenge(verifier),code_challenge_method:"S256"});
  const code=h.auth.authorize(q).searchParams.get("code")!;
  const {access_token:token}=await h.auth.exchange(new URLSearchParams({grant_type:"authorization_code",code,client_id:client,
    redirect_uri:h.auth.callback,resource:h.endpoint.href,code_verifier:verifier}));
  const principal=await h.auth.verifyAccessToken(token);assert.ok(principal);return {token,principal};
}
async function wire(h:Harness,token:string,name?:string,identityArgs:Record<string,unknown>={}){
  const method=name?"tools/call":"tools/list",version="2026-07-28";
  const res=await fetch(h.endpoint,{method:"POST",redirect:"error",signal:AbortSignal.timeout(5000),
    headers:{"content-type":"application/json",accept:"application/json, text/event-stream",authorization:"Bearer "+token,
      "mcp-method":method,"mcp-protocol-version":version,...(name?{"mcp-name":name}:{})},
    body:JSON.stringify({jsonrpc:"2.0",id:1,method,params:{...(name?{name,arguments:identityArgs}:{}),_meta:{
      "io.modelcontextprotocol/protocolVersion":version,"io.modelcontextprotocol/clientInfo":{name:"fixture-account-wire",version:"1.0.0"},
      "io.modelcontextprotocol/clientCapabilities":{}}}})});
  return {status:res.status,body:await res.json() as any};
}
// Test-only stand-in for a misbehaving synthetic responder. The product never takes a URL or caller-selected server.
function intercept(h:Harness,replacement:(normal:Handler)=>Handler){
  const http=h.projection.http, normal=http.listeners("request")[0] as Handler;
  http.removeListener("request",normal);const hook=replacement(normal);http.on("request",hook);
  return ()=>{http.removeListener("request",hook);http.on("request",normal);};
}
function rewrite(h:Harness,transform:(body:any)=>unknown){
  return intercept(h,normal=>(q,s)=>normal(q,{writeHead(){},end(bytes:Buffer){
    const v=JSON.stringify(transform(JSON.parse(bytes.toString())));s.writeHead(200,{"content-type":"application/json"});s.end(v);
  }} as unknown as ServerResponse));
}

test("linked MCP account tools cross a distinct loopback HTTP listener only on valid reads",async t=>{
  const {h}=await setup(t);const owner=await link(h,"fixture-ready"),other=await link(h,"fixture-other");
  const upstream=h.projection.http.address();assert.ok(upstream&&typeof upstream!=="string");
  assert.equal(upstream.address,"127.0.0.1");assert.notEqual(String(upstream.port),h.endpoint.port);
  const seen:string[]=[];const headerKeys:string[][]=[];
  h.projection.http.prependListener("request",(q:IncomingMessage)=>{
    seen.push(String(q.method)+" "+q.url);headerKeys.push(Object.keys(q.headers).sort());
    assert.equal(q.headers.authorization,undefined);assert.equal(q.headers.cookie,undefined);
    assert.ok(!JSON.stringify(q.rawHeaders).includes(owner.token));assert.ok(!JSON.stringify(q.rawHeaders).includes(other.token));
  });
  const list=await wire(h,owner.token);assert.equal(list.status,200);assert.deepEqual(list.body.result.tools.map((x:any)=>x.name),["get_account_readiness","get_calling_balance"]);
  const invalid=await wire(h,owner.token,"get_calling_balance",{accountRef:other.principal.accountRef});
  assert.ok(invalid.body.error||invalid.body.result?.isError);assert.equal(h.projection.acceptedReads,0);
  const [a,b,ready]=await Promise.all([wire(h,owner.token,"get_calling_balance"),wire(h,other.token,"get_calling_balance"),wire(h,owner.token,"get_account_readiness")]);
  assert.equal(balanceOutput.parse(a.body.result.structuredContent).data.spendableSeconds,870);
  const otherData=balanceOutput.parse(b.body.result.structuredContent).data;assert.equal(otherData.availableSeconds,375);assert.equal(otherData.spendableSeconds,undefined);
  assert.equal(readinessOutput.parse(ready.body.result.structuredContent).data.canPrepare,false);
  assert.equal(h.projection.acceptedReads,3);assert.deepEqual(seen,Array(3).fill("GET "+accountRoute));
  assert.ok(headerKeys.every(keys=>keys.join(",")==="accept,connection,host,x-fixture-read-ticket"));
});
test("account HTTP fixture binds grants to owner and client; revoking one grant leaves the other client intact",async t=>{
  const {h}=await setup(t);const a=await link(h,"fixture-ready"),b=await link(h,"fixture-ready-secondary"),other=await link(h,"fixture-other");
  const reader=h.projection.forPrincipal(a.principal);
  for(const wrong of [b.principal,other.principal,{...a.principal}])assert.deepEqual(await reader.readAccount(wrong),denied);
  assert.equal(h.projection.acceptedReads,0);assert.equal(h.auth.revokeGrant(a.principal),true);assert.deepEqual(await reader.readAccount(a.principal),denied);
  assert.equal((await wire(h,a.token)).status,401);assert.equal((await wire(h,b.token,"get_calling_balance")).body.result.structuredContent.data.spendableSeconds,870);
});
test("loopback rejects unrelated network headers, raw authentication, route overrides, and replayed fixture ticket",async t=>{
  const {h}=await setup(t),a=await link(h,"fixture-ready");
  let ephemeral="";h.projection.http.prependOnceListener("request",(q:IncomingMessage)=>{ephemeral=String(q.headers["x-fixture-read-ticket"]);});
  assert.equal((await h.projection.forPrincipal(a.principal).readAccount(a.principal)).ok,true);
  const addr=h.projection.http.address();assert.ok(addr&&typeof addr!=="string");
  const port=addr.port;
  function probe(path:string,method:string,extra:Record<string,string>={}){
    return new Promise<number>((ok,fail)=>{const q=request({host:"127.0.0.1",port,path,method,agent:false,
      headers:{"x-fixture-read-ticket":ephemeral,...extra}},s=>{s.resume();ok(s.statusCode!);});q.on("error",fail);q.end();});
  }
  assert.match(ephemeral,/^[0-9a-f]{64}$/);assert.equal(await probe(accountRoute,"GET"),403);
  assert.equal(await probe(accountRoute+"?account=foreign","GET"),404);
  assert.ok([403,405].includes(await probe(accountRoute,"POST")));
  for(const headers of [{authorization:"Bearer "+a.token},{cookie:"fixture=unused"},{origin:"http://localhost"},{host:"localhost"}]){
    assert.equal(await probe(accountRoute,"GET",headers as Record<string,string>),403);
  }
  assert.equal(h.projection.acceptedReads,1);
});
test("account HTTP binds subject, account, grant, client, version and a fresh per-request correlation reference",async t=>{
  const {h}=await setup(t),a=await link(h,"fixture-ready"),reader=h.projection.forPrincipal(a.principal);
  const sameOwner=await link(h,"fixture-ready-secondary");
  for(const fn of [(v:any)=>({...v,clientId:sameOwner.principal.clientId}),(v:any)=>({...v,grantVersion:v.grantVersion+1}),
    (v:any)=>({...v,requestRef:"0".repeat(32)}),(v:any)=>({...v,extra:true}),...["subject","accountRef","grantId"].map(key=>(v:any)=>({...v,projection:{...v.projection,[key]:"fictional-other"}}))]){
    const undo=rewrite(h,fn);try{assert.deepEqual(await reader.readAccount(a.principal),refused);}finally{undo();}
  }
  let previous:unknown;const undo=rewrite(h,v=>{const old=previous;previous=v;return old??v;});
  try{assert.equal((await reader.readAccount(a.principal)).ok,true);assert.deepEqual(await reader.readAccount(a.principal),refused);}finally{undo();}
});
test("malformed, expired, future, inconsistent and stale upstream projections never yield a guessed balance",async t=>{
  const {h}=await setup(t),a=await link(h,"fixture-ready");
  for(const fault of ["offline","malformed","foreign","stale","inconsistent"] as const){
    h.transport.setFaultForTest(fault);const result=(await wire(h,a.token,"get_calling_balance")).body.result;
    assert.equal(result.isError,true);assert.equal(errorOutput.parse(result.structuredContent).error.code,"TEMPORARILY_UNAVAILABLE");
    assert.equal("data" in result.structuredContent,false);
  }
  h.transport.setFaultForTest("none");
  for(const make of [(s:any)=>({...s,asOf:"2026-12-01T12:05:00Z"}),(s:any)=>({...s,balance:{...s.balance,periodEndsAt:new Date(anchor).toISOString()}})]){
    const undo=rewrite(h,v=>({...v,projection:{...v.projection,snapshot:make(v.projection.snapshot)}}));
    try{assert.deepEqual(await h.projection.forPrincipal(a.principal).readAccount(a.principal),refused);}finally{undo();}
  }
});
test("non-200 including redirect is not followed; wrong media, oversized declared/chunked data and incomplete JSON fail closed",async t=>{
  const {h}=await setup(t),a=await link(h,"fixture-ready"),reader=h.projection.forPrincipal(a.principal);let received=0;
  const route=h.projection.http.address();assert.ok(route&&typeof route!=="string");
  for(const reply of [(s:ServerResponse)=>s.writeHead(302,{location:"http://127.0.0.1:"+route.port+"/never-follow"}).end(),
    (s:ServerResponse)=>s.writeHead(503,{"content-type":"application/json"}).end("{}"),
    (s:ServerResponse)=>s.writeHead(200,{"content-type":"text/html"}).end("{}"),
    (s:ServerResponse)=>s.writeHead(200,["content-type","application/json","content-type","text/html"]).end("{}"),
    (s:ServerResponse)=>s.writeHead(200,{"content-type":"application/json","content-length":"6000"}).end(" ".repeat(6000)),
    (s:ServerResponse)=>{s.writeHead(200,{"content-type":"application/json"});s.write(" ".repeat(2500));s.end(" ".repeat(2500));},
    (s:ServerResponse)=>s.writeHead(200,{"content-type":"application/json"}).end("{"),
    (s:ServerResponse)=>s.writeHead(200,{"content-type":"application/json"}).end(Buffer.from([0xff])),
    (s:ServerResponse)=>s.writeHead(200,{"content-type":"application/json","content-encoding":"gzip"}).end("{}")]){
    const n=received;const undo=intercept(h,()=>((_q,s)=>{received++;reply(s);}));
    try{assert.deepEqual(await reader.readAccount(a.principal),refused);assert.equal(received,n+1);}finally{undo();}
  }
});
test("a slow loopback response times out even with partial data; fixture close and invalid timeout fail closed",async t=>{
  const {h}=await setup(t,150),a=await link(h,"fixture-ready");const reader=h.projection.forPrincipal(a.principal);
  const undo=intercept(h,()=>((_q,s)=>{s.writeHead(200,{"content-type":"application/json"});s.write("{");}));
  try{assert.deepEqual(await reader.readAccount(a.principal),refused);}finally{undo();}
  assert.equal((await reader.readAccount(a.principal)).ok,true);await h.projection.close();assert.deepEqual(await reader.readAccount(a.principal),refused);
  await assert.rejects(startProjectedAccountFixture(()=>anchor,0),/timeout/);
});
test("revoked or expired grant during HTTP response suppresses even correctly bound synthetic data",async t=>{
  const {h,advance}=await setup(t);
  for(const action of ["expire","revoke"]){
    const a=await link(h,"fixture-ready");
    const undo=rewrite(h,v=>{if(action==="revoke")assert.ok(h.auth.revokeGrant(a.principal));else advance(120_000);return v;});
    try{assert.deepEqual(await h.projection.forPrincipal(a.principal).readAccount(a.principal),denied);}finally{undo();}
  }
});

test("the account fixture bounds simultaneous reads and releases its slots after loss of a response",async t=>{
  const {h}=await setup(t),a=await link(h,"fixture-ready"),reader=h.projection.forPrincipal(a.principal);
  let wake!:()=>void;const firstSeen=new Promise<void>(resolve=>{wake=resolve;});
  const pending=new Set<ServerResponse>();const undo=intercept(h,()=>(_q,s)=>{pending.add(s);if(pending.size===64)wake();});
  const batch=Array.from({length:64},()=>reader.readAccount(a.principal));
  try{await firstSeen;assert.deepEqual(await reader.readAccount(a.principal),refused);
    for(const s of pending)s.writeHead(503).end();assert.ok((await Promise.all(batch)).every(r=>!r.ok&&r.code==="TEMPORARILY_UNAVAILABLE"));
  }finally{undo();}
  assert.equal((await reader.readAccount(a.principal)).ok,true);
});

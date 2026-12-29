import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { randomBytes } from "node:crypto";
import { decodeJwt, generateKeyPair, SignJWT } from "jose";
import { pkceChallenge } from "../../src/auth/fixture-authorization.js";
import { ScopedAccountClient } from "../../src/auth/scoped-account-client.js";
import { startLinkedFixture } from "../../src/auth/fixture-http.js";
import { balanceOutput, readinessOutput, errorOutput } from "../../src/contracts/v1.js";
import { fixturePrincipal } from "../../src/testing/fake-domain.js";

type Fixture=Awaited<ReturnType<typeof startLinkedFixture>>;
type TokenResult={access_token:string;token_type:string;scope:string;expires_in:number};
const random=()=>randomBytes(32).toString("base64url");
const version="2026-07-28";
async function setup(t:TestContext){
  let time=Date.parse("2026-12-01T12:01:00Z");
  const d=await startLinkedFixture(()=>time);
  t.after(()=>d.close());
  return {d,advance:(seconds:number)=>{time+=seconds*1000;}};
}
function authParams(d:Fixture,client="fixture-ready",extra:Record<string,string>={}){
  const verifier=random(),state=random();
  const params=new URLSearchParams({response_type:"code",client_id:client,redirect_uri:d.auth.callback,
    resource:d.endpoint.href,scope:"account:read",state,code_challenge:pkceChallenge(verifier),code_challenge_method:"S256",...extra});
  return {params,verifier,state,client};
}
async function authorize(d:Fixture,a=authParams(d)){
  const r=await fetch(d.auth.issuer+"/authorize?"+a.params,{redirect:"manual",signal:AbortSignal.timeout(5000)});
  assert.equal(r.status,302);
  const location=new URL(r.headers.get("location")!);
  assert.equal(location.origin+location.pathname,d.auth.callback);
  assert.equal(location.searchParams.get("state"),a.state);
  assert.equal(location.searchParams.get("iss"),d.auth.issuer);
  const code=location.searchParams.get("code");assert.ok(code);
  return {...a,code};
}
type Authorized=Awaited<ReturnType<typeof authorize>>;
function exchangeParams(d:Fixture,a:Authorized,extra:Record<string,string>={}){
  return new URLSearchParams({grant_type:"authorization_code",code:a.code,client_id:a.client,redirect_uri:d.auth.callback,
    code_verifier:a.verifier,resource:d.endpoint.href,...extra});
}
function post(url:string,body:URLSearchParams){
  return fetch(url,{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body,redirect:"error",signal:AbortSignal.timeout(5000)});
}
async function link(d:Fixture,client="fixture-ready"):Promise<TokenResult>{
  const a=await authorize(d,authParams(d,client));
  const res=await post(d.auth.issuer+"/token",exchangeParams(d,a));assert.equal(res.status,200);
  assert.equal(res.headers.get("cache-control"),"no-store");
  const out=await res.json() as TokenResult;
  assert.equal(out.token_type,"Bearer");assert.equal(out.scope,"account:read");assert.equal(out.expires_in,120);
  return out;
}
let id=0;
async function rpc(d:Fixture,token:string|undefined,name?:string,args:Record<string,unknown>={}){
  const method=name?"tools/call":"tools/list";
  const params={...(name?{name,arguments:args}:{}),_meta:{"io.modelcontextprotocol/protocolVersion":version,
    "io.modelcontextprotocol/clientInfo":{name:"fixture-auth-test",version:"1.0.0"},"io.modelcontextprotocol/clientCapabilities":{}}};
  return fetch(d.endpoint,{method:"POST",redirect:"error",signal:AbortSignal.timeout(5000),headers:{
    "Content-Type":"application/json",accept:"application/json, text/event-stream","MCP-Protocol-Version":version,"Mcp-Method":method,
    ...(name?{"Mcp-Name":name}:{}),...(token?{authorization:"Bearer "+token}:{}),
  },body:JSON.stringify({jsonrpc:"2.0",id:++id,method,params})});
}
async function balance(d:Fixture,token:string){
  const r=await rpc(d,token,"get_calling_balance");assert.equal(r.status,200);return (await r.json() as any).result;
}

test("actual protected-resource 401 challenge, metadata and public JWKS discovery",async t=>{
  const {d}=await setup(t);
  const challenge=await rpc(d,undefined);assert.equal(challenge.status,401);
  assert.match(challenge.headers.get("www-authenticate")!,/resource_metadata=/);
  const m=await fetch(d.auth.resourceMetadata).then(r=>r.json()) as any;
  assert.deepEqual(m,{resource:d.endpoint.href,authorization_servers:[d.auth.issuer],scopes_supported:["account:read"],bearer_methods_supported:["header"]});
  const a=await fetch(d.auth.issuerMetadata).then(r=>r.json()) as any;
  assert.equal(a.issuer,d.auth.issuer);assert.deepEqual(a.code_challenge_methods_supported,["S256"]);
  assert.deepEqual(a.grant_types_supported,["authorization_code"]);assert.deepEqual(a.token_endpoint_auth_methods_supported,["none"]);
  assert.equal(a.jwks_uri,d.auth.jwksUri);
  const keys=await fetch(a.jwks_uri).then(r=>r.json()) as any;
  assert.equal(keys.keys.length,1);assert.equal(keys.keys[0].kty,"EC");
  assert.equal(keys.keys[0].alg,"ES256");assert.equal("d" in keys.keys[0],false);
  assert.equal(d.transport.requestCount,0);
});
test("real fixture HTTP PKCE S256 round trip; two read-only modern MCP tools",async t=>{
  const {d}=await setup(t);const {access_token}=await link(d);
  const p=await d.auth.verifyAccessToken(access_token);assert.ok(p);
  assert.equal(p.subject,fixturePrincipal("ready").subject);assert.equal(p.accountRef,fixturePrincipal("ready").accountRef);
  assert.equal(d.auth.isCurrent(p),true);assert.equal(d.auth.isCurrent({...p}),false);
  const r=await rpc(d,access_token);assert.equal(r.status,200);
  const listed=(await r.json() as any).result.tools;
  assert.deepEqual(listed.map((x:any)=>x.name),["get_account_readiness","get_calling_balance"]);
  assert.ok(listed.every((x:any)=>x.annotations.readOnlyHint===true));
  const r2=await rpc(d,access_token,"get_account_readiness");
  const ready=readinessOutput.parse((await r2.json() as any).result.structuredContent);
  assert.equal(ready.data.canPrepare,false);
  const b=balanceOutput.parse((await balance(d,access_token)).structuredContent);
  assert.equal(b.data.spendableSeconds,870);
  assert.equal(d.transport.requestCount,2);
});
test("issuer rejects redirect, scope, resource, unsupported PKCE and duplicate query parameters",async t=>{
  const {d}=await setup(t);
  for(const extra of [{redirect_uri:d.auth.callback+"/wrong"},{scope:"calls:start"},{resource:d.endpoint.href+"/other"},
    {code_challenge_method:"plain"},{response_type:"token"},{client_id:"not-registered"},{state:"short"}]){
    const a=authParams(d,"fixture-ready",extra);
    const r=await fetch(d.auth.issuer+"/authorize?"+a.params,{redirect:"manual"});
    assert.equal(r.status,400);assert.equal(r.headers.has("location"),false);
  }
  const a=authParams(d);a.params.append("client_id","fixture-other");
  assert.equal((await fetch(d.auth.issuer+"/authorize?"+a.params,{redirect:"manual"})).status,400);
});
test("token exchange rejects wrong verifier/client/resource/redirect before one valid redemption; replay denied",async t=>{
  const {d}=await setup(t);const a=await authorize(d);
  for(const extra of [{code_verifier:random()},{client_id:"fixture-other"},{resource:d.endpoint.href+"/bad"},{redirect_uri:d.auth.callback+"/bad"}]){
    assert.equal((await post(d.auth.issuer+"/token",exchangeParams(d,a,extra))).status,400);
  }
  const pair=await Promise.all([post(d.auth.issuer+"/token",exchangeParams(d,a)),post(d.auth.issuer+"/token",exchangeParams(d,a))]);
  assert.deepEqual(pair.map(r=>r.status).sort(),[200,400]);
  assert.equal((await post(d.auth.issuer+"/token",exchangeParams(d,a))).status,400);
});
test("expired authorization code never yields an access token",async t=>{
  const {d,advance}=await setup(t);const a=await authorize(d);advance(60);
  assert.equal((await post(d.auth.issuer+"/token",exchangeParams(d,a))).status,400);
});
test("two linked fixture owners see only their own distinct projections, injection denied",async t=>{
  const {d}=await setup(t);
  const one=(await link(d,"fixture-ready")).access_token;
  const other=(await link(d,"fixture-other")).access_token;
  const [a,b]=await Promise.all([balance(d,one),balance(d,other)]);
  assert.equal(balanceOutput.parse(a.structuredContent).data.availableSeconds,990);
  assert.equal(balanceOutput.parse(b.structuredContent).data.availableSeconds,375);
  const before=d.transport.requestCount;
  const injection=await rpc(d,one,"get_calling_balance",{accountRef:fixturePrincipal("other").accountRef});
  const denied=await injection.json() as any;
  assert.ok(denied.error||denied.result?.isError);assert.equal(d.transport.requestCount,before);
});
test("signed wrong issuer/audience/client/subject/scope/grant/version/expiry claims fail closed",async t=>{
  const {d}=await setup(t);const token=(await link(d)).access_token;
  const p=decodeJwt(token);
  const variants=[{iss:d.auth.issuer+"/wrong"},{aud:d.endpoint.href+"/wrong"},{aud:[d.endpoint.href,"other"]},
    {client_id:"fixture-other"},{sub:fixturePrincipal("other").subject},{scope:"calls:start"},
    {grant_id:"other-grant"},{grant_ver:2},{jti:"not-issued"},{exp:d.auth.now()-1},{iat:d.auth.now()+60},
    {exp:Number(p.exp)+60},{unexpected:"claim"}];
  for(const patch of variants){
    const bad=await d.auth.signVariantForTest(token,patch);
    assert.equal(await d.auth.verifyAccessToken(bad),null,JSON.stringify(patch));
    assert.equal((await rpc(d,bad,"get_calling_balance")).status,401);
  }
  assert.equal(d.transport.requestCount,0);
});
test("wrong independent signing key, malformed token, absent token and wrong fixture instance denied",async t=>{
  const {d}=await setup(t);const token=(await link(d)).access_token;
  const key=await generateKeyPair("ES256");
  const forged=await new SignJWT(decodeJwt(token)).setProtectedHeader({alg:"ES256",kid:d.auth.publicJwks().keys[0]!.kid!,typ:"at+jwt"}).sign(key.privateKey);
  for(const value of [forged,"not-an-access-token",undefined]){
    assert.equal((await rpc(d,value,"get_calling_balance")).status,401);
  }
  const {d:second}=await setup(t);
  assert.equal((await rpc(second,token,"get_calling_balance")).status,401);
  assert.equal(d.transport.requestCount,0);assert.equal(second.transport.requestCount,0);
});
test("access-token expiry rejects both HTTP requests and previously verified principal",async t=>{
  const {d,advance}=await setup(t);const token=(await link(d)).access_token;
  const p=await d.auth.verifyAccessToken(token);assert.ok(p);
  const domain=new ScopedAccountClient(d.auth,p,d.transport);
  assert.equal(domain.readAccount(p).ok,true);
  advance(120);
  assert.equal(d.auth.isCurrent(p),false);
  assert.equal(domain.readAccount(p).ok,false);
  assert.equal((await rpc(d,token,"get_calling_balance")).status,401);
  assert.equal(d.transport.requestCount,1);
});
test("revocation rejects reused grant/token; wrong client cannot revoke the owner's token",async t=>{
  const {d}=await setup(t);const token=(await link(d)).access_token;
  assert.equal((await post(d.auth.issuer+"/revoke",new URLSearchParams({token,client_id:"fixture-other"}))).status,200);
  assert.ok(!((await balance(d,token)).isError));
  const p=await d.auth.verifyAccessToken(token);assert.ok(p);
  assert.equal((await post(d.auth.issuer+"/revoke",new URLSearchParams({token,client_id:"fixture-ready"}))).status,200);
  assert.equal(d.auth.isCurrent(p),false);assert.equal((await rpc(d,token,"get_calling_balance")).status,401);
  const newToken=(await link(d)).access_token;
  const p2=await d.auth.verifyAccessToken(newToken);assert.ok(p2);
  assert.equal(d.auth.revokeGrant(p2),true);
  assert.equal((await rpc(d,newToken,"get_calling_balance")).status,401);
  assert.equal(d.transport.requestCount,1);
});
test("mock API rejects foreign and copied principals before calling transport; no bearer forwarded",async t=>{
  const {d}=await setup(t);const token=(await link(d)).access_token;
  const p=await d.auth.verifyAccessToken(token);assert.ok(p);
  const pOther=await d.auth.verifyAccessToken((await link(d,"fixture-other")).access_token);assert.ok(pOther);
  const domain=new ScopedAccountClient(d.auth,p,d.transport);
  assert.equal(domain.readAccount(pOther).ok,false);
  assert.equal(domain.readAccount({...p}).ok,false);
  assert.equal(d.transport.requestCount,0);
  const observed=new ScopedAccountClient(d.auth,p,{mode:"simulation",read(req){
    assert.equal(req.route,"/v1/personal/account");assert.equal(req.method,"GET");
    assert.strictEqual(req.principal,p);
    assert.ok(!JSON.stringify(req).includes(token));return d.transport.read(req);
  }});
  assert.equal(observed.readAccount(p).ok,true);
  assert.equal(d.transport.requestCount,1);
});
test("unavailable/malformed/foreign/stale/offline/inconsistent snapshot returns no balance or fallback",async t=>{
  const {d}=await setup(t);const token=(await link(d)).access_token;
  assert.equal(balanceOutput.parse((await balance(d,token)).structuredContent).data.availableSeconds,990);
  for(const fault of ["offline","malformed","foreign","stale","inconsistent"] as const){
    d.transport.setFaultForTest(fault);
    const r=await balance(d,token);assert.equal(r.isError,true);
    assert.equal(errorOutput.parse(r.structuredContent).error.code,"TEMPORARILY_UNAVAILABLE");
    assert.equal("data" in r.structuredContent,false);
  }
  d.transport.setFaultForTest("none");
  const token2=(await link(d,"fixture-unavailable")).access_token;
  const r=await balance(d,token2);assert.equal(errorOutput.parse(r.structuredContent).error.code,"TEMPORARILY_UNAVAILABLE");
});
test("authenticated fixture still denies all seven withheld names and exposes no effect capability",async t=>{
  const {d}=await setup(t);const token=(await link(d)).access_token;
  const ledger=d.transport.domain.ledgerFingerprint();
  for(const name of ["prepare_call","start_approved_call","get_call_status","cancel_call","get_call_result","list_recent_calls","get_permitted_transcript"]){
    const r=await rpc(d,token,name);const out=await r.json() as any;assert.ok(out.error||out.result?.isError);
  }
  assert.equal(d.transport.requestCount,0);assert.equal(d.transport.domain.ledgerFingerprint(),ledger);
});

test("same fictional owner with distinct OAuth clients has isolated grants and revocation",async t=>{
  const {d}=await setup(t);
  const tokenA=(await link(d,"fixture-ready")).access_token,tokenB=(await link(d,"fixture-ready-secondary")).access_token;
  const a=await d.auth.verifyAccessToken(tokenA),b=await d.auth.verifyAccessToken(tokenB);
  assert.ok(a&&b);assert.equal(a.subject,b.subject);assert.equal(a.accountRef,b.accountRef);
  assert.notEqual(a.clientId,b.clientId);assert.notEqual(a.grantId,b.grantId);
  const client=new ScopedAccountClient(d.auth,a,d.transport);
  assert.equal(client.readAccount(b).ok,false);assert.equal(d.transport.requestCount,0);
  assert.equal((await post(d.auth.issuer+"/revoke",new URLSearchParams({token:tokenA,client_id:"fixture-ready-secondary"}))).status,200);
  assert.equal(d.auth.isCurrent(a),true);
  assert.equal(d.auth.revokeGrant(a),true);
  assert.equal((await rpc(d,tokenA,"get_calling_balance")).status,401);
  assert.equal(d.auth.isCurrent(b),true);
  assert.equal(balanceOutput.parse((await balance(d,tokenB)).structuredContent).data.spendableSeconds,870);
  assert.equal(d.transport.requestCount,1);
});

test("ambiguous duplicate authorization headers cannot invoke the projection",async t=>{
  const {d}=await setup(t);const token=(await link(d)).access_token;
  const {request}=await import("node:http");
  const response=await new Promise<number>((done,fail)=>{
    const req=request(d.endpoint,{method:"POST",headers:["Host",d.endpoint.host,"Authorization","Bearer "+token,"Authorization","Bearer wrong","Content-Length","2"]},res=>{res.resume();done(res.statusCode!);});
    req.on("error",fail);req.end("{}");
  });
  assert.equal(response,401);assert.equal(d.transport.requestCount,0);
});
test("withdrawal during the mocked API read denies a returned projection",async t=>{
  const {d}=await setup(t);const token=(await link(d)).access_token;
  const p=await d.auth.verifyAccessToken(token);assert.ok(p);
  const client=new ScopedAccountClient(d.auth,p,{mode:"simulation",read(req){
    const prior=d.transport.read(req);assert.equal(d.auth.revokeGrant(p),true);return prior;
  }});
  assert.deepEqual(client.readAccount(p),{ok:false,code:"SCOPE_REQUIRED"});
  assert.equal(d.transport.requestCount,1);
});

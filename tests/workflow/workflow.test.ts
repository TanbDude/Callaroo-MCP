import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {fork,type ChildProcess} from 'node:child_process';import {once} from 'node:events';import {fileURLToPath} from 'node:url';
import {randomBytes,createHash} from 'node:crypto';
import {request as httpRequest} from 'node:http';
import {createSimulation} from '../../src/simulation/lab.js';
import {pkceChallenge} from '../../src/auth/fixture-authorization.js';
import {startWorkflow,startWorkflowFixture} from '../../src/workflow/service.js';
import {makeIssuer,type Client,rnd} from '../../src/workflow/issuer.js';
import {initialWorkflowNames,initialWorkflowScopes,workflowNames,workflowScopes} from '../../src/workflow/workflow-contracts.js';
import {runTool,type Port} from '../../src/workflow/protocol.js';
type Service=Awaited<ReturnType<typeof startWorkflowFixture>>;
const full=initialWorkflowScopes.join(' ');
const extended=workflowScopes.join(' ');
function stub(){
 const lab=createSimulation();
 const issued=new WeakMap<object,Parameters<typeof lab.control.issue>[0]>();
 const owner={...lab,beginIssuer:()=>({link:(client:Parameters<typeof lab.control.issue>[0])=>{const h=lab.control.issue(client);issued.set(h,client);return h;},revoke:lab.control.revoke}),
  account:(h:ReturnType<typeof lab.control.issue>)=>{const client=issued.get(h);assert.ok(client);const f=lab.control.snapshot(client==='beta'?'beta':client==='empty'?'empty':'alpha').funds;
   return {schemaVersion:1 as const,mode:'simulation' as const,asOf:'2026-12-29T00:00:00.000Z',data:{eligible:true,enabled:true,canPrepare:true,availableSeconds:f.availableSeconds,reservedSeconds:f.reservedSeconds,pendingSeconds:0,settledSeconds:f.settledSeconds,periodEndsAt:'2026-12-29T01:00:00.000Z'}};},
  operationRevision:()=>{throw Error('unqualified test seam');},close:()=>{}};
 return owner;
}
async function setup(t:TestContext){const db=stub();let ms=Date.now();const s=await startWorkflowFixture(db,()=>ms);t.after(()=>s.close());return {db,s,advance:(sec:number)=>{ms+=sec*1000;}};}
function oauth(origin:string,client:Client='wf-alpha',scope=full){
 const verifier=rnd(),state=rnd(),resource=origin+'/workflow/mcp',redirect=origin+'/workflow/client/callback';
 const authorization=new URLSearchParams({client_id:client,response_type:'code',redirect_uri:redirect,resource,scope,state,code_challenge:pkceChallenge(verifier),code_challenge_method:'S256'});
 return {authorization,exchange:(code:string)=>new URLSearchParams({grant_type:'authorization_code',client_id:client,resource,redirect_uri:redirect,code_verifier:verifier,code})};
}
function post(url:string,fields:URLSearchParams|Record<string,string>,cookie='',origin?:string){
 return fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(4500),headers:{'content-type':'application/x-www-form-urlencoded',...(cookie?{cookie}:{}),...(origin?{origin}:{})},body:new URLSearchParams(fields)});
}
async function link(s:Service,client:Client='wf-alpha',scope=full){
 const q=oauth(s.origin,client,scope);const r=await fetch(s.origin+'/workflow/issuer/authorize?'+q.authorization,{redirect:'manual'});assert.equal(r.status,302);
 const u=new URL(r.headers.get('location')!);assert.equal(u.origin+u.pathname,s.origin+'/workflow/client/callback');assert.equal(u.searchParams.get('iss'),s.origin+'/workflow/issuer');assert.equal(u.searchParams.get('state'),q.authorization.get('state'));
 const x=q.exchange(u.searchParams.get('code')!);const out=await post(s.origin+'/workflow/issuer/token',x);assert.equal(out.status,200);
 return {...await out.json() as {access_token:string;fixture_grant:string},exchange:x};
}
const version='2026-07-28';let seq=0;
function rpc(s:Service,token:string,name?:string,args:Record<string,unknown>={}){const method=name?'tools/call':'tools/list';
 return fetch(s.endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(4500),headers:{accept:'application/json, text/event-stream','content-type':'application/json','MCP-Protocol-Version':version,'Mcp-Method':method,...(name?{'Mcp-Name':name}:{}),...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify({id:++seq,jsonrpc:'2.0',method,params:{...(name?{name,arguments:args}:{}),_meta:{'io.modelcontextprotocol/protocolVersion':version,'io.modelcontextprotocol/clientInfo':{name:'workflow-test',version:'1.0.0'},'io.modelcontextprotocol/clientCapabilities':{}}}})});
}
async function rpcJson(s:Service,token:string,n?:string,args:Record<string,unknown>={}){const r=await rpc(s,token,n,args);assert.equal(r.status,200);return await r.json() as {result?:{tools?:{name:string}[];isError?:boolean;content?:{text:string}[];structuredContent?:{data:Record<string,unknown>}};error?:unknown};}
async function call(s:Service,t:string,n:string,a:Record<string,unknown>={}){const r=await rpcJson(s,t,n,a);assert.ok(!r.error&&!r.result?.isError,r.result?.content?.[0]?.text);assert.ok(r.result?.structuredContent);return r.result.structuredContent.data;}
function csrf(html:string){const c=/name="csrf" value="([A-Za-z0-9_-]{43})"/.exec(html)?.[1];assert.ok(c);return c;}
async function pair(s:Service,id:string,client:Client='wf-alpha'){
 const secret=s.operator.pair(client,id),r=await post(s.origin+'/review/pair',{secret},'',s.origin);
 assert.equal(r.status,200);const c=r.headers.get('set-cookie')!;assert.match(c,/HttpOnly/);assert.match(c,/SameSite=Strict/);assert.match(c,/Path=\/review/);return {cookie:c.split(';')[0]!,secret};
}
async function get(s:Service,path:string,cookie:string){return fetch(s.origin+path,{headers:{cookie},redirect:'error',signal:AbortSignal.timeout(4500)});}
async function select(s:Service,cookie:string,recipient='shop'){const r=await get(s,'/review',cookie);assert.equal(r.status,200);const x=await post(s.origin+'/review/selection',{csrf:csrf(await r.text()),recipient},cookie,s.origin);
 assert.equal(x.status,200);const ref=/<code>(sel_[A-Za-z0-9_-]+)<\/code>/.exec(await x.text())?.[1];assert.ok(ref);return ref;}
const key=()=>'req_'+randomBytes(9).toString('hex');
const prepare=(ref:string)=>({recipientRef:ref,purpose:'one_factual_question',question:'When does the demo shop close?',requestedMaxSeconds:60,clientRequestId:key()});
test('B: distinct OAuth discovery, exact callback/resource, PKCE challenge, one redemption; token expiry and unsupported scope',async t=>{
 const {s,advance}=await setup(t);const no=await rpc(s,'');assert.equal(no.status,401);
 assert.match(no.headers.get('www-authenticate')!,/oauth-protected-resource\/workflow\/mcp/);
 const doc=await (await fetch(s.origin+'/.well-known/oauth-authorization-server/workflow/issuer')).json() as {scopes_supported:string[];jwks_uri:string};assert.deepEqual(doc.scopes_supported,initialWorkflowScopes);
 const jwks=await(await fetch(doc.jwks_uri)).text();assert.ok(!JSON.parse(jwks).keys[0].d);
 for(const [k,v] of [['scope','calls:transcript'],['client_id','unknown'],['redirect_uri',s.origin+'/other'],['resource',s.origin+'/mcp'],['code_challenge_method','plain']] as const){const q=oauth(s.origin);q.authorization.set(k,v);assert.equal((await fetch(s.origin+'/workflow/issuer/authorize?'+q.authorization,{redirect:'manual'})).status,400);}
 const v=await link(s);assert.equal((await post(s.origin+'/workflow/issuer/token',v.exchange)).status,400);assert.equal((await rpc(s,v.access_token)).status,200);advance(121);assert.equal((await rpc(s,v.access_token)).status,401);
});
test('B: read-only token sees exactly two; forged/unsupported names cannot act, duplicate credentials refused',async t=>{
 const {s,db}=await setup(t),v=await link(s,'wf-reader','account:read');const names=(await rpcJson(s,v.access_token)).result!.tools!.map(x=>x.name);assert.deepEqual(names.sort(),['get_account_readiness','get_calling_balance']);
 for(const n of ['prepare_call','cancel_call','get_permitted_transcript','list_recent_calls']){const r=await rpcJson(s,v.access_token,n);assert.ok(r.error||r.result?.isError);}
 const foreign=await rpcJson(s,v.access_token,'get_calling_balance',{account:'beta'});assert.ok(foreign.error||foreign.result?.isError);
 assert.equal((await call(s,v.access_token,'get_calling_balance')).availableSeconds,180);assert.equal(db.control.snapshot('alpha').funds.reservedSeconds,0);
 const duplicate=await new Promise<number>((resolve,reject)=>{const r=httpRequest(s.endpoint,{method:'POST',headers:['Host',s.endpoint.host,'Authorization','Bearer '+v.access_token,'Authorization','Bearer '+v.access_token]},res=>{res.resume();resolve(res.statusCode!);});r.on('error',reject);r.end();});assert.equal(duplicate,403);
});
test('B: browser pairing is a distinct operator capability; one-use password, csrf, origin and exact expiry',async t=>{
 const {s,advance}=await setup(t);const v=await link(s);assert.throws(()=>s.operator.pair('wf-beta',v.fixture_grant));
 assert.equal((await post(s.origin+'/review/pair',{secret:v.access_token},'',s.origin)).status,403);
 const {cookie,secret}=await pair(s,v.fixture_grant);assert.equal((await post(s.origin+'/review/pair',{secret},'',s.origin)).status,403);
 const page=await get(s,'/review',cookie),token=csrf(await page.text());const data={csrf:token,recipient:'shop'};
 assert.equal((await post(s.origin+'/review/selection',data,cookie,'http://127.0.0.1:1')).status,403);
 assert.equal((await post(s.origin+'/review/selection',data,cookie)).status,403);assert.equal((await post(s.origin+'/review/selection',{...data,csrf:rnd()},cookie,s.origin)).status,403);
 assert.equal((await post(s.origin+'/review/selection',data,cookie,s.origin)).status,200);assert.equal((await post(s.origin+'/review/selection',data,cookie,s.origin)).status,403);
 advance(121);assert.equal((await get(s,'/review',cookie)).status,403);
});
test('B: owner, same-owner secondary client, grant relink, revoke, old issuer and new issuer boundaries',async t=>{
 const {s}=await setup(t),other=await setup(t);const a=await link(s),b=await link(s,'wf-beta'),two=await link(s,'wf-alpha-two');
 assert.equal((await rpc(other.s,a.access_token)).status,401);assert.equal((await call(s,b.access_token,'get_calling_balance')).availableSeconds,120);
 assert.equal((await call(s,two.access_token,'get_calling_balance')).availableSeconds,180);const {cookie}=await pair(s,a.fixture_grant);
 const next=await link(s);assert.equal((await rpc(s,a.access_token)).status,401);assert.equal((await get(s,'/review',cookie)).status,403);
 await post(s.origin+'/workflow/issuer/revoke',{token:next.access_token,client_id:'wf-beta'});assert.equal((await rpc(s,next.access_token)).status,200);
 await post(s.origin+'/workflow/issuer/revoke',{token:next.access_token,client_id:'wf-alpha'});assert.equal((await rpc(s,next.access_token)).status,401);assert.equal((await rpc(s,two.access_token)).status,200);
});
test('B: consequence and projection recheck current principal; revoke during account projection returns no data',async()=>{
 const db=stub(),origin='http://127.0.0.1:12345',auth=await makeIssuer(origin,db.beginIssuer()),q=oauth(origin),code=new URL(auth.authorize(q.authorization)).searchParams.get('code')!;
 const v=await auth.exchange(q.exchange(code)),p=await auth.verify(v.access_token);assert.ok(p);
 const port:Port={...db,account(h){const data=db.account(h);auth.revoke(p);return data;}};
 assert.throws(()=>runTool(port,auth,p,'get_calling_balance',{}),/REAUTH_REQUIRED/);
 assert.throws(()=>runTool(db,auth,p,'prepare_call',prepare('sel_fixture_000001')),/REAUTH_REQUIRED/);
});
function rootDir(t:TestContext){const r=realpathSync(mkdtempSync(join(tmpdir(),'callaroo-wf-')));t.after(()=>rmSync(r,{recursive:true,force:true}));return r;}
async function durable(t:TestContext){const s=await startWorkflow(rootDir(t));t.after(()=>s.close());return s;}
async function draft(s:Service,token:string,cookie:string){const sel=await select(s,cookie);const data=await call(s,token,'prepare_call',prepare(sel));return {ref:String(data.proposalRef),path:String(data.reviewUrl),rev:Number(data.revision),data};}
async function decision(s:Service,cookie:string,path:string,rev:number,choice:string,old?:string){
 const csrfKey=old??csrf(await (await get(s,path,cookie)).text());return post(s.origin+path,{csrf:csrfKey,revision:String(rev),decision:choice},cookie,s.origin);
}
async function denial(s:Service,token:string,n:string,x:Record<string,unknown>,match?:RegExp){
 const r=await rpcJson(s,token,n,x);assert.ok(r.result?.isError||r.error);if(match)assert.match(r.result?.content?.[0]?.text??'',match);
}
test('B1/B4: durable seven-tool wire round-trip, original-revision receipt, unknown acceptance, Stop pending, confirmed fixed result, one settlement',async t=>{
 const s=await durable(t),v=await link(s),token=v.access_token;const names=(await rpcJson(s,token)).result!.tools!.map(t=>t.name);
 assert.deepEqual(names.sort(),[...initialWorkflowNames].sort());const {cookie}=await pair(s,v.fixture_grant);
 const p=await draft(s,token,cookie);assert.equal((await call(s,token,'get_account_readiness')).canPrepare,true);assert.equal((await call(s,token,'get_calling_balance')).availableSeconds,180);
 const req={proposalRef:p.ref,expectedRevision:p.rev,clientRequestId:key()};
 await denial(s,token,'start_approved_call',{...req,approved:true});await denial(s,token,'start_approved_call',req,/APPROVAL_REQUIRED/);
 assert.equal((await decision(s,cookie,p.path,p.rev,'approve')).status,200);assert.equal((await call(s,token,'get_calling_balance')).reservedSeconds,0);
 const out=await call(s,token,'start_approved_call',req);assert.deepEqual(await call(s,token,'start_approved_call',req),out);
 const op=String(out.operationRef);assert.ok(Number.isInteger(out.operationRevision));assert.equal((await call(s,token,'get_calling_balance')).availableSeconds,120);
 assert.equal(s.operator.worker.dispatch(op,'lost_ack'),'acceptance_unknown');assert.equal(s.operator.worker.dispatch(op),'acceptance_unknown');
 const st=await call(s,token,'get_call_status',{operationRef:op});assert.equal(st.state,'acceptance_unknown');assert.equal(st.operationRevision,out.operationRevision);assert.equal(st.resultAvailable,false);
 const stop={operationRef:op,expectedRevision:Number(st.operationRevision),clientRequestId:key()};await denial(s,token,'cancel_call',{...stop,expectedRevision:7},/APPROVAL_STALE/);
 assert.equal((await call(s,token,'cancel_call',stop)).state,'stopping');assert.equal((await call(s,token,'get_call_result',{operationRef:op})).resultStatus,'pending');
 assert.equal((await call(s,token,'get_calling_balance')).pendingSeconds,60);
 for(const [seq,kind] of [[1,'connected'],[2,'verified_answer']] as const)s.operator.worker.event(op,{seq,kind});
 s.operator.worker.event(op,{seq:3,kind:'ended',seconds:25});s.operator.worker.event(op,{seq:3,kind:'ended',seconds:25});
 const result=await call(s,token,'get_call_result',{operationRef:op});assert.equal(result.resultStatus,'confirmed_answer');assert.equal(result.summary,'The fictional shop closes at six.');
 const balance=await call(s,token,'get_calling_balance');assert.equal(balance.reservedSeconds,0);assert.equal(balance.settledSeconds,25);assert.equal(balance.availableSeconds,155);
 for(const name of ['record_call','get_permitted_transcript','list_recent_calls','approve_call','submit_event'])await denial(s,token,name,{});
 const counters=s.operator.control.snapshot('alpha');assert.equal(counters.dispatches,1);assert.equal(counters.stops,1);assert.equal(counters.journal.length,3);
});
test('B2/B3: foreign owners and same-owner different-client cannot select/review/read; edit invalidates shown proof; decline/reopen/expiry do not admit',async t=>{
 const s=await durable(t),a=await link(s),b=await link(s,'wf-beta'),secondary=await link(s,'wf-alpha-two');
 const ac=(await pair(s,a.fixture_grant)).cookie,bc=(await pair(s,b.fixture_grant,'wf-beta')).cookie,sc=(await pair(s,secondary.fixture_grant,'wf-alpha-two')).cookie;
 const ref=await select(s,ac);for(const token of [b.access_token,secondary.access_token])await denial(s,token,'prepare_call',prepare(ref),/NOT_FOUND/);
 const p=await draft(s,a.access_token,ac),page=await (await get(s,p.path,ac)).text();for(const term of ['Fictional shop','one_factual_question','When does the demo shop close?','60','180','Revision','Expires','Decline'])assert.ok(page.includes(term),term);
 for(const cookie of [bc,sc,''])assert.equal((await get(s,p.path,cookie)).status,403);
 const before=csrf(page);await get(s,p.path,ac);assert.equal(s.operator.control.snapshot('alpha').funds.reservedSeconds,0);
 s.operator.revise('wf-alpha',a.fixture_grant,p.ref,'What is the demo shop closing time?',75);
 assert.equal((await decision(s,ac,p.path,p.rev,'approve',before)).status,403);
 assert.equal((await decision(s,ac,p.path,99,'approve')).status,403);
 assert.equal((await decision(s,ac,p.path,2,'decline')).status,200);
 const req={proposalRef:p.ref,expectedRevision:2,clientRequestId:key()};await denial(s,a.access_token,'start_approved_call',req,/APPROVAL_REQUIRED/);
 const fresh=await draft(s,a.access_token,ac);const old=csrf(await(await get(s,fresh.path,ac)).text());s.operator.control.advance(121);
 assert.equal((await decision(s,ac,fresh.path,1,'approve',old)).status,403);await denial(s,a.access_token,'start_approved_call',{proposalRef:fresh.ref,expectedRevision:1,clientRequestId:key()},/REAUTH_REQUIRED/);
 assert.equal(s.operator.control.snapshot('alpha').dispatches,0);
});
test('B4: queued cancel releases without dispatch; zero allowance denies admission after separate review; unsupported destinations refused',async t=>{
 const s=await durable(t),a=await link(s),z=await link(s,'wf-empty'),cookie=(await pair(s,a.fixture_grant)).cookie;const p=await draft(s,a.access_token,cookie);
 assert.equal((await decision(s,cookie,p.path,1,'approve')).status,200);
 const o=await call(s,a.access_token,'start_approved_call',{proposalRef:p.ref,expectedRevision:1,clientRequestId:key()});
 assert.equal((await call(s,a.access_token,'cancel_call',{operationRef:o.operationRef,expectedRevision:o.operationRevision,clientRequestId:key()})).state,'terminal');
 assert.equal(s.operator.control.snapshot('alpha').dispatches,0);assert.equal((await call(s,a.access_token,'get_calling_balance')).availableSeconds,180);
 const zc=(await pair(s,z.fixture_grant,'wf-empty')).cookie,zp=await draft(s,z.access_token,zc);assert.equal((await decision(s,zc,zp.path,1,'approve')).status,200);
 await denial(s,z.access_token,'start_approved_call',{proposalRef:zp.ref,expectedRevision:1,clientRequestId:key()},/INSUFFICIENT_ALLOWANCE/);
 const sel=await select(s,cookie);await denial(s,a.access_token,'prepare_call',{...prepare(sel),recipientRef:'not_a_fixture'});await denial(s,a.access_token,'prepare_call',{...prepare(sel),question:'Contact an arbitrary destination'},/UNSUPPORTED_PURPOSE/);
});

test('B5: actual workflow HTTP process crash invalidates old token+cookie; recovered operation remains held and never redials', {timeout:15_000},async t=>{
 const dir=rootDir(t),path=fileURLToPath(new URL(import.meta.url.endsWith('.ts')?'./process-fixture.ts':'./process-fixture.js',import.meta.url));
 let cp:ChildProcess|undefined;const exit=()=>{if(cp&&!cp.killed&&cp.exitCode===null)cp.kill('SIGKILL');};t.after(exit);
 async function launch(){cp=fork(path,[dir],{stdio:['ignore','ignore','ignore','ipc'],execArgv:import.meta.url.endsWith('.ts')?['--import','tsx']:[]});
  const c=cp;const [{origin}]=await once(c,'message') as [{origin:string}];assert.match(origin,/^http:\/\/127\.0\.0\.1:[0-9]+$/);
  const cmd=async(q:Record<string,unknown>)=>{const response=once(c,'message');c.send(q);const [r]=await response;assert.ok(!r.error);return r.value;};
  // No operator method/pairing secret is exposed by the fixture via HTTP.
  return {c,cmd,wire:{origin,endpoint:new URL(origin+'/workflow/mcp')} as Service};
 }
 const first=await launch(),a=await link(first.wire),secret=await first.cmd({cmd:'pair',client:'wf-alpha',id:a.fixture_grant});
 const paired=await post(first.wire.origin+'/review/pair',{secret},'',first.wire.origin),cookie=paired.headers.get('set-cookie')!.split(';')[0]!;
 const p=await draft(first.wire,a.access_token,cookie);assert.equal((await decision(first.wire,cookie,p.path,1,'approve')).status,200);
 const op=await call(first.wire,a.access_token,'start_approved_call',{proposalRef:p.ref,expectedRevision:1,clientRequestId:key()});
 assert.equal(await first.cmd({cmd:'unknown',ref:op.operationRef}),'acceptance_unknown');
 const died=once(first.c,'exit');first.c.kill('SIGKILL');assert.deepEqual(await died,[null,'SIGKILL']);t.diagnostic('Terminated owned fixture PID '+first.c.pid+' via SIGKILL');
 const next=await launch();assert.notEqual(first.c.pid,next.c.pid);assert.equal((await rpc(next.wire,a.access_token)).status,401);assert.equal((await get(next.wire,p.path,cookie)).status,403);
 const fresh=await link(next.wire);assert.equal((await call(next.wire,fresh.access_token,'get_calling_balance')).reservedSeconds,60);
 await denial(next.wire,fresh.access_token,'get_call_status',{operationRef:op.operationRef},/NOT_FOUND/);
 assert.deepEqual(await next.cmd({cmd:'recover',ref:op.operationRef}),{dispatches:1,stops:1,available:159,held:0});const gone=once(next.c,'exit');await next.cmd({cmd:'close'});assert.deepEqual(await gone,[0,null]);t.diagnostic('Reopened in owned PID '+next.c.pid+'; clean exit');
});

test('B9: full explicit grant exercises all nine mock tools plus separate prior transcript consent, pagination, stop, deletion and account isolation',async t=>{
 const s=await durable(t);
 const challenge=await rpc(s,'');assert.equal(challenge.status,401);assert.match(challenge.headers.get('www-authenticate')!,/scope="account:read"/);assert.doesNotMatch(challenge.headers.get('www-authenticate')!,/calls:history|calls:transcript|calls:start/);
 const prm=await(await fetch(s.origin+'/.well-known/oauth-protected-resource/workflow/mcp')).json() as {scopes_supported:string[]};assert.deepEqual(prm.scopes_supported,['account:read']);
 const authMeta=await(await fetch(s.origin+'/.well-known/oauth-authorization-server/workflow/issuer')).json() as {scopes_supported:string[]};assert.deepEqual(authMeta.scopes_supported,workflowScopes);
 const a=await link(s,'wf-alpha',extended),token=a.access_token;
 const beta=await link(s,'wf-beta',extended),same=await link(s,'wf-alpha-two',extended),read=await link(s,'wf-reader','account:read');
 const names=(await rpcJson(s,token)).result!.tools!.map(x=>x.name);assert.deepEqual(names.sort(),[...workflowNames].sort());
 const readNames=(await rpcJson(s,read.access_token)).result!.tools!.map(x=>x.name);assert.deepEqual(readNames.sort(),['get_account_readiness','get_calling_balance']);
 assert.equal((await call(s,token,'get_account_readiness')).availability,'simulation_ready');assert.equal((await call(s,token,'get_calling_balance')).availableSeconds,180);
 assert.throws(()=>s.operator.recordingConsent('wf-beta',a.fixture_grant,'shop',true));assert.throws(()=>s.operator.recordingConsent('wf-reader',read.fixture_grant,'shop',true));
 const {cookie}=await pair(s,a.fixture_grant),initial=await(await get(s,'/review',cookie)).text();assert.match(initial,/Fictional shop — off/);assert.match(initial,/Scope alone is not consent/);
 const proposal=await draft(s,token,cookie),preview=await(await get(s,proposal.path,cookie)).text();
 const start={proposalRef:proposal.ref,expectedRevision:proposal.rev,clientRequestId:key()};
 await denial(s,token,'start_approved_call',{...start,approved:true,recordingConsent:true});
 const forged=await post(s.origin+proposal.path,{csrf:csrf(preview),revision:String(proposal.rev),decision:'approve',recordingConsent:'true'},cookie,s.origin);assert.ok(forged.status>=400);
 await denial(s,token,'start_approved_call',start,/APPROVAL_REQUIRED/);
 const nonexistent=await post(s.origin+'/review/recording-consent',{csrf:rnd(),recipient:'shop',enabled:'true'},cookie,s.origin);assert.ok(nonexistent.status>=400);
 s.operator.recordingConsent('wf-alpha',a.fixture_grant,'shop',true);
 const updated=await(await get(s,proposal.path,cookie)).text();assert.match(updated,/Fictional shop — explicitly enabled/);assert.match(updated,/Approving a call does not enable transcript capture/);
 assert.equal((await decision(s,cookie,proposal.path,proposal.rev,'approve',csrf(updated))).status,200);
 assert.equal((await call(s,token,'get_calling_balance')).reservedSeconds,0);
 const admitted=await call(s,token,'start_approved_call',start),ref=String(admitted.operationRef);assert.equal(admitted.state,'queued');
 assert.equal((await call(s,token,'get_calling_balance')).availableSeconds,120);
 const queued=await call(s,token,'get_call_status',{operationRef:ref});assert.equal(queued.state,'queued');assert.equal(queued.resultAvailable,false);
 assert.notEqual((await call(s,token,'get_permitted_transcript',{operationRef:ref})).availability,'available');
 const history=await call(s,token,'list_recent_calls',{limit:1});assert.deepEqual((history.calls as {operationRef:string;maskedLabel:string}[]).map(x=>[x.operationRef,x.maskedLabel]),[[ref,'Fictional shop •••']]);
 s.operator.worker.dispatch(ref,'lost_ack');assert.equal((await call(s,token,'get_call_status',{operationRef:ref})).state,'acceptance_unknown');
 s.operator.worker.event(ref,{seq:1,kind:'connected'});s.operator.worker.event(ref,{seq:2,kind:'verified_answer'});
 const stopped=await call(s,token,'cancel_call',{operationRef:ref,expectedRevision:admitted.operationRevision,clientRequestId:key()});assert.equal(stopped.outcome,'stop_requested');assert.equal(stopped.state,'stopping');
 s.operator.worker.event(ref,{seq:3,kind:'ended',seconds:25});
 assert.equal((await call(s,token,'get_call_result',{operationRef:ref})).resultStatus,'confirmed_answer');
 const first=await call(s,token,'get_permitted_transcript',{operationRef:ref,limit:1});assert.deepEqual(first.segments,[{role:'caller',offsetSeconds:0,redactedText:'[Fictional question about shop]'}]);assert.equal(first.availability,'available');assert.ok(first.nextCursor);
 const second=await call(s,token,'get_permitted_transcript',{operationRef:ref,limit:1,cursor:first.nextCursor});assert.deepEqual(second.segments,[{role:'recipient',offsetSeconds:1,redactedText:'The fictional shop closes at six.'}]);assert.equal(second.nextCursor,undefined);
 for(const other of [beta.access_token,same.access_token]){
  assert.deepEqual((await call(s,other,'list_recent_calls')).calls,[]);
  await denial(s,other,'get_permitted_transcript',{operationRef:ref,limit:1,cursor:first.nextCursor},/NOT_FOUND/);
 }await denial(s,read.access_token,'get_permitted_transcript',{operationRef:ref});await denial(s,token,'get_permitted_transcript',{operationRef:ref,rawText:'invented'});
 const secondDraft=await draft(s,token,cookie);assert.equal((await decision(s,cookie,secondDraft.path,secondDraft.rev,'approve')).status,200);
 const next=await call(s,token,'start_approved_call',{proposalRef:secondDraft.ref,expectedRevision:secondDraft.rev,clientRequestId:key()});
 await call(s,token,'cancel_call',{operationRef:next.operationRef,expectedRevision:next.operationRevision,clientRequestId:key()});
 const page1=await call(s,token,'list_recent_calls',{limit:1});assert.equal((page1.calls as {operationRef:string}[])[0]!.operationRef,next.operationRef);assert.ok(page1.nextCursor);
 const page2=await call(s,token,'list_recent_calls',{limit:1,cursor:page1.nextCursor});assert.equal((page2.calls as {operationRef:string}[])[0]!.operationRef,ref);
 await denial(s,token,'list_recent_calls',{limit:2,cursor:page1.nextCursor},/NOT_FOUND/);
 await denial(s,beta.access_token,'list_recent_calls',{limit:1,cursor:page1.nextCursor},/NOT_FOUND/);
 s.operator.deleteTranscript('wf-alpha',a.fixture_grant,ref);assert.deepEqual(await call(s,token,'get_permitted_transcript',{operationRef:ref}),{availability:'not_retained'});
 s.operator.deleteHistory('wf-alpha',a.fixture_grant,ref);assert.deepEqual((await call(s,token,'list_recent_calls',{limit:1,cursor:page1.nextCursor})).calls,[]);
 const final=await call(s,token,'get_calling_balance');assert.equal(final.availableSeconds,155);assert.equal(final.settledSeconds,25);assert.equal(final.reservedSeconds,0);
 const snap=s.operator.control.snapshot('alpha');assert.equal(snap.dispatches,1);assert.equal(snap.stops,1);assert.equal(snap.journal.filter(x=>x.kind==='settle').length,1);
});
test('B9: optional scope grants are independent; transcript capture defaults denied and late consent cannot backfill',async t=>{
 const s=await durable(t),a=await link(s,'wf-alpha',extended),history=await link(s,'wf-beta','account:read calls:history'),transcript=await link(s,'wf-alpha-two','calls:transcript');
 assert.deepEqual((await rpcJson(s,history.access_token)).result!.tools!.map(x=>x.name).sort(),['get_account_readiness','get_calling_balance','list_recent_calls']);
 assert.deepEqual((await rpcJson(s,transcript.access_token)).result!.tools!.map(x=>x.name),['get_permitted_transcript']);
 assert.throws(()=>s.operator.recordingConsent('wf-alpha-two',transcript.fixture_grant,'shop',true));
 const {cookie}=await pair(s,a.fixture_grant),p=await draft(s,a.access_token,cookie);
 await decision(s,cookie,p.path,p.rev,'approve');const started=await call(s,a.access_token,'start_approved_call',{proposalRef:p.ref,expectedRevision:p.rev,clientRequestId:key()}),op=String(started.operationRef);
 s.operator.recordingConsent('wf-alpha',a.fixture_grant,'shop',true);
 s.operator.worker.dispatch(op);s.operator.worker.event(op,{seq:1,kind:'connected'});s.operator.worker.event(op,{seq:2,kind:'verified_answer'});s.operator.worker.event(op,{seq:3,kind:'ended',seconds:25});
 assert.equal((await call(s,a.access_token,'get_call_result',{operationRef:op})).resultStatus,'confirmed_answer');
 assert.ok(['not_retained','withheld'].includes(String((await call(s,a.access_token,'get_permitted_transcript',{operationRef:op})).availability)));
 await denial(s,history.access_token,'get_permitted_transcript',{operationRef:op});await denial(s,transcript.access_token,'list_recent_calls',{});
 const renewed=await link(s,'wf-alpha',extended);assert.equal((await rpc(s,a.access_token)).status,401);
 await denial(s,renewed.access_token,'get_permitted_transcript',{operationRef:op},/NOT_FOUND/);
 assert.deepEqual((await call(s,renewed.access_token,'list_recent_calls')).calls,[]);
 const renewedCookie=(await pair(s,renewed.fixture_grant)).cookie;assert.match(await(await get(s,'/review',renewedCookie)).text(),/Fictional shop — off/);
});
test('B UX: native responsive review pages use local-only hash-pinned CSS, labeled controls, safe focus and deliberate POST; stale grants recover with no leaked state',async t=>{
 const {s,advance}=await setup(t);
 const entry=await get(s,'/review',''),html=await entry.text(),style=html.match(/<style>([\s\S]*?)<\/style>/)?.[1];assert.ok(style);
 const csp=entry.headers.get('content-security-policy')!;assert.ok(csp.includes("default-src 'none'")&&csp.includes("form-action 'self'")&&csp.includes("frame-ancestors 'none'")&&csp.includes("style-src 'sha256-"+createHash('sha256').update(style).digest('base64')+"'"));
 assert.match(html,/<html lang="en">/);assert.match(html,/name="viewport"/);assert.match(html,/<main id="main">/);assert.match(html,/SIMULATION ONLY/);assert.match(html,/<h1>Pair this browser<\/h1>/);
 assert.match(html,/<label>One-use pairing secret[\s\S]*?<input type="password" name="secret" required autocomplete="off" aria-describedby="pair-hint"/);
 assert.match(html,/<form method="post" action="\/review\/pair">/);assert.doesNotMatch(html,/<script|<iframe|https?:\/\/|onload=|onclick=/i);assert.match(style,/:focus-visible/);assert.match(style,/@media\(max-width:38rem\)/);
 const a=await link(s),{cookie}=await pair(s,a.fixture_grant),panel=await(await get(s,'/review',cookie)).text();
 assert.match(panel,/<label>Fictional recipient <select name="recipient">/);assert.match(panel,/aria-current="step">2. Select/);
 assert.match(panel,/Transcript:<\/strong> not in this grant/);await select(s,cookie);
 advance(121);const stale=await get(s,'/review',cookie);assert.equal(stale.status,403);assert.match(stale.headers.get('set-cookie')!,/Max-Age=0/);
 const expired=await stale.text();assert.match(expired,/role="alert"/);assert.match(expired,/Pair again/);assert.doesNotMatch(expired,/Fictional owner: <strong>/);
});

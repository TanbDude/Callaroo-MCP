import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm,realpath,stat,readdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';import {randomBytes,createHash} from 'node:crypto';
import {z} from 'zod';
import {openDurableSimulation} from '../../src/simulation/durable.js';
import {workflowTools,workflowNames,workflowScopes,initialWorkflowScopes,initialWorkflowNames} from '../../src/workflow/workflow-contracts.js';
type Service={origin:string,endpoint:URL,close():Promise<void>,operator:{pair(client:string,grant:string):string}};
const tmp=async()=>await mkdtemp(join(await realpath(tmpdir()),'callaroo-independent-'));
const durableModule=new URL('../../src/simulation/durable.js',import.meta.url).href;
const start=async(root:string):Promise<Service>=>{const m=await import(new URL('../../src/workflow/service.js',import.meta.url).href);return m.startWorkflow(root);};
const canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).filter(([k])=>k!=='$schema').map(([k,v])=>[k,canonical(v)])):value;
const form=(values:Record<string,string>)=>new URLSearchParams(values);
async function request(s:Service,path:string,init:RequestInit={}){
 const u=new URL(path,s.origin);assert.equal(u.origin,s.origin);assert.equal(u.hostname,'127.0.0.1');return fetch(u,{redirect:'manual',signal:AbortSignal.timeout(4000),...init});
}
async function linked(s:Service,client:string,scopes:readonly string[]){
 const verifier=randomBytes(48).toString('base64url'),state=randomBytes(24).toString('base64url'),resource=s.endpoint.href,cb=s.origin+'/workflow/client/callback';
 const q=form({response_type:'code',client_id:client,scope:scopes.join(' '),resource,redirect_uri:cb,state,code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')});
 const a=await request(s,'/workflow/issuer/authorize?'+q);assert.equal(a.status,302);const next=new URL(a.headers.get('location')!);assert.equal(next.origin,s.origin);assert.equal(next.pathname,'/workflow/client/callback');assert.equal(next.searchParams.get('state'),state);
 const post=form({grant_type:'authorization_code',code:next.searchParams.get('code')!,client_id:client,resource,redirect_uri:cb,code_verifier:verifier});
 const r=await request(s,'/workflow/issuer/token',{method:'POST',body:post});assert.equal(r.status,200);const value=await r.json() as {fixture_grant:string,access_token:string};assert.equal(typeof value.fixture_grant,'string');assert.equal(typeof value.access_token,'string');return value;
}
let id=0;
async function rpc(s:Service,token:string,method:string,params:Record<string,unknown>={}){
 const v='2026-07-28';const r=await request(s,s.endpoint.href,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json, text/event-stream','mcp-protocol-version':v,'mcp-method':method,...(typeof params.name==='string'?{'mcp-name':params.name}:{})},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params:{...params,_meta:{'io.modelcontextprotocol/protocolVersion':v,'io.modelcontextprotocol/clientInfo':{name:'local-review',version:'1.0.0'},'io.modelcontextprotocol/clientCapabilities':{}}}})});
 return {status:r.status,data:await r.json() as any};
}
const call=(s:Service,token:string,name:string,args:unknown={})=>rpc(s,token,'tools/call',{name,arguments:args});
function data(x:Awaited<ReturnType<typeof rpc>>){assert.equal(x.status,200);assert.ok(!x.data.error&&!x.data.result.isError,'expected authorized synthetic success');return x.data.result.structuredContent.data;}
function refused(x:Awaited<ReturnType<typeof rpc>>){assert.ok(x.status>=400||x.data.error||x.data.result?.isError,'expected no usable response');assert.equal(x.data.result?.structuredContent?.data,undefined);}
const csrf=(html:string)=>{const k=html.match(/name="csrf" value="([^"]+)"/)?.[1];assert.ok(k,'missing local review challenge');return k;};
test('ordinary executable rejects the opt-in workflow flag instead of exposing extra tools',()=>{
 const r=spawnSync(process.execPath,['dist/src/cli.js','--synthetic'],{encoding:'utf8',timeout:3000});assert.equal(r.status,1);assert.equal(r.signal,null);assert.ok(!r.stdout.includes('MCP endpoint:'));});
test('independent before/after COMMIT child termination preserves whole period and private journal mode',async t=>{
 const root=await tmp();t.after(()=>rm(root,{recursive:true,force:true}));const initial=openDurableSimulation(root);assert.equal(initial.control.snapshot('alpha').funds.included,180);initial.close();
 for(const target of ['before_commit','after_commit']){
 const code=`import {statSync,readdirSync,writeSync} from 'node:fs';import {join} from 'node:path';const [url,root,phase]=process.argv.slice(1);const {openDurableSimulation}=await import(url);const db=openDurableSimulation(root,{testCommitHook(s){if(s===phase){const modes=readdirSync(root).map(n=>[n,statSync(join(root,n)).mode&511]);writeSync(1,JSON.stringify({pid:process.pid,modes}));process.kill(process.pid,'SIGKILL');}}});db.control.rollover('alpha',300);`;
 const run=spawnSync(process.execPath,['--input-type=module','-e',code,durableModule,root,target],{encoding:'utf8',timeout:5000});
 assert.equal(run.signal,'SIGKILL');assert.equal(run.status,null);const observed=JSON.parse(run.stdout) as {pid:number,modes:[string,number][]};assert.ok(observed.pid>0&&observed.pid!==process.pid);assert.ok(observed.modes.every(([,m])=>m===0o600));if(target==='before_commit')assert.ok(observed.modes.some(([n])=>n.endsWith('-journal')));
 const reopened=openDurableSimulation(root);try{const snap=reopened.control.snapshot('alpha');assert.equal(snap.funds.included,target==='before_commit'?180:300);assert.equal(snap.funds.period,target==='before_commit'?1:2);assert.deepEqual(snap.journal,[]);assert.equal(reopened.control.snapshot('alpha',1).funds.included,180);}finally{reopened.close();}
 t.diagnostic('private fixture child '+observed.pid+' '+target+' → SIGKILL; whole snapshot recovered');
 }
});
test('authenticated wire, separate first-party review, same-ledger reserve, issuer restart and exact fake recovery',async t=>{
 const root=await tmp();let s:Service|undefined,operator:ReturnType<typeof openDurableSimulation>|undefined;
 t.after(async()=>{await s?.close();operator?.close();await rm(root,{recursive:true,force:true});});
 s=await start(root);operator=openDurableSimulation(root);
 const a=await linked(s,'wf-alpha',initialWorkflowScopes),reader=await linked(s,'wf-reader',['account:read']),other=await linked(s,'wf-alpha-two',initialWorkflowScopes);
 const listing=(await rpc(s,a.access_token,'tools/list')).data.result.tools as any[];assert.deepEqual(listing.map(t=>t.name).sort(),[...initialWorkflowNames].sort());
 for(const d of listing){const expected=workflowTools[d.name as keyof typeof workflowTools];assert.deepEqual(d.annotations,expected.annotations);assert.deepEqual(canonical(d.inputSchema),canonical(z.toJSONSchema(expected.inputSchema,{io:'input',target:'draft-2020-12'})));assert.deepEqual(canonical(d.outputSchema),canonical(z.toJSONSchema(expected.outputSchema,{io:'output',target:'draft-2020-12'})));}
 assert.deepEqual((await rpc(s,reader.access_token,'tools/list')).data.result.tools.map((t:any)=>t.name).sort(),['get_account_readiness','get_calling_balance']);
 refused(await call(s,reader.access_token,'prepare_call'));for(const n of ['list_recent_calls','get_permitted_transcript'])refused(await call(s,a.access_token,n));
 const bodyPost=(path:string,values:Record<string,string>,cookie?:string)=>request(s!,path,{method:'POST',headers:{origin:s!.origin,...(cookie?{cookie}:{})},body:form(values)});
 const paired=await bodyPost('/review/pair',{secret:s.operator.pair('wf-alpha',a.fixture_grant)});assert.equal(paired.status,200);
 const header=paired.headers.get('set-cookie')!;assert.ok(header.includes('HttpOnly')&&header.includes('SameSite=Strict'));const cookie=header.split(';')[0]!;
 const first=await request(s,'/review',{headers:{cookie}});const selected=await bodyPost('/review/selection',{csrf:csrf(await first.text()),recipient:'shop'},cookie);
 const recipientRef=(await selected.text()).match(/<code>(sel_[A-Za-z0-9_-]+)<\/code>/)?.[1];assert.ok(recipientRef);
 const b=async()=>data(await call(s!,a.access_token,'get_calling_balance'));
 const draft=data(await call(s,a.access_token,'prepare_call',{recipientRef,purpose:'one_factual_question',question:'When does the demo shop close?',requestedMaxSeconds:60,clientRequestId:'req_independent_draft'}));
 const args={proposalRef:draft.proposalRef,expectedRevision:draft.revision,clientRequestId:'req_independent_start'};
 const preview=await request(s,draft.reviewUrl,{headers:{cookie}}),html=await preview.text();assert.equal(preview.status,200);assert.ok(html.includes('Approve this exact revision')&&html.includes('When does the demo shop close?'));
 await request(s,draft.reviewUrl,{headers:{cookie}});refused(await call(s,a.access_token,'start_approved_call',args));assert.equal((await b()).reservedSeconds,0);assert.equal(operator.control.snapshot('alpha').dispatches,0);
 const approved=await bodyPost(draft.reviewUrl,{csrf:csrf(html),revision:String(draft.revision),decision:'approve'},cookie);assert.equal(approved.status,200);assert.equal((await b()).availableSeconds,180);
 refused(await call(s,other.access_token,'start_approved_call',args));const started=data(await call(s,a.access_token,'start_approved_call',args)),ref=started.operationRef;assert.ok(Number.isInteger(started.operationRevision));assert.equal(data(await call(s,a.access_token,'start_approved_call',args)).operationRef,ref);assert.equal((await b()).reservedSeconds,60);
 assert.equal(operator.worker.dispatch(ref,'lost_ack'),'acceptance_unknown');assert.equal(data(await call(s,a.access_token,'get_call_status',{operationRef:ref})).operationRevision,started.operationRevision);
 refused(await call(s,other.access_token,'get_call_result',{operationRef:ref}));const stop=data(await call(s,a.access_token,'cancel_call',{operationRef:ref,expectedRevision:started.operationRevision,clientRequestId:'req_independent_stop'}));assert.equal(stop.outcome,'stop_requested');assert.equal((await b()).reservedSeconds,60);
 const saved=s;await saved.close();s=undefined;operator.close();operator=undefined;
 s=await start(root);operator=openDurableSimulation(root);refused(await rpc(s,a.access_token,'tools/list'));const oldPage=await request(s,draft.reviewUrl,{headers:{cookie}});assert.ok(oldPage.status>=400);
 const fresh=await linked(s,'wf-alpha',initialWorkflowScopes);refused(await call(s,fresh.access_token,'get_call_status',{operationRef:ref}));const held=data(await call(s,fresh.access_token,'get_calling_balance'));assert.equal(held.reservedSeconds,60);
 operator.worker.event(ref,{seq:1,kind:'connected'});operator.worker.event(ref,{seq:2,kind:'ended',seconds:19});operator.worker.event(ref,{seq:2,kind:'ended',seconds:19});
 const end=data(await call(s,fresh.access_token,'get_calling_balance'));assert.equal(end.reservedSeconds,0);assert.equal(end.settledSeconds,19);assert.equal(end.availableSeconds,161);
 const effects=operator.control.snapshot('alpha');assert.equal(effects.dispatches,1);assert.equal(effects.stops,1);assert.deepEqual(effects.journal.map(x=>x.kind),['reserve','release','settle']);
 const bytes=(await Promise.all((await readdir(root)).map(n=>readFile(join(root,n)))));for(const field of [a.access_token,cookie.split('=')[1]!,a.fixture_grant])assert.ok(!bytes.some(b=>b.includes(field)),'transient authorization state persisted unexpectedly');
 assert.equal((await stat(root)).mode&0o777,0o700);
});
test('default CLI import closure stays separate; workflow and fake worker use only reviewed local modules and pinned libraries',async()=>{
 // Use Node's JS module parser on compiled bytes without executing/importing them.
 const parser=String.raw`import {SourceTextModule} from 'node:vm';import {readFileSync} from 'node:fs';import {resolve,relative,dirname,isAbsolute} from 'node:path';
 const root=resolve('dist');function graph(entry){const seen=new Set(),external=new Set();function walk(f){if(seen.has(f))return;seen.add(f);const src=readFileSync(resolve(root,f),'utf8');if(/\b(?:import|require)\s*\(/.test(src))throw Error('unreviewed dynamic import');for(const {specifier:s} of new SourceTextModule(src).moduleRequests){if(s.startsWith('.')){const p=relative(root,resolve(root,dirname(f),s));if(isAbsolute(p)||p.startsWith('..'))throw Error('module outside project');walk(p);}else external.add(s);}}walk(entry);return {seen:[...seen],external:[...external]};}
 console.log(JSON.stringify(['src/cli.js','src/workflow/cli.js','src/simulation/durable.js'].map(graph)));`;
 const r=spawnSync(process.execPath,['--experimental-vm-modules','--input-type=module','-e',parser],{encoding:'utf8',timeout:5000});assert.equal(r.status,0,r.stderr);type G={seen:string[],external:string[]};
 const [ordinary,flow,worker]=JSON.parse(r.stdout) as [G,G,G];
 for(const p of ordinary.seen)assert.ok(!/src\/(?:workflow|simulation|release|auth)\//.test(p),'default entry may not import opt-in, auth fixture or release helpers');
 for(const s of ordinary.external)assert.ok(!['jose','node:sqlite'].includes(s));
 for(const x of worker.external)assert.ok(['node:crypto','node:sqlite','node:fs','node:path','zod'].includes(x),'unexpected fake effect dependency');
 for(const x of flow.external)assert.ok(['node:crypto','node:sqlite','node:fs','node:path','node:events','node:http','node:url','node:readline','node:stream','zod','zod/v4','jose','@modelcontextprotocol/server','@modelcontextprotocol/node'].includes(x),'unexpected local workflow dependency: '+x);
 const pkg=JSON.parse(await readFile('package.json','utf8')),lock=JSON.parse(await readFile('package-lock.json','utf8'));assert.equal(pkg.private,true);assert.deepEqual(pkg.dependencies,lock.packages[''].dependencies);assert.deepEqual(pkg.devDependencies,lock.packages[''].devDependencies);assert.equal(pkg.dependencies.jose,'6.3.1');assert.equal(pkg.devDependencies.jose,undefined);assert.equal(lock.packages['node_modules/jose'].version,pkg.dependencies.jose);assert.ok(!lock.packages['node_modules/jose'].dev);
});

test('expanded local descriptor discovery is explicit, and nine names do not grant a transcript',async t=>{
 const root=await tmp(),s=await start(root);t.after(async()=>{await s.close();await rm(root,{recursive:true,force:true});});
 const full=await linked(s,'wf-alpha',workflowScopes),old=await linked(s,'wf-alpha-two',initialWorkflowScopes),reader=await linked(s,'wf-reader',['account:read']);
 const all=(await rpc(s,full.access_token,'tools/list')).data.result.tools as any[];
 assert.deepEqual(all.map(d=>d.name).sort(),[...workflowNames].sort());assert.equal(all.length,9);
 const former=(await rpc(s,old.access_token,'tools/list')).data.result.tools as any[];
 assert.deepEqual(former.map(d=>d.name).sort(),[...initialWorkflowNames].sort());assert.equal(former.length,7);
 for(const n of ['list_recent_calls','get_permitted_transcript']){
  const d=all.find(t=>t.name===n);const expected=workflowTools[n as keyof typeof workflowTools];assert.ok(d);
  assert.deepEqual(d.annotations,expected.annotations);
  assert.deepEqual(canonical(d.inputSchema),canonical(z.toJSONSchema(expected.inputSchema,{io:'input',target:'draft-2020-12'})));
  assert.deepEqual(canonical(d.outputSchema),canonical(z.toJSONSchema(expected.outputSchema,{io:'output',target:'draft-2020-12'})));
  refused(await call(s,old.access_token,n,{}));refused(await call(s,reader.access_token,n,{}));}
 assert.deepEqual(data(await call(s,full.access_token,'list_recent_calls',{})).calls,[]);
 // With no synthetic operation and no operator consent, there can be no transcript bytes.
 refused(await call(s,full.access_token,'get_permitted_transcript',{operationRef:'op_fixture_99999999'}));
});

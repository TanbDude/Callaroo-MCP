import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {openDurableSimulation,type DurableSimulation} from '../../src/simulation/durable.js';
import {createSimulation,SimulationRefusal,type ExternalScope,type Handle} from '../../src/simulation/lab.js';
import {DB_NAME,LocalStateStore} from '../../src/simulation/storage.js';
import {encode,decode} from '../../src/simulation/state-codec.js';
const all:ExternalScope[]=['account:read','calls:prepare','calls:start','calls:read','calls:stop','calls:history','calls:transcript'];
const refusal=(fn:()=>unknown,code:string)=>assert.throws(fn,e=>e instanceof SimulationRefusal&&e.code===code);
function fixture(t:{after(f:()=>void):void}){const path=realpathSync(mkdtempSync(join(tmpdir(),'callaroo-privacy-')));const s=openDurableSimulation(path);t.after(()=>{s.close();rmSync(path,{force:true,recursive:true});});return {path,s};}
type Core=Pick<DurableSimulation,'commands'|'review'|'worker'|'privacy'>;
function make(s:Core,h:Handle,i:number,shop:'shop'|'workshop'='shop'){const recipientRef=s.review.select(h,shop);const p=s.commands.prepare(h,{recipientRef,purpose:'one_factual_question',question:shop==='shop'?'When does the demo shop close?':'Is the demo workshop open?',clientRequestId:'req_draft_'+i.toString().padStart(8,'0')});s.review.approve(h,s.review.open(h,p.data.proposalRef).handle);return s.commands.start(h,{proposalRef:p.data.proposalRef,expectedRevision:p.data.revision,clientRequestId:'req_start_'+i.toString().padStart(8,'0')}).data.operationRef;}
function cancel(s:Core,h:Handle,ref:string,i:number){s.commands.cancel(h,{operationRef:ref,expectedRevision:1,clientRequestId:'req_stop_'+i.toString().padStart(8,'0')});}
function finish(s:Core,ref:string,seconds=20){s.worker.dispatch(ref);s.worker.event(ref,{seq:1,kind:'connected'});s.worker.event(ref,{seq:2,kind:'verified_answer'});s.worker.event(ref,{seq:3,kind:'ended',seconds});}
function transcript(s:Core,h:Handle,ref:string,limit=25,cursor?:string){return s.privacy.transcript(h,{operationRef:ref,limit,...(cursor?{cursor}:{})}).data;}
test('history: newest-first tie ordering, closed rows and exact query-bound stable cursor',()=>{
 const s=createSimulation(),h=s.control.issue('alpha');const a=make(s,h,1);cancel(s,h,a,1);const b=make(s,h,2);cancel(s,h,b,2);const c=make(s,h,3);cancel(s,h,c,3);
 const first=s.privacy.history(h,{limit:1}).data;assert.equal(first.calls[0]?.operationRef,c);assert.deepEqual(Object.keys(first.calls[0]!).sort(),['maskedLabel','operationRef','state','time']);assert.ok(first.nextCursor);
 const d=make(s,h,4);cancel(s,h,d,4);
 const second=s.privacy.history(h,{limit:1,cursor:first.nextCursor}).data;assert.deepEqual(second.calls.map(r=>r.operationRef),[b]);assert.equal(second.calls[0]!.time,first.calls[0]!.time);
 assert.deepEqual(s.privacy.history(h,{limit:1,cursor:second.nextCursor}).data.calls.map(r=>r.operationRef),[a]);
 refusal(()=>s.privacy.history(h,{limit:2,cursor:first.nextCursor}),'NOT_FOUND');
 refusal(()=>s.privacy.history(h,{limit:1,search:'phone'}),'INVALID_INPUT');
});
test('history: exact linked grant, separate owner and scope, ephemeral cursor expiry',t=>{
 const {path,s}=fixture(t),grant=s.beginIssuer(),h=grant.link('alpha',all,300),b=grant.link('beta',all),c=grant.link('alpha-other-client',all),reader=grant.link('read-only',['account:read']);
 const a=make(s,h,1);cancel(s,h,a,1);const next=make(s,h,2);cancel(s,h,next,2);const p=s.privacy.history(h,{limit:1}).data,cursor=p.nextCursor!;
 assert.equal(p.calls.length,1);assert.deepEqual(s.privacy.history(b,{}).data.calls,[]);assert.deepEqual(s.privacy.history(c,{}).data.calls,[]);refusal(()=>s.privacy.history(c,{limit:1,cursor}),'NOT_FOUND');refusal(()=>s.privacy.history(reader,{}),'SCOPE_REQUIRED');
 assert.ok(!readFileSync(join(path,DB_NAME)).includes(Buffer.from(cursor)));s.control.advance(31);refusal(()=>s.privacy.history(h,{limit:1,cursor}),'NOT_FOUND');
 const latest=grant.link('alpha',all);refusal(()=>s.privacy.history(h,{}),'REAUTH_REQUIRED');assert.deepEqual(s.privacy.history(latest,{}).data.calls,[]);
});
test('transcript: default off, separate scope, direct content injection denied and absence of evidence remains not retained',t=>{
 const {s}=fixture(t),g=s.beginIssuer(),h=g.link('alpha',all,300);
 assert.deepEqual(s.privacy.consent(h,'shop'),{enabled:false});const no=make(s,h,1);finish(s,no);assert.deepEqual(transcript(s,h,no),{availability:'not_retained'});
 const other=g.link('beta',all.filter(x=>x!=='calls:transcript'));refusal(()=>s.privacy.setRecordingConsent(other,'shop',true),'SCOPE_REQUIRED');refusal(()=>s.privacy.transcript(other,{operationRef:no}),'SCOPE_REQUIRED');
 refusal(()=>s.privacy.transcript(h,{operationRef:no,rawTranscript:'invented'}),'INVALID_INPUT');
 s.privacy.setRecordingConsent(h,'shop',true);const op=make(s,h,2);s.worker.dispatch(op,'lost_ack');assert.deepEqual(transcript(s,h,op),{availability:'not_retained'});s.worker.event(op,{seq:1,kind:'connected'});s.worker.event(op,{seq:2,kind:'ended',seconds:20});assert.deepEqual(transcript(s,h,op),{availability:'not_retained'});
 assert.deepEqual(transcript(s,h,no),{availability:'not_retained'});
});
test('transcript: separate prior consent and settled evidence generate only fixed redacted segments; cursor bound to one operation and lifetime',t=>{
 const {path,s}=fixture(t),g=s.beginIssuer(),h=g.link('alpha',all,300),other=g.link('alpha-other-client',all);
 s.privacy.setRecordingConsent(h,'shop',true);const a=make(s,h,1);finish(s,a);const first=transcript(s,h,a,1);assert.equal(first.availability,'available');if(first.availability!=='available')throw Error();
 assert.deepEqual(first.segments,[{role:'caller',offsetSeconds:0,redactedText:'[Fictional question about shop]'}]);const page=first.nextCursor!;
 assert.deepEqual(transcript(s,h,a,1,page),{availability:'available',segments:[{role:'recipient',offsetSeconds:1,redactedText:'The fictional shop closes at six.'}]});assert.ok(!readFileSync(join(path,DB_NAME)).includes(Buffer.from(page)));
 const b=make(s,h,2);finish(s,b);
 refusal(()=>transcript(s,h,b,1,page),'NOT_FOUND');refusal(()=>transcript(s,other,a,1,page),'NOT_FOUND');refusal(()=>transcript(s,h,a,2,page),'NOT_FOUND');refusal(()=>s.privacy.history(h,{limit:1,cursor:page}),'NOT_FOUND');s.control.advance(31);refusal(()=>transcript(s,h,a,1,page),'NOT_FOUND');assert.equal(transcript(s,h,a).availability,'available');
 // Segment text itself isn't in durable evidence; fixed summary is projected from fictional data only.
 assert.ok(!readFileSync(join(path,DB_NAME)).includes(Buffer.from('The fictional shop closes at six.')));
});
test('transcript: revoke or edit recording consent between admission and dispatch, or during call; never resurrect via later grant',t=>{
 const {s}=fixture(t),g=s.beginIssuer(),h=g.link('alpha',all,300);s.privacy.setRecordingConsent(h,'shop',true);
 const a=make(s,h,1);s.privacy.setRecordingConsent(h,'shop',false);s.privacy.setRecordingConsent(h,'shop',true);finish(s,a);assert.equal(transcript(s,h,a).availability,'withheld');
 const b=make(s,h,2);s.worker.dispatch(b);s.worker.event(b,{seq:1,kind:'connected'});s.privacy.setRecordingConsent(h,'shop',false);s.worker.event(b,{seq:2,kind:'verified_answer'});s.worker.event(b,{seq:3,kind:'ended',seconds:20});assert.equal(transcript(s,h,b).availability,'withheld');
 s.privacy.setRecordingConsent(h,'shop',true);assert.equal(transcript(s,h,b).availability,'withheld');g.revoke('alpha');refusal(()=>transcript(s,h,b),'REAUTH_REQUIRED');const fresh=g.link('alpha',all);assert.equal(s.privacy.consent(fresh,'shop').enabled,false);refusal(()=>transcript(s,fresh,b),'NOT_FOUND');
});
test('retention, contradiction and recipient withdrawal invalidate transcript without releasing or changing settled usage',t=>{
 const {s}=fixture(t),g=s.beginIssuer(),h=g.link('alpha',all,300);s.privacy.setRecordingConsent(h,'shop',true);const a=make(s,h,1);finish(s,a);s.control.advance(120);assert.deepEqual(transcript(s,h,a),{availability:'expired'});
 const b=make(s,h,2);finish(s,b);assert.equal(transcript(s,h,b).availability,'available');s.worker.event(b,{seq:4,kind:'contradictory_answer'});assert.deepEqual(transcript(s,h,b),{availability:'withheld'});
 const c=make(s,h,3);finish(s,c);s.control.consent('alpha','shop',false);assert.deepEqual(transcript(s,h,c),{availability:'withheld'});assert.deepEqual(s.privacy.history(h,{}).data.calls,[]);s.control.consent('alpha','shop',true);assert.equal(transcript(s,h,c).availability,'withheld');assert.equal(s.privacy.consent(h,'shop').enabled,false);const later=make(s,h,4);finish(s,later);assert.equal(transcript(s,h,later).availability,'not_retained');assert.equal(s.control.snapshot('alpha').funds.settledSeconds,80);
});
test('trusted deletions preserve accounting, discard pages, survive reopen and cannot be revived by late events',t=>{
 const {s,path}=fixture(t),g=s.beginIssuer(),h=g.link('alpha',all,300);s.privacy.setRecordingConsent(h,'shop',true);const a=make(s,h,1);finish(s,a);const b=make(s,h,2);finish(s,b);
 const hist=s.privacy.history(h,{limit:1}).data,first=transcript(s,h,a,1);assert.equal(first.availability,'available');
 s.privacy.deleteHistory(h,a);s.privacy.deleteTranscript(h,a);if(first.availability!=='available')throw Error();assert.deepEqual(transcript(s,h,a,1,first.nextCursor),{availability:'not_retained'});
 assert.deepEqual(s.privacy.history(h,{limit:1,cursor:hist.nextCursor}).data.calls,[]);s.worker.event(a,{seq:3,kind:'ended',seconds:20});assert.equal(transcript(s,h,a).availability,'not_retained');
 const snap=s.control.snapshot('alpha');assert.equal(snap.funds.settledSeconds,40);s.close();
 const r=openDurableSimulation(path);try{assert.deepEqual(r.control.snapshot('alpha'),snap);const newHandle=r.beginIssuer().link('alpha',all);assert.deepEqual(r.privacy.history(newHandle,{}).data.calls,[]);refusal(()=>transcript(r,newHandle,a),'NOT_FOUND');}finally{r.close();}
 const sql=new DatabaseSync(join(path,DB_NAME),{readOnly:true});try{const body=JSON.parse(String(sql.prepare('SELECT body FROM snapshot').get()?.body));assert.equal(body.privacy.entries[a].transcript,'deleted');assert.equal(body.privacy.entries[a].historyDeleted,true);assert.equal(body.privacy.entries[a].retainedAt,undefined);}finally{sql.close();}
});
test('migration: prior v1 snapshot upgrades atomically without fabricating history time, recording consent or losing pending hold',t=>{
 const {path,s}=fixture(t),h=s.beginIssuer().link('alpha',all),a=make(s,h,1);s.worker.dispatch(a,'lost_ack');const initial=s.control.snapshot('alpha');s.close();
 legacyFixture(path);
 const next=openDurableSimulation(path);try{assert.deepEqual(next.control.snapshot('alpha'),initial);const newHandle=next.beginIssuer().link('alpha',all);assert.equal(next.privacy.consent(newHandle,'shop').enabled,false);assert.deepEqual(next.privacy.history(newHandle,{}).data.calls,[]);refusal(()=>transcript(next,newHandle,a),'NOT_FOUND');next.worker.emergencyStop(a);next.worker.event(a,{seq:1,kind:'connected'});next.worker.event(a,{seq:2,kind:'ended',seconds:17});assert.equal(next.control.snapshot('alpha').funds.availableSeconds,163);}finally{next.close();}
 const db=new DatabaseSync(join(path,DB_NAME),{readOnly:true});try{assert.equal(db.prepare('PRAGMA user_version').get()?.user_version,2);const r=db.prepare('SELECT version,body FROM snapshot').get()!;assert.equal(r.version,2);const b=JSON.parse(String(r.body));assert.deepEqual(b.privacy.entries,{});assert.equal(b.privacy.version,2);}finally{db.close();}
});

function legacyFixture(path:string){ // Reconstruct precisely the previous version container/payload, using only the generated fictional snapshot.
 const sql=new DatabaseSync(join(path,DB_NAME));try{const r=sql.prepare('SELECT body,generation FROM snapshot').get()!,value=JSON.parse(String(r.body));delete value.privacy;const body=JSON.stringify(value),gen=Number(r.generation),sum=createHash('sha256').update('callaroo-simulation:1:'+gen+':').update(body).digest('hex');
 sql.exec('BEGIN IMMEDIATE; DROP TABLE snapshot; CREATE TABLE snapshot (id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL CHECK(version=1), generation INTEGER NOT NULL CHECK(generation>=0), digest TEXT NOT NULL, body TEXT NOT NULL) STRICT; PRAGMA user_version=1;');sql.prepare('INSERT INTO snapshot VALUES(1,1,?,?,?)').run(gen,sum,body);sql.exec('COMMIT');}finally{sql.close();}

}
for(const stage of ['before_commit','after_commit'] as const)test('migration survives actual owned process death '+stage,t=>{
 const {path,s}=fixture(t),h=s.beginIssuer().link('alpha',all),op=make(s,h,1);s.worker.dispatch(op,'lost_ack');const prior=s.control.snapshot('alpha');s.close();legacyFixture(path);
 const target=new URL(import.meta.url.endsWith('.ts')?'../../src/simulation/durable.ts':'../../src/simulation/durable.js',import.meta.url).href;
 const code="import {writeSync} from 'node:fs';const [url,root,phase]=process.argv.slice(1);const {openDurableSimulation}=await import(url);openDurableSimulation(root,{testMigrationHook(s){if(s===phase){writeSync(1,String(process.pid));process.kill(process.pid,'SIGKILL');}}});";
 const result=spawnSync(process.execPath,[...(import.meta.url.endsWith('.ts')?['--import','tsx']:[]),'--input-type=module','-e',code,target,path,stage],{encoding:'utf8',timeout:5000});assert.equal(result.signal,'SIGKILL',result.stderr);assert.ok(Number(result.stdout)>0);t.diagnostic('migration child '+result.stdout+' '+stage+' SIGKILL');
 const inspect=new DatabaseSync(join(path,DB_NAME));try{const version=stage==='before_commit'?1:2;assert.equal(inspect.prepare('PRAGMA user_version').get()?.user_version,version);assert.equal(inspect.prepare('SELECT version FROM snapshot').get()?.version,version);}finally{inspect.close();}
 const r=openDurableSimulation(path);try{assert.deepEqual(r.control.snapshot('alpha'),prior);r.worker.emergencyStop(op);assert.equal(r.control.snapshot('alpha').stops,1);r.worker.event(op,{seq:1,kind:'ended',seconds:0});assert.equal(r.control.snapshot('alpha').funds.availableSeconds,180);}finally{r.close();}
});
test('migration and current privacy schema refuse inconsistent synthetic metadata; no fallback/reset',t=>{
 for(const version of [1,2] as const){
  const {path,s}=fixture(t),h=s.beginIssuer().link('alpha',all),op=make(s,h,1);s.close();if(version===1)legacyFixture(path);
  const db=new DatabaseSync(join(path,DB_NAME));try{const r=db.prepare('SELECT body,generation FROM snapshot').get()!,v=JSON.parse(String(r.body));if(version===1)v.journal=[];else v.privacy.entries[op].transcript='available';
   const body=JSON.stringify(v),sha=createHash('sha256').update('callaroo-simulation:1:'+r.generation+':').update(body).digest('hex');db.prepare('UPDATE snapshot SET digest=?,body=?').run(sha,body);
  }finally{db.close();}
  assert.throws(()=>openDurableSimulation(path));
  const post=new DatabaseSync(join(path,DB_NAME),{readOnly:true});try{assert.equal(post.prepare('PRAGMA user_version').get()?.user_version,version);assert.equal(post.prepare('SELECT version FROM snapshot').get()?.version,version);}finally{post.close();}
 }
});

test('capacity: first late contradiction still durably withdraws a settled answer and transcript, without blocking recovery or growing indefinitely',t=>{
 const {path,s}=fixture(t),h=s.beginIssuer().link('alpha',all,300);s.privacy.setRecordingConsent(h,'shop',true);
 const a=make(s,h,1);finish(s,a,17);const b=make(s,h,2);s.worker.dispatch(b,'lost_ack');
 const inspect=new LocalStateStore(path);
 // A validated synthetic fixture at the nominal receipt limit: all added rows represent
 // already-ignored ringing events for an already terminal operation. No external inputs.
 try{inspect.run(true,seed=>{const n=structuredClone(seed);for(let seq=4;n.events.size<2048;seq++)n.events.set(a+':'+seq,JSON.stringify({seq,kind:'ringing'}));return {state:n,value:null};});
 assert.equal(inspect.run(false,state=>({state,value:state.events.size})),2048);
 assert.equal(s.commands.result(h,{operationRef:a}).data.resultStatus,'confirmed_answer');assert.equal(transcript(s,h,a).availability,'available');
 const before=s.control.snapshot('alpha');
 const correction={seq:3000,kind:'contradictory_answer' as const};assert.equal(s.worker.event(a,correction),'applied');
 assert.equal(s.commands.result(h,{operationRef:a}).data.resultStatus,'insufficient_evidence');assert.equal(s.commands.status(h,{operationRef:a}).data.resultAvailable,false);
 assert.deepEqual(transcript(s,h,a),{availability:'withheld'});assert.deepEqual(s.control.snapshot('alpha'),before);
 assert.equal(s.worker.event(a,correction),'duplicate');refusal(()=>s.worker.event(a,{seq:3000,kind:'ringing'}),'REQUEST_CONFLICT');
 refusal(()=>s.worker.event(a,{seq:3001,kind:'contradictory_answer'}),'TEMPORARILY_UNAVAILABLE');
 assert.equal(inspect.run(false,state=>({state,value:state.events.size})),2049);
 // Previously reserved connected/ended slots remain available for another unresolved hold.
 s.worker.event(b,{seq:1,kind:'connected'});s.worker.event(b,{seq:2,kind:'ended',seconds:20});assert.equal(s.control.snapshot('alpha').funds.settledSeconds,37);
 assert.equal(inspect.run(false,state=>({state,value:state.events.size})),2051);
 }finally{inspect.close();s.close();}
 const reopened=openDurableSimulation(path);try{assert.equal(reopened.control.snapshot('alpha').funds.settledSeconds,37);assert.equal(reopened.control.snapshot('alpha').dispatches,2);assert.equal(reopened.worker.event(a,{seq:3000,kind:'contradictory_answer'}),'duplicate');
 const observer=new LocalStateStore(path);try{observer.run(false,state=>{const op=state.operations.get(a)!;assert.equal(op.outcome,'insufficient_evidence');assert.equal(op.proof,'contradictory');assert.equal(state.privacy.entries[a]?.transcript,'withheld');assert.equal(state.events.size,2051);return {state,value:null};});}finally{observer.close();}
 }finally{reopened.close();}
});

test('receipt codec: v2 permits precisely the extended bounded tail while v1 keeps its original limit',t=>{
 const {path,s}=fixture(t),h=s.beginIssuer().link('alpha',all);const op=make(s,h,1);finish(s,op,17);
 const reader=new LocalStateStore(path);try{reader.run(false,state=>{
  for(const count of [2304,2305,2432,2433]){
   const seed=structuredClone(state);
   for(let seq=4;seed.events.size<count;seq++)seed.events.set(op+':'+seq,JSON.stringify({seq,kind:'ringing'}));
   if(count>2432){assert.throws(()=>encode(seed));continue;}
   const body=encode(seed);assert.equal(decode(body).events.size,count);
   const legacy=JSON.parse(body);delete legacy.privacy;
   if(count>2304)assert.throws(()=>decode(JSON.stringify(legacy),true));
   else assert.equal(decode(JSON.stringify(legacy),true).events.size,count);
  }
  return {state,value:null};
 });}finally{reader.close();}
});

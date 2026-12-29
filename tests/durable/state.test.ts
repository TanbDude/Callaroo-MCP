import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,realpathSync,rmSync,mkdirSync,symlinkSync,chmodSync,statSync,renameSync,copyFileSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {fileURLToPath} from 'node:url';import {spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {openDurableSimulation,type DurableSimulation} from '../../src/simulation/durable.js';
import {SimulationRefusal,type Handle,type ExternalScope} from '../../src/simulation/lab.js';
import {DB_NAME} from '../../src/simulation/storage.js';
const scopes:ExternalScope[]=['account:read','calls:prepare','calls:start','calls:read','calls:stop'];
const worker=fileURLToPath(new URL(import.meta.url.endsWith('.ts')?'./worker.ts':'./worker.js',import.meta.url));
function denies(fn:()=>unknown,code:string){assert.throws(fn,(e:unknown)=>e instanceof SimulationRefusal&&e.code===code);}
function fixture(t:{after:(f:()=>void)=>void}){const parent=realpathSync(mkdtempSync(join(tmpdir(),'callaroo-state-'))),root=join(parent,'private');mkdirSync(root,{mode:0o700});t.after(()=>rmSync(parent,{recursive:true,force:true}));return {root,parent};}
function draft(s:DurableSimulation,h:Handle){const selection=s.review.select(h,'shop');const input={recipientRef:selection,purpose:'one_factual_question',question:'When does the demo shop close?',clientRequestId:'req_fixture_planning'};return {p:s.commands.prepare(h,input),input};}
function approved(s:DurableSimulation){const grant=s.beginIssuer();const h=grant.link('alpha',scopes),{p,input}=draft(s,h);const proof=s.review.open(h,p.data.proposalRef);s.review.approve(h,proof.handle);const x={proposalRef:p.data.proposalRef,expectedRevision:p.data.revision,clientRequestId:'req_fixture_admission'};return {grant,h,p,input,proof,x};}
function launch(root:string,job:string,ref:string,stage='none'){
 const child=spawn(process.execPath,[...(worker.endsWith('.ts')?['--import','tsx']:[]),worker,root,job,ref,stage],{stdio:['pipe','pipe','pipe']});
 let out='',err='';const lines:Record<string,unknown>[]=[];const wake=new Set<()=>void>();child.stdout.setEncoding('utf8');child.stdout.on('data',(d:string)=>{out+=d;let i;while((i=out.indexOf('\n'))>=0){lines.push(JSON.parse(out.slice(0,i)));out=out.slice(i+1);for(const f of wake)f();}});child.stderr.on('data',d=>{err+=String(d);});
 const exit=new Promise<{code:number|null,signal:NodeJS.Signals|null}>((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>{resolve({code,signal});for(const f of wake)f();});});
 const wait=(prop:string)=>new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>{wake.delete(check);child.kill('SIGKILL');reject(Error('Missing child barrier '+prop+' '+err));},15000);const check=()=>{if(lines.some(l=>l[prop]!==undefined)){clearTimeout(timer);wake.delete(check);resolve();}};wake.add(check);check();});
 return {child,lines,wait,exit,async success(){const r=await exit;assert.deepEqual(r,{code:0,signal:null},err);return lines.at(-1)?.result;}};
}
test('A1: stable command receipt/changed digest, distinct grant and exact execution revision',t=>{
 const {root}=fixture(t),s=openDurableSimulation(root);try{const {h,grant,p,input,x}=approved(s);
 assert.deepEqual(s.commands.prepare(h,input),p);denies(()=>s.commands.prepare(h,{...input,question:'What is the demo shop closing time?'}),'REQUEST_CONFLICT');
 s.control.faultNext('after_commit');denies(()=>s.commands.start(h,x),'CALL_OUTCOME_UNKNOWN');const o=s.commands.start(h,x);assert.equal(s.commands.start(h,x).data.operationRef,o.data.operationRef);assert.equal(s.operationRevision(h,o.data.operationRef),1);
 assert.equal(s.account(h).data.availableSeconds,120);const next=grant.link('alpha',scopes);denies(()=>s.commands.start(next,x),'NOT_FOUND');denies(()=>s.account(h),'REAUTH_REQUIRED');assert.equal(s.account(next).data.reservedSeconds,60);
 assert.equal(s.control.snapshot('alpha').journal.length,1);assert.equal(statSync(join(root,DB_NAME)).mode&0o777,0o600);
 assert.ok(!readFileSync(join(root,DB_NAME)).includes(Buffer.from(input.clientRequestId)));}finally{s.close();}
});
test('A1: reopening a store never reconstructs ephemeral capabilities or grants old proposals to new issuer',t=>{
 const {root}=fixture(t);let s=openDurableSimulation(root);const {h,proof,x}=approved(s);s.close();s=openDurableSimulation(root);
 try{const issuer=s.beginIssuer(),other=issuer.link('alpha',scopes);denies(()=>s.review.approve(other,proof.handle),'NOT_FOUND');denies(()=>s.commands.start(h,x),'REAUTH_REQUIRED');denies(()=>s.commands.start(other,x),'NOT_FOUND');denies(()=>s.control.issue('alpha'),'REAUTH_REQUIRED');assert.equal(s.control.snapshot('alpha').journal.length,0);}finally{s.close();}
});
for(const stage of ['before_commit','after_commit'] as const) test('A2: real exited process at '+stage+' during admission leaves complete old-or-new transaction',async t=>{
 const {root}=fixture(t);const c=launch(root,'crash-start','ignored',stage);await c.wait('barrier');assert.ok(c.child.pid);c.child.kill('SIGKILL');const result=await c.exit;assert.equal(result.signal,'SIGKILL');t.diagnostic('killed owned pid '+c.child.pid+' '+stage+' '+result.signal);
 const s=openDurableSimulation(root);try{const snap=s.control.snapshot('alpha');const n=Number(stage==='after_commit');assert.equal(snap.operations.length,n);assert.equal(snap.journal.length,n);assert.equal(snap.funds.reservedSeconds,n*60);assert.equal(snap.dispatches,0);
 const db=new DatabaseSync(join(root,DB_NAME),{readOnly:true});try{const body=JSON.parse(String(db.prepare('SELECT body FROM snapshot').get()?.body)) as {receipts:[string,unknown][]};assert.equal(body.receipts.filter(([k])=>k.includes(':start:')).length,n);}finally{db.close();}
 if(n){const op=snap.operations[0]!.ref;s.worker.emergencyStop(op);s.worker.emergencyStop(op);assert.equal(s.control.snapshot('alpha').journal.length,2);}}finally{s.close();}
});
test('A3: two actual OS processes contend on same fake dispatch, stop and settlement; different funding periods conserve independently',async t=>{
 const {root}=fixture(t),s=openDurableSimulation(root);try{const a=approved(s),op=s.commands.start(a.h,a.x).data.operationRef;
 const second=launch(root,'wait-dispatch',op);await second.wait('ready');
 const first=launch(root,'dispatch',op,'before_commit');await first.wait('barrier');second.child.stdin.write('x');assert.deepEqual(await Promise.all([first.success(),second.success()]),['acceptance_unknown','acceptance_unknown']);t.diagnostic('contending pids '+first.child.pid+' and '+second.child.pid);
 assert.equal(s.account(a.h).data.pendingSeconds,60);assert.equal(s.control.snapshot('alpha').dispatches,1);s.worker.event(op,{seq:1,kind:'connected'});
 const stop=await Promise.all([launch(root,'stop',op).success(),launch(root,'stop',op).success()]);assert.deepEqual(stop,['stopping','stopping']);s.control.rollover('alpha',70);s.control.revoke('alpha');s.control.pause();
 assert.deepEqual((await Promise.all([launch(root,'end',op).success(),launch(root,'end',op).success()])).sort(),['applied','duplicate']);
 const old=s.control.snapshot('alpha',1),current=s.control.snapshot('alpha',2);assert.equal(old.funds.availableSeconds,159);assert.equal(old.funds.included,180);assert.equal(old.funds.settledSeconds,21);assert.equal(current.funds.included,70);assert.equal(current.funds.availableSeconds,70);assert.equal(old.stops,1);assert.equal(old.journal.length,3);assert.equal(s.control.snapshot('beta').funds.availableSeconds,120);}finally{s.close();}
});
test('A4: each close/reopen preserves unknown acceptance, pending stop, ambiguous duration and evidence, never redials',t=>{
 const {root}=fixture(t);let s=openDurableSimulation(root);try{const a=approved(s),op=s.commands.start(a.h,a.x).data.operationRef;const reopen=()=>{s.close();s=openDurableSimulation(root);};
 reopen();assert.equal(s.control.snapshot('alpha').operations[0]?.state,'queued');s.worker.dispatch(op,'lost_ack');reopen();assert.equal(s.worker.dispatch(op),'acceptance_unknown');s.worker.emergencyStop(op);reopen();assert.equal(s.worker.emergencyStop(op),'stopping');
 s.worker.event(op,{seq:3,kind:'connected'});s.worker.event(op,{seq:4,kind:'verified_answer'});s.worker.event(op,{seq:8,kind:'ended'});reopen();assert.equal(s.control.snapshot('alpha').funds.reservedSeconds,60);s.worker.event(op,{seq:9,kind:'ended',seconds:30});reopen();
 assert.equal(s.worker.event(op,{seq:9,kind:'ended',seconds:30}),'duplicate');denies(()=>s.worker.event(op,{seq:9,kind:'ended',seconds:31}),'REQUEST_CONFLICT');s.worker.event(op,{seq:2,kind:'contradictory_answer'});const f=s.control.snapshot('alpha');assert.equal(f.funds.availableSeconds,150);assert.equal(f.dispatches,1);assert.equal(f.stops,1);assert.equal(f.journal.length,3);}finally{s.close();}
});
test('A5: damaged, missing, unsupported or untrusted fixture state refuses to reset',t=>{
 for(const mode of ['bad-checksum','bad-schema','valid-checksum-inconsistent-journal','truncated','missing','mode','unexpected','symlink','journal-link','directory-mode']){const {root,parent}=fixture(t),s=openDurableSimulation(root),a=approved(s);s.commands.start(a.h,a.x);s.close();const path=join(root,DB_NAME);
 if(mode==='bad-checksum'||mode==='bad-schema'){const db=new DatabaseSync(path);try{db.exec(mode==='bad-checksum'?"UPDATE snapshot SET digest='damaged'":"PRAGMA user_version=4");}finally{db.close();}}
 else if(mode==='valid-checksum-inconsistent-journal'){const db=new DatabaseSync(path);try{const v=db.prepare('SELECT generation,body FROM snapshot').get()!,snapshot=JSON.parse(String(v.body));snapshot.journal=[];const body=JSON.stringify(snapshot),sha=createHash('sha256').update('callaroo-simulation:1:'+v.generation+':').update(body).digest('hex');db.prepare('UPDATE snapshot SET digest=?,body=?').run(sha,body);}finally{db.close();}}
 else if(mode==='truncated')writeFileSync(path,'');else if(mode==='missing')rmSync(path);else if(mode==='mode')chmodSync(path,0o644);else if(mode==='directory-mode')chmodSync(root,0o755);else if(mode==='unexpected')writeFileSync(join(root,'unexpected'),'fictional');
 else if(mode==='journal-link')symlinkSync(join(parent,'absent'),path+'-journal');else{symlinkSync(root,join(parent,'alias'));assert.throws(()=>openDurableSimulation(join(parent,'alias')));continue;}
 assert.throws(()=>openDurableSimulation(root),mode);}
});
test('A5: expired grants deny new dispatch while exact operator recovery survives revocation and pause',t=>{
 const {root}=fixture(t),s=openDurableSimulation(root);try{const a=approved(s),op=s.commands.start(a.h,a.x).data.operationRef;s.control.advance(121);denies(()=>s.account(a.h),'REAUTH_REQUIRED');assert.equal(s.worker.dispatch(op),'terminal');assert.equal(s.control.snapshot('alpha').dispatches,0);assert.equal(s.control.snapshot('alpha').funds.availableSeconds,180);}finally{s.close();}
});

test('A5: open writer refuses replaced database identity even when file contents and mode match',t=>{
 const {root}=fixture(t),s=openDurableSimulation(root);try{const a=approved(s),p=join(root,DB_NAME),replacement=join(root,'new-copy.tmp');
 copyFileSync(p,replacement);chmodSync(replacement,0o600);renameSync(replacement,p);
 assert.throws(()=>s.commands.start(a.h,a.x));}finally{s.close();}
 const reopened=openDurableSimulation(root);try{assert.equal(reopened.control.snapshot('alpha').journal.length,0);}finally{reopened.close();}
});

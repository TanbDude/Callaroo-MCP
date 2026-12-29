import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSimulation,SimulationRefusal,type Simulation} from '../../src/simulation/lab.js';

const req=(n:number)=>'req_fixture_'+String(n).padStart(8,'0');
const question='When does the demo shop close?';
const alternate='What is the demo shop closing time?';
function denies(fn:()=>unknown,code:string){assert.throws(fn,(e:unknown)=>e instanceof SimulationRefusal&&e.code===code);}
function draft(s:Simulation,h:ReturnType<Simulation['control']['issue']>,n=1,cap=60){
 const recipientRef=s.review.select(h,'shop');
 const input={recipientRef,purpose:'one_factual_question',question,requestedMaxSeconds:cap,clientRequestId:req(n)};
 const p=s.commands.prepare(h,input);
 return {p,input};
}
function approve(s:Simulation,h:ReturnType<Simulation['control']['issue']>,p:ReturnType<Simulation['commands']['prepare']>){
 const r=s.review.open(h,p.data.proposalRef);assert.equal(r.view.data.question,p.data.question);s.review.approve(h,r.handle);
 return {proposalRef:p.data.proposalRef,expectedRevision:p.data.revision,clientRequestId:req(99)};
}
function queued(s=createSimulation()){const h=s.control.issue('alpha'),{p}=draft(s,h),input=approve(s,h,p),o=s.commands.start(h,input);return {s,h,p,input,operationRef:o.data.operationRef};}
const before={included:180,reservedSeconds:0,settledSeconds:0,availableSeconds:180,period:1};

test('prepare/review is deterministic, exact and free; same key replay; changed intent conflicts',()=>{
 const s=createSimulation(),h=s.control.issue('alpha'),{p,input}=draft(s,h);
 assert.deepEqual(s.commands.prepare(h,input),p);assert.deepEqual(s.control.snapshot('alpha').funds,before);
 denies(()=>s.commands.prepare(h,{...input,question:alternate}),'REQUEST_CONFLICT');
 denies(()=>s.commands.prepare(h,{...input,approved:true}),'INVALID_INPUT');
 denies(()=>s.commands.prepare(h,{...input,phone:'fictional-number'}),'INVALID_INPUT');
 denies(()=>s.commands.prepare(h,{...input,recipientRef:'sel_not_a_real_selection',clientRequestId:req(2)}),'NOT_FOUND');
 denies(()=>s.commands.prepare(h,{...input,question:'Book a reservation',clientRequestId:req(2)}),'UNSUPPORTED_PURPOSE');
 denies(()=>s.review.select(h,'not a fixture'),'INVALID_INPUT');
 const r=s.review.open(h,p.data.proposalRef);s.review.open(h,p.data.proposalRef);assert.equal(r.decision,'pending');
 const command={proposalRef:p.data.proposalRef,expectedRevision:1,clientRequestId:req(99)};
 denies(()=>s.commands.start(h,{...command,approved:true}),'INVALID_INPUT');denies(()=>s.commands.start(h,command),'APPROVAL_REQUIRED');
 denies(()=>s.review.approve(h,{kind:'simulation-review'}),'NOT_FOUND');
 s.review.approve(h,r.handle);denies(()=>s.review.approve(h,r.handle),'NOT_FOUND');
 assert.deepEqual(s.control.snapshot('alpha'),{funds:before,journal:[],operations:[],dispatches:0,stops:0});
});
test('selections, proposals, review and operation references are fixture grant and owner bound',()=>{
 const s=createSimulation(),a=s.control.issue('alpha'),b=s.control.issue('beta'),c=s.control.issue('alpha-other-client'),read=s.control.issue('read-only');
 const {p,input}=draft(s,a);for(const h of [b,c]){denies(()=>s.commands.prepare(h,input),'NOT_FOUND');denies(()=>s.review.open(h,p.data.proposalRef),'NOT_FOUND');}
 denies(()=>s.commands.prepare(read,input),'SCOPE_REQUIRED');denies(()=>s.commands.prepare({kind:'simulation-principal'},input),'REAUTH_REQUIRED');
 const r=s.review.open(a,p.data.proposalRef);denies(()=>s.review.approve(b,r.handle),'NOT_FOUND');denies(()=>s.review.approve(c,r.handle),'NOT_FOUND');
 const o=s.commands.start(a,approve(s,a,p)),x={operationRef:o.data.operationRef};for(const h of [b,c])for(const fn of [s.commands.status,s.commands.result])denies(()=>fn(h,x),'NOT_FOUND');
 for(const h of [b,c])denies(()=>s.commands.cancel(h,{...x,expectedRevision:1,clientRequestId:req(3)}),'NOT_FOUND');
 assert.deepEqual(s.control.snapshot('beta').funds,{included:120,reservedSeconds:0,settledSeconds:0,availableSeconds:120,period:1});
});
test('decline and stale page after reload/edit cannot approve or start',()=>{
 const s=createSimulation(),h=s.control.issue('alpha'),{p}=draft(s,h),ref=p.data.proposalRef,old=s.review.open(h,ref);
 const changed=s.review.revise(h,ref,alternate,120);assert.equal(changed.data.revision,2);
 denies(()=>s.review.approve(h,old.handle),'APPROVAL_STALE');
 denies(()=>s.commands.start(h,{proposalRef:ref,expectedRevision:1,clientRequestId:req(40)}),'APPROVAL_STALE');
 const fresh=s.review.open(h,ref);s.review.decline(h,fresh.handle);denies(()=>s.commands.start(h,{proposalRef:ref,expectedRevision:2,clientRequestId:req(41)}),'APPROVAL_REQUIRED');
 denies(()=>s.review.approve(h,s.review.open(h,ref).handle),'APPROVAL_STALE');
 assert.deepEqual(s.control.snapshot('alpha').funds,before);
});
test('expiry, grant revocation, recipient withdrawal, funding rollover and policy pause deny admission',()=>{
 for(const scenario of ['expired','revoked','recipient','period','pause'] as const){
  const s=createSimulation(),h=s.control.issue('alpha'),{p}=draft(s,h),x=approve(s,h,p);
  const actions={expired:()=>s.control.advance(120),revoked:()=>s.control.revoke('alpha'),recipient:()=>s.control.consent('alpha','shop',false),period:()=>s.control.rollover('alpha'),pause:()=>s.control.pause()};actions[scenario]();
  const codes={expired:'APPROVAL_STALE',revoked:'REAUTH_REQUIRED',recipient:'RECIPIENT_NOT_AVAILABLE',period:'APPROVAL_STALE',pause:'NOT_ELIGIBLE'};
  denies(()=>s.commands.start(h,x),codes[scenario]);assert.equal(s.control.snapshot('alpha').journal.length,0);
 }
});
test('insufficient fixture allowance and independent client starts never produce extra holds',()=>{
 const s=createSimulation(),a=s.control.issue('alpha'),c=s.control.issue('alpha-other-client'),empty=s.control.issue('empty');
 const p0=draft(s,empty).p;denies(()=>s.commands.start(empty,approve(s,empty,p0)),'INSUFFICIENT_ALLOWANCE');
 const pa=draft(s,a,1,120).p,pc=draft(s,c,1,120).p,x=approve(s,a,pa),y=approve(s,c,pc);
 const first=s.commands.start(a,x);assert.deepEqual(s.commands.start(a,x),first);
 const newKey=s.commands.start(a,{...x,clientRequestId:req(104)});assert.equal(newKey.data.operationRef,first.data.operationRef);
 denies(()=>s.commands.start(c,y),'CALL_BUSY');
 assert.deepEqual(s.control.snapshot('alpha').funds,{...before,reservedSeconds:120,availableSeconds:60});assert.equal(s.control.snapshot('alpha').journal.length,1);
});
test('before-commit failure rolls back, lost receipt is replayed via recreated facade, no double reserve',()=>{
 const s=createSimulation(),h=s.control.issue('alpha'),x=approve(s,h,draft(s,h).p);
 s.control.faultNext('before_commit');denies(()=>s.commands.start(h,x),'TEMPORARILY_UNAVAILABLE');assert.equal(s.control.snapshot('alpha').journal.length,0);
 s.control.faultNext('after_commit');denies(()=>s.commands.start(h,x),'CALL_OUTCOME_UNKNOWN');assert.equal(s.control.snapshot('alpha').funds.reservedSeconds,60);
 const newCommands=s.control.restartCommands(),r=newCommands.start(h,x);assert.equal(r.data.state,'queued');assert.equal(s.control.snapshot('alpha').journal.length,1);
 denies(()=>newCommands.start(h,{...x,expectedRevision:2}),'REQUEST_CONFLICT');assert.equal(s.control.snapshot('alpha').operations.length,1);
});
test('queued cancellation is idempotent, returns release and suppresses dispatch',()=>{
 const {s,h,operationRef}=queued();const c={operationRef,expectedRevision:1,clientRequestId:req(3)};
 denies(()=>s.commands.cancel(h,{...c,expectedRevision:2}),'APPROVAL_STALE');
 const r=s.commands.cancel(h,c);assert.equal(r.data.outcome,'stop_requested');assert.equal(r.data.state,'terminal');assert.deepEqual(s.commands.cancel(h,c),r);
 assert.equal(s.worker.dispatch(operationRef),'terminal');assert.equal(s.control.snapshot('alpha').dispatches,0);assert.deepEqual(s.control.snapshot('alpha').funds,before);
 assert.equal(s.commands.cancel(h,{...c,clientRequestId:req(4)}).data.outcome,'already_terminal');
});
test('dispatch rechecks consent, grant and deadline after approval and before fake effect',()=>{
 for(const guard of ['consent','grant','expiry','paused','eligibility','period'] as const){
  const {s,operationRef}=queued();const actions={consent:()=>s.control.consent('alpha','shop',false),grant:()=>s.control.revoke('alpha'),expiry:()=>s.control.advance(120),paused:()=>s.control.pause(),eligibility:()=>s.control.eligible('alpha',false),period:()=>s.control.rollover('alpha')};actions[guard]();
  assert.equal(s.worker.dispatch(operationRef),'terminal');const snap=s.control.snapshot('alpha');assert.equal(snap.dispatches,0);assert.equal(snap.funds.reservedSeconds,0);assert.equal(snap.journal.map(j=>j.kind).join(','),'reserve,release');
 }
});
test('unknown carrier acceptance retains hold; restart/retry never dispatches twice; positive status needs events',()=>{
 const {s,h,operationRef,input}=queued();const ref={operationRef};
 s.control.faultNext('before_commit');denies(()=>s.worker.dispatch(operationRef,'lost_ack'),'TEMPORARILY_UNAVAILABLE');assert.equal(s.control.snapshot('alpha').dispatches,0);
 s.control.faultNext('after_commit');denies(()=>s.worker.dispatch(operationRef,'lost_ack'),'CALL_OUTCOME_UNKNOWN');
 assert.equal(s.commands.status(h,ref).data.state,'acceptance_unknown');assert.equal(s.commands.result(h,ref).data.resultStatus,'pending');assert.equal(s.worker.dispatch(operationRef),'acceptance_unknown');
 assert.equal(s.control.restartCommands().start(h,input).data.operationRef,operationRef);assert.equal(s.control.snapshot('alpha').dispatches,1);assert.equal(s.control.snapshot('alpha').funds.reservedSeconds,60);
 assert.equal(s.worker.event(operationRef,{seq:1,kind:'ringing'}),'applied');assert.equal(s.commands.status(h,ref).data.state,'ringing');
 assert.equal(s.worker.event(operationRef,{seq:2,kind:'connected'}),'applied');assert.equal(s.commands.status(h,ref).data.state,'connected');
});
test('active cancel keeps reserve pending, command at most once, confirmed terminal duration settles exactly',()=>{
 const {s,h,operationRef}=queued();const x={operationRef,expectedRevision:1,clientRequestId:req(3)};
 s.worker.dispatch(operationRef);s.worker.event(operationRef,{seq:1,kind:'connected'});
 const first=s.commands.cancel(h,x);assert.equal(first.data.state,'stopping');assert.deepEqual(s.commands.cancel(h,x),first);s.commands.cancel(h,{...x,clientRequestId:req(4)});
 assert.equal(s.control.snapshot('alpha').stops,1);assert.equal(s.control.snapshot('alpha').funds.reservedSeconds,60);
 s.worker.event(operationRef,{seq:2,kind:'stop_refused'});assert.equal(s.commands.status(h,{operationRef}).data.state,'reconciling');
 s.worker.event(operationRef,{seq:3,kind:'ended',seconds:25});assert.equal(s.commands.status(h,{operationRef}).data.state,'terminal');assert.equal(s.commands.result(h,{operationRef}).data.resultStatus,'insufficient_evidence');
 assert.deepEqual(s.control.snapshot('alpha').funds,{...before,settledSeconds:25,availableSeconds:155});assert.equal(s.control.snapshot('alpha').journal.length,3);
});
test('queued/provider refusal and missing or untrusted duration keep correct holds',()=>{
 const a=queued(),b=queued(),c=queued();assert.equal(a.s.worker.dispatch(a.operationRef,'refused'),'terminal');assert.deepEqual(a.s.control.snapshot('alpha').funds,before);
 b.s.worker.dispatch(b.operationRef);b.s.worker.event(b.operationRef,{seq:1,kind:'connected'});b.s.worker.event(b.operationRef,{seq:2,kind:'ended'});assert.equal(b.s.commands.status(b.h,{operationRef:b.operationRef}).data.settlementState,'pending');assert.equal(b.s.control.snapshot('alpha').funds.reservedSeconds,60);
 b.s.worker.event(b.operationRef,{seq:3,kind:'ended',seconds:20});assert.equal(b.s.control.snapshot('alpha').funds.settledSeconds,20);
 c.s.worker.dispatch(c.operationRef);c.s.worker.event(c.operationRef,{seq:1,kind:'ended',seconds:20});assert.equal(c.s.commands.status(c.h,{operationRef:c.operationRef}).data.settlementState,'pending');assert.equal(c.s.control.snapshot('alpha').funds.settledSeconds,0);
});
test('callback dedupe/order, exact answer evidence, late contradiction and consent withholding',()=>{
 const {s,h,operationRef}=queued();const ref={operationRef};s.worker.dispatch(operationRef);
 denies(()=>s.worker.event(operationRef,{seq:1,kind:'verified_answer'}),'INVALID_INPUT');s.worker.event(operationRef,{seq:2,kind:'connected'});
 assert.equal(s.worker.event(operationRef,{seq:1,kind:'ringing'}),'ignored');assert.equal(s.worker.event(operationRef,{seq:1,kind:'ringing'}),'duplicate');denies(()=>s.worker.event(operationRef,{seq:1,kind:'contradictory_answer'}),'REQUEST_CONFLICT');s.worker.event(operationRef,{seq:3,kind:'verified_answer'});
 assert.equal(s.commands.result(h,ref).data.resultStatus,'pending');
 s.worker.event(operationRef,{seq:5,kind:'ended',seconds:31});assert.deepEqual(s.commands.result(h,ref).data,{resultStatus:'confirmed_answer',settlementState:'settled',summary:'The fictional shop closes at six.'});
 assert.equal(s.worker.event(operationRef,{seq:5,kind:'ended',seconds:31}),'duplicate');denies(()=>s.worker.event(operationRef,{seq:5,kind:'ended',seconds:32}),'REQUEST_CONFLICT');
 assert.equal(s.worker.event(operationRef,{seq:6,kind:'connected'}),'ignored');assert.equal(s.control.snapshot('alpha').funds.settledSeconds,31);
 denies(()=>s.worker.event(operationRef,{seq:4,kind:'contradictory_answer',seconds:3}),'INVALID_INPUT');
 assert.equal(s.worker.event(operationRef,{seq:4,kind:'contradictory_answer'}),'applied');assert.equal(s.commands.result(h,ref).data.resultStatus,'insufficient_evidence');assert.equal(s.commands.result(h,ref).data.summary,undefined);
 s.control.consent('alpha','shop',false);assert.equal(s.commands.result(h,ref).data.resultStatus,'withheld');assert.equal(s.control.snapshot('alpha').funds.settledSeconds,31);
});
test('period rollover retains original ledger and emergency Stop despite grant revocation',()=>{
 const {s,h,operationRef}=queued();s.worker.dispatch(operationRef);s.worker.event(operationRef,{seq:1,kind:'connected'});s.control.rollover('alpha');s.control.revoke('alpha');denies(()=>s.commands.status(h,{operationRef}),'REAUTH_REQUIRED');
 s.worker.emergencyStop(operationRef);s.worker.emergencyStop(operationRef);s.worker.event(operationRef,{seq:2,kind:'ended',seconds:20});
 const x=s.control.snapshot('alpha');assert.equal(x.stops,1);assert.equal(x.funds.period,2);assert.equal(x.funds.settledSeconds,0);assert.ok(x.journal.every(r=>r.period===1));assert.equal(x.journal.find(r=>r.kind==='settle')?.seconds,20);
});
test('worker event commit recovery and mutation-proof snapshots',()=>{
 const {s,h,operationRef}=queued();s.worker.dispatch(operationRef);s.worker.event(operationRef,{seq:1,kind:'connected'});s.control.faultNext('after_commit');
 denies(()=>s.worker.event(operationRef,{seq:2,kind:'ended',seconds:11}),'CALL_OUTCOME_UNKNOWN');
 assert.equal(s.worker.event(operationRef,{seq:2,kind:'ended',seconds:11}),'duplicate');const snap=s.control.snapshot('alpha');snap.journal[0]!.seconds=999;
 assert.equal(s.control.snapshot('alpha').journal[0]!.seconds,60);assert.equal(s.commands.status(h,{operationRef}).data.settlementState,'settled');
});

test('timeout after observed ringing cannot masquerade as definitive carrier refusal',()=>{
 const {s,h,operationRef}=queued();s.worker.dispatch(operationRef);s.worker.event(operationRef,{seq:1,kind:'ringing'});
 assert.equal(s.worker.timeout(operationRef),'reconciling');denies(()=>s.worker.event(operationRef,{seq:2,kind:'refused'}),'INVALID_INPUT');
 assert.equal(s.commands.status(h,{operationRef}).data.settlementState,'pending');assert.equal(s.control.snapshot('alpha').funds.reservedSeconds,60);
 s.worker.event(operationRef,{seq:3,kind:'ended',seconds:0});assert.deepEqual(s.control.snapshot('alpha').funds,before);
});

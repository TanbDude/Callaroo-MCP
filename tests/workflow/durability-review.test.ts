import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,rmSync,writeFileSync,chmodSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {openDurableSimulation} from '../../src/simulation/durable.js';
import {initialWorkflowScopes} from '../../src/workflow/workflow-contracts.js';
test('B independent A review: exact old grant, old issuer cannot revoke new grant, mixed funding periods recover after reopen',t=>{
 const r=realpathSync(mkdtempSync(join(tmpdir(),'callaroo-b-review-')));t.after(()=>rmSync(r,{recursive:true,force:true}));
 let d=openDurableSimulation(r);try{
 const i=d.beginIssuer(),h=i.link('alpha',initialWorkflowScopes);const sel=d.review.select(h,'shop'),x=d.commands.prepare(h,{recipientRef:sel,purpose:'one_factual_question',question:'When does the demo shop close?',clientRequestId:'req_review_draft'});
 const view=d.review.open(h,x.data.proposalRef);d.review.approve(h,view.handle);
 const op=d.commands.start(h,{proposalRef:x.data.proposalRef,expectedRevision:x.data.revision,clientRequestId:'req_review_start'}).data.operationRef;
 assert.equal(d.worker.dispatch(op,'lost_ack'),'acceptance_unknown');const h2=i.link('alpha',initialWorkflowScopes);
 assert.throws(()=>d.account(h),/REAUTH_REQUIRED/);assert.throws(()=>d.commands.status(h2,{operationRef:op}),/NOT_FOUND/);
 const i2=d.beginIssuer(),newH=i2.link('alpha',initialWorkflowScopes);assert.throws(()=>i.revoke('alpha'),/REAUTH_REQUIRED/);assert.equal(d.account(newH).data.reservedSeconds,60);
 d.close();d=openDurableSimulation(r);const after=d.beginIssuer().link('alpha',initialWorkflowScopes);assert.throws(()=>d.commands.status(after,{operationRef:op}),/NOT_FOUND/);
 d.control.rollover('alpha',250);assert.equal(d.account(after).data.availableSeconds,250);
 assert.equal(d.worker.emergencyStop(op),'stopping');assert.equal(d.worker.dispatch(op),'stopping');d.worker.event(op,{seq:1,kind:'connected'});d.worker.event(op,{seq:2,kind:'ended',seconds:23});
 assert.equal(d.control.snapshot('alpha',1).funds.availableSeconds,157);assert.equal(d.account(after).data.availableSeconds,250);assert.equal(d.control.snapshot('alpha').dispatches,1);assert.equal(d.control.snapshot('alpha').stops,1);
 }finally{d.close();}
});
test('B independent A review: unsafe sidecar mode refuses reopen rather than resetting balance',t=>{
 const r=realpathSync(mkdtempSync(join(tmpdir(),'callaroo-b-perms-')));t.after(()=>rmSync(r,{recursive:true,force:true}));
 const d=openDurableSimulation(r);d.close();for(const f of ['synthetic-v1.sqlite','fixture-v1.initialized'])assert.equal(statSync(join(r,f)).mode&0o777,0o600);
 const side=join(r,'synthetic-v1.sqlite-journal');writeFileSync(side,'',{flag:'wx',mode:0o600});chmodSync(side,0o640);
 assert.throws(()=>openDurableSimulation(r));rmSync(side);const restored=openDurableSimulation(r);try{assert.equal(restored.control.snapshot('alpha').funds.availableSeconds,180);}finally{restored.close();}
});
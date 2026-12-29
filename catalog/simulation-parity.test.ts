import {test} from 'node:test';
import assert from 'node:assert/strict';
import {plannedSchemas} from './future.ts';

test('independent frozen catalog accepts all five offline synthetic lifecycle wire shapes',async()=>{
 const {createSimulation}=await import(new URL('../dist/src/simulation/lab.js',import.meta.url).href);
 const s=createSimulation(),h=s.control.issue('alpha');
 const draftArgs={recipientRef:s.review.select(h,'shop'),purpose:'one_factual_question',question:'When does the demo shop close?',requestedMaxSeconds:60,clientRequestId:'req_fixture_00000001'};
 assert.ok(plannedSchemas.prepare_call.input.safeParse(draftArgs).success);
 const p=s.commands.prepare(h,draftArgs);assert.ok(plannedSchemas.prepare_call.data.safeParse(p).success);
 const r=s.review.open(h,p.data.proposalRef);s.review.approve(h,r.handle);
 const startArgs={proposalRef:p.data.proposalRef,expectedRevision:p.data.revision,clientRequestId:'req_fixture_00000002'};
 assert.ok(plannedSchemas.start_approved_call.input.safeParse(startArgs).success);
 const o=s.commands.start(h,startArgs);assert.ok(plannedSchemas.start_approved_call.data.safeParse(o).success);
 const ref={operationRef:o.data.operationRef};
 assert.ok(plannedSchemas.get_call_status.input.safeParse(ref).success);assert.ok(plannedSchemas.get_call_result.input.safeParse(ref).success);
 for(const stage of ['queued','unknown','connected','stopping','terminal']){
  if(stage==='unknown')s.worker.dispatch(ref.operationRef,'lost_ack');
  if(stage==='connected'){s.worker.event(ref.operationRef,{seq:1,kind:'connected'});s.worker.event(ref.operationRef,{seq:2,kind:'verified_answer'});}
  if(stage==='stopping'){
   const args={...ref,expectedRevision:1,clientRequestId:'req_fixture_00000003'};
   assert.ok(plannedSchemas.cancel_call.input.safeParse(args).success);assert.ok(plannedSchemas.cancel_call.data.safeParse(s.commands.cancel(h,args)).success);
  }
  if(stage==='terminal')s.worker.event(ref.operationRef,{seq:3,kind:'ended',seconds:25});
  assert.ok(plannedSchemas.get_call_status.data.safeParse(s.commands.status(h,ref)).success,stage);
  assert.ok(plannedSchemas.get_call_result.data.safeParse(s.commands.result(h,ref)).success,stage);
 }
 assert.equal(s.commands.result(h,ref).data.resultStatus,'confirmed_answer');
 assert.equal(s.control.snapshot('alpha').dispatches,1);
 assert.equal(s.control.snapshot('alpha').stops,1);
});

/** Standalone, zero-IO fixture walkthrough (writes its synthetic receipt to stdout only). */
import {createSimulation} from './lab.js';
if(process.argv.length!==2){console.error('This fixture walkthrough accepts no arguments or real recipient.');process.exitCode=1;}
else{
 const s=createSimulation(),h=s.control.issue('alpha');
 const recipientRef=s.review.select(h,'shop'),request={recipientRef,purpose:'one_factual_question',question:'When does the demo shop close?',requestedMaxSeconds:60,clientRequestId:'req_fixture_00000001'};
 const draft=s.commands.prepare(h,request),afterDraft=s.control.snapshot('alpha'),review=s.review.open(h,draft.data.proposalRef);
 const approval=s.review.approve(h,review.handle),afterReview=s.control.snapshot('alpha');
 const admitted=s.commands.start(h,{proposalRef:draft.data.proposalRef,expectedRevision:draft.data.revision,clientRequestId:'req_fixture_00000002'}),operationRef=admitted.data.operationRef;
 const afterStart=s.control.snapshot('alpha');
 s.worker.dispatch(operationRef,'lost_ack');const unknown=s.commands.status(h,{operationRef});
 s.worker.dispatch(operationRef); // no redial
 s.worker.event(operationRef,{seq:1,kind:'connected'});s.worker.event(operationRef,{seq:2,kind:'verified_answer'});
 const stop=s.commands.cancel(h,{operationRef,expectedRevision:1,clientRequestId:'req_fixture_00000003'});
 s.worker.event(operationRef,{seq:3,kind:'ended',seconds:25});s.worker.event(operationRef,{seq:3,kind:'ended',seconds:25});
 console.log(JSON.stringify({mode:'simulation',realCalls:0,note:'All identity, approval, events, answer and allowance are fictional; not an MCP registration or live operation.',draft,afterDraft:afterDraft.funds,reviewDecision:approval.decision,afterReview:afterReview.funds,admitted,afterStart:afterStart.funds,unknown,stop,final:s.commands.result(h,{operationRef}),ledger:s.control.snapshot('alpha')},null,2));
}

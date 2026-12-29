import {test} from 'node:test';
import assert from 'node:assert/strict';
import {summary,refusalSummary} from '../../src/workflow/presentation.js';
import {workflowNames,type ToolName} from '../../src/workflow/workflow-contracts.js';

const asOf='2026-12-29T00:00:00.000Z';
const sample=(data:unknown)=>({schemaVersion:1,mode:'simulation',asOf,data});
const privateText='Fictional sample data not intended for the summary';
const cases:Record<ToolName,{data:unknown;expect:RegExp}>={
 get_account_readiness:{data:{availability:'simulation_ready',reasons:['SIMULATION_ONLY'],canPrepare:true},expect:/not approval/i},
 get_calling_balance:{data:{availableSeconds:180,spendableSeconds:90,reservedSeconds:60,pendingSeconds:30,settledSeconds:20,periodEndsAt:'2026-12-30T00:00:00.000Z'},expect:/180s available; 90s spendable; 60s held, 30s pending, 20s settled/},
 prepare_call:{data:{proposalRef:'proposal_exampleA1',revision:2,maskedRecipient:'Fictional shop •••',purpose:'one_factual_question',question:privateText,maxSeconds:60,expiresAt:asOf,reviewUrl:'/review/proposal_exampleA1'},expect:/This prepare request did not approve, reserve time or dial/},
 start_approved_call:{data:{operationRef:'op_exampleA1',operationRevision:2,state:'acceptance_unknown'},expect:/acceptance unknown/},
 get_call_status:{data:{state:'stopping',canCancel:false,resultAvailable:false,settlementState:'reserved',operationRevision:3},expect:/Stop requested; not yet confirmed.*on hold, not settled/},
 cancel_call:{data:{outcome:'stop_requested',state:'stopping'},expect:/does not confirm a stop or a refund/},
 get_call_result:{data:{resultStatus:'insufficient_evidence',settlementState:'pending'},expect:/does not establish an answer.*pending/},
 list_recent_calls:{data:{calls:[{operationRef:'op_exampleA1',time:asOf,state:'connected',maskedLabel:'Fictional shop •••'}],nextCursor:'cursor_exampleA1'},expect:/1 masked call on this page.*More/},
 get_permitted_transcript:{data:{availability:'available',segments:[{role:'recipient',offsetSeconds:4,redactedText:privateText}],nextCursor:'cursor_exampleA1'},expect:/1 permitted fictional transcript segment.*More.*Reading this page does not start recording/}
};
test('human summaries cover nine descriptors without echoing raw JSON, opaque IDs, questions or transcript text',()=>{
 assert.deepEqual(Object.keys(cases).sort(),[...workflowNames].sort());
 for(const n of workflowNames){
  const sampleCase=cases[n],value=sample(sampleCase.data),before=JSON.stringify(value),text=summary(n,value);
  assert.match(text,sampleCase.expect);assert.ok(text.startsWith('Local simulation: '));assert.ok(text.length<=300);
  assert.ok(!text.includes('{')&&!text.includes(privateText)&&!text.includes('exampleA1')&&!text.includes('•••'));
  assert.equal(JSON.stringify(value),before);
 }
});
test('withheld, expired, pending, terminal and absent spendable do not imply recorded, charged, successful or free',()=>{
 for(const availability of ['withheld','not_retained','expired']){const s=summary('get_permitted_transcript',sample({availability}));assert.match(s,/withheld|No retained|expired/);}
 for(const [status,match] of [['pending',/not available yet/],['failed',/failed/],['no_answer',/No answer/],['withheld',/withheld/]] as const){
  assert.match(summary('get_call_result',sample({resultStatus:status,settlementState:'unknown'})),match);
 }
 assert.match(summary('get_call_result',sample({resultStatus:'confirmed_answer',summary:'The fictional shop closes at six.',settlementState:'settled'})),/Verified fictional answer: The fictional shop closes at six/);
 assert.ok(!summary('get_call_result',sample({resultStatus:'confirmed_answer',summary:privateText,settlementState:'settled'})).includes(privateText));
 assert.match(summary('cancel_call',sample({outcome:'already_terminal',state:'terminal'})),/already ended/);
 assert.match(summary('get_calling_balance',sample({availableSeconds:0,reservedSeconds:0,pendingSeconds:0,settledSeconds:0,periodEndsAt:asOf})),/spendable time not reported/);
});
test('refusals carry actionable words and stable known codes but never arbitrary error detail',()=>{
 for(const [code,words] of [['APPROVAL_REQUIRED',/explicitly approve/],['REAUTH_REQUIRED',/Link the fixture/],['SCOPE_REQUIRED',/does not have permission/],
 ['CALL_OUTCOME_UNKNOWN',/rather than starting another/],['NOT_FOUND',/not available to this connection/],['INSUFFICIENT_ALLOWANCE',/not enough spendable/]] as const){
  const msg=refusalSummary(code);assert.match(msg,words);assert.ok(msg.endsWith('('+code+')'));
 }
 for(const unknown of ['constructor','toString',privateText])assert.equal(refusalSummary(unknown),refusalSummary('TEMPORARILY_UNAVAILABLE'));
});

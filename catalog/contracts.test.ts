import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,symlink,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeCatalog,metadata,currentMockNames} from './contracts.ts';
import {plannedSchemas as p} from './future.ts';
import {preflight} from './preflight.ts';

const valid={recipientRef:'sel_FICTIONAL01',purpose:'one_factual_question',question:'When does the demo shop close?',clientRequestId:'req_FICTIONAL01'};
const operationRef='op_FICTIONAL01';
const base={mode:'simulation',schemaVersion:1,asOf:'2026-01-01T00:00:00Z'};
test('catalog census, closed root shapes, gates and machine-readable policies',()=>{
 const c=makeCatalog();
 assert.equal(c.tools.length,9);assert.equal(new Set(c.tools.map(t=>t.name)).size,9);
 assert.deepEqual(c.tools.filter(t=>t.gate==='mock-only').map(t=>t.name),[...currentMockNames]);
 assert.equal(c.tools.filter(t=>t.gate==='withheld').length,5);
 assert.equal(c.tools.filter(t=>t.gate==='deferred').length,2);
 for(const t of c.tools){
  assert.equal(t.inputSchema.additionalProperties,false);
  assert.equal(t.successSchema.additionalProperties,false);assert.equal(t.errorSchema.additionalProperties,false);
  assert.ok(t.scope && t.confirmation && t.retry && t.releaseCondition);
  const fields=Object.keys(t.inputSchema.properties||{});
  for(const blocked of ['account','accountId','phone','url','approved','token','apiKey']) assert.ok(!fields.includes(blocked));
 }
 assert.equal(metadata.get_permitted_transcript.scope,'calls:transcript');
 for(const name of ['start_approved_call','cancel_call'] as const) assert.deepEqual(metadata[name].annotations,{readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:true});
});
test('draft rejects overrides; strict validation is not content authorization',()=>{
 assert.ok(p.prepare_call.input.safeParse(valid).success);
 for(const extra of [{phone:'01234'},{approved:true},{purpose:'purchase'},{question:''},{recipientRef:'not-an-opaque-selection'},{requestedMaxSeconds:-1},{requestedMaxSeconds:3601},{clientRequestId:''}]){
  assert.equal(p.prepare_call.input.safeParse({...valid,...extra}).success,false);
 }
 const doc={proposalRef:'proposal_FICTIONAL01',revision:1,maskedRecipient:'Demo •••',purpose:valid.purpose,question:valid.question,maxSeconds:60,expiresAt:base.asOf,reviewUrl:'/review/proposal_FICTIONAL01'};
 assert.ok(p.prepare_call.data.safeParse({...base,data:doc}).success);
 for(const extra of [{reviewUrl:'//external.invalid/review'},{maskedRecipient:'555-1234'},{revision:0}]){
  assert.equal(p.prepare_call.data.safeParse({...base,data:{...doc,...extra}}).success,false);
 }
});
test('consequential commands require exact revision, request key and bound ref type',()=>{
 for(const [schema,good] of [[p.start_approved_call.input,{proposalRef:'proposal_FICTIONAL01',expectedRevision:1,clientRequestId:valid.clientRequestId}],
 [p.cancel_call.input,{operationRef,expectedRevision:2,clientRequestId:valid.clientRequestId}]] as const){
  assert.ok(schema.safeParse(good).success);
  for(const override of [{expectedRevision:0},{clientRequestId:undefined},{approved:true},{phone:'n/a'}]) assert.equal(schema.safeParse({...good,...override}).success,false);
 }
 assert.equal(p.cancel_call.input.safeParse({operationRef:'proposal_FICTIONAL01',expectedRevision:1,clientRequestId:valid.clientRequestId}).success,false);
 assert.ok(p.cancel_call.data.safeParse({...base,data:{outcome:'stop_requested',state:'stopping'}}).success);
});
test('unconfirmed answers cannot carry a summary; status and settlement stay distinct',()=>{
 for(const resultStatus of ['pending','failed','no_answer','insufficient_evidence','withheld']){
  const d={resultStatus,settlementState:'pending'};
  assert.ok(p.get_call_result.data.safeParse({...base,data:d}).success);
  assert.equal(p.get_call_result.data.safeParse({...base,data:{...d,summary:'Not permitted'}}).success,false);
 }
 assert.ok(p.get_call_result.data.safeParse({...base,data:{resultStatus:'confirmed_answer',settlementState:'settled',summary:'A verified sample answer.'}}).success);
 assert.ok(p.get_call_status.data.safeParse({...base,data:{state:'acceptance_unknown',settlementState:'pending',canCancel:false,resultAvailable:false}}).success);
});
test('history and transcript have bounded pages; withheld/read-deleted emits nothing',()=>{
 assert.equal(p.list_recent_calls.input.parse({}).limit,10);
 assert.equal(p.list_recent_calls.input.safeParse({limit:21}).success,false);
 assert.equal(p.list_recent_calls.input.safeParse({cursor:'not-a-cursor'}).success,false);
 assert.equal(p.get_permitted_transcript.input.safeParse({operationRef,limit:26}).success,false);
 assert.equal(p.get_permitted_transcript.input.safeParse({operationRef,url:'somewhere'}).success,false);
 for(const availability of ['withheld','not_retained','expired']){
  assert.ok(p.get_permitted_transcript.data.safeParse({...base,data:{availability}}).success);
  assert.equal(p.get_permitted_transcript.data.safeParse({...base,data:{availability,segments:[]}}).success,false);
 }
});
test('preflight validates the exact local review packet and rejects extras, edited files and symlinks',async t=>{
 const dir=await mkdtemp(join(await realpath(tmpdir()),'callaroo-catalog-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const source=new URL('../docs/TOOL_CONTRACTS.md',import.meta.url);
 const guide=await readFile(source);
 await writeFile(join(dir,'TOOL_CONTRACTS.md'),guide);
 await writeFile(join(dir,'tool-contracts.v1.json'),JSON.stringify(makeCatalog(),null,2)+'\n');
 assert.equal((await preflight(dir)).stagedPacketChecked,true);
 await writeFile(join(dir,'other.txt'),'extra');await assert.rejects(preflight(dir));await rm(join(dir,'other.txt'));
 await writeFile(join(dir,'TOOL_CONTRACTS.md'),'changed');await assert.rejects(preflight(dir));await rm(join(dir,'TOOL_CONTRACTS.md'));
 await symlink(source,join(dir,'TOOL_CONTRACTS.md'));await assert.rejects(preflight(dir));
});

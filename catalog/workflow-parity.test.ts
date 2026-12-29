import assert from 'node:assert/strict';import {test} from 'node:test';import {z} from 'zod';
import {makeCatalog} from './contracts.ts';
const names=['get_account_readiness','get_calling_balance','prepare_call','start_approved_call','get_call_status','cancel_call','get_call_result'] as const;
const account=['get_account_readiness','get_calling_balance'];
const permissions=['account:read','account:read','calls:prepare','calls:start','calls:read','calls:stop','calls:read'];
function norm(value:unknown):unknown{if(Array.isArray(value))return value.map(norm);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([k])=>k!=='$schema').map(([k,v])=>[k,norm(v)]));return value;}
function json(shape:unknown,io:'input'|'output'){return norm(z.toJSONSchema(shape as z.ZodType,{target:'draft-2020-12',io}));}
test('separate local descriptor roster and conservative annotation/scope match; frozen catalog stays two default, five withheld and two deferred',async()=>{
 const profile=await import(new URL('../dist/src/workflow/workflow-contracts.js',import.meta.url).href),cat=makeCatalog();
 assert.deepEqual([...profile.initialWorkflowNames].sort(),[...names].sort());assert.deepEqual(profile.workflowNames.filter((n:string)=>!profile.privacyTool(n)).sort(),[...names].sort());
 assert.deepEqual(cat.tools.filter(t=>t.gate==='mock-only').map(t=>t.name),account);assert.equal(cat.tools.filter(t=>t.gate==='withheld').length,5);
 for(const name of ['list_recent_calls','get_permitted_transcript']){assert.equal(cat.tools.find(t=>t.name===name)?.gate,'deferred');assert.ok(!profile.initialWorkflowNames.includes(name));assert.ok(profile.privacyTool(name));}
 for(const [i,name] of names.entries()){const d=profile.workflowTools[name],gold=cat.tools.find(t=>t.name===name)!;
 assert.equal(d.scope,permissions[i]);assert.deepEqual(d.annotations,{...gold.annotations,openWorldHint:false});assert.ok(d.description);}
});
test('separate profile descriptors preserve frozen bounds and reject any undocumented schema difference',async()=>{
 const {workflowTools}=await import(new URL('../dist/src/workflow/workflow-contracts.js',import.meta.url).href),cat=makeCatalog();
 for(const name of names){const gold=cat.tools.find(t=>t.name===name)!;const input=structuredClone(gold.inputSchema) as any,out=structuredClone(gold.successSchema) as any;const data=out.properties.data;
 if(name==='get_account_readiness'){data.properties.canPrepare={type:'boolean'};}
 if(name==='prepare_call'){input.properties.requestedMaxSeconds.minimum=60;input.properties.requestedMaxSeconds.maximum=120;}
 if(name==='start_approved_call'||name==='get_call_status'){data.properties.operationRevision={type:'integer',minimum:1,maximum:2147483647};data.required=[...data.required,'operationRevision'];}
 assert.deepEqual(json(workflowTools[name].inputSchema,'input'),norm(input),name+' inputs');
 assert.deepEqual(json(workflowTools[name].outputSchema,'output'),norm(out),name+' outputs');
 }
});
test('explicit expanded synthetic descriptor matches both frozen postponed wire shapes and narrower history grant',async()=>{
 const profile=await import(new URL('../dist/src/workflow/workflow-contracts.js',import.meta.url).href),cat=makeCatalog();
 const additions=['list_recent_calls','get_permitted_transcript'] as const;
 assert.deepEqual([...profile.workflowNames].sort(),[...names,...additions].sort());assert.deepEqual(Object.keys(profile.workflowTools).sort(),[...names,...additions].sort());
 assert.deepEqual([...profile.initialWorkflowScopes].sort(),[...new Set(permissions)].sort());assert.deepEqual([...profile.workflowScopes].sort(),[...new Set(permissions),'calls:history','calls:transcript'].sort());
 for(const name of additions){const d=profile.workflowTools[name],gold=cat.tools.find(t=>t.name===name)!;
  assert.equal(d.scope,name==='list_recent_calls'?'calls:history':'calls:transcript');
  assert.deepEqual(d.annotations,{...gold.annotations,openWorldHint:false});
  assert.deepEqual(json(d.inputSchema,'input'),norm(gold.inputSchema));assert.deepEqual(json(d.outputSchema,'output'),norm(gold.successSchema));
  assert.ok(d.description.includes('Local simulation only'));}
});
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeCatalog,currentMockNames} from './contracts.ts';
import {readinessOutput,balanceOutput} from '../src/contracts/v1.ts';
const version='2026-07-28';
// Assert every nested field and constraint, not merely the two top-level names.
// Ignore schema dialect declarations, but never strip type, bounds, or openness.
function comparable(value:unknown):unknown{
 if(Array.isArray(value))return value.map(comparable);
 if(value!==null && typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([k])=>k!=='$schema').map(([k,v])=>[k,comparable(v)]));
 return value;
}
test('independent protocol check: exact active descriptors, both real mock responses and seven denied calls',async t=>{
 const moduleUrl=new URL('../dist/src/transport/http.js',import.meta.url);
 const {startDemo}=await import(moduleUrl.href);
 const d=await startDemo('ready',0);t.after(()=>d.close());
 assert.equal(d.endpoint.hostname,'127.0.0.1');
 let id=0;
 async function rpc(method:string,args:Record<string,unknown>={}){
  const response=await fetch(d.endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
   headers:{'content-type':'application/json','accept':'application/json, text/event-stream','mcp-protocol-version':version,'mcp-method':method,...(typeof args.name==='string'?{'mcp-name':args.name}:{})},
   body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params:{...args,_meta:{'io.modelcontextprotocol/protocolVersion':version,'io.modelcontextprotocol/clientInfo':{name:'catalog-parity',version:'1.0.0'},'io.modelcontextprotocol/clientCapabilities':{}}}})});
  assert.equal(response.status,200);return await response.json();
 }
 const registry=(await rpc('tools/list')).result.tools;
 assert.deepEqual(registry.map((r:{name:string})=>r.name).sort(),[...currentMockNames].sort());
 const all=makeCatalog().tools;
 for(const d of registry){
  const e=all.find(t=>t.name===d.name)!;
  assert.deepEqual(comparable(d.inputSchema),comparable(e.inputSchema));
  assert.deepEqual(comparable(d.outputSchema),comparable(e.successSchema));
  assert.deepEqual(d.annotations,e.annotations);
  const call=await rpc('tools/call',{name:d.name,arguments:{}});
  assert.ok(!call.result.isError);
  assert.ok((d.name==='get_account_readiness'?readinessOutput:balanceOutput).safeParse(call.result.structuredContent).success);
 }
 const reads=d.domain.readCount,fp=d.domain.ledgerFingerprint();
 for(const e of all.filter(e=>e.gate!=='mock-only')){
  const call=await rpc('tools/call',{name:e.name,arguments:{}});
  assert.ok(call.error?.code===-32602 || call.error?.code===-32601 || call.result?.isError===true,'Unregistered tool must be rejected');
  assert.equal(call.result?.structuredContent?.data,undefined);
 }
 assert.equal(d.domain.readCount,reads);assert.equal(d.domain.ledgerFingerprint(),fp);
});

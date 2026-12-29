import {McpServer,createMcpHandler} from '@modelcontextprotocol/server';
import {toNodeHandler} from '@modelcontextprotocol/node';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {z} from 'zod';
import {summary,refusalSummary} from './presentation.js';
import {SimulationRefusal,type Simulation} from '../simulation/lab.js';
import {MAX_REQUEST_BYTES} from '../transport/http.js';
import {workflowNames,workflowTools,privacyTool,type ToolName} from './workflow-contracts.js';
import {required,WorkflowError,type Handle,type Identity,type Issuer} from './issuer.js';
export type Ledger={schemaVersion:1;mode:'simulation';asOf:string;data:{eligible:boolean;enabled:boolean;canPrepare:boolean;availableSeconds:number;reservedSeconds:number;pendingSeconds:number;settledSeconds:number;periodEndsAt:string}};
export type PrivacyPort={
 history(h:Handle,input:unknown):unknown;
 transcript(h:Handle,input:unknown):unknown;
 consent(h:Handle,recipient:'shop'|'workshop'):{enabled:boolean};
 setRecordingConsent(h:Handle,recipient:'shop'|'workshop',enabled:boolean):void;
 deleteTranscript(h:Handle,ref:string):void;
 deleteHistory(h:Handle,ref:string):void;
};
export type Port=Pick<Simulation,'commands'|'review'>&{account(h:Handle):Ledger;operationRevision(h:Handle,ref:string):number;privacy?:PrivacyPort};
export function runTool(port:Port,auth:Issuer,p:Identity,name:ToolName,input:unknown){
 const t=workflowTools[name];required(auth.current(p),'REAUTH_REQUIRED');required(p.scopes.includes(t.scope),'SCOPE_REQUIRED');
 const x=t.inputSchema.parse(input),h=p.handle;let value:unknown;
 switch(name){
 case 'get_account_readiness':
 case 'get_calling_balance':{
  const l=port.account(h),d=l.data;
  const currentPeriod=Date.parse(d.periodEndsAt)>Date.parse(l.asOf)+60_000;
  const data=name==='get_calling_balance'?{availableSeconds:d.availableSeconds,spendableSeconds:d.availableSeconds,reservedSeconds:d.reservedSeconds,pendingSeconds:d.pendingSeconds,settledSeconds:d.settledSeconds,periodEndsAt:d.periodEndsAt}
   :{availability:!d.eligible||!d.enabled||!currentPeriod?'not_eligible':d.availableSeconds<60?'insufficient_allowance':'simulation_ready',reasons:d.availableSeconds<60?['SIMULATION_ONLY','NO_SPENDABLE_ALLOWANCE']:['SIMULATION_ONLY'],canPrepare:d.canPrepare&&p.scopes.includes('calls:prepare')};
  value={schemaVersion:1,mode:'simulation',asOf:l.asOf,data};break;}
 case 'prepare_call':value=port.commands.prepare(h,x);break;
 case 'start_approved_call':{const v=port.commands.start(h,x);value={...v,data:{...v.data,operationRevision:port.operationRevision(h,v.data.operationRef)}};break;}
 case 'get_call_status':{const v=port.commands.status(h,x);value={...v,data:{...v.data,operationRevision:port.operationRevision(h,workflowTools.get_call_status.inputSchema.parse(x).operationRef)}};break;}
 case 'cancel_call':value=port.commands.cancel(h,x);break;
 case 'get_call_result':value=port.commands.result(h,x);break;
 case 'list_recent_calls':required(port.privacy,'SCOPE_REQUIRED');value=port.privacy.history(h,x);break;
 case 'get_permitted_transcript':required(port.privacy,'SCOPE_REQUIRED');value=port.privacy.transcript(h,x);break;
 }
 required(auth.current(p),'REAUTH_REQUIRED');return t.outputSchema.parse(value);
}
export function serveMcp(req:IncomingMessage,res:ServerResponse,port:Port,auth:Issuer,p:Identity,qualified=false){
 const mk=()=>{const s=new McpServer({name:'callaroo-synthetic-workflow',version:'1.2.0'});for(const n of workflowNames){
  const t=workflowTools[n];if(!qualified&&t.scope!=='account:read')continue;if(privacyTool(n)&&!port.privacy)continue;if(!auth.current(p)||!p.scopes.includes(t.scope))continue;
  s.registerTool(n,{description:t.description,inputSchema:t.inputSchema as z.ZodObject,outputSchema:t.outputSchema as z.ZodObject,annotations:t.annotations},
    async(args)=>{try{const value=runTool(port,auth,p,n,args);return {structuredContent:value,content:[{type:'text' as const,text:summary(n,value)}]};}catch(e){
     const code=e instanceof SimulationRefusal?e.code:e instanceof WorkflowError?e.message:'TEMPORARILY_UNAVAILABLE';
     return {isError:true,content:[{type:'text' as const,text:refusalSummary(code)}]};}});
 }return s;};
 const handler=toNodeHandler(createMcpHandler(mk,{responseMode:'json',legacy:'reject',maxRequestBodySize:MAX_REQUEST_BYTES,onerror:()=>{},logger:{}}),{maxRequestBodySize:MAX_REQUEST_BYTES});
 const headers={...req.headers};delete headers.authorization;delete headers.cookie;
 return handler({method:'POST',url:'/workflow/mcp',headers,[Symbol.asyncIterator]:req[Symbol.asyncIterator].bind(req)},res);
}

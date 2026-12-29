/** Isolated v1.2 synthetic descriptors. The default runtime does not import this module. */
import {z} from 'zod';
import {emptyInput,balanceOutput,readinessOutput,readinessData} from '../contracts/v1.js';
import {plannedSchemas as p} from '../../catalog/future.js';
export const initialWorkflowScopes=['account:read','calls:prepare','calls:start','calls:read','calls:stop'] as const;
export const workflowScopes=[...initialWorkflowScopes,'calls:history','calls:transcript'] as const;
export type Scope=typeof workflowScopes[number];
const v=z.int().min(1).max(2147483647);
const read={readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false};
const draft={readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false};
const write={...draft,destructiveHint:true};
function tool<I extends z.ZodObject,O extends z.ZodObject>(scope:Scope,inputSchema:I,outputSchema:O,description:string,annotations:typeof read){return {scope,inputSchema,outputSchema,description:'Local simulation only. '+description,annotations};}
export const workflowTools={
 get_account_readiness:tool('account:read',emptyInput,readinessOutput.extend({data:readinessData.extend({canPrepare:z.boolean()})}),'Read fictional account readiness. This does not authorize a call.',read),
 get_calling_balance:tool('account:read',emptyInput,balanceOutput,'Read synthetic period allowance and holds from the same ledger used by Start.',read),
 prepare_call:tool('calls:prepare',p.prepare_call.input.extend({requestedMaxSeconds:z.int().min(60).max(120).optional()}),p.prepare_call.data,'Draft one fixed fictional question to a browser-selected fixture; creates no hold, dispatch or approval.',draft),
 start_approved_call:tool('calls:start',p.start_approved_call.input,p.start_approved_call.data.extend({data:p.start_approved_call.data.shape.data.extend({operationRevision:v})}),'Admit only the exact revision approved in the separate fixture review. Creates one synthetic hold, never dials.',write),
 get_call_status:tool('calls:read',p.get_call_status.input,p.get_call_status.data.extend({data:p.get_call_status.data.shape.data.extend({operationRevision:v})}),'Read observed state and the stored execution revision. Unknown does not mean connected.',read),
 cancel_call:tool('calls:stop',p.cancel_call.input,p.cancel_call.data,'Request Stop for this exact operation and revision. A request is not terminal evidence.',write),
 get_call_result:tool('calls:read',p.get_call_result.input,p.get_call_result.data,'Read only fixed fictional evidence; no recording or transcript.',read),
 list_recent_calls:tool('calls:history',p.list_recent_calls.input,p.list_recent_calls.data,'Read a bounded page of masked simulated operations for this exact grant; no phone directory or account overrides.',read),
 get_permitted_transcript:tool('calls:transcript',p.get_permitted_transcript.input,p.get_permitted_transcript.data,'Read fixed fictional text only with separate capture consent and current transcript permission; no audio and no request to record.',read),
} as const;
export type ToolName=keyof typeof workflowTools;
export const workflowNames=Object.freeze(Object.keys(workflowTools) as ToolName[]);
export const initialWorkflowNames=Object.freeze(workflowNames.filter(n=>n!=='list_recent_calls'&&n!=='get_permitted_transcript'));
export const privacyTool=(n:ToolName)=>n==='list_recent_calls'||n==='get_permitted_transcript';

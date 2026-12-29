/**
 * Design-time catalog. There is intentionally no facility for turning a future
 * contract into a registered tool. Never pass this list into server.registerTool.
 */
import {z} from 'zod';
import {emptyInput,readinessOutput,balanceOutput,errorOutput} from '../src/contracts/v1.ts';
import {plannedSchemas} from './future.ts';
import {pathToFileURL} from 'node:url';

export type ToolName = 'get_account_readiness'|'get_calling_balance'|keyof typeof plannedSchemas;
type Scope='account:read'|'calls:prepare'|'calls:start'|'calls:read'|'calls:stop'|'calls:transcript';
type Gate='mock-only'|'withheld'|'deferred';
type Entry = {
 gate:Gate; purpose:string; scope:Scope; confirmation:string; retry:string;
 releaseCondition:string; errors:readonly string[];
 annotations:{readOnlyHint:boolean;destructiveHint:boolean;idempotentHint:boolean;openWorldHint:boolean};
};
const read={readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false} as const;
const futureRead={...read,openWorldHint:true};
const write={readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:true};
const draft={readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:true};
const readConfirm='No action confirmation. Authenticate and recheck ownership and consent on every protected read.';
const reread='A read can be repeated; its as-of state may change. An outage is not a zero balance or a terminal result.';
const readGate='Loopback synthetic fixture only; a real principal, scoped grant and authoritative projection are not implemented here.';
const base=['REAUTH_REQUIRED','SCOPE_REQUIRED','NOT_FOUND','RATE_LIMITED','TEMPORARILY_UNAVAILABLE'] as const;
const commands=[...base,'REQUEST_CONFLICT','APPROVAL_STALE'] as const;
export const metadata={
 get_account_readiness:{gate:'mock-only',purpose:'Show whether the synthetic Personal account passes readiness checks; does not authorize a call.',scope:'account:read',confirmation:'No confirmation or charge; sample account only.',retry:reread,releaseCondition:readGate,errors:errorOutput.shape.error.shape.code.options,annotations:read},
 get_calling_balance:{gate:'mock-only',purpose:'Show remaining, reserved, pending and settled seconds in the synthetic period; spendable is not necessarily available.',scope:'account:read',confirmation:'No confirmation or charge; sample account only.',retry:reread,releaseCondition:readGate,errors:errorOutput.shape.error.shape.code.options,annotations:read},
 prepare_call:{gate:'withheld',purpose:'Create one reviewable draft containing a single factual question for a preselected, permitted recipient. No dialing or hold.',scope:'calls:prepare',confirmation:'Explicit draft intent. Human reviews exact revision on a trusted first-party page. Opening a link never authorizes.',retry:'Request key is scoped to grant and content. Replay identical draft; reject changed content under the same key.',releaseCondition:'Requires trusted selection, first-party approval, ownership and policy tests; draft and review must have zero provider and ledger effects.',errors:[...commands,'RECIPIENT_NOT_AVAILABLE','UNSUPPORTED_PURPOSE','NOT_ELIGIBLE'],annotations:draft},
 start_approved_call:{gate:'withheld',purpose:'Request admission of the exact previously approved draft; admission is not a completed call.',scope:'calls:start',confirmation:'Explicit user intent plus first-party single-revision approval and recipient permission. Host confirmation is supplementary.',retry:'Only replay the exact admitted request/receipt. Unknown outcome requires status; never retry by redialing.',releaseCondition:'Only after current grant, consent, native funding, at-most-once admission, recovery and safe Stop are proven together.',errors:[...commands,'APPROVAL_REQUIRED','RECIPIENT_NOT_AVAILABLE','NOT_ELIGIBLE','INSUFFICIENT_ALLOWANCE','CALL_BUSY','CALL_OUTCOME_UNKNOWN'],annotations:write},
 get_call_status:{gate:'withheld',purpose:'Read the observed state of exactly one owned operation; queued does not mean answered.',scope:'calls:read',confirmation:readConfirm,retry:reread,releaseCondition:'Owner isolation and event-based, bounded status projection including ambiguous acceptance and settlement.',errors:base,annotations:futureRead},
 cancel_call:{gate:'withheld',purpose:'Request Stop for this exact operation. Stop requested does not mean the call has already ended.',scope:'calls:stop',confirmation:'Explicit Stop for the identified call; preserve a separately authorized first-party stop path.',retry:'Replay exact command for the exact operation/revision; terminal is a no-op. Never apply to a later call.',releaseCondition:'Queued and active stop plus admission races, delayed termination and eventual settlement must qualify.',errors:[...commands,'CALL_OUTCOME_UNKNOWN'],annotations:write},
 get_call_result:{gate:'withheld',purpose:'Read a short redacted answer only when evidence is bound to the same operation. Return a bounded status otherwise.',scope:'calls:read',confirmation:readConfirm,retry:reread,releaseCondition:'Qualify owner-scoped, redacted result projection with contradictory or absent evidence withholding the summary.',errors:base,annotations:futureRead},
 list_recent_calls:{gate:'deferred',purpose:'Page through the owner’s recent operations as masked summaries. No lookup by telephone number.',scope:'calls:read',confirmation:readConfirm,retry:'Retry an identical read; never fall back to a broader history if the cursor is invalid.',releaseCondition:'Review history privacy, cursor isolation and expiry, deletion and tie-stable ordering before registration.',errors:[...base,'INVALID_CURSOR'],annotations:futureRead},
 get_permitted_transcript:{gate:'deferred',purpose:'Read a bounded redacted portion of already retained speech only if separate permission and current retention allow it.',scope:'calls:transcript',confirmation:'Separate, specific grant and retained consent for this operation. Does not request recording or media access.',retry:'Recheck permission, deletion and retention per page. Prior successful access confers no continued right.',releaseCondition:'Unavailable unless separately qualified for privacy, permission, retention, deletion and jurisdiction. No recording, audio or media links.',errors:[...base,'INVALID_CURSOR'],annotations:futureRead}
} as const satisfies Record<ToolName,Entry>;
const activeSchemas={
 get_account_readiness:{input:emptyInput,data:readinessOutput},
 get_calling_balance:{input:emptyInput,data:balanceOutput}
};
const definitions={...activeSchemas,...plannedSchemas};
const refusal=(codes:readonly string[])=>z.strictObject({schemaVersion:z.literal(1),mode:z.literal('simulation'),error:z.strictObject({
 code:z.enum([...codes] as [string,...string[]]),retryable:z.boolean(),message:z.string().min(1).max(180),correlationRef:z.string().max(96).regex(/^err_[A-Za-z0-9_-]{8,80}$/)
})});
export const currentMockNames=['get_account_readiness','get_calling_balance'] as const;
export function makeCatalog() {
 const names=Object.keys(metadata) as ToolName[];
 return {version:1,profile:'local-contract-review',releaseEligible:false,
  note:'Machine-readable design reference, not an MCP registry or permission grant. Conditional and deferred schemas are local proposals only.',
  tools:names.map(name=>{
   const m=metadata[name], d=definitions[name];
   const schema=(s:z.ZodType,io:'input'|'output')=>z.toJSONSchema(s,{target:'draft-2020-12',io});
   return {name,...m,
    errorCodesSource:m.gate==='mock-only'?'errorSchema':'errors',
    inputSchema:schema(d.input,'input'),successSchema:schema(d.data,'output'),
    errorSchema:schema(m.gate==='mock-only'?errorOutput:refusal(m.errors),'output')};
  })};
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
 process.stdout.write(JSON.stringify(makeCatalog(),null,2)+'\n');
}

/** Text for humans; the full, already-authorized structured MCP response is separate.
 * No IDs, auth values, cursors, transcript segments, arbitrary prompts or raw backend messages in summaries.
 */
import {workflowTools as tools,type ToolName} from './workflow-contracts.js';
const prefix='Local simulation: ';
const states={
 queued:'queued',dispatching:'dispatch in progress',acceptance_unknown:'dispatch acceptance unknown',
 ringing:'ringing',connected:'connected',stopping:'Stop requested; not yet confirmed',reconciling:'reconciling uncertain evidence',terminal:'ended'
} as const;
const funds={
 not_reserved:'no time reserved',reserved:'time on hold, not settled',pending:'usage still pending',
 settled:'usage settled',released:'hold released',unknown:'usage not confirmed'
} as const;
/** Called only with a validated tool output; parse the corresponding exact schema to preserve name/data pairing. */
export function summary(name:ToolName,output:unknown):string {
 const words=():string=>{switch(name){
  case 'get_account_readiness':{
   const d=tools.get_account_readiness.outputSchema.parse(output).data;
   switch(d.availability){
    case 'simulation_ready':return d.canPrepare?'You can prepare a proposal. This is not approval to start.':'The account meets the fixture checks. This connection cannot prepare a proposal.';
    case 'not_eligible':return 'This account is not eligible to start a call.';
    case 'insufficient_allowance':return 'There is not enough spendable calling time to start.';
    case 'unavailable':return 'Account readiness could not be verified. Try checking again later.';
   }}
  case 'get_calling_balance':{
   const d=tools.get_calling_balance.outputSchema.parse(output).data;
   return d.availableSeconds+'s available; '+(d.spendableSeconds===undefined?'spendable time not reported':d.spendableSeconds+'s spendable')+
      '; '+d.reservedSeconds+'s held, '+d.pendingSeconds+'s pending, '+d.settledSeconds+'s settled. No real minutes were used.';
  }
  case 'prepare_call':{
   const d=tools.prepare_call.outputSchema.parse(output).data;
   return 'Proposal prepared for up to '+d.maxSeconds+'s. Review the exact recipient and question in the local review screen. This prepare request did not approve, reserve time or dial.';
  }
  case 'start_approved_call':{
   const d=tools.start_approved_call.outputSchema.parse(output).data;
   return 'The approved operation is '+states[d.state]+'. Check its status; this fixture never dials a phone.';
  }
  case 'get_call_status':{
   const d=tools.get_call_status.outputSchema.parse(output).data;
   return 'Operation: '+states[d.state]+'. Allowance: '+funds[d.settlementState]+'. '+(d.resultAvailable?'A result is available.':'No verified result is indicated.');
  }
  case 'cancel_call':{
   const d=tools.cancel_call.outputSchema.parse(output).data;
   return d.outcome==='already_terminal'?'The operation had already ended. No new Stop was issued.':'Stop requested. Check status and usage for the recorded outcome; a request alone does not confirm a stop or a refund.';
  }
  case 'get_call_result':{
   const d=tools.get_call_result.outputSchema.parse(output).data;
   const outcome={confirmed_answer:'A fictional answer was verified; see the structured result.',pending:'A result is not available yet.',
     no_answer:'No answer was verified.',failed:'The operation failed; no answer was verified.',
     insufficient_evidence:'The available evidence does not establish an answer.',withheld:'The result is withheld.'};
   const known=d.resultStatus==='confirmed_answer'&&(d.summary==='The fictional shop closes at six.'||d.summary==='The fictional workshop is open.');
   return (known?'Verified fictional answer: '+d.summary:outcome[d.resultStatus])+' Allowance: '+funds[d.settlementState]+'.';
  }
  case 'list_recent_calls':{
   const d=tools.list_recent_calls.outputSchema.parse(output).data,n=d.calls.length;
   return n===0?'No calls on this page.':n+' masked '+(n===1?'call':'calls')+' on this page.'+(d.nextCursor?' More are available.':'');
  }
  case 'get_permitted_transcript':{
   const d=tools.get_permitted_transcript.outputSchema.parse(output).data;
   switch(d.availability){
    case 'available':return d.segments.length+' permitted fictional transcript '+(d.segments.length===1?'segment':'segments')+' on this page.'+(d.nextCursor?' More are available.':'')+' Reading this page does not start recording.';
    case 'withheld':return 'The transcript is withheld. Reading it does not turn recording on.';
    case 'not_retained':return 'No retained transcript is available.';
    case 'expired':return 'The retained transcript has expired.';
   }}
 }};
 return prefix+words();
}
const refusals={
 INVALID_INPUT:'Check the required fields and try again.',invalid_request:'Check the required fields and try again.',
 NOT_FOUND:'This item is not available to this connection.', SCOPE_REQUIRED:'This connection does not have permission for that action.',
 REAUTH_REQUIRED:'This connection is no longer authorized. Link the fixture again.',
 REQUEST_CONFLICT:'The request conflicts with an earlier one. Check the existing operation before starting another.',
 APPROVAL_REQUIRED:'Review and explicitly approve this proposal before choosing Start.',
 APPROVAL_STALE:'The approved details are no longer current. Review a fresh proposal before starting.',
 RECIPIENT_NOT_AVAILABLE:'The selected recipient is not available for this request.',
 UNSUPPORTED_PURPOSE:'This fixture supports only the permitted fictional question.',
 NOT_ELIGIBLE:'This account is not eligible to start a call.',
 INSUFFICIENT_ALLOWANCE:'There is not enough spendable calling time for this request.',
 CALL_BUSY:'The fixture is already handling a call. Check its status.',
 TEMPORARILY_UNAVAILABLE:'The requested information could not be verified. Check status before retrying an action.',
 CALL_OUTCOME_UNKNOWN:'The outcome is not known. Check this operation again rather than starting another.'
} as const;
export function refusalSummary(code:string):string{
 const safe=Object.hasOwn(refusals,code)?code as keyof typeof refusals:'TEMPORARILY_UNAVAILABLE';
 return prefix+refusals[safe]+' ('+safe+')';
}

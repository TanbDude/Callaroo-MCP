/** Separate local mock history and transcript evidence. Never stores recording, media, arbitrary transcript text or auth tokens.
 * Privacy records are logical projections of independently retained accounting obligations. */
import {z} from 'zod';
import type {State,Persona} from './lab.js';
type Recipient='shop'|'workshop';
type Op=State['operations'] extends Map<string,infer O>?O:never;
export type FixtureActor={account:'alpha'|'beta'|'empty';grant:Persona;version:number};
const stamp=z.int().min(0).max(Number.MAX_SAFE_INTEGER), rev=z.int().min(1).max(2147483647);
const permission=z.strictObject({grantVersion:rev,version:rev,recipientVersion:rev,enabled:z.boolean()});
const info=z.strictObject({admittedAt:stamp,historyDeleted:z.boolean(),consentVersion:rev.optional(),transcript:z.enum(['not_retained','pending','available','withheld','expired','deleted']),retainedAt:stamp.optional()});
const persona=z.enum(['alpha','alpha-other-client','beta','empty','read-only']);
export const privacySchema=z.strictObject({version:z.literal(2),permissions:z.partialRecord(persona,z.partialRecord(z.enum(['shop','workshop']),permission)),entries:z.record(z.string().regex(/^op_fixture_[0-9]{8}$/),info)});
export type Privacy=z.infer<typeof privacySchema>;
export const RECORDING_RETENTION=120_000,HISTORY_RETENTION=86_400_000;
export const newPrivacy=():Privacy=>({version:2,permissions:{},entries:{}});
function fail():never{throw Error('Invalid synthetic privacy state');}
function allowed(s:State,o:Op){const p=s.proposals.get(o.proposal)!;const row=s.privacy.entries[o.ref],r=s.privacy.permissions[o.grant]?.[p.recipient],g=s.grants[o.grant],c=s.accounts[o.account].consent[p.recipient];
 return !!row&&!!r&&row.consentVersion!==undefined&&r.enabled&&r.version===row.consentVersion&&r.grantVersion===p.grantVersion&&r.recipientVersion===p.consentVersion&&g.enabled&&g.version===p.grantVersion&&g.expiry>s.now&&c.enabled&&c.version===p.consentVersion;
}
export function recordingConsent(s:State,a:FixtureActor,r:Recipient){const p=s.privacy.permissions[a.grant]?.[r];const c=s.accounts[a.account].consent[r];return !!p&&p.enabled&&p.grantVersion===a.version&&c.enabled&&p.recipientVersion===c.version;}
export function changeRecording(s:State,a:FixtureActor,r:Recipient,enabled:boolean){
 const by=s.privacy.permissions[a.grant]??{},before=by[r];const version=(before?.version??0)+1;
 by[r]={grantVersion:a.version,version,recipientVersion:s.accounts[a.account].consent[r].version,enabled};s.privacy.permissions[a.grant]=by;
}
export function admitPrivacy(s:State,o:Op,a:FixtureActor,transcriptScope:boolean){
 const p=s.proposals.get(o.proposal)!,c=s.accounts[o.account].consent[p.recipient],r=s.privacy.permissions[a.grant]?.[p.recipient];
 const opted=transcriptScope&&recordingConsent(s,a,p.recipient)&&c.enabled&&c.version===p.consentVersion&&!!r;
 s.privacy.entries[o.ref]={admittedAt:s.now,historyDeleted:false,transcript:opted?'pending':'not_retained',...(opted?{consentVersion:r!.version}:{})};
}
export function expireAndFinalize(s:State){
 for(const [ref,row] of Object.entries(s.privacy.entries)){
  const o=s.operations.get(ref)!;
  // Terminal privacy statuses cannot revert; no implicit restart or deletion recovery.
  if(row.transcript==='available'||row.transcript==='pending'){
   if(!allowed(s,o)||o.proof==='contradictory'){row.transcript='withheld';delete row.retainedAt;delete row.consentVersion;}
   else if(row.transcript==='available'&&s.now>=(row.retainedAt??0)+RECORDING_RETENTION){row.transcript='expired';delete row.retainedAt;delete row.consentVersion;}
   else if(row.transcript==='pending'&&o.state==='terminal'){
    if(qualified(o)){row.transcript='available';row.retainedAt=s.now;}
    else{row.transcript='not_retained';delete row.consentVersion;}
   }
  }
 }
}
function qualified(o:Op){return o.state==='terminal'&&o.settlement==='settled'&&o.terminalSeen&&o.dispatchSent&&o.connected&&o.proof==='verified'&&o.outcome==='confirmed_answer'&&o.duration!==undefined&&o.duration>=2;}
export function checkPrivacy(s:State){
 const p=s.privacy; if(Object.keys(p.entries).length>128||Object.keys(p.permissions['read-only']??{}).length)fail();
 for(const [g,record] of Object.entries(p.permissions)){const grant=s.grants[g as Persona],owner=g==='beta'?'beta':g==='empty'?'empty':'alpha';for(const [recipient,value] of Object.entries(record))if(value.grantVersion>grant.version||value.recipientVersion>s.accounts[owner].consent[recipient as Recipient].version)fail();}
 for(const [ref,row] of Object.entries(p.entries)){
  const o=s.operations.get(ref);if(!o||row.admittedAt>s.now)fail();
  const active=row.transcript==='available'||row.transcript==='pending';
  if(active&&!allowed(s,o!))fail();
  if(active!==(row.consentVersion!==undefined)|| (row.transcript==='available')!==(row.retainedAt!==undefined))fail();
  if(row.transcript==='available'&&(!qualified(o!)||row.retainedAt!<row.admittedAt||row.retainedAt!>s.now))fail();
  if(row.transcript==='pending'&&o!.state==='terminal')fail();
 }
}
export function visibleHistory(s:State,a:FixtureActor,op:Op){
 const p=s.proposals.get(op.proposal)!,r=s.privacy.entries[op.ref],c=s.accounts[op.account].consent[p.recipient];
 return !!r&&!r.historyDeleted&&s.now-r.admittedAt<HISTORY_RETENTION&&op.account===a.account&&op.grant===a.grant&&p.grantVersion===a.version&&c.enabled&&c.version===p.consentVersion;
}
export function availability(s:State,o:Op):'available'|'withheld'|'not_retained'|'expired'{
 const p=s.proposals.get(o.proposal)!,r=s.privacy.entries[o.ref],c=s.accounts[o.account].consent[p.recipient];
 if(!c.enabled||c.version!==p.consentVersion)return 'withheld';
 if(!r||r.transcript==='deleted'||r.transcript==='not_retained'||r.transcript==='pending')return 'not_retained';
 if(r.transcript==='expired')return 'expired';
 if(r.transcript==='withheld'||!allowed(s,o)||!qualified(o))return 'withheld';
 return s.now>=(r.retainedAt??0)+RECORDING_RETENTION?'expired':'available';
}

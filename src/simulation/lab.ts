/**
 * Deterministic isolated call-flow laboratory. No networking, real recipients,
 * credentials, MCP handlers, durable storage, or adapter to a real provider.
 * This module is never imported by the MCP registry.
 */
import {createHash,randomBytes} from 'node:crypto';
import {plannedSchemas as planned} from '../../catalog/future.js';
import {newPrivacy,admitPrivacy,expireAndFinalize,recordingConsent,changeRecording,visibleHistory,availability,type Privacy} from './privacy-state.js';
import { z } from 'zod';

const REF=(kind:string)=>z.string().regex(new RegExp('^'+kind+'_[A-Za-z0-9_-]{8,80}$'));
const rev=z.int().min(1).max(2147483647);
export const OPERATION_LIMIT=128,ORDINARY_EVENT_LIMIT=2048;
// After the soft limit each operation can contribute at most one newly observed
// connection, one conclusive end and one irreversible contradictory correction.
export const EVENT_RECEIPT_LIMIT=ORDINARY_EVENT_LIMIT+3*OPERATION_LIMIT;
const prepareSchema=z.strictObject({recipientRef:REF('sel'),purpose:z.literal('one_factual_question'),question:z.string().trim().min(1).max(280),requestedMaxSeconds:z.int().min(60).max(120).optional(),clientRequestId:REF('req')});
const startSchema=z.strictObject({proposalRef:REF('proposal'),expectedRevision:rev,clientRequestId:REF('req')});
const cancelSchema=z.strictObject({operationRef:REF('op'),expectedRevision:rev,clientRequestId:REF('req')});
const lookupSchema=z.strictObject({operationRef:REF('op')});
const selectSchema=z.enum(['shop','workshop']);
type Recipient=z.infer<typeof selectSchema>;
type Account='alpha'|'beta'|'empty';
export type Persona='alpha'|'alpha-other-client'|'beta'|'empty'|'read-only';
type Scope='prepare'|'start'|'read'|'stop'|'history'|'transcript';
export type Handle=Readonly<{kind:'simulation-principal'}>;
type ReviewHandle=Readonly<{kind:'simulation-review'}>;
type Actor={account:Account;grant:Persona;scopes:Scope[];review:boolean;version:number};
type RefusalCode='INVALID_INPUT'|'NOT_FOUND'|'SCOPE_REQUIRED'|'REAUTH_REQUIRED'|'REQUEST_CONFLICT'|'APPROVAL_REQUIRED'|'APPROVAL_STALE'|'RECIPIENT_NOT_AVAILABLE'|'UNSUPPORTED_PURPOSE'|'NOT_ELIGIBLE'|'INSUFFICIENT_ALLOWANCE'|'CALL_BUSY'|'TEMPORARILY_UNAVAILABLE'|'CALL_OUTCOME_UNKNOWN';
export class SimulationRefusal extends Error {
 constructor(readonly code:RefusalCode){super(code);this.name='SimulationRefusal';}
}
function deny(code:RefusalCode):never{throw new SimulationRefusal(code);}
function parse<S extends z.ZodType>(s:S,x:unknown):z.output<S>{const r=s.safeParse(x);return r.success?r.data:deny('INVALID_INPUT');}
const actors:Record<Persona,Omit<Actor,'version'>>={
 alpha:{account:'alpha',grant:'alpha',scopes:['prepare','start','read','stop','history','transcript'],review:true},
 'alpha-other-client':{account:'alpha',grant:'alpha-other-client',scopes:['prepare','start','read','stop','history','transcript'],review:true},
 beta:{account:'beta',grant:'beta',scopes:['prepare','start','read','stop','history','transcript'],review:true},
 empty:{account:'empty',grant:'empty',scopes:['prepare','start','read','stop','history','transcript'],review:true},
 'read-only':{account:'alpha',grant:'read-only',scopes:['read'],review:false}
};
const recipientFacts:Record<Recipient,Readonly<{label:string;question:string;alternate:string;answer:string}>>={
 shop:{label:'Fictional shop •••',question:'When does the demo shop close?',alternate:'What is the demo shop closing time?',answer:'The fictional shop closes at six.'},
 workshop:{label:'Fictional workshop •••',question:'Is the demo workshop open?',alternate:'Is the fictional workshop open?',answer:'The fictional workshop is open.'}
};
type AccountState={included:number;period:number;ends:number;eligible:boolean;consent:Record<Recipient,{enabled:boolean;version:number}>};
type Selection={account:Account;grant:Persona;grantVersion:number;recipient:Recipient;consentVersion:number;expires:number};
type Approval={nonce:string;revision:number;grantVersion:number;consentVersion:number;period:number;policy:number;expires:number;used:boolean};
type Proposal={ref:string;account:Account;grant:Persona;recipient:Recipient;grantVersion:number;consentVersion:number;period:number;policy:number;question:string;cap:number;revision:number;expires:number;decision:'pending'|'approved'|'declined'|'consumed';approval?:Approval;operation?:string};
type StateName='queued'|'dispatching'|'acceptance_unknown'|'ringing'|'connected'|'stopping'|'reconciling'|'terminal';
type Settlement='reserved'|'pending'|'settled'|'released';
type Outcome='pending'|'confirmed_answer'|'no_answer'|'failed'|'insufficient_evidence'|'withheld';
type Operation={ref:string;proposal:string;account:Account;grant:Persona;period:number;cap:number;revision:number;state:StateName;settlement:Settlement;outcome:Outcome;dispatchSent:boolean;stopSent:boolean;ringingSeen:boolean;connected:boolean;proof:'none'|'verified'|'contradictory';lastSeq:number;terminalSeen:boolean;duration?:number};
type Entry={account:Account;period:number;operation:string;kind:'reserve'|'settle'|'release';seconds:number};
type Receipt={digest:string;data:unknown};
type EventKind='ringing'|'connected'|'verified_answer'|'contradictory_answer'|'ended'|'refused'|'stop_refused';
type FakeEvent={seq:number;kind:EventKind;seconds?:number};
const eventSchema=z.strictObject({seq:z.int().min(1).max(1000000),kind:z.enum(['ringing','connected','verified_answer','contradictory_answer','ended','refused','stop_refused']),seconds:z.int().min(0).max(120).optional()});
export type State={privacy:Privacy;issuer:number;created:number;limits:Record<Account,Record<string,number>>;now:number;id:number;policy:number;enabled:boolean;grants:Record<Persona,{enabled:boolean;version:number;expiry:number}>;accounts:Record<Account,AccountState>;selections:Map<string,Selection>;proposals:Map<string,Proposal>;operations:Map<string,Operation>;journal:Entry[];receipts:Map<string,Receipt>;events:Map<string,string>;dispatches:string[];stops:string[]};
const epoch=Date.parse('2026-12-29T00:00:00Z');
function account(included:number):AccountState{return {included,period:1,ends:epoch+3600_000,eligible:true,consent:{shop:{enabled:true,version:1},workshop:{enabled:true,version:1}}};}
export function initial():State{return {privacy:newPrivacy(),issuer:0,created:Date.now(),limits:{alpha:{1:180},beta:{1:120},empty:{1:0}},now:epoch,id:0,policy:1,enabled:true,grants:Object.fromEntries(Object.keys(actors).map(k=>[k,{enabled:true,version:1,expiry:Number.MAX_SAFE_INTEGER}])) as State['grants'],accounts:{alpha:account(180),beta:account(120),empty:account(0)},selections:new Map(),proposals:new Map(),operations:new Map(),journal:[],receipts:new Map(),events:new Map(),dispatches:[],stops:[]};}
const iso=(ms:number)=>new Date(ms).toISOString();
const id=(s:State,k:string)=>k+'_fixture_'+String(++s.id).padStart(8,'0');
function funds(s:State,a:Account,period=s.accounts[a].period){let reserved=0,settled=0;for(const e of s.journal)if(e.account===a&&e.period===period){if(e.kind==='reserve')reserved+=e.seconds;else if(e.kind==='release')reserved-=e.seconds;else settled+=e.seconds;}
 // Settlement closes the full reserve through a separate release journal entry.
 const included=s.limits[a][String(period)];if(included===undefined)throw Error('Unknown fixture funding period');return {included,reservedSeconds:reserved,settledSeconds:settled,availableSeconds:included-reserved-settled,period};
}
export function invariant(s:State){
 for(const a of ['alpha','beta','empty'] as const){for(const period of new Set([s.accounts[a].period,...s.journal.filter(e=>e.account===a).map(e=>e.period)])){const f=funds(s,a,period);if(f.reservedSeconds<0||f.availableSeconds<0||f.settledSeconds<0)throw Error('Fixture ledger conservation failed');}}
 for(const o of s.operations.values()){
  const rows=s.journal.filter(e=>e.operation===o.ref);
  const reserves=rows.filter(e=>e.kind==='reserve'),releases=rows.filter(e=>e.kind==='release'),charges=rows.filter(e=>e.kind==='settle');
  if(reserves.length!==1||reserves[0]?.seconds!==o.cap||releases.length>1||charges.length>1||rows.some(e=>e.account!==o.account||e.period!==o.period))throw Error('Fixture operation ledger mismatch');
  if(releases.length && releases[0]?.seconds!==o.cap)throw Error('Fixture release mismatch');
  if(Boolean(releases.length)!==['settled','released'].includes(o.settlement))throw Error('Fixture settlement mismatch');
  if(charges.length && (!releases.length || charges[0]!.seconds>o.cap))throw Error('Fixture charge mismatch');
  if(s.dispatches.filter(r=>r===o.ref).length!==Number(o.dispatchSent)||s.stops.filter(r=>r===o.ref).length!==Number(o.stopSent))throw Error('Fixture command duplication');
 }
}
function proposalView(s:State,p:Proposal){return envelope(s,{proposalRef:p.ref,revision:p.revision,maskedRecipient:recipientFacts[p.recipient].label,purpose:'one_factual_question' as const,question:p.question,maxSeconds:p.cap,expiresAt:iso(p.expires),reviewUrl:'/review/'+p.ref});}
function envelope<T>(s:State,data:T){return {schemaVersion:1 as const,mode:'simulation' as const,asOf:iso(s.now),data};}
function ownedProposal(s:State,a:Actor,ref:string){const p=s.proposals.get(ref);if(!p||p.account!==a.account||p.grant!==a.grant||p.grantVersion!==a.version)deny('NOT_FOUND');return p;}
function ownedOperation(s:State,a:Actor,ref:string){const o=s.operations.get(ref);if(!o||o.account!==a.account||o.grant!==a.grant||s.proposals.get(o.proposal)?.grantVersion!==a.version)deny('NOT_FOUND');return o;}
function policyCheck(s:State,p:Proposal){const account=s.accounts[p.account],consent=account.consent[p.recipient],g=s.grants[p.grant];if(!s.enabled||!account.eligible)deny('NOT_ELIGIBLE');if(!consent.enabled)deny('RECIPIENT_NOT_AVAILABLE');if(!g.enabled||g.expiry<=s.now||g.version!==p.grantVersion||p.policy!==s.policy||p.period!==account.period||p.consentVersion!==consent.version||s.now>=p.expires||s.now+p.cap*1000>account.ends)deny('APPROVAL_STALE');}
function settle(s:State,o:Operation,seconds:number){if(o.settlement==='settled'||o.settlement==='released')return;if(seconds>o.cap||seconds<0)throw Error('Duration outside fixture cap');
 s.journal.push({account:o.account,period:o.period,operation:o.ref,kind:'release',seconds:o.cap});
 if(seconds>0)s.journal.push({account:o.account,period:o.period,operation:o.ref,kind:'settle',seconds});
 o.settlement=seconds===0?'released':'settled';o.duration=seconds;o.state='terminal';o.terminalSeen=true;
}
function finalOutcome(o:Operation):Outcome{if(o.proof==='contradictory')return 'insufficient_evidence';if(o.connected&&o.proof==='verified')return 'confirmed_answer';if(o.connected)return 'insufficient_evidence';return 'no_answer';}
/**
 * Private, local fixture harness creates three closed fictional accounts. Its
 * operator and review controls are test capabilities, never transport inputs.
 * Transactions clone then swap the private in-memory state; a fault before swap
 * commits nothing. Engine recreation preserves that state within this harness,
 * NOT across operating-system process termination.
 */
export type ExternalScope='account:read'|'calls:prepare'|'calls:start'|'calls:read'|'calls:stop'|'calls:history'|'calls:transcript';
export interface StatePort {run<T>(write:boolean,fn:(s:State)=>{state:State;value:T}):T}
export function createSimulation(port?:StatePort){
 let delayed=false; const accountsReadable=new WeakSet<object>();
 const bind=<T extends Record<string,(...args:any[])=>any>>(obj:T,readers:string[]=[]):T=>{
  if(!port)return obj;
  return Object.freeze(Object.fromEntries(Object.entries(obj).map(([key,fn])=>[key,(...args:unknown[])=>{
   delayed=false;
   const answer=port.run(!readers.includes(key),seed=>{state=seed;const value=fn(...args);return {state,value};});
   if(delayed){delayed=false;deny('CALL_OUTCOME_UNKNOWN');}return answer;
  }]))) as T;
 };
 let state=initial();
 const principals=new WeakMap<object,Actor>();
 const reviews=new WeakMap<object,{actor:Actor;proposal:string;revision:number;shownQuestion:string;shownCap:number;shownAt:number}>();
 let fault:'before_commit'|'after_commit'|'none'='none';
 const read=(h:unknown,scope:Scope):Actor=>{
  if(!h||typeof h!=='object')deny('REAUTH_REQUIRED');const a=principals.get(h);if(!a)deny('REAUTH_REQUIRED');
  const g=state.grants[a.grant];if(!g.enabled||g.version!==a.version||g.expiry<=state.now)deny('REAUTH_REQUIRED');if(!a.scopes.includes(scope))deny('SCOPE_REQUIRED');return a;
 };
 function transact<T>(fn:(s:State)=>T,inject=false):T{
  const next=structuredClone(state);const value=fn(next);expireAndFinalize(next);invariant(next);
  if(inject&&fault==='before_commit'){fault='none';deny('TEMPORARILY_UNAVAILABLE');}
  state=next;
  if(inject&&fault==='after_commit'){fault='none';if(port)delayed=true;else deny('CALL_OUTCOME_UNKNOWN');}
  return structuredClone(value);
 }
 function replay<T>(s:State,a:Actor,action:string,key:string,digest:unknown,fn:()=>T):T{
  const sha=(s:string)=>createHash('sha256').update(s).digest('hex');const ref=a.grant+':'+a.version+':'+action+':'+(port?sha(key):key),body=port?sha(JSON.stringify(digest)):JSON.stringify(digest);const r=s.receipts.get(ref);
  if(r){if(r.digest!==body)deny('REQUEST_CONFLICT');return structuredClone(r.data) as T;}
  if(port && s.receipts.size>=1152){const o=action==='cancel'?s.operations.get((digest as {operationRef:string}).operationRef):undefined;
   if(s.receipts.size>=1280||!o||o.terminalSeen||o.stopSent)deny('TEMPORARILY_UNAVAILABLE');}
  const value=fn();s.receipts.set(ref,{digest:body,data:structuredClone(value)});return value;
 }
 function makeCommands(){
  return Object.freeze({
   prepare(h:Handle,x:unknown){const a=read(h,'prepare'),v=parse(prepareSchema,x),cap=v.requestedMaxSeconds??60;
    return transact(s=>replay(s,a,'prepare',v.clientRequestId,{recipientRef:v.recipientRef,purpose:v.purpose,question:v.question,cap},()=>{
     const selection=s.selections.get(v.recipientRef);const account=s.accounts[a.account];if(!selection||selection.account!==a.account||selection.grant!==a.grant||selection.grantVersion!==a.version||selection.expires<=s.now)deny('NOT_FOUND');
     const recipient=selection.recipient,fact=recipientFacts[recipient],consent=account.consent[recipient];if(!consent.enabled||consent.version!==selection.consentVersion)deny('RECIPIENT_NOT_AVAILABLE');
     if(!s.enabled||!account.eligible)deny('NOT_ELIGIBLE');if(v.question!==fact.question&&v.question!==fact.alternate)deny('UNSUPPORTED_PURPOSE');
     const p:Proposal={ref:id(s,'proposal'),account:a.account,grant:a.grant,grantVersion:a.version,recipient,consentVersion:consent.version,period:account.period,policy:s.policy,question:v.question,cap,revision:1,expires:Math.min(s.now+120_000,account.ends-cap*1000),decision:'pending'};
     if(p.expires<=s.now)deny('NOT_ELIGIBLE');if(port && (s.proposals.size>=256||s.receipts.size>=768))deny('TEMPORARILY_UNAVAILABLE');s.proposals.set(p.ref,p);return proposalView(s,p);
    }));
   },
   start(h:Handle,x:unknown){const a=read(h,'start'),v=parse(startSchema,x);return transact(s=>replay(s,a,'start',v.clientRequestId,{proposalRef:v.proposalRef,expectedRevision:v.expectedRevision},()=>{
    const p=ownedProposal(s,a,v.proposalRef);if(p.revision!==v.expectedRevision)deny('APPROVAL_STALE');
    // An existing operation is a receipt, never another reserve/dispatch.
    if(port && s.receipts.size>=1024)deny('TEMPORARILY_UNAVAILABLE');if(p.operation){const o=s.operations.get(p.operation)!;return envelope(s,{operationRef:o.ref,state:o.state});}
    policyCheck(s,p);const approval=p.approval;if(p.decision!=='approved'||!approval||approval.used)deny('APPROVAL_REQUIRED');
    if(approval.revision!==p.revision||approval.grantVersion!==a.version||approval.consentVersion!==p.consentVersion||approval.period!==p.period||approval.policy!==p.policy||approval.expires<=s.now)deny('APPROVAL_STALE');
    if([...s.operations.values()].some(o=>o.account===a.account&&!['settled','released'].includes(o.settlement)))deny('CALL_BUSY');
    if(port && s.operations.size>=OPERATION_LIMIT)deny('TEMPORARILY_UNAVAILABLE');if(funds(s,a.account).availableSeconds<p.cap)deny('INSUFFICIENT_ALLOWANCE');
    const o:Operation={ref:id(s,'op'),proposal:p.ref,account:a.account,grant:a.grant,period:p.period,cap:p.cap,revision:1,state:'queued',settlement:'reserved',outcome:'pending',dispatchSent:false,stopSent:false,ringingSeen:false,connected:false,proof:'none',lastSeq:0,terminalSeen:false};
    approval.used=true;p.decision='consumed';p.operation=o.ref;s.operations.set(o.ref,o);admitPrivacy(s,o,a,a.scopes.includes('transcript'));
    s.journal.push({account:a.account,period:p.period,operation:o.ref,kind:'reserve',seconds:p.cap});return envelope(s,{operationRef:o.ref,state:o.state});
   }),true);},
   status(h:Handle,x:unknown){const a=read(h,'read'),v=parse(lookupSchema,x),o=ownedOperation(state,a,v.operationRef);return envelope(state,{state:o.state,canCancel:!o.terminalSeen&&o.state!=='terminal',resultAvailable:o.outcome==='confirmed_answer'&&state.accounts[o.account].consent[state.proposals.get(o.proposal)!.recipient].enabled&&state.accounts[o.account].consent[state.proposals.get(o.proposal)!.recipient].version===state.proposals.get(o.proposal)!.consentVersion,settlementState:o.settlement,...(o.state==='terminal'?{}:{suggestedPollSeconds:5})});},
   result(h:Handle,x:unknown){const a=read(h,'read'),v=parse(lookupSchema,x),o=ownedOperation(state,a,v.operationRef),p=state.proposals.get(o.proposal)!,consent=state.accounts[o.account].consent[p.recipient];const resultStatus=(!consent.enabled||consent.version!==p.consentVersion)?'withheld':o.outcome;return envelope(state,{resultStatus,settlementState:o.settlement,...(resultStatus==='confirmed_answer'?{summary:recipientFacts[p.recipient].answer}:{})});},
   cancel(h:Handle,x:unknown){const a=read(h,'stop'),v=parse(cancelSchema,x);return transact(s=>replay(s,a,'cancel',v.clientRequestId,{operationRef:v.operationRef,expectedRevision:v.expectedRevision},()=>{
    const o=ownedOperation(s,a,v.operationRef);if(o.revision!==v.expectedRevision)deny('APPROVAL_STALE');
    if(o.terminalSeen||o.state==='terminal')return envelope(s,{outcome:'already_terminal' as const,state:o.state});
    if(!o.dispatchSent){o.outcome='no_answer';settle(s,o,0);}
    else{if(!o.stopSent){o.stopSent=true;s.stops.push(o.ref);}o.state='stopping';o.settlement='pending';}
    return envelope(s,{outcome:'stop_requested' as const,state:o.state});
   }),true);}
  });
 }
 const review=Object.freeze({
  select(h:Handle,recipient:unknown){const a=read(h,'prepare');if(!a.review)deny('SCOPE_REQUIRED');const r=parse(selectSchema,recipient);
   return transact(s=>{const c=s.accounts[a.account].consent[r];if(!c.enabled)deny('RECIPIENT_NOT_AVAILABLE');const ref=id(s,'sel');if(port && s.selections.size>=512)deny('TEMPORARILY_UNAVAILABLE');s.selections.set(ref,{account:a.account,grant:a.grant,grantVersion:a.version,recipient:r,consentVersion:c.version,expires:s.now+120_000});return ref;});
  },
  open(h:Handle,proposalRef:unknown){const a=read(h,'prepare');if(!a.review)deny('SCOPE_REQUIRED');const p=ownedProposal(state,a,parse(REF('proposal'),proposalRef));
   const handle:ReviewHandle=Object.freeze({kind:'simulation-review'});reviews.set(handle,{actor:a,proposal:p.ref,revision:p.revision,shownQuestion:p.question,shownCap:p.cap,shownAt:state.now});return {handle,view:proposalView(state,p),decision:p.decision};
  },
  revise(h:Handle,proposalRef:unknown,question:unknown,cap:unknown){const a=read(h,'prepare');if(!a.review)deny('SCOPE_REQUIRED');return transact(s=>{
    const p=ownedProposal(s,a,parse(REF('proposal'),proposalRef));policyCheck(s,p);const q=parse(z.string().trim().min(1).max(280),question),c=parse(z.int().min(60).max(120),cap),f=recipientFacts[p.recipient];if(p.operation)deny('APPROVAL_STALE');if(q!==f.question&&q!==f.alternate)deny('UNSUPPORTED_PURPOSE');
    p.revision++;p.question=q;p.cap=c;p.decision='pending';delete p.approval;return proposalView(s,p);
  });},
  approve(h:Handle,proof:ReviewHandle){return decide(h,proof,'approved');},
  decline(h:Handle,proof:ReviewHandle){return decide(h,proof,'declined');}
 });
 function decide(h:Handle,proof:ReviewHandle,decision:'approved'|'declined'){const a=read(h,'prepare'),r=reviews.get(proof);if(!a.review||!r||r.actor!==a)deny('NOT_FOUND');
  const out=transact(s=>{const p=ownedProposal(s,a,r.proposal);policyCheck(s,p);if(p.revision!==r.revision||p.question!==r.shownQuestion||p.cap!==r.shownCap||p.operation||p.decision!=='pending'||s.now-r.shownAt>=120_000)deny('APPROVAL_STALE');
   p.decision=decision;if(decision==='approved')p.approval={nonce:id(s,'approval'),revision:p.revision,grantVersion:a.version,consentVersion:p.consentVersion,period:p.period,policy:p.policy,expires:p.expires,used:false};return {decision,proposal:proposalView(s,p)};
  });reviews.delete(proof);return out;
 }
 const worker=Object.freeze({
  dispatch(operationRef:string,outcome:'accepted'|'refused'|'lost_ack'='accepted'){if(!['accepted','refused','lost_ack'].includes(outcome))deny('INVALID_INPUT');return transact(s=>{
   const o=s.operations.get(operationRef);if(!o)deny('NOT_FOUND');if(o.state!=='queued'||o.dispatchSent||o.terminalSeen)return o.state;
   const p=s.proposals.get(o.proposal)!;try{policyCheck(s,p);}catch(e){if(!(e instanceof SimulationRefusal))throw e;o.outcome='failed';settle(s,o,0);return o.state;}
   o.dispatchSent=true;s.dispatches.push(o.ref);
   if(outcome==='refused'){o.outcome='failed';settle(s,o,0);}else if(outcome==='lost_ack'){o.state='acceptance_unknown';o.settlement='pending';}else{o.state='dispatching';}return o.state;
  },true);},
  event(operationRef:string,raw:FakeEvent){const v=parse(eventSchema,raw);return transact(s=>{
   const o=s.operations.get(operationRef);if(!o)deny('NOT_FOUND');if(!o.dispatchSent)deny('INVALID_INPUT');
   if(v.kind!=='ended'&&v.seconds!==undefined)deny('INVALID_INPUT');
   const key=o.ref+':'+v.seq,body=JSON.stringify(v),previous=s.events.get(key);
   if(previous){if(previous!==body)deny('REQUEST_CONFLICT');return 'duplicate' as const;}
   // First irreversible correction is just as safety-critical as final settlement:
   // a late correction still withdraws confirmed projections at the ordinary cap.
   if(port && s.events.size>=ORDINARY_EVENT_LIMIT){
    const neededConnected=v.kind==='connected'&&!o.connected&&!o.terminalSeen;
    const neededEnd=v.kind==='ended'&&v.seconds!==undefined&&(v.seconds===0||o.connected);
    const firstCorrection=v.kind==='contradictory_answer'&&o.connected&&o.proof!=='contradictory';
    if(s.events.size>=EVENT_RECEIPT_LIMIT||(!firstCorrection&&(o.state==='terminal'||v.seq<=o.lastSeq||(!neededConnected&&!neededEnd))))deny('TEMPORARILY_UNAVAILABLE');
   }
   if(v.kind==='contradictory_answer'&&o.connected&&(v.seq<=o.lastSeq||o.terminalSeen)){s.events.set(key,body);o.proof='contradictory';o.outcome='insufficient_evidence';return 'applied' as const;}
   if(v.seq<=o.lastSeq||o.state==='terminal'||(o.terminalSeen&&v.kind!=='ended')){s.events.set(key,body);return 'ignored' as const;}
   if(v.kind==='ended'&&v.seconds!==undefined&&v.seconds>o.cap)deny('INVALID_INPUT');
   if(v.kind==='refused'&&(o.connected||o.ringingSeen))deny('INVALID_INPUT');
   s.events.set(key,body);o.lastSeq=v.seq;
   if(v.kind==='ringing'){o.ringingSeen=true;if(!o.connected&&o.state!=='stopping')o.state='ringing';}
   else if(v.kind==='connected'){o.ringingSeen=true;o.connected=true;if(o.state!=='stopping')o.state='connected';}
   else if(v.kind==='verified_answer'||v.kind==='contradictory_answer'){if(!o.connected)deny('INVALID_INPUT');if(v.kind==='contradictory_answer')o.proof='contradictory';else if(o.proof!=='contradictory')o.proof='verified';}
   else if(v.kind==='stop_refused'){if(!o.stopSent)deny('INVALID_INPUT');o.state='reconciling';o.settlement='pending';}
   else if(v.kind==='refused'){o.outcome='failed';settle(s,o,0);}
   else if(v.kind==='ended'){o.terminalSeen=true;o.outcome=finalOutcome(o);if(v.seconds===undefined||(v.seconds>0&&!o.connected)){o.settlement='pending';o.state='reconciling';}else settle(s,o,v.seconds);}
   return 'applied' as const;
  },true);},
  timeout(operationRef:string){return transact(s=>{const o=s.operations.get(operationRef);if(!o)deny('NOT_FOUND');if(o.dispatchSent&&!o.terminalSeen){if(o.state==='dispatching'||o.state==='acceptance_unknown')o.state='acceptance_unknown';else if(o.state!=='stopping')o.state='reconciling';o.settlement='pending';}return o.state;});},
  emergencyStop(operationRef:string){return transact(s=>{const o=s.operations.get(operationRef);if(!o)deny('NOT_FOUND');if(o.terminalSeen)return o.state;if(!o.dispatchSent){o.outcome='no_answer';settle(s,o,0);}else {if(!o.stopSent){o.stopSent=true;s.stops.push(o.ref);}o.state='stopping';o.settlement='pending';}return o.state;});}
 });
 const control=Object.freeze({
  issue(persona:Persona):Handle{if(port)deny('REAUTH_REQUIRED');if(!Object.hasOwn(actors,persona)||!state.grants[persona].enabled)deny('REAUTH_REQUIRED');const a=structuredClone({...actors[persona],version:state.grants[persona].version});const h:Handle=Object.freeze({kind:'simulation-principal'});principals.set(h,a);return h;},
  advance(seconds:number){if(!Number.isInteger(seconds)||seconds<0||seconds>7200)deny('INVALID_INPUT');transact(s=>{s.now+=seconds*1000;});},
  revoke(persona:Persona){transact(s=>{s.grants[persona].enabled=false;s.grants[persona].version++;});},
  consent(a:Account,r:Recipient,enabled:boolean){transact(s=>{const c=s.accounts[a].consent[r];c.enabled=enabled;c.version++;});},
  eligible(a:Account,eligible:boolean){transact(s=>{s.accounts[a].eligible=eligible;});},
  pause(){transact(s=>{s.enabled=false;s.policy++;});},
  rollover(a:Account,included?:number){if(included!==undefined&&(!Number.isSafeInteger(included)||included<0||included>3600))deny('INVALID_INPUT');transact(s=>{if(s.accounts[a].period>=64)deny('TEMPORARILY_UNAVAILABLE');s.accounts[a].period++;s.accounts[a].included=included??s.accounts[a].included;s.limits[a][s.accounts[a].period]=s.accounts[a].included;s.accounts[a].ends=s.now+3600_000;});},
  faultNext(which:Exclude<typeof fault,'none'>){fault=which;},
  // New facade over retained in-process fixture state. Not durable across real process exit.
  restartCommands:()=>bind(makeCommands(),['status','result']),
  snapshot(a:Account,period?:number){return structuredClone({funds:funds(state,a,period),journal:state.journal.filter(e=>e.account===a),operations:[...state.operations.values()].filter(o=>o.account===a).map(o=>({ref:o.ref,state:o.state,settlement:o.settlement})),dispatches:state.dispatches.filter(r=>state.operations.get(r)?.account===a).length,stops:state.stops.filter(r=>state.operations.get(r)?.account===a).length});}
 });
 // The cursors are separate process-local capabilities, never persisted or interpreted as a query.
 type Page={account:Account;grant:Persona;version:number;kind:'history'|'transcript';limit:number;expires:number;operation?:string;high?:number;time?:number;last?:string;offset?:number};
 const pages=new Map<string,Page>();
 const prune=()=>{for(const [k,v] of pages){const g=state.grants[v.grant];if(v.expires<=state.now||!g.enabled||g.version!==v.version||g.expiry<=state.now)pages.delete(k);}};
 function page(a:Actor,ref:string|undefined,kind:Page['kind'],limit:number,operation?:string){
  prune();if(!ref)return undefined;const p=pages.get(ref);if(!p||p.account!==a.account||p.grant!==a.grant||p.version!==a.version||p.kind!==kind||p.limit!==limit||p.operation!==operation)deny('NOT_FOUND');return p;
 }
 function nextPage(a:Actor,kind:Page['kind'],limit:number,v:Partial<Pick<Page,'operation'|'high'|'time'|'last'|'offset'>>,prior?:Page){
  prune();if(pages.size>=512)deny('TEMPORARILY_UNAVAILABLE');const key='cursor_'+randomBytes(24).toString('base64url'),expires=prior?.expires??Math.min(state.grants[a.grant].expiry,state.now+30_000);pages.set(key,{...v,account:a.account,grant:a.grant,version:a.version,kind,limit,expires});return key;
 }
 const privacy=bind({
  history(h:Handle,x:unknown){
   const a=read(h,'history'),v=parse(planned.list_recent_calls.input,x),prior=page(a,v.cursor,'history',v.limit),high=prior?.high??state.id;
   const ordered=[...state.operations.values()].filter(o=>visibleHistory(state,a,o)&&Number(o.ref.slice(-8))<=high).map(o=>({o,time:state.privacy.entries[o.ref]!.admittedAt}));
   const cmp=(a:{time:number;o:{ref:string}},b:{time:number;o:{ref:string}})=>b.time-a.time||(a.o.ref===b.o.ref?0:a.o.ref>b.o.ref?-1:1);
   ordered.sort(cmp);const rows=ordered.filter(o=>!prior||cmp(o,{time:prior.time!,o:{ref:prior.last!}})>0),chosen=rows.slice(0,v.limit),last=chosen.at(-1);
   const calls=chosen.map(({o,time})=>({operationRef:o.ref,time:iso(time),state:o.state,maskedLabel:recipientFacts[state.proposals.get(o.proposal)!.recipient].label}));
   return planned.list_recent_calls.data.parse(envelope(state,{calls,...(rows.length>chosen.length&&last?{nextCursor:nextPage(a,'history',v.limit,{time:last.time,last:last.o.ref,high},prior)}:{})}));
  },
  transcript(h:Handle,x:unknown){
   const a=read(h,'transcript'),v=parse(planned.get_permitted_transcript.input,x),o=ownedOperation(state,a,v.operationRef),limit=v.limit??25,prior=page(a,v.cursor,'transcript',limit,o.ref);
   const status=availability(state,o);if(status!=='available')return planned.get_permitted_transcript.data.parse(envelope(state,{availability:status}));
   const p=state.proposals.get(o.proposal)!;
   // Fixed invented fixture exchange: no stored transcript or arbitrary user/provider text.
   const chunks=[{role:'caller' as const,offsetSeconds:0,redactedText:'[Fictional question about '+p.recipient+']'},{role:'recipient' as const,offsetSeconds:1,redactedText:recipientFacts[p.recipient].answer}];
   const from=prior?.offset??0,segments=chunks.slice(from,from+limit),end=from+segments.length;
   return planned.get_permitted_transcript.data.parse(envelope(state,{availability:'available',segments,...(end<chunks.length?{nextCursor:nextPage(a,'transcript',limit,{offset:end,operation:o.ref},prior)}:{})}));
  },
  consent(h:Handle,x:unknown){const a=read(h,'transcript'),r=parse(selectSchema,x);return {enabled:recordingConsent(state,a,r)};},
  setRecordingConsent(h:Handle,x:unknown,enabled:unknown){const a=read(h,'transcript');read(h,'prepare');if(!a.review)deny('SCOPE_REQUIRED');const r=parse(selectSchema,x),yes=parse(z.boolean(),enabled);
   return transact(s=>{if(yes&&!s.accounts[a.account].consent[r].enabled)deny('RECIPIENT_NOT_AVAILABLE');if(recordingConsent(s,a,r)!==yes)changeRecording(s,a,r,yes);return {enabled:yes};});
  },
  deleteTranscript(h:Handle,ref:unknown){const a=read(h,'transcript'),op=parse(REF('op'),ref);
   return transact(s=>{const o=ownedOperation(s,a,op),meta=s.privacy.entries[o.ref];if(meta){meta.transcript='deleted';delete meta.consentVersion;delete meta.retainedAt;}return {deleted:true as const};});
  },
  deleteHistory(h:Handle,ref:unknown){const a=read(h,'history'),op=parse(REF('op'),ref);
   return transact(s=>{const o=ownedOperation(s,a,op),meta=s.privacy.entries[o.ref];if(meta)meta.historyDeleted=true;return {deleted:true as const};});
  }
 },['history','transcript','consent']);
 const extras=bind({
  rotate(){return transact(s=>{s.issuer++;for(const g of Object.values(s.grants)){g.enabled=false;g.version++;}return s.issuer;});},
  link(epoch:number,persona:Persona,scopes:readonly ExternalScope[],ttlSeconds:number):Handle{
   if(!Object.hasOwn(actors,persona)||!Array.isArray(scopes)||new Set(scopes).size!==scopes.length||scopes.some(x=>!['account:read','calls:read','calls:prepare','calls:start','calls:stop','calls:history','calls:transcript'].includes(x))||!Number.isInteger(ttlSeconds)||ttlSeconds<1||ttlSeconds>300)deny('INVALID_INPUT');
   const allowed=actors[persona];const mapped=scopes.filter(x=>x!=='account:read').map(x=>x.slice(6) as Scope);
   if(mapped.some(x=>!allowed.scopes.includes(x)))deny('SCOPE_REQUIRED');
   const version=transact(s=>{if(epoch!==s.issuer)deny('REAUTH_REQUIRED');const g=s.grants[persona];g.version++;g.enabled=true;g.expiry=s.now+ttlSeconds*1000;return g.version;});
   const a:Actor={...allowed,version,scopes:mapped,review:allowed.review&&mapped.includes('prepare')};
   const h:Handle=Object.freeze({kind:'simulation-principal'});principals.set(h,a);if(scopes.includes('account:read'))accountsReadable.add(h);return h;
  },
  unlink(epoch:number,persona:Persona){if(epoch!==state.issuer||!Object.hasOwn(actors,persona))deny('REAUTH_REQUIRED');control.revoke(persona);},
  account(h:Handle){
   const a=principals.get(h);if(!a)deny('REAUTH_REQUIRED');const g=state.grants[a.grant];if(!g.enabled||g.version!==a.version||g.expiry<=state.now)deny('REAUTH_REQUIRED');if(!accountsReadable.has(h))deny('SCOPE_REQUIRED');
   const rec=state.accounts[a.account],f=funds(state,a.account);const pending=[...state.operations.values()].filter(o=>o.account===a.account&&o.period===rec.period&&o.settlement==='pending').reduce((acc,o)=>acc+o.cap,0);
   return envelope(state,{eligible:rec.eligible,enabled:state.enabled,availableSeconds:f.availableSeconds,reservedSeconds:f.reservedSeconds,pendingSeconds:pending,settledSeconds:f.settledSeconds,includedSeconds:f.included,periodEndsAt:iso(rec.ends),period:rec.period,canPrepare:rec.eligible&&state.enabled&&a.scopes.includes('prepare')&&rec.ends>state.now+60000&&f.availableSeconds>=60});
  },
  operationRevision(h:Handle,ref:string){const a=principals.get(h);if(!a)deny('REAUTH_REQUIRED');const scope=a.scopes.find(x=>x==='start'||x==='read'||x==='stop');if(!scope)deny('SCOPE_REQUIRED');read(h,scope);return ownedOperation(state,a,parse(REF('op'),ref)).revision;}
 },['account','operationRevision']);
 return Object.freeze({commands:bind(makeCommands(),['status','result']),review:bind(review,['open']),worker:bind(worker),control:bind(control,['snapshot','faultNext','restartCommands']),privacy,...extras});
}
export type Simulation=ReturnType<typeof createSimulation>;

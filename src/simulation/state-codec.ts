/** Canonical bounded state codec for the local synthetic fixture. No extensible input. */
import {z} from 'zod';
import {invariant, EVENT_RECEIPT_LIMIT, type State} from './lab.js';
import {checkPrivacy,newPrivacy,privacySchema} from './privacy-state.js';
const acct=z.enum(['alpha','beta','empty']);
const persona=z.enum(['alpha','alpha-other-client','beta','empty','read-only']);
const recipient=z.enum(['shop','workshop']);
const n=z.int().min(0).max(Number.MAX_SAFE_INTEGER), pos=z.int().min(1).max(2147483647);
const money=z.int().min(0).max(3600),cap=z.int().min(60).max(120);
const ref=(k:string)=>z.string().regex(new RegExp('^'+k+'_fixture_[0-9]{8}$'));
const keys=['alpha','alpha-other-client','beta','empty','read-only'] as const;
const rec=(shape:Record<string,z.ZodType>)=>z.strictObject(shape);
const enabled=z.strictObject({enabled:z.boolean(),version:pos});
const grant=enabled.extend({expiry:n}).strict();
const consent=z.strictObject({shop:enabled,workshop:enabled});
const ac=z.strictObject({included:money,period:pos,ends:n,eligible:z.boolean(),consent});
const sel=z.strictObject({account:acct,grant:persona,grantVersion:pos,recipient,consentVersion:pos,expires:n});
const approval=z.strictObject({nonce:ref('approval'),revision:pos,grantVersion:pos,consentVersion:pos,period:pos,policy:pos,expires:n,used:z.boolean()});
const q=z.enum(['When does the demo shop close?','What is the demo shop closing time?','Is the demo workshop open?','Is the fictional workshop open?']);
const prop=z.strictObject({ref:ref('proposal'),account:acct,grant:persona,recipient,grantVersion:pos,consentVersion:pos,period:pos,policy:pos,question:q,cap,revision:pos,expires:n,decision:z.enum(['pending','approved','declined','consumed']),approval:approval.optional(),operation:ref('op').optional()});
const state=z.enum(['queued','dispatching','acceptance_unknown','ringing','connected','stopping','reconciling','terminal']);
const op=z.strictObject({ref:ref('op'),proposal:ref('proposal'),account:acct,grant:persona,period:pos,cap,revision:pos,state,settlement:z.enum(['reserved','pending','settled','released']),outcome:z.enum(['pending','confirmed_answer','no_answer','failed','insufficient_evidence','withheld']),dispatchSent:z.boolean(),stopSent:z.boolean(),ringingSeen:z.boolean(),connected:z.boolean(),proof:z.enum(['none','verified','contradictory']),lastSeq:n,terminalSeen:z.boolean(),duration:z.int().min(0).max(120).optional()});
const en=(data:z.ZodType)=>z.strictObject({schemaVersion:z.literal(1),mode:z.literal('simulation'),asOf:z.iso.datetime(),data});
const pr=en(z.strictObject({proposalRef:ref('proposal'),revision:pos,maskedRecipient:z.enum(['Fictional shop •••','Fictional workshop •••']),purpose:z.literal('one_factual_question'),question:q,maxSeconds:cap,expiresAt:z.iso.datetime(),reviewUrl:z.string().regex(/^\/review\/proposal_fixture_[0-9]{8}$/)}));
const st=en(z.strictObject({operationRef:ref('op'),state}));
const ca=en(z.strictObject({outcome:z.enum(['stop_requested','already_terminal']),state}));
const receipt=z.strictObject({digest:z.string().regex(/^[a-f0-9]{64}$/),data:z.union([pr,st,ca])});
const entry=z.strictObject({account:acct,period:pos,operation:ref('op'),kind:z.enum(['reserve','release','settle']),seconds:z.int().min(0).max(120)});
const event=z.strictObject({seq:z.int().min(1).max(1000000),kind:z.enum(['ringing','connected','verified_answer','contradictory_answer','ended','refused','stop_refused']),seconds:z.int().min(0).max(120).optional()});
const limits=z.record(z.string().regex(/^[1-9][0-9]?$/),money);
const eventRows=z.array(z.tuple([z.string().regex(/^op_fixture_[0-9]{8}:[1-9][0-9]*$/),z.string().min(1).max(96)]));
const legacySchema=z.strictObject({issuer:n,created:n,limits:z.strictObject({alpha:limits,beta:limits,empty:limits}),now:n,id:z.int().min(0).max(99999999),policy:pos,enabled:z.boolean(),grants:rec(Object.fromEntries(keys.map(k=>[k,grant]))),accounts:z.strictObject({alpha:ac,beta:ac,empty:ac}),selections:z.array(z.tuple([ref('sel'),sel])).max(512),proposals:z.array(z.tuple([ref('proposal'),prop])).max(256),operations:z.array(z.tuple([ref('op'),op])).max(128),journal:z.array(entry).max(384),receipts:z.array(z.tuple([z.string().regex(/^(alpha|alpha-other-client|beta|empty|read-only):[1-9][0-9]*:(prepare|start|cancel):[0-9a-f]{64}$/),receipt])).max(1280),events:eventRows.max(2304),dispatches:z.array(ref('op')).max(128),stops:z.array(ref('op')).max(128)});
// Legacy v1 remains capped as previously qualified; only v2 adds a bounded
// first-correction receipt budget (one additional receipt per possible operation).
const schema=legacySchema.extend({privacy:privacySchema,events:eventRows.max(EVENT_RECEIPT_LIMIT)}).strict();
const fields=['selections','proposals','operations','receipts','events'] as const;
function malformed():never{throw Error('Invalid synthetic state');}
function check(s:State){
 const ids=new Set<number>();const mark=(k:string)=>{const i=Number(k.slice(-8));if(i<1||i>s.id||ids.has(i))malformed();ids.add(i);};
 const owner=(p:string)=>p==='beta'?'beta':p==='empty'?'empty':'alpha';
 for(const a of ['alpha','beta','empty'] as const){const lim=s.limits[a],curr=s.accounts[a];if(curr.period>64||Object.keys(lim).length!==curr.period||lim[curr.period]!==curr.included)malformed();for(let i=1;i<=curr.period;i++)if(lim[i]===undefined)malformed();}
 for(const [key,v] of s.selections){mark(key);if(owner(v.grant)!==v.account||v.grantVersion>s.grants[v.grant].version||v.consentVersion>s.accounts[v.account].consent[v.recipient].version)malformed();}
 for(const [key,p] of s.proposals){mark(key);if(p.ref!==key||owner(p.grant)!==p.account||p.grantVersion>s.grants[p.grant].version||s.limits[p.account][p.period]===undefined||p.consentVersion>s.accounts[p.account].consent[p.recipient].version||p.policy>s.policy||!p.question.toLowerCase().includes(p.recipient))malformed();
 if(Boolean(p.approval)!==['consumed','approved'].includes(p.decision)||Boolean(p.operation)!==(p.decision==='consumed'))malformed();
 if(p.approval){const a=p.approval;mark(a.nonce);if(a.revision!==p.revision||a.period!==p.period||a.policy!==p.policy||a.grantVersion!==p.grantVersion||a.consentVersion!==p.consentVersion||a.expires!==p.expires||a.used!==Boolean(p.operation))malformed();}
 if(p.operation&&s.operations.get(p.operation)?.proposal!==p.ref)malformed();}
 for(const [key,o] of s.operations){mark(key);const p=s.proposals.get(o.proposal);if(!p||p.operation!==key||o.ref!==key||p.grant!==o.grant||p.account!==o.account||o.cap!==p.cap||o.period!==p.period||o.stopSent&&!o.dispatchSent||o.connected&&!o.ringingSeen||o.proof!=='none'&&!o.connected||o.state==='queued'&&o.dispatchSent||o.outcome==='confirmed_answer'&&(!o.connected||o.proof!=='verified'||!o.terminalSeen)||o.duration!==undefined&&o.duration>o.cap)malformed();
 const closed=['released','settled'].includes(o.settlement);if(closed!==(o.state==='terminal')||closed!==(o.duration!==undefined)||closed&&!o.terminalSeen||o.duration!==undefined&&(s.journal.find(x=>x.kind==='settle'&&x.operation===o.ref)?.seconds??0)!==o.duration)malformed();}
 for(const x of [...s.dispatches,...s.stops,...s.journal.map(j=>j.operation)])if(!s.operations.has(x))malformed();
 for(const [k,v] of s.events){const [op,seq]=k.split(':');if(!op||!s.operations.get(op)?.dispatchSent)malformed();const e=event.parse(JSON.parse(v));if(e.seq!==Number(seq)||e.seconds!==undefined&&e.kind!=='ended'||JSON.stringify(e)!==v)malformed();}
 for(const [key,r] of s.receipts){const [g,version,action]=key.split(':');const d=(r.data as {data:{proposalRef?:string;operationRef?:string}}).data;
 if(action==='prepare'){const p=s.proposals.get(d.proposalRef??'');if(!p||p.grant!==g||p.grantVersion!==Number(version)||!pr.safeParse(r.data).success)malformed();}
 else if(action==='start'){const o=s.operations.get(d.operationRef??'');if(!o||o.grant!==g||s.proposals.get(o.proposal)?.grantVersion!==Number(version)||!st.safeParse(r.data).success)malformed();}
 else if(!ca.safeParse(r.data).success)malformed();}
 invariant(s);checkPrivacy(s);
}
export function encode(s:State):string{
 const x:Record<string,unknown>={...s};for(const k of fields)x[k]=Array.from((s[k] as Map<string,unknown>).entries()).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
 const raw=JSON.stringify(x);if(Buffer.byteLength(raw)>2*1024*1024)malformed();decode(raw);return raw;
}
export function decode(raw:string,legacy=false):State{
 if(Buffer.byteLength(raw)>2*1024*1024)malformed();const parsed=JSON.parse(raw);const x=(legacy?{...legacySchema.parse(parsed),privacy:newPrivacy()}:schema.parse(parsed)) as Record<string,unknown>;
 for(const k of fields){const rows=x[k] as [string,unknown][];if(rows.some((r,i)=>i>0&&rows[i-1]![0]>=r[0]))malformed();x[k]=new Map(rows);}
 const s=x as State;check(s);return s;
}

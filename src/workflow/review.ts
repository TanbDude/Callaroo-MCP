/** Fixture operator owns pairing; no review capability is minted by the model or by a bearer. */
import type {IncomingMessage,ServerResponse} from 'node:http';
import {required,rnd,exact,type Client,type Issuer,type Identity} from './issuer.js';
import type {Port} from './protocol.js';
import {esc,page} from './review-view.js';
const formInput=(name:string,value:string)=>'<input type="hidden" name="'+name+'" value="'+esc(value)+'">';
const form=(path:string,inner:string)=>'<form method="post" action="'+esc(path)+'">'+inner+'</form>';
export async function readForm(req:IncomingMessage){required(req.headers['content-type']?.split(';')[0]?.trim()==='application/x-www-form-urlencoded');const chunks:Buffer[]=[];let len=0;for await(const raw of req){const b=Buffer.from(raw);len+=b.length;required(len<=8192);chunks.push(b);}return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));}
type Preview=ReturnType<Port['review']['open']>;
type Ticket={path:string,expires:number,preview?:Preview};
type Session={p:Identity;tickets:Map<string,Ticket>};
export function makeReview(origin:string,auth:Issuer,port:Port,now=Date.now){
 const setups=new Map<string,{p:Identity,exp:number}>(),sessions=new Map<string,Session>();
 function pair(client:Client,id:string,secret=rnd()){
  const p=auth.exactGrant(client,id);required(p.scopes.includes('calls:prepare')&&p.scopes.includes('account:read'),'denied');
  for(const [k,r] of setups)if(r.exp<=now()||!auth.current(r.p))setups.delete(k);
  required(/^[A-Za-z0-9_-]{32,100}$/.test(secret)&&!setups.has(secret)&&setups.size<32);
  setups.set(secret,{p,exp:Math.min(now()+60_000,p.exp*1000)});return secret;
 }
 function ticket(s:Session,path:string,preview?:Preview){for(const [k,v] of s.tickets)if(v.expires<=now())s.tickets.delete(k);
  required(s.tickets.size<48,'denied');const csrf=rnd();s.tickets.set(csrf,{path,expires:Math.min(now()+60_000,s.p.exp*1000),...(preview?{preview}:{})});return formInput('csrf',csrf);}
 function consentInfo(p:Identity){
 if(!port.privacy||!p.scopes.includes('calls:transcript'))return '<div class="subtle"><strong>Transcript:</strong> not in this grant. No fictional text capture.</div>';
 const rows=(['shop','workshop'] as const).map(recipient=>{
  const status=port.privacy!.consent(p.handle,recipient);
  return '<li>'+esc(recipient==='shop'?'Fictional shop':'Fictional workshop')+' — '+(status.enabled?'explicitly enabled':'off')+'</li>';
 });
 return '<section class="subtle" aria-label="Separate transcript permission"><h2>Fictional transcript consent</h2><ul>'+rows.join('')+'</ul><p>Scope alone is not consent. Only the trusted local fixture operator may change capture consent before a simulated Start. Approving a call does not enable transcript capture.</p></section>';
}
const pairForm=()=>'<p>Pair this browser with the exact linked fictional account. The one-use secret comes from your local operator, never a public service.</p>'+form('/review/pair','<label>One-use pairing secret from your local operator <input type="password" name="secret" required autocomplete="off" aria-describedby="pair-hint"></label><p id="pair-hint">Enter only the fresh one-use fixture secret, never a real password.</p><button>Open review session</button>');
 async function route(req:IncomingMessage,res:ServerResponse,u:URL){
  required(!u.search&&!req.headers.authorization,'denied');if(req.method==='POST')required(req.headers.origin===origin,'denied');
  if(u.pathname==='/review'&&req.method==='GET'&&!req.headers.cookie)return page(res,pairForm(),{title:'Pair this browser'});
  if(u.pathname==='/review/pair'&&req.method==='POST'){const q=await readForm(req);exact(q,['secret']);const secret=q.get('secret')!,v=setups.get(secret);required(v&&v.exp>now()&&auth.current(v.p),'denied');setups.delete(secret);
   for(const [k,s] of sessions)if(!auth.current(s.p))sessions.delete(k);required(sessions.size<32,'denied');
   const id=rnd();sessions.set(id,{p:v.p,tickets:new Map()});return page(res,'<p role="status">Paired with this exact fixture grant.</p><div class="subtle">Fictional owner: <strong>'+esc(v.p.owner)+'</strong><br>Client: '+esc(v.p.client)+'</div><a class="button" href="/review">Select a fictional recipient</a>',{cookie:id,title:'Browser paired',step:'Select'});
  }
  const cookie=/^wf_review=([A-Za-z0-9_-]{43})$/.exec(req.headers.cookie??'');const s=cookie&&sessions.get(cookie[1]!);if(!s||!auth.current(s.p)){if(req.method==='GET'&&u.pathname==='/review')return page(res,'<p role="alert">This local session expired or was replaced. Link a fresh fixture grant and pair again.</p>'+pairForm(),{status:403,clearCookie:true,title:'Pair again'});required(false,'denied');}
  const post=req.method==='POST',get=req.method==='GET';required(post||get,'denied');
  if(get&&u.pathname==='/review')return page(res,'<p>Choose one entry from the closed fictional list. This selection does not prepare or start a call.</p><div class="subtle">Owner: <strong>'+esc(s.p.owner)+'</strong> · Client: '+esc(s.p.client)+'</div>'+form('/review/selection',ticket(s,'/review/selection')+'<label>Fictional recipient <select name="recipient"><option value="shop">Fictional shop •••</option><option value="workshop">Fictional workshop •••</option></select></label><button>Select for this grant</button>')+consentInfo(s.p),{title:'Choose a fictional recipient',step:'Select'});
  const href=u.pathname,proposal=/^\/review\/(proposal_[A-Za-z0-9_-]{8,80})$/.exec(href)?.[1];
  if(get&&proposal){const preview=port.review.open(s.p.handle,proposal),v=preview.view.data,l=port.account(s.p.handle);required(auth.current(s.p),'denied');
   const info='<dl>'+Object.entries({'Recipient':v.maskedRecipient,'Purpose':v.purpose,'Question':v.question,'Maximum and potential hold (seconds)':v.maxSeconds,'Currently available (seconds)':l.data.availableSeconds,'Revision':v.revision,'Expires (synthetic UTC)':v.expiresAt,'Decision':preview.decision}).map(([k,x])=>'<dt>'+esc(k)+'</dt><dd>'+esc(x)+'</dd>').join('')+'</dl>';
   const buttons=preview.decision!=='pending'?'':form(href,ticket(s,href,preview)+formInput('revision',String(v.revision))+'<div class="actions"><button name="decision" value="approve">Approve this exact revision</button><button class="secondary" name="decision" value="decline">Decline</button></div>');
   return page(res,'<p>Check the question and exact limits below. This is a separate trusted fixture decision, not a model confirmation.</p>'+info+consentInfo(s.p)+'<p>Review does not start a call or reserve seconds.</p>'+buttons+'<p><a href="/review">Back to recipient selection</a></p>',{title:'Review the exact draft',step:'Review'});
  }
  required(post,'denied');const q=await readForm(req);required(auth.current(s.p),'denied');
  const csrf=q.get('csrf')??'',t=s.tickets.get(csrf);required(t&&t.path===href&&t.expires>now(),'denied');s.tickets.delete(csrf);
  if(href==='/review/selection'){exact(q,['csrf','recipient']);const r=q.get('recipient');required(r==='shop'||r==='workshop','denied');const ref=port.review.select(s.p.handle,r);return page(res,'<p role="status">Selected '+(r==='shop'?'Fictional shop •••':'Fictional workshop •••')+'. Share only this selection reference with the local client:</p><p><code>'+esc(ref)+'</code></p><div class="subtle">In the local console, type prepare followed by the selection reference. Then open its returned review URL here.</div><p><a href="/review">Select again</a></p>',{title:'Selection ready',step:'Select'});}
  required(proposal&&t.preview,'denied');exact(q,['csrf','decision','revision']);required(String(t.preview.view.data.revision)===q.get('revision')&&t.preview.view.data.proposalRef===proposal,'denied');
  const d=q.get('decision');required(d==='approve'||d==='decline','denied');const out=d==='approve'?port.review.approve(s.p.handle,t.preview.handle):port.review.decline(s.p.handle,t.preview.handle);
  return page(res,'<p role="status">Decision: '+esc(out.decision)+'. Zero new holds or dispatches from this review.</p><p>'+(out.decision==='approved'?'Use the separate Start action only if you still want this exact simulation.':'This draft cannot be started. Prepare a fresh draft if needed.')+'</p><p><a href="/review">Back to recipient selection</a></p>',{title:out.decision==='approved'?'Exact draft approved':'Draft declined',step:'Review'});
 }
 return {pair,route};
}

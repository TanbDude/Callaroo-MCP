/** Separate ephemeral fictional issuer; no network fetch, real accounts, DCR or refresh. */
import {randomBytes} from 'node:crypto';
import {generateKeyPair,exportJWK,SignJWT,jwtVerify} from 'jose';
import {pkceChallenge} from '../auth/fixture-authorization.js';
import {initialWorkflowScopes,type Scope} from './workflow-contracts.js';
export const clients={'wf-alpha':'alpha','wf-alpha-two':'alpha-other-client','wf-beta':'beta','wf-empty':'empty','wf-reader':'read-only'} as const;
export type Client=keyof typeof clients;
export type Persona=typeof clients[Client];
export type Handle=Readonly<{kind:'simulation-principal'}>;
export const rnd=()=>randomBytes(32).toString('base64url');
export function required(ok:unknown,code='invalid_request'):asserts ok {if(!ok)throw new WorkflowError(code);}
export class WorkflowError extends Error{}
export function exact(p:URLSearchParams,keys:string[]){required(p.size===keys.length&&keys.every(k=>p.getAll(k).length===1&&p.get(k)!.length<=2048));}
export type Identity=Readonly<{id:string;client:Client;owner:string;scopes:readonly Scope[];exp:number;handle:Handle}>;
type Code={client:Client;challenge:string;scopes:Scope[];expires:number};
export type Bridge={link(p:Persona,scopes:Scope[],ttlSeconds?:number):Handle;revoke(p:Persona):void};
export async function makeIssuer(origin:string,bridge:Bridge,now=Date.now,availableScopes:readonly Scope[]=initialWorkflowScopes) {
 const u=new URL(origin);required(u.origin===origin&&u.protocol==='http:'&&u.hostname==='127.0.0.1'&&u.port);
 const issuer=origin+'/workflow/issuer',resource=origin+'/workflow/mcp',callback=origin+'/workflow/client/callback';
 const protectedMetadata=origin+'/.well-known/oauth-protected-resource/workflow/mcp',issuerMetadata=origin+'/.well-known/oauth-authorization-server/workflow/issuer';
 const {privateKey,publicKey}=await generateKeyPair('ES256'),kid=rnd(),jwk={...await exportJWK(publicKey),kid,alg:'ES256',use:'sig'};
 const codes=new Map<string,Code>(), linked=new Map<Client,Identity>(), tokens=new WeakMap<Identity,string>();
 const issuedSeq=new Map<Client,number>();const seconds=()=>Math.floor(now()/1000);
 const current=(p:Identity|undefined):p is Identity=>!!p&&linked.get(p.client)===p&&p.exp>seconds();
 function authorize(q:URLSearchParams){
  exact(q,['client_id','scope','redirect_uri','response_type','resource','code_challenge','code_challenge_method','state']);
  const client=q.get('client_id') as Client,scope=q.get('scope')!.split(' '),max:readonly string[]=client==='wf-reader'?['account:read']:availableScopes;
  required(Object.hasOwn(clients,client),'invalid_client');required(scope.length&&scope.every(s=>max.includes(s))&&new Set(scope).size===scope.length,'invalid_scope');
  required(q.get('resource')===resource&&q.get('redirect_uri')===callback&&q.get('response_type')==='code'&&q.get('code_challenge_method')==='S256'&&/^[A-Za-z0-9_-]{43}$/.test(q.get('code_challenge')!)&&/^[A-Za-z0-9_-]{24,128}$/.test(q.get('state')!));
  for(const [k,v] of codes)if(v.expires<=seconds())codes.delete(k);required(codes.size<128);
  const id=rnd();codes.set(id,{client,challenge:q.get('code_challenge')!,scopes:scope as Scope[],expires:seconds()+60});
  const target=new URL(callback);target.searchParams.set('code',id);target.searchParams.set('iss',issuer);target.searchParams.set('state',q.get('state')!);return target.href;
 }
 async function exchange(q:URLSearchParams){
  exact(q,['grant_type','code','client_id','redirect_uri','resource','code_verifier']);required(q.get('grant_type')==='authorization_code','unsupported_grant_type');
  const id=q.get('code')!,row=codes.get(id),verifier=q.get('code_verifier')!;
  required(row&&row.expires>seconds()&&row.client===q.get('client_id')&&q.get('redirect_uri')===callback&&q.get('resource')===resource&&/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)&&pkceChallenge(verifier)===row.challenge,'invalid_grant');
  codes.delete(id);const turn=(issuedSeq.get(row.client)??0)+1;issuedSeq.set(row.client,turn);
  const grant=rnd(),jti=rnd(),iat=seconds(),exp=iat+120,owner=({alpha:'alpha','alpha-other-client':'alpha',beta:'beta',empty:'empty','read-only':'alpha'} as const)[clients[row.client]];
  const token=await new SignJWT({client_id:row.client,scope:row.scopes.join(' '),grant_id:grant}).setProtectedHeader({alg:'ES256',typ:'at+jwt',kid}).setIssuer(issuer).setAudience(resource).setSubject(owner).setJti(jti).setIssuedAt(iat).setExpirationTime(exp).sign(privateKey);
  required(issuedSeq.get(row.client)===turn&&exp>seconds(),'invalid_grant');
  const handle=bridge.link(clients[row.client],row.scopes,exp-seconds());
  const identity=Object.freeze({id:grant,client:row.client,owner,scopes:Object.freeze(row.scopes),exp,handle});
  linked.set(row.client,identity);tokens.set(identity,jti);
  return {access_token:token,token_type:'Bearer',expires_in:exp-seconds(),scope:row.scopes.join(' '),fixture_grant:grant};
 }
 async function verify(token:string):Promise<Identity|undefined>{
  try{if(token.length>3072)return;const {payload:c,protectedHeader:h}=await jwtVerify(token,publicKey,{algorithms:['ES256'],typ:'at+jwt',issuer,audience:resource,currentDate:new Date(now()),maxTokenAge:120,requiredClaims:['jti','exp','iat','aud','iss','client_id','sub','scope','grant_id']});
   const p=linked.get(c.client_id as Client);if(h.kid===kid&&current(p)&&c.aud===resource&&c.grant_id===p.id&&c.sub===p.owner&&c.scope===p.scopes.join(' ')&&c.jti===tokens.get(p)&&c.exp===p.exp&&c.iat===p.exp-120)return p;
  }catch{}return;
 }
 function exactGrant(client:Client,id:string){const p=linked.get(client);required(current(p)&&p.id===id,'invalid_grant');return p;}
 function revoke(p:Identity){if(current(p)){linked.delete(p.client);bridge.revoke(clients[p.client]);}}
 return {issuer,resource,callback,protectedMetadata,issuerMetadata,authorize,exchange,verify,exactGrant,current,revoke,
  metadata:{issuer,authorization_endpoint:issuer+'/authorize',token_endpoint:issuer+'/token',revocation_endpoint:issuer+'/revoke',jwks_uri:issuer+'/jwks',scopes_supported:availableScopes,response_types_supported:['code'],grant_types_supported:['authorization_code'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none'],authorization_response_iss_parameter_supported:true},
  protectedResource:{resource,authorization_servers:[issuer],scopes_supported:['account:read'],bearer_methods_supported:['header']},jwks:{keys:[jwk]}};
}
export type Issuer=Awaited<ReturnType<typeof makeIssuer>>;

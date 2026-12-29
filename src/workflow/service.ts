import {createServer,type IncomingMessage,type ServerResponse} from 'node:http';
import {once} from 'node:events';
import {openDurableSimulation} from '../simulation/durable.js';
import {SimulationRefusal} from '../simulation/lab.js';
import {makeIssuer,required,exact,WorkflowError,type Bridge,type Client} from './issuer.js';
import {makeReview,readForm} from './review.js';
import {serveMcp,type Port} from './protocol.js';
import {initialWorkflowScopes,workflowScopes} from './workflow-contracts.js';
type Owner=Port&{beginIssuer():Bridge;close():void};
const fieldCount=(req:IncomingMessage,name:string)=>req.rawHeaders.filter((x,i)=>i%2===0&&x.toLowerCase()===name).length;
function json(res:ServerResponse,status:number,data:unknown,extra:Record<string,string>={}){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','Referrer-Policy':'no-referrer',...extra}).end(JSON.stringify(data));}
/** Caller supplies an exclusively *synthetic* lab; no generic backend/network adapter or public listener configuration. */
async function localListener(db:Owner,qualified:boolean,now=Date.now,privacyQualified=false){
 let dispatch:((req:IncomingMessage,res:ServerResponse)=>Promise<void>)|undefined;
 const server=createServer({requestTimeout:8000,headersTimeout:5000,keepAliveTimeout:2000,maxHeaderSize:8192},(req,res)=>{
  if(!dispatch){res.writeHead(503).end();return;}
  void dispatch(req,res).catch(e=>{if(res.headersSent){res.end();return;}
   if(e instanceof WorkflowError)return json(res,e.message==='denied'?403:400,{error:e.message});
   if(e instanceof SimulationRefusal)return json(res,403,{error:'denied'});
   return json(res,503,{error:'fixture_unavailable'});
  });
 });
 server.setTimeout(8000,s=>s.destroy());server.listen(0,'127.0.0.1');await once(server,'listening');
 let closing:Promise<void>|undefined;const close=()=>closing??=new Promise<void>((resolve,reject)=>{server.close(e=>{try{db.close();}finally{e?reject(e):resolve();}});server.closeAllConnections();});
 try{const address=server.address();required(address&&typeof address==='object'&&address.address==='127.0.0.1');
  const origin='http://127.0.0.1:'+address.port,host=new URL(origin).host;
  const privacyEnabled=qualified&&privacyQualified&&!!db.privacy;
  const scopes=privacyEnabled?workflowScopes:initialWorkflowScopes;
  const port=privacyEnabled?db:{commands:db.commands,review:db.review,account:db.account,operationRevision:db.operationRevision};
  const auth=await makeIssuer(origin,db.beginIssuer(),now,scopes),review=makeReview(origin,auth,port,now);
  dispatch=async(req,res)=>{
   res.setHeader('Cache-Control','no-store');
   if(!['127.0.0.1'].includes(req.socket.remoteAddress??'')||req.headers.host!==host||['host','origin','authorization','cookie','content-type','mcp-method','mcp-name','mcp-protocol-version'].some(k=>fieldCount(req,k)>1)||req.headers.origin&&req.headers.origin!==origin||req.headers['sec-fetch-site']==='cross-site')return json(res,403,{error:'denied'});
   if(!req.url?.startsWith('/')||req.url.startsWith('//')||req.url.includes('\\')||req.url.length>8192)return json(res,400,{error:'invalid_request'});
   const u=new URL(req.url,origin);required(u.origin===origin);
   if(u.pathname==='/review'||u.pathname.startsWith('/review/'))return review.route(req,res,u);
   if(req.method==='GET'&&u.href===auth.protectedMetadata)return json(res,200,auth.protectedResource);
   if(req.method==='GET'&&u.href===auth.issuerMetadata)return json(res,200,auth.metadata);
   if(req.method==='GET'&&u.href===auth.issuer+'/jwks')return json(res,200,auth.jwks);
   if(req.method==='GET'&&u.pathname==='/workflow/issuer/authorize'){const next=auth.authorize(u.searchParams);res.writeHead(302,{Location:next,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}).end();return;}
   if(req.method==='POST'&&u.href===auth.issuer+'/token')return json(res,200,await auth.exchange(await readForm(req)));
   if(req.method==='POST'&&u.href===auth.issuer+'/revoke'){const q=await readForm(req);exact(q,['token','client_id']);const p=await auth.verify(q.get('token')!);if(p?.client===q.get('client_id'))auth.revoke(p!);res.writeHead(200).end();return;}
   if(u.href!==auth.resource)return json(res,404,{error:'not_found'});if(req.method!=='POST')return json(res,405,{error:'method_not_allowed'},{Allow:'POST'});
   const token=req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_.-]{1,3072})$/)?.[1];const p=token&&!req.headers.cookie?await auth.verify(token):undefined;
   if(!auth.current(p))return json(res,401,{error:'unauthorized'},{'WWW-Authenticate':'Bearer resource_metadata="'+auth.protectedMetadata+'", scope="account:read"'});
   await serveMcp(req,res,port,auth,p,qualified);
  };
  return {origin,endpoint:new URL(auth.resource),close,operator:Object.freeze({pair:review.pair,
    recordingConsent:(client:Client,id:string,recipient:'shop'|'workshop',enabled:boolean)=>{const p=auth.exactGrant(client,id);required(privacyEnabled&&db.privacy&&p.scopes.includes('calls:transcript')&&p.scopes.includes('calls:prepare'),'denied');required((recipient==='shop'||recipient==='workshop')&&typeof enabled==='boolean');return db.privacy.setRecordingConsent(p.handle,recipient,enabled);},
    deleteTranscript:(client:Client,id:string,ref:string)=>{const p=auth.exactGrant(client,id);required(privacyEnabled&&db.privacy&&p.scopes.includes('calls:transcript'),'denied');return db.privacy.deleteTranscript(p.handle,ref);},
    deleteHistory:(client:Client,id:string,ref:string)=>{const p=auth.exactGrant(client,id);required(privacyEnabled&&db.privacy&&p.scopes.includes('calls:history'),'denied');return db.privacy.deleteHistory(p.handle,ref);},
    revise:(client:Client,id:string,proposal:string,question:string,cap:number)=>db.review.revise(auth.exactGrant(client,id).handle,proposal,question,cap)})};
 }catch(e){await close();throw e;}
}
/** Stub fixture can exercise browser/link handling but can advertise only the two reads. */
export const startWorkflowFixture=(db:Owner,now=Date.now)=>localListener(db,false,now);
/** Isolated scoped profile: fixed, process-durable synthetic domain only. Never imported by ordinary CLI. */
export async function startWorkflow(root:string){
 const db=openDurableSimulation(root);try{const s=await localListener(db,true,Date.now,true);
 return {...s,operator:Object.freeze({...s.operator,worker:db.worker,control:db.control})};
 }catch(e){db.close();throw e;}
}

/** Isolated test-only loopback link harness; never imported by the ordinary CLI. */
import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { once } from "node:events";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { localhostHostValidation, localhostOriginValidation, toNodeHandler } from "@modelcontextprotocol/node";
import { FixtureAuthorization, FixtureOAuthError } from "./fixture-authorization.js";
import { FakeProjectionTransport, ScopedAccountClient } from "./scoped-account-client.js";
import { startLoopbackAccountFixture } from "./loopback-account.js";
import { makeServer } from "../server.js";
import { MAX_REQUEST_BYTES } from "../transport/http.js";

const MAX_FORM=8192;
function json(res:ServerResponse,status:number,value:unknown,headers:Record<string,string>={}){
  res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store","Pragma":"no-cache",...headers});
  res.end(JSON.stringify(value));
}
async function form(req:IncomingMessage):Promise<URLSearchParams>{
  if(req.headers["content-type"]?.split(";")[0]?.trim()!=="application/x-www-form-urlencoded")throw new FixtureOAuthError("invalid_request");
  let size=0;const chunks:Buffer[]=[];
  for await(const value of req){const c=Buffer.isBuffer(value)?value:Buffer.from(value as Uint8Array);size+=c.length;
    if(size>MAX_FORM)throw new FixtureOAuthError("invalid_request");chunks.push(c);}
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}
const defaultClock=()=>Date.parse("2026-12-01T12:01:00Z");
type LinkedFixture = {endpoint:URL;auth:FixtureAuthorization;transport:FakeProjectionTransport;http:Server;close:()=>Promise<void>};
type AccountFixture = Awaited<ReturnType<typeof startLoopbackAccountFixture>>;
export function startLinkedFixture(clock:()=>number=defaultClock):Promise<LinkedFixture>{
  return startLinkedInternal(clock,false);
}
/** Explicit opt-in end-to-end two-read profile. No change to the ordinary server or the workflow registry. */
export function startProjectedAccountFixture(clock:()=>number=defaultClock,deadlineMs=2000):Promise<LinkedFixture & {projection:AccountFixture}>{
  return startLinkedInternal(clock,true,deadlineMs);
}
function startLinkedInternal(clock:()=>number,optIn:false):Promise<LinkedFixture>;
function startLinkedInternal(clock:()=>number,optIn:true,deadlineMs:number):Promise<LinkedFixture & {projection:AccountFixture}>;
async function startLinkedInternal(clock:()=>number,optIn:boolean,deadlineMs=2000):Promise<LinkedFixture & {projection?:AccountFixture}>{
  let handle:((req:IncomingMessage,res:ServerResponse)=>Promise<void>)|undefined;
  const http=createServer({requestTimeout:8000,headersTimeout:5000,keepAliveTimeout:2000,maxHeaderSize:8192},(req,res)=>{
    if(!handle){res.writeHead(503).end();return;}
    void handle(req,res).catch(e=>{
      if(res.headersSent){res.end();return;}
      if(e instanceof FixtureOAuthError)json(res,400,{error:e.code});
      else json(res,500,{error:"fixture_unavailable"});
    });
  });
  http.setTimeout(8000,s=>s.destroy());
  http.listen(0,"127.0.0.1");await once(http,"listening");
  const address=http.address();
  if(!address||typeof address==="string"||address.address!=="127.0.0.1"){http.close();throw new Error("Unexpected bind address");}
  const origin="http://127.0.0.1:"+address.port;
  let auth:FixtureAuthorization;
  try{auth=await FixtureAuthorization.create(origin,clock);}catch(e){http.close();throw e;}
  const transport=new FakeProjectionTransport(auth);
  let projection:AccountFixture|undefined;
  try{if(optIn)projection=await startLoopbackAccountFixture(auth,transport,deadlineMs);}catch(e){http.close();throw e;}
  const hostAllowed=localhostHostValidation(),originAllowed=localhostOriginValidation();
  handle=async(req,res)=>{
    res.setHeader("Cache-Control","no-store");
    if(!hostAllowed(req,res)||!originAllowed(req,res))return;
    if(req.headers.host!==new URL(origin).host){res.writeHead(403).end();return;}
    if(!req.url||!req.url.startsWith("/")||req.url.startsWith("//")){res.writeHead(400).end();return;}
    const u=new URL(req.url,origin);
    if(u.origin!==origin){res.writeHead(400).end();return;}
    if(req.method==="GET"&&u.href===auth.resourceMetadata)return json(res,200,auth.protectedResource());
    if(req.method==="GET"&&u.href===auth.issuerMetadata)return json(res,200,auth.metadata());
    if(req.method==="GET"&&u.href===auth.jwksUri)return json(res,200,auth.publicJwks());
    if(req.method==="GET"&&u.pathname==="/fixture-issuer/authorize"){
      const next=auth.authorize(u.searchParams);res.writeHead(302,{Location:next.href,"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}).end();return;
    }
    if(req.method==="POST"&&u.href===auth.issuer+"/token")return json(res,200,await auth.exchange(await form(req)));
    if(req.method==="POST"&&u.href===auth.issuer+"/revoke"){await auth.revoke(await form(req));res.writeHead(200).end();return;}
    if(u.href!==auth.audience){res.writeHead(404).end();return;}
    if(req.method!=="POST"){res.writeHead(405,{Allow:"POST"}).end();return;}
    const authorizationHeaders=req.rawHeaders.filter((_,index)=>index%2===0&&req.rawHeaders[index]?.toLowerCase()==="authorization").length;
    const token=authorizationHeaders===1?req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_.-]{1,4096})$/i)?.[1]:undefined;
    const principal=token&&!req.headers.cookie?await auth.verifyAccessToken(token):null;
    if(!principal){
      const challenge='Bearer resource_metadata="'+auth.resourceMetadata+'", scope="account:read"'+(token?', error="invalid_token"':'');
      return json(res,401,{error:"unauthorized"},{"WWW-Authenticate":challenge});
    }
    const domain=projection?projection.forPrincipal(principal):new ScopedAccountClient(auth,principal,transport);
    const entry=createMcpHandler(()=>makeServer(domain,principal),{responseMode:"json",legacy:"reject",maxRequestBodySize:MAX_REQUEST_BYTES,onerror:()=>{},logger:{}});
    const sdk=toNodeHandler(entry,{maxRequestBodySize:MAX_REQUEST_BYTES});
    const headers={...req.headers};delete headers.authorization;delete headers.cookie;
    await sdk({method:"POST",url:"/mcp",headers,[Symbol.asyncIterator]:req[Symbol.asyncIterator].bind(req)},res);
  };
  let closing:Promise<void>|undefined;
  return {endpoint:new URL(auth.audience),auth,transport,http,...(projection?{projection}:{}),close:()=>closing??=Promise.all([
    new Promise<void>((done,fail)=>{http.close(error=>error?fail(error):done());http.closeAllConnections();}),
    projection?.close(),
  ]).then(()=>{})};
}

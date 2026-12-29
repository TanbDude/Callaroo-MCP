/** Synthetic test boundary, not a private Callaroo API client. Nothing accepts an upstream URL or bearer.
 * The only possible destination is the listener this factory itself opens on IPv4 loopback. */
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { z } from "zod/v4";
import type { DemoAccountReader, DemoPrincipal, SnapshotResult } from "../domain-client.js";
import type { FixtureAuthorization, LinkedPrincipal } from "./fixture-authorization.js";
import { accountRoute, FakeProjectionTransport, validateScopedProjection } from "./scoped-account-client.js";

const LOCAL = "127.0.0.1";
const HEADER = "x-fixture-read-ticket";
const MAX_BYTES = 4096;
const cap = 64;
const envelope = z.strictObject({
  profile: z.literal("loopback-account-fixture-v1"), requestRef: z.string().regex(/^[0-9a-f]{32}$/),
  clientId: z.string().min(1).max(100), grantVersion: z.int().positive(), projection: z.unknown(),
});
const denied = ():SnapshotResult => ({ok:false,code:"SCOPE_REQUIRED"});
const unavailable = ():SnapshotResult => ({ok:false,code:"TEMPORARILY_UNAVAILABLE"});
type Ticket = { principal: LinkedPrincipal; requestRef: string; expiresMonoMs: number };
type LoopbackAccountFixture = Readonly<{
  http: Server;
  readonly acceptedReads: number;
  forPrincipal(p: LinkedPrincipal): DemoAccountReader;
  close(): Promise<void>;
}>;
function respond(res:ServerResponse,status:number,body:unknown):void {
  const bytes=Buffer.from(JSON.stringify(body));
  res.writeHead(status,{"content-type":"application/json","content-length":bytes.length,"cache-control":"no-store","connection":"close"});
  res.end(bytes);
}
function issueRead(port:number,ticket:string,deadlineMs:number): Promise<unknown> {
  return new Promise((resolve,reject)=>{
    const fail=()=>reject(new Error("Synthetic projection unavailable"));
    // Numeric host; no DNS, proxy environment, redirect handling, user headers, cookies or upstream credentials.
    const req=request({hostname:LOCAL,port,family:4,path:accountRoute,method:"GET",agent:false,maxHeaderSize:4096,
      signal:AbortSignal.timeout(deadlineMs),headers:{[HEADER]:ticket,accept:"application/json",connection:"close"}},res=>{
      const bad=()=>{res.destroy();fail();};
      if(res.headersDistinct["content-type"]?.length!==1||res.socket.remoteAddress!==LOCAL||res.statusCode!==200||res.headers["content-type"]!=="application/json"||
         res.headers["content-encoding"]!==undefined||
         (res.headers["content-length"]!==undefined && (!/^\d+$/.test(res.headers["content-length"])||Number(res.headers["content-length"])>MAX_BYTES))){
        bad();return;
      }
      void (async()=>{
        let size=0;const chunks:Buffer[]=[];
        try {
          for await(const raw of res){const c=Buffer.from(raw);size+=c.length;if(size>MAX_BYTES){bad();return;}chunks.push(c);}
          if(!res.complete||size===0){bad();return;}
          resolve(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks,size))));
        }catch{bad();}
      })();
    });
    req.once("error",fail);req.end();
  });
}

/** Typed fixture creation; no remote host/URL/token option. The ticket is single-use, expires with the
 * request and is never the incoming access token. The authority and principal stay inside this process. */
export async function startLoopbackAccountFixture(auth:FixtureAuthorization,backend:FakeProjectionTransport,deadlineMs=2000):Promise<LoopbackAccountFixture> {
  if(!Number.isSafeInteger(deadlineMs)||deadlineMs<100||deadlineMs>5000)throw new Error("Invalid fixture timeout");
  let port=0,reads=0,inFlight=0;const tickets=new Map<string,Ticket>();
  function handle(req:IncomingMessage,res:ServerResponse){
    const keys=Object.keys(req.headers);
    if(req.socket.remoteAddress!==LOCAL||req.socket.localAddress!==LOCAL||req.headers.host!==LOCAL+":"+port||
      keys.some(k=>!["host","connection","accept",HEADER].includes(k))||
      new Set(req.rawHeaders.filter((_,i)=>i%2===0).map(k=>k.toLowerCase())).size!==req.rawHeaders.length/2){
      respond(res,403,{});return;
    }
    if(req.url!==accountRoute){respond(res,404,{});return;}
    if(req.method!=="GET"){respond(res,405,{});return;}
    const token=req.headers[HEADER], row=typeof token==="string"?tickets.get(token):undefined;
    if(!row||typeof token!=="string"){respond(res,403,{});return;}
    tickets.delete(token);
    if(performance.now()>=row.expiresMonoMs||!auth.isCurrent(row.principal)){respond(res,403,{});return;}
    try{
      reads++;
      const projection=backend.read({method:"GET",route:accountRoute,principal:row.principal});
      respond(res,200,{profile:"loopback-account-fixture-v1",requestRef:row.requestRef,clientId:row.principal.clientId,
        grantVersion:row.principal.grantVersion,projection});
    }catch{respond(res,503,{});}
  }
  const http=createServer({maxHeaderSize:4096,requestTimeout:5000,headersTimeout:5000,keepAliveTimeout:1000},handle);
  http.maxHeadersCount=0; // reject extra headers in handle, never truncate the visible set
  http.setTimeout(5000,s=>s.destroy());
  const listening=once(http,"listening");http.listen(0,LOCAL);await listening;
  const address=http.address();
  if(!address||typeof address==="string"||address.address!==LOCAL){http.close();throw new Error("Expected synthetic loopback fixture");}
  port=address.port;let closing:Promise<void>|undefined;
  return Object.freeze({http,get acceptedReads(){return reads;},forPrincipal(linked:LinkedPrincipal):DemoAccountReader {
    return Object.freeze({mode:"simulation" as const,async readAccount(principal:DemoPrincipal):Promise<SnapshotResult>{
      if(principal!==linked||!auth.isCurrent(linked))return denied();
      if(!http.listening||closing||inFlight>=cap)return unavailable();
      const token=randomBytes(32).toString("hex"),requestRef=randomBytes(16).toString("hex");
      inFlight++;tickets.set(token,{principal:linked,requestRef,expiresMonoMs:performance.now()+deadlineMs});
      try{
        const data=await issueRead(port,token,deadlineMs);
        if(!auth.isCurrent(linked))return denied();
        const v=envelope.safeParse(data);
        if(!v.success||v.data.requestRef!==requestRef||v.data.clientId!==linked.clientId||v.data.grantVersion!==linked.grantVersion)return unavailable();
        return validateScopedProjection(auth,linked,v.data.projection);
      }catch{return auth.isCurrent(linked)?unavailable():denied();}
      finally{tickets.delete(token);inFlight--;}
    }});
  },close(){return closing??=new Promise<void>((done,fail)=>{
    tickets.clear();http.close(err=>err?fail(err):done());http.closeAllConnections();
  });}});
}

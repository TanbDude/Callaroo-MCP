/** Separate synthetic operator console. Nothing accepts an external endpoint, real credential or arbitrary DB path. */
import {fileURLToPath} from 'node:url';import {join} from 'node:path';
import {mkdirSync,lstatSync,realpathSync} from 'node:fs';
import {createInterface} from 'node:readline';import {Writable} from 'node:stream';
import {startWorkflow} from './service.js';import {clients,rnd,type Client} from './issuer.js';
import {pkceChallenge} from '../auth/fixture-authorization.js';
import {initialWorkflowScopes,workflowScopes} from './workflow-contracts.js';
function privateDir(path:string){try{mkdirSync(path,{mode:0o700});}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;}
 const st=lstatSync(path);if(!st.isDirectory()||st.isSymbolicLink()||realpathSync(path)!==path||process.getuid?.()!==st.uid||(st.mode&0o777)!==0o700)throw Error('Expected an owner-only physical fixture directory');}
const question='When does the demo shop close?';
async function run(){
 if(process.argv.length!==3||process.argv[2]!=='--synthetic')throw Error('Use the explicit --synthetic opt-in');
 const project=process.cwd();if(realpathSync(project)!==project||!fileURLToPath(import.meta.url).startsWith(project+'/dist/src/workflow/'))throw Error('Run from the local built project');
 const area=join(project,'.local'),root=join(area,'synthetic-workflow-v1');privateDir(area);privateDir(root);
 const s=await startWorkflow(root);console.log('Local synthetic MCP: '+s.endpoint.href+'\nSeparate browser review: '+s.origin+'/review\nNo real calls. Ctrl-C stops this listener; the private fixture state is retained.');
 let rl:ReturnType<typeof createInterface>|undefined;
 if(process.stdin.isTTY&&process.stdout.isTTY){const silent=new Writable({write(_b,_e,cb){cb();}});rl=createInterface({input:process.stdin,output:silent,terminal:true,historySize:0});
  // The embedded sample client sends requests only to the origin returned by our own freshly bound listener.
  let token='',proposal='',proposalRev=0,op='',opRev=0,id=0,startKey='',stopKey='',grant='',historyCursor='',transcriptCursor='',connectedOp='';
  const sample=async(name:string,args:Record<string,unknown>={})=>{
   const ver='2026-07-28';const r=await fetch(s.endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(4000),headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream','MCP-Protocol-Version':ver,'Mcp-Method':'tools/call','Mcp-Name':name,Authorization:'Bearer '+token},body:JSON.stringify({id:++id,jsonrpc:'2.0',method:'tools/call',params:{name,arguments:args,_meta:{'io.modelcontextprotocol/protocolVersion':ver,'io.modelcontextprotocol/clientInfo':{name:'local-fixture-console',version:'1.0.0'},'io.modelcontextprotocol/clientCapabilities':{}}}})});
   const x=await r.json() as {result?:{isError?:boolean;structuredContent?:{data:Record<string,unknown>}}};if(!r.ok||x.result?.isError||!x.result?.structuredContent)throw Error();return x.result.structuredContent.data;
  };
  async function link(secret:string,privacy=false){if(!/^[A-Za-z0-9_-]{32,100}$/.test(secret))throw Error();
   const verifier=rnd(),state=rnd(),issuer=s.origin+'/workflow/issuer',callback=s.origin+'/workflow/client/callback',common={client_id:'wf-alpha',redirect_uri:callback,resource:s.endpoint.href};
   const q=new URLSearchParams({...common,scope:(privacy?workflowScopes:initialWorkflowScopes).join(' '),response_type:'code',state,code_challenge:pkceChallenge(verifier),code_challenge_method:'S256'});
   const a=await fetch(issuer+'/authorize?'+q,{redirect:'manual',signal:AbortSignal.timeout(4000)});if(a.status!==302)throw Error();const loc=new URL(a.headers.get('location')??'');if(loc.origin+loc.pathname!==callback||loc.searchParams.get('state')!==state||loc.searchParams.get('iss')!==issuer)throw Error();
   const r=await fetch(issuer+'/token',{method:'POST',redirect:'error',signal:AbortSignal.timeout(4000),body:new URLSearchParams({...common,grant_type:'authorization_code',code:loc.searchParams.get('code')??'',code_verifier:verifier})});if(!r.ok)throw Error();
   const v=await r.json() as {access_token:string;fixture_grant:string};s.operator.pair('wf-alpha',v.fixture_grant,secret);token=v.access_token;grant=v.fixture_grant;proposal='';proposalRev=0;op='';opRev=0;historyCursor='';transcriptCursor='';connectedOp='';
   console.log('Linked fictional alpha. '+(privacy?'History and transcript read scopes requested; capture still OFF. ':'Seven-tool grant; no transcript or history scopes. ')+'Enter the same one-time secret at /review, select Fictional shop, then type: prepare SELECTION_REF');
  }
  console.log('Local demo (input hidden): link ONE_USE_SECRET. Choose a fresh random 32–100 char base64url secret; never use a password. For nine tools use link-full SECRET (explicit optional scopes). Commands: balance, readiness, prepare SELECTION_REF, start, status, stop, result, history, transcript, history-next, transcript-next. Operator-only: fixture-consent shop on/off, fixture-connect, fixture-finish, fixture-delete-transcript OPERATION_REF, fixture-hide-history OPERATION_REF. Type help for steps.');
  let chain=Promise.resolve();rl.on('line',line=>{chain=chain.then(async()=>{const parts=line.trim().split(/\s+/);const [cmd,arg]=parts;let data:Record<string,unknown>|undefined;
    if((cmd==='link'||cmd==='link-full')&&parts.length===2){await link(arg!,cmd==='link-full');return;}
    if(cmd==='pair'&&parts.length===4&&Object.hasOwn(clients,arg!)){s.operator.pair(arg as Client,parts[2]!,parts[3]!);console.log('One-use browser pairing ready.');return;}
    if(cmd==='help'){console.log('link SECRET → open /review → select shop → prepare SELECTION_REF → review the displayed relative URL in the browser → deliberately approve/decline → start → status/stop/result. Optional link-full SECRET requests history/transcript read scopes. Separate fixture-consent shop on/off is a trusted operator decision, default off. fixture-connect supplies connected and verified fixture evidence; stop then fixture-finish supplies terminal evidence; history and transcript are scoped reads. No real audio.');return;}
    if(cmd==='prepare'&&parts.length===2){data=await sample('prepare_call',{recipientRef:arg,purpose:'one_factual_question',question,requestedMaxSeconds:60,clientRequestId:'req_'+rnd()});proposal=String(data.proposalRef);proposalRev=Number(data.revision);startKey='req_'+rnd();}
    else if(cmd==='start'&&parts.length===1&&proposal){data=await sample('start_approved_call',{proposalRef:proposal,expectedRevision:proposalRev,clientRequestId:startKey});if(op!==data.operationRef){stopKey='req_'+rnd();connectedOp='';transcriptCursor='';}op=String(data.operationRef);opRev=Number(data.operationRevision);}
    else if(cmd==='status'&&op){data=await sample('get_call_status',{operationRef:op});opRev=Number(data.operationRevision);}
    else if(cmd==='result'&&op)data=await sample('get_call_result',{operationRef:op});
    else if(cmd==='stop'&&op)data=await sample('cancel_call',{operationRef:op,expectedRevision:opRev,clientRequestId:stopKey});
    else if(cmd==='history'||cmd==='history-next'){if(cmd==='history-next'&&!historyCursor)throw Error();data=await sample('list_recent_calls',{limit:5,...(cmd==='history-next'?{cursor:historyCursor}:{})});historyCursor=typeof data.nextCursor==='string'?data.nextCursor:'';}
    else if((cmd==='transcript'||cmd==='transcript-next')&&op){if(cmd==='transcript-next'&&!transcriptCursor)throw Error();data=await sample('get_permitted_transcript',{operationRef:op,limit:1,...(cmd==='transcript-next'?{cursor:transcriptCursor}:{})});transcriptCursor=typeof data.nextCursor==='string'?data.nextCursor:'';}
    else if(cmd==='fixture-consent'&&parts.length===3&&(arg==='shop'||arg==='workshop')&&(parts[2]==='on'||parts[2]==='off')&&grant){s.operator.recordingConsent('wf-alpha',grant,arg,parts[2]==='on');console.log('Trusted local fictional transcript consent: '+parts[2]+'. This never enables real recording.');return;}
    else if(cmd==='fixture-delete-transcript'&&parts.length===2&&grant&&/^op_[A-Za-z0-9_-]{8,80}$/.test(arg!)){s.operator.deleteTranscript('wf-alpha',grant,arg!);console.log('Synthetic transcript deleted or withheld. Accounting is unchanged.');return;}
    else if(cmd==='fixture-hide-history'&&parts.length===2&&grant&&/^op_[A-Za-z0-9_-]{8,80}$/.test(arg!)){s.operator.deleteHistory('wf-alpha',grant,arg!);console.log('Synthetic history entry hidden. Accounting and recovery are unchanged.');return;}
    else if(cmd==='balance')data=await sample('get_calling_balance');
    else if(cmd==='readiness')data=await sample('get_account_readiness');
    else if(cmd==='fixture-recover-stop'&&parts.length===2&&/^op_[A-Za-z0-9_-]{8,80}$/.test(arg!)){const held=s.operator.worker.emergencyStop(arg!);console.log('Exact synthetic operator stop:',held,'. A pending state awaits terminal evidence.');return;}
    else if((cmd==='fixture-connect'||cmd==='fixture-finish')&&op){if(connectedOp!==op){const state=s.operator.worker.dispatch(op);if(state!=='dispatching')throw Error();s.operator.worker.event(op,{seq:1,kind:'connected'});s.operator.worker.event(op,{seq:2,kind:'verified_answer'});connectedOp=op;}if(cmd==='fixture-connect'){console.log('Connected and verified fictional evidence applied. Use status and optionally stop.');return;}s.operator.worker.event(op,{seq:3,kind:'ended',seconds:25});console.log('Fictional evidence applied; use result and balance.');return;}
    else throw Error();
    if(data)console.log('Simulation:',JSON.stringify(data));
   }).catch(()=>{console.error('Command refused. Check the exact command, current fixture grant, selection and review. No automatic retry.');});});
 }
 const stop=()=>{rl?.close();void s.close().catch(()=>{process.exitCode=1;});};rl?.on('SIGINT',stop);process.once('SIGINT',stop);process.once('SIGTERM',stop);
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1])run().catch(()=>{console.error('Synthetic workflow could not start. Check explicit opt-in, project directory and private state permissions.');process.exitCode=1;});

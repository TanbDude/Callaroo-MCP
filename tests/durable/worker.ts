import {openDurableSimulation} from '../../src/simulation/durable.js';
import {writeSync,readSync} from 'node:fs';
const [root,job,ref,phase]=process.argv.slice(2);if(!root||!job||!ref)throw Error('Missing worker arguments');
let armed=false;
const say=(v:unknown)=>writeSync(1,JSON.stringify(v)+'\n');
const sim=openDurableSimulation(root,{testCommitHook(stage){if(armed&&stage===phase){armed=false;say({barrier:stage,pid:process.pid});if(job.startsWith('crash-')){const b=Buffer.alloc(1);readSync(0,b,0,1,null);}else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,300);}}});
try{
 if(job==='crash-start'){
  const h=sim.beginIssuer().link('alpha',['calls:prepare','calls:start','calls:read','calls:stop','account:read']);
  const selection=sim.review.select(h,'shop');const p=sim.commands.prepare(h,{recipientRef:selection,question:'When does the demo shop close?',purpose:'one_factual_question',clientRequestId:'req_fixture_crashdraft'});
  sim.review.approve(h,sim.review.open(h,p.data.proposalRef).handle);armed=true;
  sim.commands.start(h,{proposalRef:p.data.proposalRef,expectedRevision:p.data.revision,clientRequestId:'req_fixture_crashstart'});
 }else{
  if(job==='wait-dispatch'){say({ready:true,pid:process.pid});readSync(0,Buffer.alloc(1),0,1,null);}
  armed=true;let result;
  if(job==='dispatch'||job==='wait-dispatch'||job==='crash-dispatch')result=sim.worker.dispatch(ref,'lost_ack');
  else if(job==='stop')result=sim.worker.emergencyStop(ref);
  else if(job==='end')result=sim.worker.event(ref,{seq:23,kind:'ended',seconds:21});
  else throw Error('Unknown worker');say({result,pid:process.pid});
 }
}finally{sim.close();}

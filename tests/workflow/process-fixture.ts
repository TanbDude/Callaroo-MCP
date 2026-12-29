/** Child for actual OS restart acceptance. IPC only, no callback/worker control route. */
import {startWorkflow} from '../../src/workflow/service.js';
import type {Client} from '../../src/workflow/issuer.js';
if(!process.send||process.argv.length!==3)throw Error('Requires parent fixture IPC');
const s=await startWorkflow(process.argv[2]!);process.send({origin:s.origin});
process.on('message',async(raw:unknown)=>{try{
 const q=raw as {cmd:string;ref:string;client:Client;id:string};
 switch(q.cmd){
 case 'pair':process.send!({value:s.operator.pair(q.client,q.id)});break;
 case 'unknown':process.send!({value:s.operator.worker.dispatch(q.ref,'lost_ack')});break;
 case 'recover':{s.operator.worker.emergencyStop(q.ref);s.operator.worker.event(q.ref,{seq:1,kind:'connected'});s.operator.worker.event(q.ref,{seq:2,kind:'ended',seconds:21});const x=s.operator.control.snapshot('alpha');process.send!({value:{dispatches:x.dispatches,stops:x.stops,available:x.funds.availableSeconds,held:x.funds.reservedSeconds}});break;}
 case 'close':await s.close();process.send!({value:true},()=>process.disconnect());break;
 default:throw Error();
 }
 }catch{process.send!({error:'fixture_failed'});}
});

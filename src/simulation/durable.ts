import {createSimulation,SimulationRefusal,type Persona,type ExternalScope} from './lab.js';
import {LocalStateStore} from './storage.js';
/** Dedicated canonical 0700 directory; supply a fresh, empty fixture directory only for deliberate initialization. */
export function openDurableSimulation(root:string,options:{testCommitHook?:(phase:'before_commit'|'after_commit')=>void;testMigrationHook?:(phase:'before_commit'|'after_commit')=>void}={}){
 const store=new LocalStateStore(root,options.testCommitHook,options.testMigrationHook),lab=createSimulation(store);
 return Object.freeze({commands:lab.commands,review:lab.review,worker:lab.worker,control:lab.control,privacy:lab.privacy,account:lab.account,operationRevision:lab.operationRevision,
  beginIssuer(){const epoch=lab.rotate();return Object.freeze({link(persona:Persona,scopes:readonly ExternalScope[],ttlSeconds=120){if(!Number.isInteger(ttlSeconds)||ttlSeconds<1||ttlSeconds>300)throw new SimulationRefusal('INVALID_INPUT');return lab.link(epoch,persona,scopes,ttlSeconds);},revoke(persona:Persona){lab.unlink(epoch,persona);}});},
  close(){store.close();}
 });
}
export type DurableSimulation=ReturnType<typeof openDurableSimulation>;

/** Reproducibility check using a verified *local* source snapshot and already installed deps.
 * Does not install, fetch, deploy or use a user npm configuration.
 */
import assert from 'node:assert/strict';
import {cp,lstat,mkdtemp,mkdir,readFile,readdir,readlink,realpath,rm,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';import {tmpdir} from 'node:os';
import {resolve,dirname,join,relative,sep} from 'node:path';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {verifyReview} from './source-review.js';import {hostPreflight} from './host-review.js';
const exec=promisify(execFile);
type Inventory={files:number,links:number,bytes:number,digest:string};
async function inventory(root:string):Promise<Inventory>{
 const canonical=await realpath(root);assert.equal(root,canonical);const hash=createHash('sha256');let files=0,links=0,bytes=0;
 async function walk(base:string){for(const name of (await readdir(base)).sort()){const p=join(base,name),s=await lstat(p),rel=relative(root,p);
  if(s.isSymbolicLink()){const target=await realpath(p);assert.ok(target.startsWith(root+sep),'module link escapes copied tree');hash.update(JSON.stringify(['link',rel,await readlink(p)])+'\n');links++;}
  else if(s.isDirectory())await walk(p);
  else if(s.isFile()){const b=await readFile(p);assert.equal(b.length,s.size);hash.update(JSON.stringify(['file',rel,s.mode&0o777,s.size,createHash('sha256').update(b).digest('hex')])+'\n');bytes+=b.length;files++;}
  else throw Error('unexpected module entry');
 }}await walk(root);return {files,links,bytes,digest:hash.digest('hex')};
}
export async function cleanReview(root:string,id:string,digest:string){
 const receipt=await verifyReview(root,id,digest);assert.equal(receipt.format,5,'historical source snapshots need their own previous source review');
 const pinned=join(root,'.local',id,'source'),version=(await readFile(join(pinned,'.nvmrc'),'utf8')).trim();assert.equal(process.versions.node,version,'Use the pinned Node version before reproducing');
 const work=await mkdtemp(join(await realpath(tmpdir()),'callaroo-clean-review-'));
 try{
  const home=join(work,'home'),tmp=join(work,'tmp'),copy=join(work,'project');await mkdir(home,{mode:0o700});await mkdir(tmp,{mode:0o700});
  await cp(pinned,copy,{recursive:true,errorOnExist:true,force:false});const sourceNames=await readdir(copy);for(const p of ['node_modules','dist','private-notes','.local','.git'])assert.ok(!sourceNames.includes(p),'source snapshot is not clean');
  const modules=join(root,'node_modules'),before=await inventory(modules);
  await cp(modules,join(copy,'node_modules'),{recursive:true,dereference:false,verbatimSymlinks:true,errorOnExist:true,force:false});
  assert.deepEqual(await inventory(join(copy,'node_modules')),before,'installed dependency copy mismatch');
  const userconfig=join(home,'empty-user-npmrc'),globalconfig=join(home,'empty-global-npmrc');await writeFile(userconfig,'',{mode:0o600,flag:'wx'});await writeFile(globalconfig,'',{mode:0o600,flag:'wx'});
  const npm=join(dirname(process.execPath),'npm');const env={HOME:home,TMPDIR:tmp,PATH:dirname(process.execPath)+':/usr/bin:/bin',npm_config_offline:'true',npm_config_update_notifier:'false',npm_config_audit:'false',npm_config_fund:'false',npm_config_userconfig:userconfig,npm_config_globalconfig:globalconfig};
  const run=async(executable:string,args:string[])=>await exec(executable,args,{cwd:copy,env,encoding:'utf8',timeout:180_000,maxBuffer:2*1024*1024});
  // Use the pinned toolchain; these are known local scripts from the reviewed source.
  for(const script of ['typecheck','typecheck:catalog'] as const)await run(npm,['run',script]);
  for(const script of ['doctor','lint','format:check'])await run(npm,['run',script]);
  const result=await run(npm,['test']);const count=Number(result.stdout.match(/(?:^|\n)ℹ tests ([0-9]+)\n/)?.[1]);
  assert.ok(result.stdout.includes('real HTTP SDK discovery has exactly the two scoped read-only descriptors'),
    'authenticated adapter wire test omitted from current review');
  assert.ok(Number.isInteger(count)&&count>=106,'unexpected test count');assert.ok(result.stdout.includes('ℹ pass '+count+'\n'));
  for(const n of ['fail','cancelled','skipped','todo'])assert.ok(result.stdout.includes('ℹ '+n+' 0\n'),'incomplete local suite');
  const catalog=JSON.parse((await run(process.execPath,['catalog/preflight.ts'])).stdout);assert.equal(catalog.releaseEligible,false);
  assert.equal((await hostPreflight(copy)).releaseEligible,false);
  const demo=await run(process.execPath,['dist/src/simulation/demo.js']);assert.ok(demo.stdout.includes('"dispatches": 1')&&demo.stdout.includes('"stops": 1'));
  await verifyReview(root,id,digest);return {sourceManifest:digest,files:receipt.files,modules:before,tests:count,skipped:0,failed:0,typechecks:2,doctor:true,staticLint:true,maintenanceFormat:true,documentationPreflight:true,localHostPreflight:true,offlineLifecycle:true,releaseEligible:false};
 }finally{await rm(work,{recursive:true,force:true});}
}
try{const [id,digest,...rest]=process.argv.slice(2);assert.ok(id&&digest&&!rest.length,'usage: local source-folder-id manifest-sha256');
 console.log(JSON.stringify(await cleanReview(resolve(process.cwd()),id,digest),null,2));
}catch{console.error('Clean local review did not qualify. Check the source digest, installed pinned Node/modules, and local tests. No package was installed or published.');process.exitCode=1;}

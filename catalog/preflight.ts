/**
 * Offline, read-only documentation preflight. It builds no archive, signs nothing,
 * and never stages the project tree, runs npm lifecycle scripts or contacts a registry.
 */
import {lstat,readFile,realpath,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {makeCatalog} from './contracts.ts';

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const sha=(s:Uint8Array|string)=>createHash('sha256').update(s).digest('hex');
const expectedNames=['TOOL_CONTRACTS.md','tool-contracts.v1.json'].sort();
async function safeDir(path:string) {
 const s=await lstat(path);
 assert.ok(s.isDirectory() && !s.isSymbolicLink() && await realpath(path)===resolve(path),'Only an actual local directory is allowed');
}
async function readRegular(dir:string,name:string){
 await safeDir(dir);
 const p=resolve(dir,name),st=await lstat(p);
 assert.ok(st.isFile()&&!st.isSymbolicLink() && st.size>0 && st.size<=1024*1024,'Expected bounded regular local file');
 return readFile(p);
}
export async function preflight(stage?:string) {
 const packageFile=JSON.parse((await readRegular(root,'package.json')).toString());
 const lock=JSON.parse((await readRegular(root,'package-lock.json')).toString());
 assert.equal(packageFile.private,true,'npm publication must remain disabled');
 assert.equal(lock.name,packageFile.name); assert.equal(lock.version,packageFile.version);
 assert.equal(lock.packages[''].name,packageFile.name); assert.equal(lock.packages[''].version,packageFile.version);
 for (const k of ['dependencies','devDependencies']) {
  assert.deepEqual(lock.packages[''][k],packageFile[k],'Manifest differs from lock');
  for (const [dep,ver] of Object.entries(packageFile[k]||{})) {
   assert.match(dep,/^(?:@[a-z0-9-.]+\/)?[a-z0-9-]+$/);
   assert.equal(typeof ver,'string');assert.match(String(ver),/^\d+\.\d+\.\d+$/,'Direct packages must be exactly pinned');
   const row=lock.packages['node_modules/'+dep];
   assert.equal(row?.version,ver);assert.match(row.integrity,/^sha512-[A-Za-z0-9+/]+=*$/);
   const installed=JSON.parse((await readRegular(resolve(root,'node_modules',dep),'package.json')).toString());
   assert.equal(installed.version,ver,'Installed package differs from lock');
  }
 }
 const catalog=makeCatalog();
 const expected:Record<string,Buffer>={'TOOL_CONTRACTS.md':await readRegular(resolve(root,'docs'),'TOOL_CONTRACTS.md'),
  'tool-contracts.v1.json':Buffer.from(JSON.stringify(catalog,null,2)+'\n')};
 const golden=await readRegular(resolve(root,'catalog'),'tool-contracts.v1.json');
 assert.ok(golden.equals(expected['tool-contracts.v1.json']!),'Golden schema mismatch; review the contract diff');
 const doc=expected['TOOL_CONTRACTS.md']!.toString();
 for (const t of catalog.tools) assert.ok(doc.includes('`'+t.name+'`'),'Run guide missing a tool');
 if(stage!==undefined) {
  await safeDir(resolve(stage));
  assert.deepEqual((await readdir(stage)).sort(),expectedNames,'Review packet must contain exactly its two allowlisted files');
  for(const name of expectedNames) assert.ok((await readRegular(resolve(stage),name)).equals(expected[name]!),'Review packet changed');
 }
 return {profile:'local-documentation-only',releaseEligible:false,npmPrivate:true,toolCount:catalog.tools.length,
  simulationRegistered:catalog.tools.filter(t=>t.gate==='mock-only').length,
  withheld:catalog.tools.filter(t=>t.gate==='withheld').length,deferred:catalog.tools.filter(t=>t.gate==='deferred').length,
  artifacts:expectedNames.map(name=>({name,sha256:sha(expected[name]!)})),archiveCreated:false,stagedPacketChecked:stage!==undefined};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const a=process.argv.slice(2);assert.ok(a.length===0 || (a.length===2 && a[0]==='--check-stage'),'Usage: node catalog/preflight.ts [--check-stage <local-docs-directory>]');
  console.log(JSON.stringify(await preflight(a[1]),null,2));
 }catch{
  console.error('Local preflight failed: package, lock, contracts, or review-packet allowlist mismatch. Nothing was published.');process.exitCode=1;
 }
}

/** Local source snapshot, never an npm package or submission.
 * Requires an honest local OS/single-owner directory. Relative to a separately pinned MANIFEST digest.
 * Unknown root entries are never opened. New files within reviewed namespaces fail closed.
 */
import assert from 'node:assert/strict';
import {constants} from 'node:fs';
import {lstat,open,readdir,realpath,mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {dirname,resolve,join,isAbsolute,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {validateLocalHost,parseLocalManifest} from './host-review.js';
const legacyFiles=Object.freeze([
  ".nvmrc",
  "catalog/contracts.test.ts",
  "catalog/contracts.ts",
  "catalog/future.ts",
  "catalog/parity.test.ts",
  "catalog/preflight.ts",
  "catalog/simulation-parity.test.ts",
  "catalog/tool-contracts.v1.json",
  "catalog/workflow-parity.test.ts",
  "docs/LOCAL_ACCEPTANCE.md",
  "docs/LOCAL_WORKFLOW.md",
  "docs/SYNTHETIC_CALL_LAB.md",
  "docs/TOOL_CONTRACTS.md",
  "package-lock.json",
  "package.json",
  "src/auth/fixture-authorization.ts",
  "src/auth/fixture-http.ts",
  "src/auth/scoped-account-client.ts",
  "src/cli.ts",
  "src/contracts/v1.ts",
  "src/domain-client.ts",
  "src/registry.ts",
  "src/release/source-review.ts",
  "src/server.ts",
  "src/simulation/demo.ts",
  "src/simulation/durable.ts",
  "src/simulation/lab.ts",
  "src/simulation/state-codec.ts",
  "src/simulation/storage.ts",
  "src/testing/fake-domain.ts",
  "src/tools/account.ts",
  "src/transport/http.ts",
  "src/workflow/cli.ts",
  "src/workflow/issuer.ts",
  "src/workflow/protocol.ts",
  "src/workflow/review.ts",
  "src/workflow/service.ts",
  "src/workflow/workflow-contracts.ts",
  "tests/auth/linked.test.ts",
  "tests/core/account.test.ts",
  "tests/core/http.test.ts",
  "tests/durable/state.test.ts",
  "tests/durable/worker.ts",
  "tests/release/acceptance.test.ts",
  "tests/release/guard.test.ts",
  "tests/simulation/lab.test.ts",
  "tests/workflow/durability-review.test.ts",
  "tests/workflow/process-fixture.ts",
  "tests/workflow/workflow.test.ts",
  "tsconfig.json"
]);
/** Versions 1/2 remain verifiable as historical snapshots. V2 added reviewed source and manifests; v3 also closes optional raw npm pack content. */
const v23Files=Object.freeze([...legacyFiles,...[".gitignore","README.md","plugin.json","mcp.json","src/release/host-review.ts","src/release/clean-review.ts","tests/release/host-review.test.ts","src/simulation/privacy-state.ts","tests/durable/privacy.test.ts","src/workflow/review-view.ts"]].sort());
/** v4: read-only account transport, safer presentation, local archive and maintainer verification. */
const v4Files=Object.freeze([...v23Files,...[".env.example", "CONTRIBUTING.md", "SECURITY.md", "docs/DEPENDENCIES.md", "docs/LOCAL_MANIFEST_ARCHIVE.md", "scripts/maintain.mjs", "src/auth/loopback-account.ts", "src/release/local-archive.ts", "src/workflow/presentation.ts", "tests/auth/loopback-account.test.ts", "tests/release/local-archive.test.ts", "tests/release/maintainer.test.ts", "tests/workflow/presentation.test.ts"]].sort());

/** V5 adds only the separately opted-in authenticated profile, docs and verification. */
export const files=Object.freeze([...v4Files,"src/authenticated/adapter.ts","src/authenticated/contract.ts","docs/AUTHENTICATED_READS.md","tests/core/authenticated-adapter.test.ts"].sort());

type Row={path:string,size:number,sha256:string};
const sum=(s:string|Uint8Array)=>createHash('sha256').update(s).digest('hex');
const max=768*1024;
function valid(p:string){if(p==='.env.example')return true;return !isAbsolute(p)&&p.split('/').every(c=>c==='.nvmrc'||c==='.gitignore'||/^[0-9A-Za-z][0-9A-Za-z._-]*$/.test(c));}
assert.ok(new Set(files).size===files.length&&files.every(valid));
const dirsFor=(paths:readonly string[])=>new Set(paths.flatMap(f=>f.split('/').slice(0,-1).map((_,i)=>f.split('/').slice(0,i+1).join('/'))));
async function dir(p:string,owner=false){const s=await lstat(p);assert.ok(s.isDirectory()&&!s.isSymbolicLink()&&await realpath(p)===p,'not a physical directory');if(owner)assert.ok(s.uid===process.getuid?.()&&(s.mode&0o077)===0,'directory must be owner-private');}
async function bytes(root:string,rel:string,privateStage=false){assert.ok(valid(rel));await dir(root);let base=root;for(const c of rel.split('/').slice(0,-1)){base=join(base,c);await dir(base);}
 const fd=await open(join(root,rel),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{const s=await fd.stat();assert.ok(s.isFile()&&s.nlink===1&&s.size>0&&s.size<=max,'expected bounded regular file');if(privateStage)assert.ok(s.uid===process.getuid?.()&&(s.mode&0o777)===0o600,'stage file is not private');
 const b=Buffer.alloc(s.size+1);let n=0;while(n<b.length){const r=await fd.read(b,n,b.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead;}const end=await fd.stat();assert.ok(n===s.size&&s.size===end.size&&s.mtimeMs===end.mtimeMs,'source changed');return b.subarray(0,n);
 }finally{await fd.close();}}
// Kept independent of the npm project being inspected: only reviewed explicit task names are admissible.
const allowedTasks = new Set([
  'build', 'ci:local', 'demo:workflow', 'deps:inventory', 'doctor',
  'format:check', 'lint', 'review:archive:build', 'review:archive:inspect', 'review:clean',
  'review:host', 'review:source', 'start', 'test', 'test:auth',
  'test:catalog', 'test:core', 'test:durable', 'test:release', 'test:simulation',
  'test:workflow', 'typecheck', 'typecheck:catalog',
]);
export function assertReviewedNpmTasks(tasks:unknown){
 assert.ok(tasks!==null&&typeof tasks==='object'&&!Array.isArray(tasks),'expected npm task map');
 for(const key of Object.keys(tasks))assert.ok(allowedTasks.has(key),'unreviewed npm task');
}
function safeText(name:string,b:Buffer){const s=new TextDecoder('utf-8',{fatal:true}).decode(b);assert.ok(!s.includes('\0'),'binary source not admitted');
 const denied=[/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/,/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{18,}/,/\b(?:sk_(?:live|test)_|gh[pousr]_|sk-proj-)[A-Za-z0-9_-]{20,}/,/\/(?:Users|home)\/[a-zA-Z0-9_-]+\//,/\b(?:wf_review|callaroo_session|review_session)=[A-Za-z0-9_%-]{24,}/i];
 assert.ok(!denied.some(re=>re.test(s)),'candidate needs manual review: '+name);
 if(name==='.env.example')assert.ok(s.split('\n').every(line=>line===''||line.startsWith('# '))&&!s.includes('='),'environment example must be comments only');
 if(name==='package.json'){const p=JSON.parse(s);assert.equal(p.private,true);assert.equal(p.publishConfig,undefined);assertReviewedNpmTasks(p.scripts);}
}
async function census(root:string,source:boolean,paths:readonly string[]){const dirs=dirsFor(paths);let seen:string[]=[];async function walk(d:string){const full=join(root,d);await dir(full,!source);for(const e of await readdir(full,{withFileTypes:true})){const f=d?d+'/'+e.name:e.name;
 if(!d&&source&&!paths.includes(f)&&!dirs.has(f))continue;
 if(e.isDirectory()){assert.ok(dirs.has(f),'unexpected subtree');await walk(f);}else{assert.ok(paths.includes(f)&&e.isFile()&&!e.isSymbolicLink(),'unexpected candidate entry');seen.push(f);}}}
 await walk('');assert.deepEqual(seen.sort(),paths,'candidate is missing allowlisted files');}
export async function inspect(root:string,stage=false,version:1|2|3|4|5=5){root=resolve(root);const paths=version===1?legacyFiles:version<4?v23Files:version===4?v4Files:files;await census(root,!stage,paths);const rows:Row[]=[];let plugin:unknown,mcp:unknown,npmPackage:any,npmLock:any;
 for(const path of paths){const b=await bytes(root,path,stage);safeText(path,b);if(path==='plugin.json')plugin=parseLocalManifest(b);if(path==='mcp.json')mcp=parseLocalManifest(b);if(path==='package.json')npmPackage=JSON.parse(b.toString());if(path==='package-lock.json'&&version!==1)npmLock=JSON.parse(b.toString());rows.push({path,size:b.length,sha256:sum(b)});}
 if(version!==1){validateLocalHost(plugin,mcp);assert.equal(npmPackage.license,'UNLICENSED','No public package license is approved');assert.equal(npmLock.packages[''].license,'UNLICENSED','Lock root metadata differs');for(const k of ['dependencies','devDependencies'])assert.deepEqual(npmLock.packages[''][k],npmPackage[k],'Manifest/lock differs');}
 if(version>=3){assert.deepEqual(npmPackage.files,[],'Raw npm pack must omit optional content');for(const k of ['main','module','bin','exports','man','directories','bundleDependencies','bundledDependencies','browser'])assert.equal(npmPackage[k],undefined,'Unsupported pack entry: '+k);}
 if(version>=4)assert.deepEqual(npmLock.packages[''].engines,npmPackage.engines,'Engine pins differ');
 return rows;}
const manifest=(files:Row[],format:1|2|3|4|5=5)=>JSON.stringify({format,purpose:format===5?'local-source-review':'local-simulation-source-review',releaseEligible:false,files},null,2)+'\n';
async function local(root:string,create=false){await dir(root);const p=join(root,'.local');if(create)await mkdir(p,{recursive:true,mode:0o700});await dir(p,true);return p;}
export async function createReview(root:string){root=resolve(root);const before=await inspect(root),out=await mkdtemp(join(await local(root,true),'source-review-'));await dir(out,true);const stage=join(out,'source');await mkdir(stage,{mode:0o700});
 for(const row of before){const b=await bytes(root,row.path);assert.equal(sum(b),row.sha256,'source changed');const dst=join(stage,row.path);await mkdir(dirname(dst),{recursive:true,mode:0o700});await writeFile(dst,b,{mode:0o600,flag:'wx'});}
 const checked=await inspect(stage,true);assert.deepEqual(checked,before);const m=manifest(checked);await writeFile(join(out,'MANIFEST.json'),m,{mode:0o600,flag:'wx'});return {folder:basename(out),files:before.length,bytes:before.reduce((s,x)=>s+x.size,0),sha256:sum(m),format:5,releaseEligible:false};}
export async function verifyReview(root:string,id:string,digest:string){assert.match(id,/^source-review-[A-Za-z0-9]{6}$/);assert.match(digest,/^[a-f0-9]{64}$/);
 const out=join(await local(resolve(root)),id);await dir(out,true);assert.deepEqual((await readdir(out)).sort(),['MANIFEST.json','source']);const b=await bytes(out,'MANIFEST.json',true);assert.equal(sum(b),digest,'manifest digest differs');const format:unknown=JSON.parse(b.toString()).format;assert.ok(format===1||format===2||format===3||format===4||format===5,'unrecognized source snapshot');const rows=await inspect(join(out,'source'),true,format);assert.equal(manifest(rows,format),b.toString(),'staged bytes differ');return {files:rows.length,sha256:digest,format,historical:format!==5,releaseEligible:false};}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){try{const [mode,id,digest,...rest]=process.argv.slice(2);assert.ok(!rest.length);
 const v=mode==='create'&&!id&&!digest?await createReview(process.cwd()):mode==='verify'&&id&&digest?await verifyReview(process.cwd(),id,digest):undefined;assert.ok(v,'usage: create | verify <folder-id> <manifest-sha256>');console.log(JSON.stringify(v));}
 catch(error){console.error('Local review refused; no upload. '+(error instanceof Error?error.message.split('\n')[0]:'invalid inputs'));process.exitCode=1;}}

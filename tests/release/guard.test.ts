import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,writeFile,readFile,rename,mkdir,rm,symlink,link,chmod,stat,realpath} from 'node:fs/promises';
import {join,dirname} from 'node:path';import {tmpdir} from 'node:os';
import {files,createReview,verifyReview,inspect} from '../../src/release/source-review.js';
async function fixture(){const plug=await readFile('plugin.json'),mcp=await readFile('mcp.json');const base=await mkdtemp(join(await realpath(tmpdir()),'callaroo-source-check-'));for(const p of files){await mkdir(dirname(join(base,p)),{recursive:true});await writeFile(join(base,p),p==='package.json'?JSON.stringify({private:true,license:'UNLICENSED',files:[],scripts:{}}):p==='package-lock.json'?JSON.stringify({packages:{'':{license:'UNLICENSED'}}}):p==='.env.example'?'# fictional example only\n':p==='plugin.json'?plug:p==='mcp.json'?mcp:'safe plain fixture\n');}return base;}
test('review stages only explicit files; identical reviewable bytes yield identical manifests regardless of private root notes',async t=>{
 const r=await fixture();t.after(()=>rm(r,{recursive:true,force:true}));await mkdir(join(r,'private-notes'));await writeFile(join(r,'private-notes','canary.txt'),'not for export');
 const a=await createReview(r),b=await createReview(r);assert.notEqual(a.folder,b.folder);assert.equal(a.sha256,b.sha256);assert.equal(a.files,files.length);
 assert.equal((await verifyReview(r,a.folder,a.sha256)).releaseEligible,false);assert.ok(!(await readFile(join(r,'.local',a.folder,'MANIFEST.json'),'utf8')).includes('canary'));
 assert.equal((await stat(join(r,'.local',a.folder,'source','package.json'))).mode&0o777,0o600);
});
test('review refuses changed, missing and surplus stage entries or an unpinned receipt',async t=>{
 const r=await fixture();t.after(()=>rm(r,{recursive:true,force:true}));const o=await createReview(r),s=join(r,'.local',o.folder,'source');
 await assert.rejects(verifyReview(r,'../source-review-fake',o.sha256));await assert.rejects(verifyReview(r,o.folder,'0'.repeat(64)));
 await writeFile(join(s,'extra.log'),'x');await assert.rejects(verifyReview(r,o.folder,o.sha256));await rm(join(s,'extra.log'));
 await writeFile(join(s,'tsconfig.json'),'x');await assert.rejects(verifyReview(r,o.folder,o.sha256));await rm(join(s,'tsconfig.json'));await assert.rejects(verifyReview(r,o.folder,o.sha256));
});
test('review refuses surprise nested content, linked or oversized files and synthetic credential canaries',async t=>{
 const r=await fixture();t.after(()=>rm(r,{recursive:true,force:true}));const p=join(r,'src','cli.ts');
 await writeFile(join(r,'src','canary.sqlite'),'local-only');await assert.rejects(inspect(r));await rm(join(r,'src','canary.sqlite'));
 await rename(p,join(r,'original'));await symlink(join(r,'original'),p);await assert.rejects(inspect(r));await rm(p);
 await link(join(r,'original'),p);await assert.rejects(inspect(r));await rm(p);
 await writeFile(p,Buffer.alloc(769*1024,65));await assert.rejects(inspect(r));await writeFile(p,['gh','p_', 'X'.repeat(32)].join(''));await assert.rejects(inspect(r));
 await writeFile(p,['wf_','review=', 'X'.repeat(32)].join(''));await assert.rejects(inspect(r));
});
test('review refuses linked source directories and nonprivate staging parent',async t=>{
 const r=await fixture();t.after(()=>rm(r,{recursive:true,force:true}));await rename(join(r,'docs'),join(r,'not-in-tree'));await symlink(join(r,'not-in-tree'),join(r,'docs'));await assert.rejects(inspect(r));
 await rm(join(r,'docs'));await rename(join(r,'not-in-tree'),join(r,'docs'));await mkdir(join(r,'.local'));await chmod(join(r,'.local'),0o755);await assert.rejects(createReview(r));
});
test('current source review admits only local manifest pair and preserves private root exclusions',async t=>{
 const r=await fixture();t.after(()=>rm(r,{recursive:true,force:true}));
 for(const p of ['plan.md','.env','private-audit-DO-NOT-PUBLISH.md'])await writeFile(join(r,p),'fictional private canary');
 const good=await createReview(r),stage=join(r,'.local',good.folder,'source');
 assert.equal(good.format,5);assert.equal((await verifyReview(r,good.folder,good.sha256)).historical,false);
 assert.ok(!(await readFile(join(r,'.local',good.folder,'MANIFEST.json'),'utf8')).includes('private-audit'));
 assert.equal((await stat(join(stage,'plugin.json'))).mode&0o777,0o600);
 await chmod(join(stage,'mcp.json'),0o644);await assert.rejects(verifyReview(r,good.folder,good.sha256));await chmod(join(stage,'mcp.json'),0o600);
 const m=JSON.parse(await readFile(join(r,'mcp.json'),'utf8'));m.mcpServers['callaroo-local-readonly'].url='https://example.invalid/mcp';
 await writeFile(join(r,'mcp.json'),JSON.stringify(m));await assert.rejects(inspect(r));await assert.rejects(createReview(r));
});

test('current source review refuses a licensing grant or divergent root lock metadata',async t=>{
 const r=await fixture();t.after(()=>rm(r,{recursive:true,force:true}));
 const pkg=JSON.parse(await readFile(join(r,'package.json'),'utf8'));await writeFile(join(r,'package.json'),JSON.stringify({...pkg,license:'MIT'}));await assert.rejects(inspect(r));
 await writeFile(join(r,'package.json'),JSON.stringify(pkg));const lock=JSON.parse(await readFile(join(r,'package-lock.json'),'utf8'));lock.packages[''].license='ISC';await writeFile(join(r,'package-lock.json'),JSON.stringify(lock));await assert.rejects(inspect(r));
});

test('current private source review forbids optional npm pack files and public/import entrypoints',async t=>{
 const r=await fixture();t.after(()=>rm(r,{recursive:true,force:true}));const p=join(r,'package.json'),base=JSON.parse(await readFile(p,'utf8'));
 for(const patch of [{files:['docs']},{files:undefined},{main:'dist/src/server.js'},{module:'dist/src/server.js'},{exports:{'.':'./dist/src/server.js'}},{bin:{sample:'./src/cli.ts'}},{bundleDependencies:['zod']},{bundledDependencies:true},{directories:{bin:'src'}},{man:'docs/example.1'}]){
  await writeFile(p,JSON.stringify({...base,...patch}));await assert.rejects(inspect(r),'must fail a nonreviewed pack manifest');}
 await writeFile(p,JSON.stringify(base));assert.equal((await inspect(r)).length,files.length);
});

test('pre-push ignore rules keep synthetic state, recordings and private research out of naive staging',async t=>{
 const r=await mkdtemp(join(await realpath(tmpdir()),'callaroo-ignore-check-'));
 t.after(()=>rm(r,{recursive:true,force:true}));
 const {execFile}=await import('node:child_process'),{promisify}=await import('node:util');
 const exec=promisify(execFile);
 const git=(args:string[])=>exec('git',args,{cwd:r,env:{PATH:process.env.PATH,HOME:r,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_OPTIONAL_LOCKS:'0'},timeout:10000});
 try{await git(['--version']);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT'){t.skip('Git unavailable for the optional disposable staging simulation');return;}throw e;}
 await git(['-c','init.defaultBranch=fictional','init','--quiet','--template=','.']);
 await writeFile(join(r,'.gitignore'),await readFile('.gitignore'));
 const privatePaths=['demo.db','fixtures/demo.sqlite','demo.sqlite3','db-wal','state.sqlite-shm','store.db-journal','private-notes/check.md','.local/state.sqlite','.env.local','plan.md','plan-resch.md','fixtures/demo.m4a','fixtures/sound.wav','fixtures/demo.webm'];
 const intentional=['.env.example','README.md','arbitrary-unreviewed-note.md'];
 for(const p of [...privatePaths,...intentional]){await mkdir(dirname(join(r,p)),{recursive:true});await writeFile(join(r,p),'invented test file\n');}
 const {stdout}=await git(['-c','core.excludesFile=/dev/null','ls-files','--others','--exclude-standard','-z']);
 assert.deepEqual(stdout.split('\0').filter(Boolean).sort(),['.gitignore',...intentional].sort());
 // Default git ignores cannot identify arbitrary notes; the pinned source allowlist is the boundary.
 assert.ok(!files.includes('arbitrary-unreviewed-note.md'));
});

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile,mkdtemp,realpath,rm,mkdir,symlink,writeFile,readdir} from 'node:fs/promises';
import {join,dirname} from 'node:path';import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {tmpdir} from 'node:os';
import {validateLocalHost,hostPreflight,parseLocalManifest,localURL,pluginSchema,mcpSchema} from '../../src/release/host-review.js';
import {startDemo} from '../../src/transport/http.js';
const documents=async()=>({plugin:JSON.parse(await readFile('plugin.json','utf8')),mcp:JSON.parse(await readFile('mcp.json','utf8'))});
test('portable 1.0.0 manifest is exactly local-only; owner and unsupported public review flags are absent',async()=>{
 const {plugin,mcp}=await documents(),summary=validateLocalHost(plugin,mcp);
 assert.equal(plugin.$schema,pluginSchema);assert.equal(mcp.$schema,mcpSchema);assert.equal(summary.releaseEligible,false);
 assert.equal(summary.chatGPTConnected,false);assert.equal(summary.serverUrl,localURL);assert.equal(summary.blockers.length,6);assert.equal(summary.fullWorkflowManifestIncluded,false);
 assert.equal(plugin.author,undefined);assert.equal(plugin.license,undefined);assert.equal(plugin.homepage,undefined);
 assert.deepEqual(await hostPreflight(process.cwd()),summary);
 const p=JSON.parse(await readFile('package.json','utf8')),l=JSON.parse(await readFile('package-lock.json','utf8'));
 assert.equal(p.private,true);assert.deepEqual(p.files,[]);assert.equal(p.main,undefined);assert.equal(p.license,'UNLICENSED');assert.equal(l.packages[''].license,p.license);assert.equal(p.publishConfig,undefined);assert.deepEqual(p.dependencies,l.packages[''].dependencies);assert.deepEqual(p.devDependencies,l.packages[''].devDependencies);
});
test('manifest guard rejects public destinations, unexpected auth/headers, extra runnable servers, claims and schema drift',async()=>{
 const {plugin,mcp}=await documents();const server=mcp.mcpServers['callaroo-local-readonly'];
 for(const bad of [{...server,url:'https://example.invalid/mcp'},{...server,url:'http://127.0.0.1:3334/workflow/mcp'},{...server,url:'http://localhost:3334/mcp'},{...server,headers:{Authorization:'fixture-only'}},{...server,type:'stdio',command:'test'},{...server,extensions:{'com.openai':{auth:{type:'none'}}}}]){
  assert.throws(()=>validateLocalHost(plugin,{...mcp,mcpServers:{'callaroo-local-readonly':bad}}));}
 assert.throws(()=>validateLocalHost(plugin,{...mcp,mcpServers:{...mcp.mcpServers,another:server}}));
 for(const bad of [{...plugin,$schema:mcpSchema},{...plugin,author:{name:'Unverified fixture'}},{...plugin,license:'MIT'},{...plugin,extensions:{...plugin.extensions,'com.openai':{...plugin.extensions['com.openai'],review:{approved:true}}}}])assert.throws(()=>validateLocalHost(bad,mcp));
});
test('local host preflight reads only direct bounded manifests and rejects missing, malformed or linked inputs',async t=>{
 const r=await mkdtemp(join(await realpath(tmpdir()),'callaroo-host-draft-'));t.after(()=>rm(r,{recursive:true,force:true}));const {plugin,mcp}=await documents();
 await writeFile(join(r,'plugin.json'),JSON.stringify(plugin,null,2)+'\n');await assert.rejects(hostPreflight(r));
 await writeFile(join(r,'mcp.json'),JSON.stringify(mcp,null,2)+'\n');assert.equal((await hostPreflight(r)).releaseEligible,false);
 assert.throws(()=>parseLocalManifest(Buffer.from('{"$schema":"fixture", "$schema":"fixture"}')),'duplicate local manifest keys are ambiguous');
 await writeFile(join(r,'mcp.json'),'{');await assert.rejects(hostPreflight(r));await rm(join(r,'mcp.json'));
 await writeFile(join(r,'external.txt'),JSON.stringify(mcp,null,2)+'\n');await symlink(join(r,'external.txt'),join(r,'mcp.json'));await assert.rejects(hostPreflight(r));
});
test('portable local HTTP configuration describes a running default mock, not the workflow or an installed host',async t=>{
 const summary=await hostPreflight(process.cwd()),configured=new URL(summary.serverUrl);const demo=await startDemo('ready',0);t.after(()=>demo.close());
 // Allocate our own ephemeral listener instead of probing or replacing any service at the configured default port.
 assert.equal(demo.endpoint.hostname,configured.hostname);assert.equal(demo.endpoint.protocol,configured.protocol);assert.equal(demo.endpoint.pathname,configured.pathname);
 const version='2026-07-28';async function show(method:string,params:Record<string,unknown>){
  const r=await fetch(demo.endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(3000),headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream','MCP-Protocol-Version':version,'Mcp-Method':method,...(typeof params.name==='string'?{'Mcp-Name':params.name}:{})},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params:{...params,_meta:{'io.modelcontextprotocol/protocolVersion':version,'io.modelcontextprotocol/clientInfo':{name:'host-readiness-local-test',version:'1.0.0'},'io.modelcontextprotocol/clientCapabilities':{}}}})});
  return await r.json() as any;
 }
 const seen=await show('tools/list',{});assert.deepEqual(seen.result.tools.map((x:{name:string})=>x.name).sort(),[...summary.registeredTools].sort());
 for(const name of summary.registeredTools){const out=await show('tools/call',{name,arguments:{}});assert.equal(out.result.structuredContent.mode,'simulation');}
});

test('raw npm pack dry run admits no optional local source, database sidecar or private note (ignore-scripts still safe)',async t=>{
 const r=await mkdtemp(join(await realpath(tmpdir()),'callaroo-packlist-local-'));t.after(()=>rm(r,{recursive:true,force:true}));
 const work=join(r,'project'),home=join(r,'home'),scratch=join(r,'tmp');for(const p of [work,home,scratch])await mkdir(p,{mode:0o700});
 const pkg=await readFile('package.json');await writeFile(join(work,'package.json'),pkg);await writeFile(join(work,'README.md'),'Fictional README placeholder.\n');
 const canaries=['sample.db','sample.db-wal','sample.db-shm','docs/sample.db-wal','private-notes-lane.md','.env','private-notes/private-fixture.md','src/fictional.ts','dist/src/server.js','index.js','plugin.json','mcp.json','plan.md','arbitrary-private-export.json'];
 for(const file of canaries){const f=join(work,file);await mkdir(dirname(f),{recursive:true});await writeFile(f,'Strictly synthetic local canary\n');}
 const userconfig=join(home,'empty-user-npmrc'),globalconfig=join(home,'empty-global-npmrc');for(const cfg of [userconfig,globalconfig])await writeFile(cfg,'',{mode:0o600});
 const npm=join(dirname(process.execPath),'npm');
 const run=await promisify(execFile)(npm,['pack','--dry-run','--ignore-scripts','--json'],{cwd:work,encoding:'utf8',timeout:20000,maxBuffer:65536,env:{HOME:home,TMPDIR:scratch,PATH:dirname(process.execPath)+':/usr/bin:/bin',npm_config_offline:'true',npm_config_audit:'false',npm_config_fund:'false',npm_config_update_notifier:'false',npm_config_userconfig:userconfig,npm_config_globalconfig:globalconfig}});
 const packed=JSON.parse(run.stdout) as {files:{path:string}[]}[];assert.equal(packed.length,1);
 assert.deepEqual(packed[0]!.files.map(f=>f.path).sort(),['README.md','package.json']);
 assert.ok(!(await readdir(work)).some(f=>f.endsWith('.tgz')),'a dry run must not create an archive');
});

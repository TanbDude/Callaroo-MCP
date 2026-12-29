/** Strict local subset of the OpenAI-documented portable Agent Plugins 1.0.0
 * format. Not an uploader, registry importer or public package validator.
 * Docs: https://developers.openai.com/plugins/build/plugins
 *       https://developers.openai.com/plugins/deploy/submission
 */
import assert from 'node:assert/strict';
import {z} from 'zod/v4';
import {constants} from 'node:fs';
import {lstat,open,realpath} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
export const pluginSchema='https://agent-plugins.org/schemas/1.0.0/plugin.schema.json';
export const mcpSchema='https://agent-plugins.org/schemas/1.0.0/mcp.schema.json';
export const localURL='http://127.0.0.1:3334/mcp';
const exactListing=z.strictObject({displayName:z.literal("Callaroo Local Demo"),shortDescription:z.literal("Fictional call simulation"),longDescription:z.literal("Local developer fixture only. The packaged manifest connects to the two-read unauthenticated synthetic localhost server. An explicitly separate opt-in fixture exercises the call workflow using fictional data. No actual telephone calls or paid usage.")});
const plugin=z.strictObject({$schema:z.literal(pluginSchema),name:z.literal('callaroo-mcp-local'),version:z.literal('1.0.0'),description:z.literal("Local-only Callaroo MCP simulation. Fictional data and no actual callers, accounts or billing. Not eligible for public submission."),extensions:z.strictObject({'com.openai':z.strictObject({interface:exactListing})})});
const mcp=z.strictObject({$schema:z.literal(mcpSchema),mcpServers:z.strictObject({'callaroo-local-readonly':z.strictObject({type:z.literal('streamable-http'),url:z.literal(localURL)})})});
/** This is a deliberately narrower local policy than either official schema. It admits no executable,
 * template, external URL, authentication/header configuration, public publisher, or submission claim.
 */
export function validateLocalHost(pluginDocument:unknown,mcpDocument:unknown){
 assert.ok(plugin.safeParse(pluginDocument).success,'plugin.json does not match the reviewed local-only manifest');
 assert.ok(mcp.safeParse(mcpDocument).success,'mcp.json is not the reviewed two-read loopback manifest');
 return Object.freeze({format:'agent-plugins-1.0.0',scope:'local-simulation-only',serverUrl:localURL,declaredTransport:'streamable-http',credentialMode:'none-local-fixture-only',releaseEligible:false,publicSubmission:'blocked',chatGPTConnected:false,
  registeredTools:['get_account_readiness','get_calling_balance'],fullWorkflowManifestIncluded:false,
  blockers:['Verified public HTTPS MCP endpoint and ownership','Production OAuth/resource and tenant integration','Authoritative billing/provider/consent and privacy proof','Current OpenAI host connection and tool/review tests','Verified publisher, listing/policy URLs and cleared icons','Owner-approved publication, rights and review submission']});
}
/** Canonical encoding removes ambiguous duplicate keys and alternate parser interpretations. */
export function parseLocalManifest(bytes:Uint8Array){const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);const value:unknown=JSON.parse(text);assert.equal(text,JSON.stringify(value,null,2)+'\n','manifest is not canonical review JSON');return value;}
async function doc(root:string,name:'plugin.json'|'mcp.json'){
 const p=join(root,name),f=await open(p,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{const s=await f.stat();assert.ok(s.isFile()&&s.nlink===1&&s.size>0&&s.size<=8192,'expected bounded regular manifest');const b=Buffer.alloc(s.size+1);
 let off=0;while(off<b.length){const n=await f.read(b,off,b.length-off,off);if(!n.bytesRead)break;off+=n.bytesRead;}
 const end=await f.stat();assert.ok(off===s.size&&end.mtimeMs===s.mtimeMs&&end.size===s.size,'manifest changed during read');
 return parseLocalManifest(b.subarray(0,off));
 }finally{await f.close();}
}
export async function hostPreflight(root:string){
 const r=resolve(root),s=await lstat(r);assert.ok(s.isDirectory()&&!s.isSymbolicLink()&&await realpath(r)===r,'expected physical package directory');
 return validateLocalHost(await doc(r,'plugin.json'),await doc(r,'mcp.json'));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{assert.equal(process.argv.length,2,'host preflight accepts no URL, credentials or arguments');console.log(JSON.stringify(await hostPreflight(process.cwd()),null,2));}
 catch{console.error('Local host preflight refused. Nothing was connected, uploaded or published.');process.exitCode=1;}
}

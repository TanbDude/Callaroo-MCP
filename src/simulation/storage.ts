/** Private single-user, same-machine synthetic fixture. No native account or external effects. */
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {lstatSync,readdirSync,realpathSync,openSync,closeSync,constants} from 'node:fs';
import {join,isAbsolute,normalize} from 'node:path';
import {decode,encode} from './state-codec.js';
import {initial,SimulationRefusal,type State,type StatePort} from './lab.js';
export const DB_NAME='synthetic-v1.sqlite';
const MARK='fixture-v1.initialized', side=DB_NAME+'-journal';
const legacySchema='CREATE TABLE snapshot (id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL CHECK(version=1), generation INTEGER NOT NULL CHECK(generation>=0), digest TEXT NOT NULL, body TEXT NOT NULL) STRICT';
const schema=legacySchema.replace('CHECK(version=1)','CHECK(version=2)');
 // Digest domain describes the container encoding (same for both payload versions).
const digest=(gen:number,body:string)=>createHash('sha256').update('callaroo-simulation:1:'+gen+':').update(body).digest('hex');
const bad=():never=>{throw Error('Cannot verify private synthetic store');};
type TestHook=(stage:'before_commit'|'after_commit')=>void;
export class LocalStateStore implements StatePort{
 #db:DatabaseSync; #closed=false; #root:string; #ino:bigint; #dbId:string|undefined; #markId:string|undefined; #lastWall=0;
 constructor(root:string,private readonly hook?:TestHook,private readonly migrationHook?:TestHook){
  if(!isAbsolute(root)||normalize(root)!==root||root.endsWith('/')||realpathSync(root)!==root||typeof process.getuid!=='function')bad();
  this.#root=root;const dir=lstatSync(root,{bigint:true});this.#ino=dir.ino;
  const files=this.#inspect();
  const fresh=files.length===0;
  if(fresh){
   // Sentinels let reopen distinguish a damaged/missing DB from a new, explicitly empty directory.
   for(const name of [MARK,DB_NAME])closeSync(openSync(join(root,name),constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600));
  } else if(!files.includes(MARK)||!files.includes(DB_NAME)||lstatSync(join(root,DB_NAME)).size<100)bad();
  const identity=(name:string)=>{const s=lstatSync(join(root,name),{bigint:true});return s.dev+':'+s.ino;};this.#dbId=identity(DB_NAME);this.#markId=identity(MARK);this.#inspect();
  this.#db=new DatabaseSync(join(root,DB_NAME),{timeout:1500,enableForeignKeyConstraints:true,enableDoubleQuotedStringLiterals:false,allowExtension:false});
  try{
   this.#db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=1500; PRAGMA synchronous=FULL; PRAGMA temp_store=MEMORY; PRAGMA cell_size_check=ON;');
   if(this.#db.prepare('PRAGMA journal_mode').get()?.journal_mode!=='delete')bad();
   if(fresh){this.#db.exec('BEGIN IMMEDIATE');try{this.#db.exec(schema+'; PRAGMA user_version=2;');const body=encode(initial());this.#db.prepare('INSERT INTO snapshot VALUES(1,2,0,?,?)').run(digest(0,body),body);this.#db.exec('COMMIT');}catch(e){this.#db.exec('ROLLBACK');throw e;}}
   if(!fresh)this.#migrate();this.run(false,s=>({state:s,value:null}));
  }catch(e){this.#db.close();this.#closed=true;throw e;}
 }
 #inspect(){const dir=lstatSync(this.#root,{bigint:true});if(!dir.isDirectory()||dir.isSymbolicLink()||dir.ino!==this.#ino||Number(dir.uid)!==process.getuid!()||Number(dir.mode&0o777n)!==0o700||realpathSync(this.#root)!==this.#root)bad();
  const files=readdirSync(this.#root);for(const name of files){if(![MARK,DB_NAME,side].includes(name))bad();
   let st;try{st=lstatSync(join(this.#root,name),{bigint:true});}catch(e){if(name===side&&(e as NodeJS.ErrnoException).code==='ENOENT')continue;throw e;}
   if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1n||Number(st.uid)!==process.getuid!()||(st.mode&0o777n)!==0o600n||st.size>16n*1024n*1024n||name===MARK&&st.size!==0n||name===DB_NAME&&this.#dbId!==undefined&&this.#dbId!==st.dev+':'+st.ino||name===MARK&&this.#markId!==undefined&&this.#markId!==st.dev+':'+st.ino)bad();
  }return files;
 }
 /** Only the exact, previously qualified v1 can migrate; legacy operations receive no fabricated time, consent or recording. */
 #migrate(){
  let active=false;try{
   this.#db.exec('BEGIN IMMEDIATE');active=true;
   const version=this.#db.prepare('PRAGMA user_version').get()?.user_version;
   if(version===2){this.#db.exec('COMMIT');return;}
   if(version!==1)bad();
   const {seed,gen}=this.#readSnapshot(1);
   const body=encode(seed);this.#db.exec('DROP TABLE snapshot; '+schema+'; PRAGMA user_version=2;');
   this.#db.prepare('INSERT INTO snapshot VALUES(1,2,?,?,?)').run(gen+1,digest(gen+1,body),body);
   this.#inspect();this.migrationHook?.('before_commit');this.#db.exec('COMMIT');active=false;this.migrationHook?.('after_commit');
  }catch(e){if(active){try{this.#db.exec('ROLLBACK');}catch{}}throw e;}
 }
 #readSnapshot(version:1|2){
   const tables=this.#db.prepare('SELECT type,name,sql FROM sqlite_schema').all();if(tables.length!==1||tables[0]?.sql!==(version===1?legacySchema:schema)||tables[0]?.type!=='table'||tables[0]?.name!=='snapshot')bad();
   const rows=this.#db.prepare('SELECT id,version,generation,digest,length(CAST(body AS BLOB)) AS bytes FROM snapshot LIMIT 2').all(),r=rows[0];
   if(rows.length!==1||!r||r.id!==1||r.version!==version||typeof r.generation!=='number'||!Number.isSafeInteger(r.generation)||r.generation<0||r.generation>=Number.MAX_SAFE_INTEGER-1||typeof r.bytes!=='number'||r.bytes>2*1024*1024)bad();
   const body=this.#db.prepare('SELECT body FROM snapshot WHERE id=1').get()?.body;
   if(typeof body!=='string'||r!.digest!==digest(r!.generation as number,body as string))bad();
   return {seed:decode(body as string,version===1),gen:r!.generation as number};
 }
 run<T>(write:boolean,fn:(s:State)=>{state:State;value:T}):T{
  if(this.#closed)bad();const files=this.#inspect();if(!files.includes(DB_NAME)||!files.includes(MARK))bad();
  let inTx=false;try{
   this.#db.exec(write?'BEGIN IMMEDIATE':'BEGIN');inTx=true;
   if(this.#db.prepare('PRAGMA user_version').get()?.user_version!==2)bad();
   const {seed,gen}=this.#readSnapshot(2);
   const wall=Date.now();if(wall<seed.created||wall<this.#lastWall)bad();this.#lastWall=wall;seed.now+=wall-seed.created;seed.created=wall;const next=fn(seed);
   if(next.state!==seed){if(!write)bad();const result=encode(next.state);
    const changed=this.#db.prepare('UPDATE snapshot SET generation=?,digest=?,body=? WHERE id=1 AND generation=?').run(gen+1,digest(gen+1,result),result,gen);if(changed.changes!==1)bad();this.#inspect();this.hook?.('before_commit');
    this.#db.exec('COMMIT');inTx=false;this.hook?.('after_commit');
   }else{this.#db.exec('COMMIT');inTx=false;}return next.value;
  }catch(e){if(inTx){try{this.#db.exec('ROLLBACK');}catch{this.close();}}if([5,6].includes(Number((e as {errcode?:number}).errcode)&255))throw new SimulationRefusal('TEMPORARILY_UNAVAILABLE');throw e;}
 }
 close(){if(!this.#closed){this.#closed=true;this.#db.close();}}
}

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { chmod, copyFile, link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { localArchiveName, localManifestArchive } from '../../src/release/local-archive.js';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
async function fixture(t: TestContext) {
  const r = await mkdtemp(join(await realpath(tmpdir()), 'callaroo-two-manifests-'));
  t.after(() => rm(r, {recursive:true, force:true}));
  for (const n of ['plugin.json', 'mcp.json']) await copyFile(n, join(r,n));
  return {r, dir:join(r,'.local'), out:join(r,'.local',localArchiveName)};
}

test('two actual pinned manifests only; builds elsewhere and repeated builds have byte-identical private ZIPs', async t => {
  const a = await fixture(t), b = await fixture(t);
  await mkdir(join(a.r,'private-notes'));
  await writeFile(join(a.r,'private-notes','canary.txt'), 'never include private fixture');
  await writeFile(join(b.r,'sample.sqlite'), 'nameless fictional local state');
  const first = await localManifestArchive(a.r,'build');
  assert.deepEqual(await localManifestArchive(b.r,'build'), first);
  const st = await lstat(a.out), original = await readFile(a.out);
  assert.deepEqual(await localManifestArchive(a.r,'build'), first);
  assert.equal((await lstat(a.out)).ino, st.ino);
  assert.deepEqual(await localManifestArchive(a.r,'inspect'), first);
  assert.deepEqual(await readFile(b.out), original);
  assert.equal(first.sha256, sha(original));
  assert.equal(first.bytes, original.length);
  assert.deepEqual(first.entries.map(e=>e.name), ['plugin.json','mcp.json']);
  for (const e of first.entries) {
    const b = await readFile(join(a.r,e.name));
    assert.equal(e.sha256, sha(b)); assert.equal(e.bytes, b.length);
    assert.equal(e.type, 'regular'); assert.equal(e.method, 'STORE');
  }
  assert.equal(first.submissionEligible,false); assert.equal(first.connectedToChatGPT,false);
  assert.deepEqual(await readdir(a.dir), [localArchiveName]);
  assert.equal((await lstat(a.dir)).mode & 0o777, 0o700);
  assert.equal(st.mode & 0o777, 0o600);
});

test('inspect is read-only; unsafe, missing, altered or unexpectedly linked source fails before a build', async t => {
  const {r, dir} = await fixture(t), f = join(r,'mcp.json'), saved = await readFile(f);
  await assert.rejects(localManifestArchive(r,'inspect'));
  await assert.rejects(lstat(dir), {code:'ENOENT'});
  for (const bytes of [Buffer.from('{}\n'), Buffer.from(saved.toString().replace('127.0.0.1','example.invalid')), Buffer.concat([saved, Buffer.from(' ')]), Buffer.alloc(9000,32)]) {
    await writeFile(f,bytes); await assert.rejects(localManifestArchive(r,'build'));
    await assert.rejects(lstat(dir), {code:'ENOENT'});
  }
  await rename(f,join(r,'saved')); await writeFile(join(r,'saved'),saved);
  await symlink('saved',f); await assert.rejects(localManifestArchive(r,'build')); await rm(f);
  await link(join(r,'saved'),f); await assert.rejects(localManifestArchive(r,'build')); await rm(f);
  await assert.rejects(localManifestArchive(r,'build')); await assert.rejects(lstat(dir),{code:'ENOENT'});
});

test('byte-locked inspector rejects altered names, entry types, payload, CRC, STORED size, extra fields and trailing data without extraction', async t => {
  const {r, out} = await fixture(t); await localManifestArchive(r,'build'); const original = await readFile(out);
  const central = original.readUInt32LE(original.length-6);
  const mutations: Array<(b:Buffer)=>void> = [
    b=>{b.write('../test.txt',30,'ascii');}, b=>{b.writeUInt16LE(8,8);},
    b=>{b.writeUInt32LE(0xffffffff,22);}, b=>{b.writeUInt16LE(1,28);},
    b=>{b.writeUInt32LE(0,14);}, b=>{b[45] = (b[45] ?? 0) ^ 1;},
    b=>{b.writeUInt32LE(0o120600*65536,central+38);}, b=>{b.writeUInt32LE(7,central+42);},
    b=>{b.write('altered.txt',central+46,'ascii');}, b=>{b.writeUInt16LE(3,b.length-12);},
  ];
  for (const change of mutations) {
    const bytes=Buffer.from(original); change(bytes); await writeFile(out,bytes);
    await assert.rejects(localManifestArchive(r,'inspect'));
  }
  for (const bytes of [original.subarray(1),Buffer.concat([original,Buffer.from('unlisted entry')]),Buffer.alloc(18000,65)]) {
    await writeFile(out,bytes); await assert.rejects(localManifestArchive(r,'inspect'));
    await assert.rejects(localManifestArchive(r,'build'));
    assert.deepEqual(await readFile(out),bytes,'build must not replace a conflicting file');
  }
  await assert.rejects(lstat(join(r,'test.txt')),{code:'ENOENT'});
});

test('non-private directories, symlinks, hardlinks and overbroad archive permissions all fail closed', async t => {
  const {r, dir, out} = await fixture(t);
  const other = join(r,'other');
  await mkdir(other,{mode:0o700}); await symlink(other,dir);
  await assert.rejects(localManifestArchive(r,'build')); assert.deepEqual(await readdir(other),[]); await rm(dir);
  await mkdir(dir,{mode:0o700}); await chmod(dir,0o755); await assert.rejects(localManifestArchive(r,'build'));
  await chmod(dir,0o700); await localManifestArchive(r,'build');
  await chmod(out,0o644); await assert.rejects(localManifestArchive(r,'inspect')); await chmod(out,0o600);
  await rename(out,join(other,'backup')); await symlink(join(other,'backup'),out);
  await assert.rejects(localManifestArchive(r,'inspect')); await assert.rejects(localManifestArchive(r,'build')); await rm(out);
  await link(join(other,'backup'),out); await assert.rejects(localManifestArchive(r,'inspect'));
});

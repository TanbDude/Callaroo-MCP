/** A reproducible ZIP *writer* for exactly two approved fixtures. Not a general ZIP
 * reader, extractor, signer, packager or uploader. Only canonical bytes are accepted. */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, realpath, mkdir, open, link, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { crc32 } from 'node:zlib';
import { parseLocalManifest, validateLocalHost } from './host-review.js';

export const localArchiveName = 'LOCAL-ONLY-NOT-FOR-SUBMISSION-manifests.zip';
const sources = [
  ['plugin.json', '9e9d8cccd330c7c394608492d012226b3e908b4491dec99f5ec0dab557721da7'],
  ['mcp.json', '77ad8d0817f6fe905804a2e45abfceb9c95d563990eadb5985e2b398fa6874a0'],
] as const;
const maxManifestBytes = 8192;
const maxArchiveBytes = 2 * maxManifestBytes + 512;
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
type Entry = { name: string; bytes: Buffer; };
function isExists(e: unknown) { return (e as NodeJS.ErrnoException)?.code === 'EEXIST'; }

async function physicalDirectory(path: string, privateOnly: boolean) {
  const st = await lstat(path);
  assert.ok(st.isDirectory() && !st.isSymbolicLink() && await realpath(path) === path, 'physical directory required');
  if (privateOnly) assert.ok(st.uid === process.getuid?.() && (st.mode & 0o777) === 0o700, 'private owner directory required');
}
async function boundedRead(path: string, max: number, privateOnly = false) {
  const f = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = await f.stat();
    assert.ok(st.isFile() && st.nlink === 1 && st.size > 0 && st.size <= max, 'bounded, unlinked regular file required');
    if (privateOnly) assert.ok(st.uid === process.getuid?.() && (st.mode & 0o777) === 0o600, 'private regular archive required');
    const bytes = Buffer.alloc(st.size + 1);
    let used = 0;
    while (used < bytes.length) {
      const n = (await f.read(bytes, used, bytes.length - used, used)).bytesRead;
      if (!n) break;
      used += n;
    }
    const end = await f.stat();
    assert.ok(used === st.size && end.size === st.size && end.nlink === 1 && end.ctimeMs === st.ctimeMs, 'file changed during read');
    return bytes.subarray(0, used);
  } finally { await f.close(); }
}
async function reviewedPair(root: string): Promise<Entry[]> {
  await physicalDirectory(root, false);
  const entries = [];
  for (const [name, expected] of sources) {
    const bytes = await boundedRead(join(root, name), maxManifestBytes);
    assert.ok(digest(bytes) === expected, 'manifest differs from approved local fixture');
    entries.push({ name, bytes });
  }
  validateLocalHost(parseLocalManifest(entries[0]!.bytes), parseLocalManifest(entries[1]!.bytes));
  return entries;
}

// Standard ZIP32 STORE; no ZIP64, extra fields, compression, data descriptors,
// paths, timestamps from the machine or metadata copied from the working tree.
function canonicalZip(entries: Entry[]) {
  const pieces: Buffer[] = [], directory: Buffer[] = [];
  let offset = 0;
  for (const { name, bytes } of entries) {
    const fileName = Buffer.from(name, 'ascii'), crc = crc32(bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x21, 12); // fixed 1980-01-01 00:00:00
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(bytes.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(fileName.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4); // Unix host, ZIP 2.0
    local.copy(central, 6, 4, 30);
    central.writeUInt32LE(0o100600 * 65536, 38); // regular file only
    central.writeUInt32LE(offset, 42);
    pieces.push(local, fileName, bytes);
    directory.push(central, fileName);
    offset += local.length + fileName.length + bytes.length;
  }
  const central = Buffer.concat(directory), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...pieces, central, end]);
}
/** Validates *all* actual bytes, including all ZIP metadata and payload. Never
 * extract or trust offsets/sizes/names from noncanonical input. */
function receipt(actual: Buffer, expected: Buffer, entries: Entry[]) {
  assert.ok(actual.length <= maxArchiveBytes && actual.equals(expected), 'unrecognized local manifest archive bytes');
  let offset = 0;
  const files = entries.map(({ name, bytes }) => {
    const nameStart = offset + 30;
    const bodyStart = nameStart + actual.readUInt16LE(offset + 26);
    const nameRead = actual.toString('ascii', nameStart, bodyStart);
    const body = actual.subarray(bodyStart, bodyStart + actual.readUInt32LE(offset + 22));
    assert.ok(nameRead === name && body.equals(bytes) && actual.readUInt32LE(offset + 14) === crc32(body));
    offset = bodyStart + body.length;
    return { name: nameRead, bytes: body.length, sha256: digest(body), method: 'STORE', type: 'regular' };
  });
  return { artifact: '.local/' + localArchiveName, bytes: actual.length, sha256: digest(actual),
    entries: files, scope: 'local-simulation-only', submissionEligible: false, connectedToChatGPT: false };
}
export async function localManifestArchive(root: string, mode: 'build' | 'inspect') {
  assert.ok(mode === 'build' || mode === 'inspect', 'build or inspect required');
  root = resolve(root);
  const entries = await reviewedPair(root), expected = canonicalZip(entries);
  const dir = join(root, '.local'), out = join(dir, localArchiveName);
  if (mode === 'build') {
    try { await mkdir(dir, {mode: 0o700}); } catch (e) { if (!isExists(e)) throw e; }
  }
  await physicalDirectory(dir, true);
  if (mode === 'build') {
    // Publish the completed private file to its fixed local path without overwriting
    // an existing artifact. There is no network or remote publication operation.
    const temp = join(dir, '.manifest-archive-' + randomUUID() + '.tmp');
    const handle = await open(temp, 'wx', 0o600);
    try {
      try { await handle.writeFile(expected); await handle.sync(); } finally { await handle.close(); }
      try { await link(temp, out); } catch (e) { if (!isExists(e)) throw e; }
    } finally { await unlink(temp); }
  }
  return receipt(await boundedRead(out, maxArchiveBytes, true), expected, entries);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [mode, ...rest] = process.argv.slice(2);
    assert.ok(!rest.length && (mode === 'build' || mode === 'inspect'));
    console.log(JSON.stringify(await localManifestArchive(process.cwd(), mode), null, 2));
  } catch {
    console.error('Local-only manifest archive refused. Nothing was uploaded, submitted or published.');
    process.exitCode = 1;
  }
}

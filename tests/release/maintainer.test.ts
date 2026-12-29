import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const run = promisify(execFile);
const script = resolve('scripts/maintain.mjs');
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
test('doctor verifies exact toolchain and direct installs; maintenance formatting is read-only', async () => {
  const call = async (name: string) => JSON.parse((await run(process.execPath, [script, name], { timeout: 10000 })).stdout);
  const report = await call('doctor');
  assert.equal(report.node, process.versions.node);
  assert.equal(report.checkedDirect, Object.keys(pkg.dependencies).length + Object.keys(pkg.devDependencies).length);
  assert.equal(report.releaseEligible, false);
  assert.equal(report.sqliteMemory, true);
  assert.equal((await call('format')).writes, 0);
  assert.match(await readFile('.env.example', 'utf8'), /No environment variables/);
});
test('dependency inventory rejects root scope drift, unpinned packages and nonregistry origins', async () => {
  const { lockFacts } = await import(pathToFileURL(script).href);
  const valid = lockFacts(pkg, lock);
  assert.equal(valid.scopes.jose, 'runtime');
  assert.equal(valid.locked, Object.keys(lock.packages).length - 1);
  for (const change of ['root', 'pin', 'registry', 'devFlag']) {
    const p = structuredClone(pkg), l = structuredClone(lock);
    if (change === 'root') l.packages[''].engines.node = '0.0.1';
    if (change === 'pin') p.dependencies.zod = l.packages[''].dependencies.zod = '^4';
    if (change === 'registry') l.packages['node_modules/zod'].resolved = 'https://example.invalid/fictional.tgz';
    if (change === 'devFlag') l.packages['node_modules/jose'].dev = true;
    assert.throws(() => lockFacts(p, l));
  }
});

test('maintenance inventory and source snapshot only admit explicitly reviewed npm task names', async () => {
  const { lockFacts } = await import(pathToFileURL(script).href);
  const { assertReviewedNpmTasks } = await import('../../src/release/source-review.js');
  const check = (tasks: Record<string, string>) => [
    () => lockFacts({ ...pkg, scripts: tasks }, lock),
    () => assertReviewedNpmTasks(tasks),
  ];
  for (const verify of check(pkg.scripts)) assert.doesNotThrow(verify);
  const unknown = ['preprepare', 'postprepare', 'postpack', 'publish', 'dependencies', 'pretest', 'postreview:source', 'unreviewed-task'];
  for (const name of unknown) {
    // Metadata only: neither gate evaluates the task value or starts an npm process.
    for (const verify of check({ ...pkg.scripts, [name]: 'inert fixture' })) assert.throws(verify, /unreviewed npm task/);
  }
});

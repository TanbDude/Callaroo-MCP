// Offline maintainer checks: read fixed project metadata, never environment files or credentials.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, lstatSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = p => readFileSync(join(root, p), 'utf8');
const json = p => JSON.parse(read(p));
const allowedName = /^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/;
const fixed = /^\d+\.\d+\.\d+$/;
// Closed list of intentionally invoked tasks. New lifecycle events and implicit wrappers fail closed.
const allowedTasks = new Set([
  'build', 'ci:local', 'demo:workflow', 'deps:inventory', 'doctor',
  'format:check', 'lint', 'review:archive:build', 'review:archive:inspect', 'review:clean',
  'review:host', 'review:source', 'start', 'test', 'test:auth',
  'test:catalog', 'test:core', 'test:durable', 'test:release', 'test:simulation',
  'test:workflow', 'typecheck', 'typecheck:catalog',
]);
const envSample = '# No environment variables or credentials are required for the local simulation.\n# Select fictional data and the loopback port with explicit CLI flags; do not add keys.\n';

export function lockFacts(pkg, lock) {
  assert.equal(pkg.private, true, 'package must remain private');
  assert.equal(pkg.license, 'UNLICENSED', 'no public license grant');
  assert.deepEqual(pkg.files, [], 'raw npm pack must remain minimal');
  assert.equal(lock.lockfileVersion, 3, 'expected npm lock format 3');
  const row = lock.packages[''];
  for (const key of ['name', 'version', 'license', 'dependencies', 'devDependencies', 'engines']) {
    assert.deepEqual(row[key], pkg[key], 'root manifest/lock drift: ' + key);
  }
  assert.ok(pkg.scripts && typeof pkg.scripts === 'object' && !Array.isArray(pkg.scripts), 'expected npm task map');
  for (const key of Object.keys(pkg.scripts)) assert.ok(allowedTasks.has(key), 'unreviewed npm task');
  const scopes = {};
  for (const group of ['dependencies', 'devDependencies']) {
    for (const [name, version] of Object.entries(pkg[group])) {
      assert.ok(allowedName.test(name) && fixed.test(version), 'direct package must be exact');
      assert.ok(!Object.hasOwn(scopes, name), 'duplicate direct package');
      assert.equal(lock.packages['node_modules/' + name]?.version, version);
      if (group === 'dependencies') assert.ok(!lock.packages['node_modules/' + name].dev);
      scopes[name] = group === 'dependencies' ? 'runtime' : 'development';
    }
  }
  const licenses = Object.create(null);
  let locked = 0;
  for (const [location, dep] of Object.entries(lock.packages)) {
    if (!location) continue;
    const url = new URL(dep.resolved);
    assert.equal(url.origin, 'https://registry.npmjs.org', 'unreviewed package origin');
    assert.ok(!url.username && !url.password && !url.search && !url.hash, 'unexpected lock URL configuration');
    assert.match(dep.integrity, /^sha512-[A-Za-z0-9+/]{86}==$/, 'expected SHA-512 registry integrity');
    assert.equal(typeof dep.license, 'string', 'license metadata needs review');
    licenses[dep.license] = (licenses[dep.license] || 0) + 1;
    locked++;
  }
  return { scopes, locked, lockLicenseLabels: licenses };
}

function inventory() {
  const pkg = json('package.json');
  const lock = json('package-lock.json');
  const facts = lockFacts(pkg, lock);
  const direct = Object.entries(facts.scopes).map(([name, scope]) => {
    const installed = json('node_modules/' + name + '/package.json');
    const row = lock.packages['node_modules/' + name];
    assert.equal(installed.version, row.version, 'installed version drift: ' + name);
    assert.equal(installed.license, row.license, 'installed license label drift: ' + name);
    return { name, scope, version: row.version, licenseLabel: row.license };
  });
  return { direct, locked: facts.locked, lockLicenseLabels: facts.lockLicenseLabels };
}

function doctor() {
  const pin = read('.nvmrc').trim(), pkg = json('package.json');
  assert.equal(process.versions.node, pin, 'select the exact Node version in .nvmrc on PATH');
  assert.equal(pkg.engines.node, pin, 'engine/Node pin drift');
  const npm = join(dirname(process.execPath), process.platform === 'win32' ? 'npm.cmd' : 'npm');
  const version = execFileSync(npm, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim();
  assert.equal('npm@' + version, pkg.packageManager, 'use the pinned npm listed in packageManager');
  assert.equal(version, pkg.engines.npm);
  const { direct, locked } = inventory();
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(':memory:');
  try { assert.equal(db.prepare('SELECT 1 AS ok').get().ok, 1); } finally { db.close(); }
  assert.equal(read('.env.example'), envSample, 'example environment must contain no assignments');
  return { node: pin, npm: version, checkedDirect: direct.length, locked, sqliteMemory: true, credentialsRequired: false, releaseEligible: false };
}

const formatted = ['.env.example', '.nvmrc', 'CONTRIBUTING.md', 'SECURITY.md', 'docs/DEPENDENCIES.md', 'scripts/maintain.mjs', 'package.json', 'package-lock.json'];
function format() {
  for (const p of formatted) {
    assert.ok(lstatSync(join(root, p)).isFile(), 'expected regular file');
    const input = read(p);
    assert.ok(input.endsWith('\n') && !input.endsWith('\n\n') && !/[\r\0]/.test(input) && !/[ \t]+$/m.test(input), 'text layout: ' + p);
    if (p.endsWith('.json')) assert.equal(input, JSON.stringify(JSON.parse(input), null, 2) + '\n', 'JSON layout: ' + p);
  }
  return { maintenanceFiles: formatted.length, normalizedJson: 2, writes: 0 };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const commands = new Map([['doctor', doctor], ['inventory', inventory], ['format', format]]);
  try {
    const command = commands.get(process.argv[2]);
    assert.ok(command && process.argv.length === 3, 'usage: maintain.mjs doctor|inventory|format');
    console.log(JSON.stringify(command(), null, 2));
  } catch (error) {
    console.error('Maintenance check failed: ' + (error instanceof Error ? error.message.split('\n')[0] : 'invalid state'));
    process.exitCode = 1;
  }
}

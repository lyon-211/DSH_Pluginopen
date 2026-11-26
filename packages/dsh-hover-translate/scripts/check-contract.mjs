#!/usr/bin/env node
/**
 * Contract check for dsh-hover-translate.
 *
 * The DSH loader identifies this plugin by package name, so a rename that
 * misses one of the places the name appears fails at runtime rather than at
 * publish time. These assertions encode the invariants behind that:
 *
 *  - the Typert manifest is owned by a package whose name equals its own;
 *  - every invocation id is `<package>#<namespace>/<method>` and dispatches to
 *    a `direct` receiver with strict codecs that can create a schema;
 *  - the browser module id and its package constant equal the package name
 *    (the client module table is keyed by that id);
 *  - the patch row names this package, and the published file list carries
 *    every runtime artifact plus the license.
 *
 * Run with `npm run check`. Exits non-zero and lists every failure.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(process.argv[2] ?? '.');
const read = (file) => readFileSync(join(root, file), 'utf8');
const failures = [];
const check = (condition, message) => {
  if (!condition) failures.push(message);
};

const pkg = JSON.parse(read('package.json'));

// --- package manifest -------------------------------------------------------
check(typeof pkg.name === 'string' && pkg.name.length > 0, 'package.json: name is required');
check(pkg.private !== true, 'package.json: remove "private" before publishing');
check(typeof pkg.version === 'string', 'package.json: version is required');
check(pkg.license === 'MIT', 'package.json: license should be MIT');
check(typeof pkg.description === 'string' && pkg.description.length > 0, 'package.json: description is required');

for (const subpath of ['.', './typert', './client', './locale/*.json', './icon', './package.json']) {
  check(pkg.exports?.[subpath] !== undefined, `package.json: exports is missing "${subpath}"`);
}
for (const file of ['index.js', 'descriptor.js', 'typert.host.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'README.md', 'LICENSE']) {
  check(Array.isArray(pkg.files) && pkg.files.includes(file), `package.json: files is missing "${file}"`);
}
check(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'package.json: dsh.bundle.patch must point at ./cordis.patch.yml');
check(pkg.dsh?.client?.platform === 'web', 'package.json: dsh.client.platform must be "web"');
check(typeof pkg.dsh?.client?.inject === 'object', 'package.json: dsh.client.inject must list the client packages this bundle depends on');

// --- patch layer ------------------------------------------------------------
const patch = read('cordis.patch.yml');
check(patch.includes(`name: ${pkg.name}`), `cordis.patch.yml: the inserted row must be named "${pkg.name}"`);
check(/^-\s+insert:/m.test(patch), 'cordis.patch.yml: expected a top-level insert list');

// --- browser half -----------------------------------------------------------
const client = read('client.js');
check(client.includes(`id: '${pkg.name}'`), `client.js: the module loader id must equal the package name "${pkg.name}"`);
check(client.includes(`PACKAGE_NAME = '${pkg.name}'`), `client.js: PACKAGE_NAME must equal "${pkg.name}"`);

// --- Host reflection --------------------------------------------------------
const descriptor = await import(pathToFileURL(join(root, 'descriptor.js')).href);
const manifest = (await import(pathToFileURL(join(root, 'typert.host.js')).href)).TYPERT;

check(descriptor.PACKAGE_NAME === pkg.name, `descriptor.js: PACKAGE_NAME must equal "${pkg.name}"`);
check(manifest?.package === pkg.name, `typert.host.js: TYPERT.package must equal "${pkg.name}"`);
check(manifest?.face === 'host', 'typert.host.js: TYPERT.face must be "host"');
check(Array.isArray(manifest?.schemas), 'typert.host.js: TYPERT.schemas must be an array');

const invocations = manifest?.invocations ?? [];
check(invocations.length > 0, 'typert.host.js: TYPERT.invocations must declare at least one endpoint');
for (const invocation of invocations) {
  const label = invocation?.id ?? '(missing id)';
  check(typeof invocation?.id === 'string', 'typert.host.js: every invocation needs an id');
  check(typeof invocation?.service === 'string' && invocation.service.length > 0, `${label}: service is required`);
  check(typeof invocation?.namespace === 'string' && invocation.namespace.length > 0, `${label}: namespace is required`);
  check(typeof invocation?.method === 'string' && invocation.method.length > 0, `${label}: method is required`);
  check(invocation?.id === `${pkg.name}#${invocation?.namespace}/${invocation?.method}`,
    `${label}: id must be "<package>#<namespace>/<method>"`);
  check(invocation?.invocation?.kind === 'direct', `${label}: only a direct receiver is supported here`);
  check(invocation?.result?.mode === 'strict', `${label}: result must use a strict codec`);
  check(typeof invocation?.result?.create === 'function', `${label}: result needs a create() schema factory`);

  const parameters = invocation?.parameters ?? [];
  const wires = new Set();
  for (const parameter of parameters) {
    const subject = `${label} parameter "${parameter?.name}"`;
    check(typeof parameter?.name === 'string' && parameter.name.length > 0, `${label}: every parameter needs a name`);
    check(typeof parameter?.wire === 'string' && parameter.wire.length > 0,
      `${subject}: needs a wire field (the generated descriptor adds it from the name)`);
    check(!wires.has(parameter?.wire), `${subject}: duplicate wire field`);
    wires.add(parameter?.wire);
    check(parameter?.source === 'json' || parameter?.source === 'lookup', `${subject}: source must be json or lookup`);
    check(parameter?.codec?.mode === 'strict', `${subject}: codec must be strict`);
    check(typeof parameter?.codec?.create === 'function', `${subject}: codec needs a create() schema factory`);
  }
  if (invocation?.cancellation !== undefined) {
    check(invocation.cancellation.parameter === 'signal', `${label}: cancellation parameter must be "signal"`);
  }
}

// --- report -----------------------------------------------------------------
if (failures.length > 0) {
  console.error(`contract check failed (${failures.length}):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(`contract check passed: ${pkg.name}@${pkg.version}, ${invocations.length} endpoint(s), ${pkg.files.length} published entries`);

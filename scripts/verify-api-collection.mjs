import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { root, env, base } from './lib/erp-client.mjs';

// Executes the deliberately small pm API used by this repository's collection.
// This is a local acceptance runner, not a general Postman runtime.
const collection = JSON.parse(fs.readFileSync(path.join(root, 'docs/erp.postman_collection.json'), 'utf8'));
const variables = new Map(collection.variable.map(item => [item.key, item.value]));
variables.set('baseUrl', base); variables.set('demoPassword', env.ERP_DEMO_PASSWORD);
const replace = text => text.replace(/\{\{([^}]+)\}\}/g, (_, key) => {
  assert.ok(variables.has(key), `Missing collection variable: ${key}`); return String(variables.get(key));
});
const normalize = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
let assertions = 0, requests = 0;
const collectionVariables = { get: key => variables.get(key), set: (key, value) => variables.set(key, value) };
function runEvents(item, stage, response, body) {
  const pm = {
    collectionVariables,
    test: (name, fn) => { try { fn(); assertions++; } catch (error) { throw new Error(`${item.name}: ${name}: ${error.message}`); } },
    expect: actual => ({ to: { eql: expected => assert.deepEqual(normalize(actual), normalize(expected)) } }),
    response: { json: () => body, to: { have: { status: expected => assert.equal(response.status, expected) } } },
  };
  for (const event of (item.event || []).filter(event => event.listen === stage)) vm.runInNewContext(event.script.exec.join('\n'), { pm }, { timeout: 2000 });
}
for (const item of collection.item) {
  assert.ok(item.request && !item.item, 'This acceptance collection must contain flat requests');
  runEvents(item, 'prerequest');
  const request = item.request;
  const response = await fetch(replace(request.url), { method: request.method,
    headers: Object.fromEntries(request.header.filter(header => !header.disabled).map(header => [header.key, replace(header.value)])),
    body: request.body?.mode === 'raw' ? replace(request.body.raw) : undefined,
    signal: AbortSignal.timeout(20000) });
  const body = await response.json(); runEvents(item, 'test', response, body);
  requests++; console.log(`PASS ${item.name} (${response.status})`);
}
const out = path.join(root, 'docs/verification/stage4-artifacts'); fs.mkdirSync(out, { recursive: true });
const ids = Object.fromEntries([...variables.entries()].filter(([key]) => key.endsWith('Id')));
fs.writeFileSync(path.join(out, 'collection-results.json'), JSON.stringify({ status: 'passed', requests, assertions, prefix: variables.get('prefix'), ids, timestamp: new Date().toISOString() }, null, 2));
console.log(`PASS Collection: ${requests} requests, ${assertions} assertions`);

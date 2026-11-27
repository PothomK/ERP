import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const env = Object.fromEntries(fs.readFileSync(process.env.ERP_ENV_FILE || path.join(root, '.env'), 'utf8')
  .split(/\r?\n/).filter(line => line.trim() && !line.trim().startsWith('#') && line.includes('='))
  .map(line => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1).trim()]));
export const base = process.env.ERP_TEST_URL || `http://127.0.0.1:${env.ERP_WEB_PORT || '18080'}`;
export function createClient() {
  const tokens = {};
  async function api(role, method, route, data, expected = 200) {
    const response = await fetch(`${base}/api${route}`, { method,
      headers: { ...(tokens[role] ? { Authorization: `Bearer ${tokens[role]}` } : {}), ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(20000) });
    const body = await response.json();
    if (expected !== null) assert.equal(response.status, expected, `${method} ${route}: ${response.status} ${body.code || ''}`);
    if (response.status >= 400) { assert.ok(body.code); assert.ok(body.message); }
    return expected === null ? { status: response.status, body } : body;
  }
  async function login(roles = ['admin', 'purchase', 'sales', 'warehouse', 'finance']) {
    for (const role of roles) tokens[role] = (await api('', 'POST', '/auth/login', { username: role, password: env.ERP_DEMO_PASSWORD })).token;
  }
  return { api, login };
}

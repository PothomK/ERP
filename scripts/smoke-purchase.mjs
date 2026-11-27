import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const local = Object.fromEntries(fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/).filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const base = process.env.ERP_TEST_URL || `http://127.0.0.1:${local.ERP_WEB_PORT || '18080'}`;
const password = process.env.ERP_DEMO_PASSWORD || local.ERP_DEMO_PASSWORD;
const prefix = `P2-${Date.now()}`;
const checks = [];
function pass(text) { checks.push(text); console.log(`PASS ${text}`); }
async function api(role, method, route, data, status = 200) {
  const response = await fetch(`${base}/api${route}`, {
    method, headers: { ...(tokens[role] ? { Authorization: `Bearer ${tokens[role]}` } : {}), ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(15000),
  });
  const body = await response.json();
  assert.equal(response.status, status, `${method} ${route}: expected ${status}, got ${response.status} (${body.code || ''})`);
  if (status >= 400) { assert.ok(body.code); assert.ok(body.message); }
  return body;
}
const tokens = {};
for (const role of ['admin', 'purchase', 'warehouse', 'sales', 'finance']) {
  tokens[role] = (await api('', 'POST', '/auth/login', { username: role, password })).token;
}
pass('五角色真实登录');
const sku = await api('admin', 'POST', '/skus', { code: `${prefix}-SKU`, name: `${prefix}采购验收商品`, unit: '件', enabled: true }, 201);
const partner = await api('admin', 'POST', '/partners', { code: `${prefix}-SUP`, name: `${prefix}供应商`, type: 'SUPPLIER', contactName: '验收联系人', phone: '', enabled: true }, 201);
const input = { supplierId: partner.id, lines: [{ skuId: sku.id, quantity: 4, unitPrice: '20.00' }, { skuId: sku.id, quantity: 6, unitPrice: '20.00' }] };
let draft = await api('purchase', 'POST', '/purchase-orders', input, 201);
assert.equal(draft.status, 'DRAFT'); assert.equal(draft.totalAmount, '200.00'); assert.equal(draft.lines.length, 2);
pass('同SKU两行4+6，服务端计算200.00元草稿');
for (const role of ['admin', 'sales', 'warehouse', 'finance']) await api(role, 'POST', '/purchase-orders', input, 403);
await api('sales', 'GET', '/purchase-orders', undefined, 403);
await api('warehouse', 'GET', `/purchase-orders/${draft.id}`, undefined, 404);
await api('finance', 'GET', `/purchase-orders/${draft.id}`, undefined, 404);
pass('业务写权限与草稿可见范围由后端控制');
const oldVersion = draft.version;
draft = await api('purchase', 'PUT', `/purchase-orders/${draft.id}`, { ...input, version: oldVersion });
await api('purchase', 'PUT', `/purchase-orders/${draft.id}`, { ...input, version: oldVersion }, 409);
await api('purchase', 'POST', `/purchase-orders/${draft.id}/approve`, { version: oldVersion }, 409);
pass('旧版本编辑和审核返回409');
await api('admin', 'POST', `/purchase-orders/${draft.id}/approve`, { version: draft.version }, 403);
const approved = await api('purchase', 'POST', `/purchase-orders/${draft.id}/approve`, { version: draft.version });
assert.equal(approved.status, 'APPROVED');
await api('warehouse', 'GET', `/purchase-orders/${draft.id}`);
await api('finance', 'GET', `/purchase-orders/${draft.id}`, undefined, 404);
await api('purchase', 'PUT', `/purchase-orders/${draft.id}`, { ...input, version: approved.version }, 409);
pass('审核后仓库可读、财务不可读，已审核单不可编辑');
await api('admin', 'PUT', `/skus/${sku.id}`, { code: sku.code, name: '审核后修改名称', unit: '箱', enabled: false });
await api('admin', 'PUT', `/partners/${partner.id}`, { code: partner.code, name: '审核后修改供应商', type: 'SUPPLIER', contactName: '', phone: '', enabled: false });
const frozen = await api('purchase', 'GET', `/purchase-orders/${draft.id}`);
assert.equal(frozen.supplierName, partner.name); assert.equal(frozen.lines[0].skuName, sku.name); assert.equal(frozen.lines[0].unit, '件');
await api('purchase', 'POST', '/purchase-orders', input, 409);
pass('审核快照不随资料变更，停用资料不能用于新草稿');
for (const role of ['admin', 'purchase', 'sales', 'finance']) await api(role, 'POST', `/purchase-orders/${draft.id}/receive`, undefined, 403);
const receipts = await Promise.all(Array.from({ length: 4 }, () => api('warehouse', 'POST', `/purchase-orders/${draft.id}/receive`)));
assert.ok(receipts.every(r => r.id === receipts[0].id));
const receipt = receipts[0];
assert.equal(receipt.lines.length, 1); assert.equal(receipt.lines[0].quantity, 10);
const repeat = await api('warehouse', 'POST', `/purchase-orders/${draft.id}/receive`); assert.equal(repeat.id, receipt.id);
const inventory = await api('warehouse', 'GET', `/inventory?q=${sku.code}`); assert.equal(inventory.items[0].stockQuantity, 10);
const movement = await api('warehouse', 'GET', `/stock-movements?skuId=${sku.id}`);
assert.equal(movement.total, 1); assert.equal(movement.items[0].quantity, 10); assert.equal(movement.items[0].sourceId, receipt.id);
assert.equal(movement.items[0].skuName, sku.name);
pass('四次并发加一次顺序收货均返回同一结果，库存只+10、流水仅一条');
const received = await api('finance', 'GET', `/purchase-orders/${draft.id}`);
assert.equal(received.status, 'RECEIVED'); assert.equal(received.totalAmount, '200.00');
assert.equal(received.events.filter(e => e.action === 'RECEIVED').length, 1);
await api('purchase', 'GET', `/stock-receipts/${receipt.id}`);
await api('purchase', 'GET', '/stock-movements', undefined, 403);
await api('sales', 'GET', '/stock-movements', undefined, 403);
await api('warehouse', 'GET', '/stock-movements?from=2026-12-31&to=2026-01-01', undefined, 400);
pass('已收货详情及收货来源可追溯，流水权限与日期校验正确');
await api('purchase', 'POST', `/purchase-orders/${draft.id}/cancel`, { version: received.version }, 409);
await api('admin', 'PATCH', `/skus/${sku.id}/status`, { enabled: true });
await api('admin', 'PATCH', `/partners/${partner.id}/status`, { enabled: true });
let canceled = await api('purchase', 'POST', '/purchase-orders', input, 201);
canceled = await api('purchase', 'POST', `/purchase-orders/${canceled.id}/approve`, { version: canceled.version });
canceled = await api('purchase', 'POST', `/purchase-orders/${canceled.id}/cancel`, { version: canceled.version });
assert.equal(canceled.status, 'CANCELLED');
await api('warehouse', 'POST', `/purchase-orders/${canceled.id}/receive`, undefined, 409);
assert.equal((await api('warehouse', 'GET', `/inventory?q=${sku.code}`)).items[0].stockQuantity, 10);
pass('审核后取消阻止收货，已收货单不可取消且余额不变');
const filtered = await api('purchase', 'GET', `/purchase-orders?supplierId=${partner.id}&size=1&page=2`);
assert.equal(filtered.total, 2); assert.equal(filtered.items.length, 1);
for (const price of ['0', '-1.00', '0.001', '10000000000000000.00']) await api('purchase', 'POST', '/purchase-orders', { supplierId: partner.id, lines: [{ skuId: sku.id, quantity: 1, unitPrice: price }] }, 400);
await api('purchase', 'POST', '/purchase-orders', { supplierId: partner.id, lines: [{ skuId: sku.id, quantity: 1.1, unitPrice: '20.00' }] }, 400);
pass('采购分页以及非法金额、非整数数量被校验');
const result = { checks, prefix, purchaseOrderId: draft.id, receiptId: receipt.id, skuId: sku.id, supplierId: partner.id, timestamp: new Date().toISOString() };
const destination = path.join(root, 'docs/verification/stage2-artifacts');
fs.mkdirSync(destination, { recursive: true });
fs.writeFileSync(path.join(destination, 'api-results.json'), JSON.stringify(result, null, 2));
console.log(`完成 ${checks.length} 组API验收，保留数据前缀 ${prefix}。应付持久化由MySQL集成测试及部署数据库核查。`);

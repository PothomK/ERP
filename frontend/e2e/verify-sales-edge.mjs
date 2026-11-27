import { chromium, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const env = Object.fromEntries(fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/).filter(line => line.includes('=')).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
const base = process.env.ERP_TEST_URL || `http://127.0.0.1:${env.ERP_WEB_PORT || '18080'}`;
const out = path.join(root, 'docs/verification/stage3-artifacts'); fs.mkdirSync(out, { recursive: true });
const prefix = `P3EDGE-${Date.now()}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
page.setDefaultTimeout(15000);
const checks = []; const errors = []; const tokens = {};
page.on('pageerror', error => errors.push(error.message));
const pass = name => { checks.push(name); console.log(`PASS ${name}`); };
const shot = name => page.screenshot({ path: path.join(out, `edge-${name}.png`), fullPage: true });
async function request(role, method, endpoint, data, status = 200) {
  const response = await page.request.fetch(`${base}/api${endpoint}`, { method, headers: tokens[role] ? { Authorization: `Bearer ${tokens[role]}` } : {}, ...(data === undefined ? {} : { data }) });
  expect(response.status()).toBe(status); return response.json();
}
const selector = label => page.getByLabel(label, { exact: true }).locator('xpath=ancestor::div[contains(@class,"ant-select-selector")]');
const options = () => page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content');
async function remoteSearch(label, text, endpoint) {
  const input = page.getByLabel(label, { exact: true });
  if (await input.getAttribute('aria-expanded') !== 'true') await selector(label).click();
  const response = page.waitForResponse(response => new URL(response.url()).pathname === `/api/${endpoint}` && new URL(response.url()).searchParams.get('q') === text);
  await input.fill(text);
  expect((await response).status()).toBe(200);
  await expect(input).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-spin-spinning')).toHaveCount(0);
}
async function choose(label, text, endpoint) {
  await remoteSearch(label, text, endpoint); await options().filter({ hasText: text }).first().click();
}
async function login(role = 'sales') {
  if (await page.getByRole('button', { name: '退出登录', exact: true }).isVisible()) await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await page.goto(`${base}/login`); await page.getByLabel('账号', { exact: true }).fill(role);
  await page.getByLabel('密码', { exact: true }).fill(env.ERP_DEMO_PASSWORD);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('button', { name: '退出登录', exact: true })).toBeVisible();
}
const line = (sku, quantity = 1) => ({ skuId: sku.id, quantity, unitPrice: '20.00' });
async function saveResponse(id) {
  const response = page.waitForResponse(response => new URL(response.url()).pathname === `/api/sales-orders/${id}` && response.request().method() === 'PUT');
  await page.getByRole('button', { name: '保存草稿', exact: true }).click(); return response;
}

try {
  for (const role of ['admin', 'sales', 'purchase', 'warehouse']) tokens[role] = (await request('', 'POST', '/auth/login', { username: role, password: env.ERP_DEMO_PASSWORD })).token;
  const customer = await request('admin', 'POST', '/partners', { code: `${prefix}-BOTH`, name: `${prefix}边界两用单位`, type: 'BOTH', enabled: true }, 201);
  const customerOnly = await request('admin', 'POST', '/partners', { code: `${prefix}-CUSTOMER`, name: `${prefix}边界客户`, type: 'CUSTOMER', enabled: true }, 201);
  const supplierOnly = await request('admin', 'POST', '/partners', { code: `${prefix}-SUPPLIER`, name: `${prefix}边界供应商`, type: 'SUPPLIER', enabled: true }, 201);
  const active = await request('admin', 'POST', '/skus', { code: `${prefix}-ACTIVE`, name: '边界验收启用商品', unit: '件', enabled: true }, 201);
  const old = await request('admin', 'POST', '/skus', { code: `${prefix}-OLD`, name: '边界验收历史商品', unit: '箱', enabled: true }, 201);
  const stale = await request('sales', 'POST', '/sales-orders', { customerId: customer.id, lines: [line(old)] }, 201);
  await request('admin', 'PATCH', `/skus/${old.id}/status`, { enabled: false });
  await login();
  await page.goto(`${base}/sales-orders/new`);
  await remoteSearch('客户', prefix, 'partners');
  await expect(options()).toHaveCount(2);
  await expect(options().filter({ hasText: customer.code })).toHaveCount(1);
  await expect(options().filter({ hasText: customerOnly.code })).toHaveCount(1);
  await expect(options().filter({ hasText: supplierOnly.code })).toHaveCount(0);
  await options().filter({ hasText: customer.code }).click();
  pass('销售客户选择包含CUSTOMER及BOTH，排除纯供应商，正常选择两用单位');
  await choose('第1行商品', active.code, 'skus');
  await remoteSearch('第1行商品', `${prefix}-MISSING`, 'skus');
  await expect(options()).toHaveCount(0);
  await page.keyboard.press('Escape'); await page.getByLabel('第1行数量', { exact: true }).click();
  await expect(selector('第1行商品')).toContainText(active.code);
  await expect(selector('第1行商品')).toContainText(active.name);
  pass('新选择商品后搜索无匹配项再关闭下拉框，仍显示已选编码与名称');

  await page.goto(`${base}/sales-orders/${stale.id}/edit`);
  await expect(selector('第1行商品')).toContainText(old.code);
  await remoteSearch('第1行商品', old.code, 'skus');
  await expect(options()).toHaveCount(0); await page.keyboard.press('Escape');
  await page.getByLabel('第1行数量', { exact: true }).click();
  await page.getByRole('button', { name: '添加明细', exact: true }).click();
  await remoteSearch('第2行商品', old.code, 'skus');
  await expect(options()).toHaveCount(0); await page.keyboard.press('Escape');
  await page.getByLabel('第2行数量', { exact: true }).click();
  await page.getByRole('button', { name: '删除第2行', exact: true }).click();
  await page.getByLabel('第1行数量', { exact: true }).fill('5');
  const inactiveResponse = await saveResponse(stale.id); expect(inactiveResponse.status()).toBe(409);
  await expect(page.getByLabel('第1行数量', { exact: true })).toHaveValue('5');
  await expect(selector('第1行商品')).toContainText(old.code); await shot('disabled-snapshot');
  pass('停用旧商品仅保留当前快照标签，不出现在搜索或新增明细选项；保存拒绝后输入仍保留');

  const editable = await request('sales', 'POST', '/sales-orders', { customerId: customer.id, lines: [line(active)] }, 201);
  await page.goto(`${base}/sales-orders/${editable.id}/edit`);
  await page.getByLabel('第1行数量', { exact: true }).fill('2');
  await request('sales', 'PUT', `/sales-orders/${editable.id}`, { version: editable.version, customerId: customer.id, lines: [line(active, 3)] });
  expect((await saveResponse(editable.id)).status()).toBe(409);
  await expect(page.getByLabel('第1行数量', { exact: true })).toHaveValue('2');
  await page.getByRole('button', { name: '刷新单据版本', exact: true }).click();
  await expect(page.getByRole('button', { name: '保存草稿', exact: true })).toBeEnabled();
  await expect(page.getByLabel('第1行数量', { exact: true })).toHaveValue('2');
  const savedResponse = await saveResponse(editable.id); expect(savedResponse.status()).toBe(200); const saved = await savedResponse.json();
  expect(saved.lines[0].quantity).toBe(2);
  await expect(page.getByRole('heading', { name: editable.orderNo })).toBeVisible();
  pass('真实版本竞争返回409，刷新版本仍保留数量2，核对后成功保存到数据库');

  await page.goto(`${base}/sales-orders/${editable.id}/edit`);
  await page.getByLabel('第1行数量', { exact: true }).fill('4');
  await request('sales', 'POST', `/sales-orders/${editable.id}/approve`, { version: saved.version });
  expect((await saveResponse(editable.id)).status()).toBe(409);
  await page.getByRole('button', { name: '刷新单据版本', exact: true }).click();
  await expect(page.getByText('此销售单已不再是草稿，不能继续保存', { exact: true })).toBeVisible();
  await expect(page.getByText('单据已不再是草稿，未保存输入已保留供核对，不能继续保存。', { exact: true })).toBeVisible();
  await expect(page.getByLabel('第1行数量', { exact: true })).toHaveValue('4');
  await expect(page.getByLabel('第1行数量', { exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '保存草稿', exact: true })).toBeDisabled(); await shot('approved-edit-conflict');
  pass('其他操作人审核后，刷新冲突上下文保留未提交数量4并只读展示，禁止再保存');
  await page.goto(`${base}/sales-orders/${editable.id}`);
  await expect(page.getByRole('heading', { name: editable.orderNo })).toBeVisible();
  await expect(page.getByRole('button', { name: '确认出库', exact: true })).toHaveCount(0);
  await page.goto(`${base}/stock-movements`);
  await expect(page.getByText('没有访问权限', { exact: true })).toBeVisible();
  await shot('sales-permission');
  pass('销售已审核详情没有出库按钮，直接库存流水路由被拒绝');

  const cancelled = await request('sales', 'POST', '/sales-orders', { customerId: customer.id, lines: [line(active)] }, 201);
  await page.goto(`${base}/sales-orders/${cancelled.id}`);
  await page.getByRole('button', { name: '取消销售单', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认取消', exact: true }).click();
  await expect(page.getByRole('button', { name: '取消销售单', exact: true })).toHaveCount(0);
  await expect(page.getByText('商品和客户资料采用审核时的快照。', { exact: true })).toHaveCount(0);
  expect((await request('sales', 'GET', `/sales-orders/${cancelled.id}`)).status).toBe('CANCELLED');
  pass('草稿通过界面确认取消，未审核的取消单不显示审核快照说明');

  const listUrl = `${base}/sales-orders?q=${encodeURIComponent(prefix)}`;
  await page.goto(listUrl); await expect(page.getByRole('link', { name: cancelled.orderNo, exact: true })).toBeVisible();
  let release; const gate = new Promise(resolve => { release = resolve; });
  const delay = async route => { await gate; await route.continue(); };
  await page.route('**/api/sales-orders?*', delay);
  await page.getByRole('button', { name: '刷新', exact: true }).click();
  await expect(page.locator('.ant-spin-spinning')).toBeVisible(); await shot('loading'); release();
  await expect(page.locator('.ant-spin-spinning')).toHaveCount(0); await page.unroute('**/api/sales-orders?*', delay);
  pass('销售列表延迟请求显示加载进度并恢复');

  const failure = route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ code: 'QA_FAILURE', message: '验收模拟：销售列表暂时不可用' }) });
  await page.route('**/api/sales-orders?*', failure);
  await page.getByRole('button', { name: '刷新', exact: true }).click();
  await expect(page.getByText('以下为上次加载的结果，本次查询尚未成功。', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: cancelled.orderNo, exact: true })).toBeVisible(); await shot('partial');
  await page.reload(); await expect(page.getByText('列表加载失败，请重试。', { exact: true })).toBeVisible(); await shot('initial-error');
  await page.unroute('**/api/sales-orders?*', failure);
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await expect(page.getByRole('link', { name: cancelled.orderNo, exact: true })).toBeVisible();
  pass('刷新失败保留旧销售单并标注未更新；首次失败提供重试且可恢复');
  const emptyResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/sales-orders' && new URL(response.url()).searchParams.get('q') === `${prefix}-NO-ORDER`);
  await page.getByLabel('单号 / 客户', { exact: true }).fill(`${prefix}-NO-ORDER`);
  expect((await emptyResponse).status()).toBe(200);
  await expect(page.getByText('没有匹配的销售单', { exact: true })).toBeVisible(); await shot('empty');
  await page.getByRole('button', { name: '重置筛选', exact: true }).click();
  await expect(page.getByText('没有匹配的销售单', { exact: true })).toHaveCount(0);
  pass('无匹配销售单提示与重置筛选可用');

  await login('admin');
  await page.goto(`${base}/sales-orders/${editable.id}`);
  await expect(page.getByRole('heading', { name: editable.orderNo })).toBeVisible();
  for (const name of ['编辑草稿', '审核', '取消销售单', '确认出库']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  await shot('admin-readonly');
  // Stock setup uses normal business APIs, never direct balance updates.
  let purchase = await request('purchase', 'POST', '/purchase-orders', { supplierId: supplierOnly.id, lines: [line(active, 10)] }, 201);
  purchase = await request('purchase', 'POST', `/purchase-orders/${purchase.id}/approve`, { version: purchase.version });
  await request('warehouse', 'POST', `/purchase-orders/${purchase.id}/receive`);
  const shipment = await request('warehouse', 'POST', `/sales-orders/${editable.id}/ship`);
  await page.reload();
  await expect(page.getByRole('button', { name: '查看出库单', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '查看出库单', exact: true }).click();
  await expect(page.getByRole('heading', { name: shipment.shipmentNo })).toBeVisible();
  await expect(page.getByRole('link', { name: editable.orderNo, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '该商品流水', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '确认出库', exact: true })).toHaveCount(0);
  await shot('admin-shipment');
  pass('管理员只读销售与出库详情，可追溯销售单和流水但没有业务写按钮');

  await login('sales');
  await page.goto(`${base}/stock-shipments/${shipment.id}`);
  await expect(page.getByRole('heading', { name: shipment.shipmentNo })).toBeVisible();
  await expect(page.getByRole('link', { name: editable.orderNo, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '该商品流水', exact: true })).toHaveCount(0);
  pass('销售可读自己的出库结果并回链销售单，不提供越权流水入口');
  expect(errors).toEqual([]); pass('边界操作没有未处理浏览器异常');
  fs.writeFileSync(path.join(out, 'ui-edge-results.json'), JSON.stringify({ status: 'passed', checks, errors, prefix, orderIds: [stale.id, editable.id, cancelled.id], shipmentId: shipment.id, timestamp: new Date().toISOString() }, null, 2));
} catch (error) {
  await shot('failure');
  fs.writeFileSync(path.join(out, 'ui-edge-results.json'), JSON.stringify({ status: 'failed', checks, errors, failure: error.message, prefix, timestamp: new Date().toISOString() }, null, 2));
  throw error;
}
finally { await browser.close(); }

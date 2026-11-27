// Real Chrome and API; only response order is delayed for the stale-response case.
// The browser clock makes the 300 ms debounce and IME boundaries deterministic.
import { chromium, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const env = Object.fromEntries(fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/)
  .filter(line => /^\s*[A-Za-z_][A-Za-z0-9_]*\s*=/.test(line))
  .map(line => { const i = line.indexOf('='); return [line.slice(0, i).trim(), line.slice(i + 1).trim().replace(/^(['"])(.*)\1$/, '$2')]; }));
const password = process.env.ERP_DEMO_PASSWORD || env.ERP_DEMO_PASSWORD;
if (!password) throw new Error('请配置 ERP_DEMO_PASSWORD。');
const base = process.env.ERP_TEST_URL || `http://127.0.0.1:${env.ERP_WEB_PORT || '18080'}`;
const out = path.join(root, 'docs/verification/auto-filter-artifacts');
fs.mkdirSync(out, { recursive: true });
const prefix = `AUTO-${Date.now()}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
page.setDefaultTimeout(15_000);
const checks = [], errors = [], tokens = {}, requests = [], fixtures = {};
let clockPaused = false;
page.on('pageerror', error => errors.push(error.message));
page.on('request', request => {
  const url = new URL(request.url());
  if (request.method() === 'GET' && url.pathname.startsWith('/api/')) requests.push({ path: url.pathname, query: Object.fromEntries(url.searchParams) });
});
const pass = name => { checks.push(name); console.log(`PASS ${name}`); };
const rows = () => page.locator('.ant-table-tbody > tr[data-row-key]');
const shot = name => page.screenshot({ path: path.join(out, `${name}.png`), fullPage: true });
const readQuery = key => new URL(page.url()).searchParams.get(key) || '';
const matches = (url, endpoint, expected = {}) => url.pathname === `/api/${endpoint}` && Object.entries(expected).every(([key, value]) => (url.searchParams.get(key) || '') === String(value));
const responseFor = (endpoint, expected = {}) => page.waitForResponse(response => response.request().method() === 'GET' && matches(new URL(response.url()), endpoint, expected));
async function responseBody(pending) { const response = await pending; expect(response.status()).toBe(200); return response.json(); }
async function settled() {
  await expect(page.locator('.ant-spin-spinning')).toHaveCount(0);
  await expect(page.locator('.list-alert')).toHaveCount(0);
}
async function request(role, method, endpoint, data, status = 200) {
  const response = await page.request.fetch(`${base}/api${endpoint}`, { method, headers: tokens[role] ? { Authorization: `Bearer ${tokens[role]}` } : {}, ...(data === undefined ? {} : { data }) });
  expect(response.status()).toBe(status); return response.json();
}
async function login(username) {
  if (await page.getByRole('button', { name: '退出登录', exact: true }).isVisible()) await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await page.goto(`${base}/login`);
  await page.getByLabel('账号', { exact: true }).fill(username);
  await page.getByLabel('密码', { exact: true }).fill(password);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('button', { name: '退出登录', exact: true })).toBeVisible();
  await settled();
}
async function gotoList(pathname, endpoint, query = {}) {
  const pending = responseFor(endpoint, query);
  await page.goto(`${base}${pathname}?${new URLSearchParams(query)}`);
  const result = await responseBody(pending); await settled(); return result;
}
async function select(label, text) {
  const input = page.getByLabel(label, { exact: true });
  await input.focus(); await input.press('ArrowDown');
  await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').getByText(text, { exact: true }).click();
}
async function selectFilter(endpoint, label, text, expected) {
  const pending = responseFor(endpoint, expected);
  await select(label, text);
  const result = await responseBody(pending); await settled();
  for (const [key, value] of Object.entries(expected)) await expect.poll(() => readQuery(key)).toBe(String(value));
  return result;
}
async function textFilter(endpoint, label, value) {
  const pending = responseFor(endpoint, { q: value, page: '1' });
  await page.getByLabel(label, { exact: true }).fill(value);
  const result = await responseBody(pending); await settled(); return result;
}
const listRequests = endpoint => requests.filter(request => request.path === `/api/${endpoint}`);

try {
  for (const role of ['admin', 'purchase', 'sales', 'warehouse', 'finance']) tokens[role] = (await request('', 'POST', '/auth/login', { username: role, password })).token;
  fixtures.skus = [];
  for (let index = 1; index <= 21; index++) fixtures.skus.push(await request('admin', 'POST', '/skus', {
    code: `${prefix}-${String(index).padStart(2, '0')}`, name: `${prefix}中文商品${String(index).padStart(2, '0')}`, unit: '件', enabled: true,
  }, 201));
  fixtures.partners = [];
  for (const type of ['SUPPLIER', 'CUSTOMER', 'BOTH']) fixtures.partners.push(await request('admin', 'POST', '/partners', {
    code: `${prefix}-${type}`, name: `${prefix}中文单位${type}`, type, enabled: true,
  }, 201));
  const supplier = fixtures.partners[0];
  fixtures.orders = [];
  for (const status of ['DRAFT', 'APPROVED', 'RECEIVED']) {
    let order = await request('purchase', 'POST', '/purchase-orders', { supplierId: supplier.id, lines: [{ skuId: fixtures.skus[0].id, quantity: 1, unitPrice: '20.00' }] }, 201);
    if (status !== 'DRAFT') order = await request('purchase', 'POST', `/purchase-orders/${order.id}/approve`, { version: order.version });
    if (status === 'RECEIVED') fixtures.receipt = await request('warehouse', 'POST', `/purchase-orders/${order.id}/receive`);
    fixtures.orders.push(order);
  }
  const payables = await request('finance', 'GET', `/payables?purchaseOrderId=${fixtures.receipt.purchaseOrderId}`);
  expect(payables.total).toBe(1); expect(payables.items[0].status).toBe('UNPAID');
  fixtures.payable = payables.items[0];
  fixtures.salesOrders = [];
  const customer = fixtures.partners[1];
  for (const status of ['DRAFT', 'APPROVED']) {
    let order = await request('sales', 'POST', '/sales-orders', { customerId: customer.id, lines: [{ skuId: fixtures.skus[0].id, quantity: 1, unitPrice: '30.00' }] }, 201);
    if (status === 'APPROVED') order = await request('sales', 'POST', `/sales-orders/${order.id}/approve`, { version: order.version });
    fixtures.salesOrders.push(order);
  }
  pass('独立前缀真实数据：21件商品、3类单位、采购入库及未付应付，以及草稿/已审核销售单');
  await login('admin');

  for (const config of [
    { path: '/products', endpoint: 'skus', label: '状态', text: '启用', filter: { enabled: 'true' }, total: 21 },
    { path: '/partners', endpoint: 'partners', label: '类型', text: '供应商', filter: { type: 'SUPPLIER' }, total: 1 },
    { path: '/inventory', endpoint: 'inventory', label: '状态', text: '启用', filter: { enabled: 'true' }, total: 21 },
    { path: '/purchase-orders', endpoint: 'purchase-orders', label: '单据状态', text: '草稿', filter: { status: 'DRAFT' }, total: 1 },
    { path: '/receipts', endpoint: 'purchase-orders', label: '单据状态', text: '已收货', filter: { status: 'RECEIVED' }, total: 1 },
    { path: '/sales-orders', endpoint: 'sales-orders', label: '单据状态', text: '已审核', filter: { status: 'APPROVED' }, total: 1 },
    { path: '/shipments', endpoint: 'sales-orders', label: '单据状态', text: '已出库', filter: { status: 'SHIPPED' }, total: 0 },
    { path: '/stock-movements', endpoint: 'stock-movements', label: '变动类型', text: '出库', filter: { type: 'OUT' }, total: 0 },
    { path: '/payables', endpoint: 'payables', label: '付款状态', text: '已付', filter: { status: 'PAID' }, total: 0 },
  ]) {
    await gotoList(config.path, config.endpoint, { q: prefix });
    await expect(page.getByRole('button', { name: '查询', exact: true })).toHaveCount(0);
    const filtered = await selectFilter(config.endpoint, config.label, config.text, { ...config.filter, page: '1' });
    expect(filtered.total).toBe(config.total);
    expect(readQuery('q')).toBe(prefix);
    pass(`${config.path} 无查询按钮，选择条件自动更新URL和真实结果`);
  }

  await gotoList('/products', 'skus', { q: prefix });
  await expect(rows()).toHaveCount(20);
  await page.clock.install({ time: new Date() });
  await page.clock.pauseAt(new Date(Date.now() + 1000)); clockPaused = true;
  const input = page.getByLabel('编码 / 名称', { exact: true });
  let before = listRequests('skus').length;
  let pending = responseFor('skus', { q: fixtures.skus[0].code });
  await input.fill(`${prefix}-`); await page.clock.runFor(150);
  await input.fill(`${prefix}-0`); await page.clock.runFor(150);
  await input.fill(fixtures.skus[0].code); await page.clock.runFor(299);
  expect(listRequests('skus').length).toBe(before);
  expect(readQuery('q')).toBe(prefix);
  await page.clock.runFor(1); expect((await responseBody(pending)).total).toBe(1); await settled();
  expect(listRequests('skus').length).toBe(before + 1);
  await expect(rows()).toHaveCount(1);
  pass('连续文本输入取消前次计时：最后输入299ms内无请求，第300ms仅查询一次');

  pending = responseFor('skus', { q: '' });
  await input.fill('');
  await responseBody(pending); await settled();
  expect(readQuery('q')).toBe('');
  pass('清空文字无需推进防抖时钟，立即更新查询');

  before = listRequests('skus').length;
  await input.dispatchEvent('compositionstart', { data: '' });
  await input.fill('中文'); await page.clock.runFor(600);
  await input.fill(fixtures.skus[1].name); await page.clock.runFor(600);
  expect(listRequests('skus').length).toBe(before); expect(readQuery('q')).toBe('');
  pending = responseFor('skus', { q: fixtures.skus[1].name });
  await input.dispatchEvent('compositionend', { data: fixtures.skus[1].name });
  await page.clock.runFor(299); expect(listRequests('skus').length).toBe(before);
  await page.clock.runFor(1); expect((await responseBody(pending)).total).toBe(1); await settled();
  pass('中文输入法组合期间不查询；组合结束后300ms查询完整中文');

  await input.fill(`${prefix}-OBSOLETE`); await page.clock.runFor(150);
  before = listRequests('skus').length;
  pending = responseFor('skus', { q: '' });
  await page.getByRole('button', { name: '重置', exact: true }).click();
  await responseBody(pending); await page.clock.runFor(1000); await settled();
  expect(listRequests('skus').length).toBe(before + 1);
  expect(listRequests('skus').some(request => request.query.q === `${prefix}-OBSOLETE`)).toBe(false);
  await expect(input).toHaveValue(''); expect(readQuery('q')).toBe('');
  pass('输入尚未提交时重置清空表单与URL、取消旧防抖任务，并且只请求一次');
  before = listRequests('skus').length;
  pending = responseFor('skus', { q: '' });
  await page.getByRole('button', { name: '重置', exact: true }).click();
  await responseBody(pending); await page.clock.runFor(1000); await settled();
  expect(listRequests('skus').length).toBe(before + 1);
  pass('已是默认筛选时重置只刷新一次，不产生重复请求');

  pending = responseFor('skus', { q: prefix });
  await input.fill(prefix); await page.clock.runFor(300); await responseBody(pending); await settled();
  pending = responseFor('skus', { q: prefix, page: '2' });
  await page.locator('.ant-pagination-item-2').click(); await responseBody(pending); await settled();
  await expect(rows()).toHaveCount(1); expect(readQuery('page')).toBe('2');
  pending = responseFor('skus', { q: fixtures.skus[0].code, page: '1' });
  await input.fill(fixtures.skus[0].code); await page.clock.runFor(299);
  expect(readQuery('page')).toBe('2');
  await page.clock.runFor(1); await responseBody(pending); await settled();
  expect(readQuery('page')).toBe('1'); await expect(rows()).toHaveCount(1);
  pass('第二页输入新条件，防抖提交后回第一页并展示正确商品');
  // A selection must work while the debounce clock is paused: no hidden timer is needed.
  const selected = await selectFilter('skus', '状态', '停用', { enabled: 'false', page: '1' });
  expect(selected.total).toBe(0);
  pass('选择状态无需推进时钟，立即提交筛选');
  await selectFilter('skus', '状态', '启用', { enabled: 'true', page: '1' });
  await page.clock.resume(); clockPaused = false;
  await shot('products-1280');

  // Hold a genuine old API response until after a later query has rendered.
  await gotoList('/products', 'skus', { q: prefix });
  let releaseOld, oldCaptured, oldDone;
  const gate = new Promise(resolve => { releaseOld = resolve; });
  const captured = new Promise(resolve => { oldCaptured = resolve; });
  const delivered = new Promise(resolve => { oldDone = resolve; });
  const delayOld = async route => {
    if (new URL(route.request().url()).searchParams.get('q') !== fixtures.skus[0].code) return route.continue();
    try { const response = await route.fetch(); oldCaptured(); await gate; await route.fulfill({ response }); }
    finally { oldDone(); }
  };
  await page.route('**/api/skus?*', delayOld);
  try {
    await input.fill(fixtures.skus[0].code);
    await Promise.race([captured, new Promise((_, reject) => setTimeout(() => reject(new Error('旧查询未到达拦截器')), 15000))]);
    expect((await textFilter('skus', '编码 / 名称', fixtures.skus[1].code)).total).toBe(1);
    await expect(rows()).toContainText(fixtures.skus[1].code);
    releaseOld(); await delivered;
    await page.waitForTimeout(400);
    await expect(rows()).toHaveCount(1); await expect(rows()).toContainText(fixtures.skus[1].code);
    await expect(rows()).not.toContainText(fixtures.skus[0].code);
    expect(readQuery('q')).toBe(fixtures.skus[1].code);
  } finally { releaseOld(); await page.unroute('**/api/skus?*', delayOld); }
  pass('快速变更条件后释放旧真实响应，最新条件和结果保持一致');

  await gotoList('/purchase-orders', 'purchase-orders', { q: prefix });
  await selectFilter('purchase-orders', '单据状态', '草稿', { status: 'DRAFT', page: '1' });
  const returnUrl = page.url();
  await page.getByRole('link', { name: fixtures.orders[0].orderNo, exact: true }).click();
  await page.getByRole('button', { name: '返回列表', exact: true }).click();
  await expect(page).toHaveURL(returnUrl); await expect(rows()).toHaveCount(1);
  await expect(page.getByLabel('单号 / 供应商', { exact: true })).toHaveValue(prefix);
  pass('自动筛选采购单进入详情后返回，恢复文字、状态和列表上下文');

  await gotoList('/stock-movements', 'stock-movements', { q: prefix });
  const skuSearch = responseFor('skus', { q: fixtures.skus[0].code });
  await page.getByLabel('商品', { exact: true }).fill(fixtures.skus[0].code);
  await responseBody(skuSearch);
  pending = responseFor('stock-movements', { skuId: fixtures.skus[0].id, page: '1' });
  await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content').filter({ hasText: fixtures.skus[0].code }).first().click();
  expect((await responseBody(pending)).total).toBe(1); await settled();
  expect(readQuery('skuId')).toBe(String(fixtures.skus[0].id));
  pass('流水远程商品选择完成后自动请求并更新skuId');
  before = listRequests('stock-movements').length;
  await page.getByLabel('开始日期', { exact: true }).fill('0001-01-01');
  await expect(page.getByText('请输入 1000–9999 年之间的有效日期（YYYY-MM-DD）', { exact: true })).toBeVisible();
  await page.waitForTimeout(450);
  expect(listRequests('stock-movements').length).toBe(before); expect(readQuery('from')).toBe('');
  pass('日期0001显示字段错误且不发送超出数据库范围的请求');
  pending = responseFor('stock-movements', { from: '2000-01-01' });
  await page.getByLabel('开始日期', { exact: true }).fill('2000-01-01'); await responseBody(pending); await settled();
  await expect(page.getByText('请输入 1000–9999 年之间的有效日期（YYYY-MM-DD）', { exact: true })).toHaveCount(0);
  before = listRequests('stock-movements').length;
  await page.getByLabel('结束日期', { exact: true }).fill('1999-12-31');
  await expect(page.getByText('结束日期不能早于开始日期', { exact: true })).toBeVisible();
  await page.waitForTimeout(450);
  expect(listRequests('stock-movements').length).toBe(before); expect(readQuery('to')).toBe('');
  pending = responseFor('stock-movements', { from: '2000-01-01', to: '2099-12-31' });
  await page.getByLabel('结束日期', { exact: true }).fill('2099-12-31');
  expect((await responseBody(pending)).total).toBe(1); await settled();
  await expect(page.getByText('结束日期不能早于开始日期', { exact: true })).toHaveCount(0);
  expect(readQuery('to')).toBe('2099-12-31');
  pass('流水非法日期范围显示错误且不请求，修正后自动查询正确结果');
  before = listRequests('stock-movements').length;
  await page.getByLabel('开始日期', { exact: true }).fill('2100-01-01');
  await expect(page.getByText('结束日期不能早于开始日期', { exact: true })).toBeVisible();
  await page.waitForTimeout(450);
  expect(listRequests('stock-movements').length).toBe(before); expect(readQuery('from')).toBe('2000-01-01');
  pending = responseFor('stock-movements', { from: '2001-01-01', to: '2099-12-31' });
  await page.getByLabel('开始日期', { exact: true }).fill('2001-01-01');
  expect((await responseBody(pending)).total).toBe(1); await settled();
  await expect(page.getByText('结束日期不能早于开始日期', { exact: true })).toHaveCount(0);
  pass('更改开始日期同样重新校验范围，非法不请求、修正后自动恢复');
  await shot('movements-1280');
  before = listRequests('stock-movements').length;
  pending = responseFor('stock-movements', { q: '', skuId: '', type: '', from: '', to: '' });
  await page.getByRole('button', { name: '重置', exact: true }).click(); await responseBody(pending); await settled();
  await page.waitForTimeout(350); expect(listRequests('stock-movements').length).toBe(before + 1);
  for (const key of ['q', 'skuId', 'type', 'from', 'to']) expect(readQuery(key)).toBe('');
  pass('流水重置清除文本、商品、类型与日期条件，且只请求一次');

  await login('warehouse');
  await gotoList('/receipts', 'purchase-orders', { q: prefix, status: 'RECEIVED' });
  await expect(rows()).toHaveCount(1);
  pending = responseFor('purchase-orders', { q: '', status: 'APPROVED', page: '1' });
  await page.getByRole('button', { name: '重置', exact: true }).click();
  const waiting = await responseBody(pending); await settled();
  expect(waiting.items.every(order => order.status === 'APPROVED')).toBe(true);
  expect(readQuery('status')).toBe('APPROVED');
  await expect(page.getByLabel('单号 / 供应商', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('单据状态', { exact: true }).locator('xpath=ancestor::div[contains(@class,"ant-select-selector")]')).toContainText('已审核');
  await page.setViewportSize({ width: 1024, height: 768 });
  const collapse = page.getByRole('button', { name: '折叠侧栏' });
  if (await collapse.isVisible()) await collapse.click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot('receipts-1024');
  pass('仓库待收货重置恢复已审核默认条件，1024宽布局无水平溢出');

  await gotoList('/shipments', 'sales-orders', { q: prefix, status: 'SHIPPED' });
  await expect(rows()).toHaveCount(0);
  await expect(page.getByRole('button', { name: '查询', exact: true })).toHaveCount(0);
  before = listRequests('sales-orders').length;
  pending = responseFor('sales-orders', { q: '', status: 'APPROVED', page: '1' });
  await page.getByRole('button', { name: '重置', exact: true }).click();
  const awaitingShipment = await responseBody(pending); await settled();
  await page.waitForTimeout(350); expect(listRequests('sales-orders').length).toBe(before + 1);
  expect(awaitingShipment.total).toBeGreaterThan(0);
  expect(awaitingShipment.items.every(order => order.status === 'APPROVED')).toBe(true);
  expect(readQuery('status')).toBe('APPROVED'); expect(readQuery('page')).toBe('1');
  await expect(page.getByLabel('单号 / 客户', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('单据状态', { exact: true }).locator('xpath=ancestor::div[contains(@class,"ant-select-selector")]')).toContainText('已审核');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot('shipments-1024');
  pass('仓库待出库重置恢复已审核默认条件，仅一次请求且1024宽布局无水平溢出');

  pending = responseFor('payables', { status: 'OPEN' });
  await login('finance');
  const financeDefault = await responseBody(pending);
  expect(new URL(page.url()).pathname).toBe('/payables');
  expect(financeDefault.items.every(payable => ['UNPAID', 'PARTIAL'].includes(payable.status))).toBe(true);
  await gotoList('/payables', 'payables', { q: prefix, status: 'PAID' });
  await expect(rows()).toHaveCount(0);
  before = listRequests('payables').length;
  pending = responseFor('payables', { q: '', status: 'OPEN', page: '1' });
  await page.getByRole('button', { name: '重置', exact: true }).click();
  const openPayables = await responseBody(pending); await settled();
  await page.waitForTimeout(350); expect(listRequests('payables').length).toBe(before + 1);
  expect(openPayables.total).toBeGreaterThan(0);
  expect(openPayables.items.every(payable => ['UNPAID', 'PARTIAL'].includes(payable.status))).toBe(true);
  expect(readQuery('status')).toBe('OPEN'); expect(readQuery('page')).toBe('1');
  await expect(page.getByLabel('供应商 / 采购单号', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('付款状态', { exact: true }).locator('xpath=ancestor::div[contains(@class,"ant-select-selector")]')).toContainText('未结清');
  await expect(page.getByRole('button', { name: '查询', exact: true })).toHaveCount(0);
  if (await collapse.isVisible()) await collapse.click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot('payables-1024');
  pass('财务默认应付未结清，重置恢复OPEN且仅一次请求，1024宽布局无水平溢出');
  expect(errors).toEqual([]); pass('自动筛选全过程无未处理浏览器异常');
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ status: 'passed', checks, errors, prefix, fixtureIds: { skus: fixtures.skus.map(s => s.id), orders: fixtures.orders.map(o => o.id), salesOrders: fixtures.salesOrders.map(o => o.id), payable: fixtures.payable.id }, timestamp: new Date().toISOString() }, null, 2));
} catch (error) {
  if (clockPaused) { await page.clock.resume(); clockPaused = false; }
  await shot('failure');
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ status: 'failed', checks, errors, prefix, failure: error.message, url: page.url(), recentRequests: requests.slice(-12), timestamp: new Date().toISOString() }, null, 2));
  throw error;
} finally { await browser.close(); }

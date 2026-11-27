import { chromium, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const env = Object.fromEntries(fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/).filter(line => line.includes('=')).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
const base = process.env.ERP_TEST_URL || `http://127.0.0.1:${env.ERP_WEB_PORT || '18080'}`;
const out = path.join(root, 'docs/verification/stage4-artifacts'); fs.mkdirSync(out, { recursive: true });
const prefix = `P4EDGE-${Date.now()}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
let page = await context.newPage();
page.setDefaultTimeout(15000);
const checks = [], errors = [], tokens = {}, fixtureIds = [];
page.on('pageerror', error => errors.push(error.message));
const pass = value => { checks.push(value); console.log(`PASS ${value}`); };
const shot = name => page.screenshot({ path: path.join(out, `edge-${name}.png`), fullPage: true });
async function request(role, method, endpoint, data, status = 200) {
  const response = await page.request.fetch(`${base}/api${endpoint}`, { method, headers: tokens[role] ? { Authorization: `Bearer ${tokens[role]}` } : {}, ...(data === undefined ? {} : { data }) });
  expect(response.status(), `${method} ${endpoint}`).toBe(status); return response.json();
}
async function login(role = 'finance') {
  if (await page.getByRole('button', { name: '退出登录', exact: true }).isVisible()) await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await page.goto(`${base}/login`); await page.getByLabel('账号', { exact: true }).fill(role); await page.getByLabel('密码', { exact: true }).fill(env.ERP_DEMO_PASSWORD);
  await page.getByRole('button', { name: '登录', exact: true }).click(); await expect(page.getByRole('button', { name: '退出登录', exact: true })).toBeVisible();
}
const dialog = () => page.getByRole('dialog');
const input = () => page.getByLabel('本次付款金额', { exact: true });
const detail = id => request('finance', 'GET', `/payables/${id}`);
const payments = id => `**/api/payables/${id}/payments`;
async function open(id, amount) {
  await page.goto(`${base}/payables/${id}`); await page.getByRole('button', { name: '登记付款', exact: true }).click();
  if (amount !== undefined) await input().fill(amount);
}
async function submit(id, name = '确认登记') {
  const response = page.waitForResponse(response => new URL(response.url()).pathname === `/api/payables/${id}/payments` && response.request().method() === 'POST');
  await dialog().getByRole('button', { name, exact: true }).click(); return response;
}
try {
  for (const role of ['admin', 'purchase', 'warehouse', 'finance']) tokens[role] = (await request('', 'POST', '/auth/login', { username: role, password: env.ERP_DEMO_PASSWORD })).token;
  const supplier = await request('admin', 'POST', '/partners', { code: `${prefix}-SUP`, name: `${prefix}付款边界供应商`, type: 'SUPPLIER', enabled: true }, 201);
  const pagingSupplier = await request('admin', 'POST', '/partners', { code: `${prefix}-PAGE`, name: `${prefix}中文分页供应商`, type: 'SUPPLIER', enabled: true }, 201);
  const sku = await request('admin', 'POST', '/skus', { code: `${prefix}-SKU`, name: '付款边界商品', unit: '件', enabled: true }, 201);
  async function payable(partner = supplier) {
    let purchase = await request('purchase', 'POST', '/purchase-orders', { supplierId: partner.id, lines: [{ skuId: sku.id, quantity: 10, unitPrice: '20.00' }] }, 201);
    purchase = await request('purchase', 'POST', `/purchase-orders/${purchase.id}/approve`, { version: purchase.version });
    await request('warehouse', 'POST', `/purchase-orders/${purchase.id}/receive`);
    const rows = await request('finance', 'GET', `/payables?status=ALL&purchaseOrderId=${purchase.id}`); expect(rows.total).toBe(1); fixtureIds.push(rows.items[0].id); return rows.items[0];
  }
  const uncertain = await payable(), conflict = await payable(), refreshFailure = await payable();
  await login(); await expect(page).toHaveURL(`${base}/payables`); pass('财务默认进入未结清应付列表');
  await open(uncertain.id);
  let requests = 0; const countPosts = request => { if (request.url().endsWith(`/payables/${uncertain.id}/payments`) && request.method() === 'POST') requests++; };
  page.on('request', countPosts);
  for (const value of ['0', '-1', '1.001', '1e2']) {
    await input().fill(value); await dialog().getByRole('button', { name: '确认登记', exact: true }).click();
    await expect(page.getByText('请输入大于零、最多两位小数的金额', { exact: true })).toBeVisible();
  }
  expect(requests).toBe(0); pass('零、负数、超两位小数及指数金额字段报错且不提交');
  await input().fill('80');
  let sent, release, capturedResolve;
  const captured = new Promise(resolve => { capturedResolve = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const lostResponse = async route => { sent = route.request().postDataJSON(); const response = await route.fetch(); expect(response.status()).toBe(201); capturedResolve(); await gate; await route.abort('failed'); };
  await page.route(payments(uncertain.id), lostResponse);
  // Two synchronous DOM clicks intentionally race before React can render disabled/loading state.
  await dialog().getByRole('button', { name: '确认登记', exact: true }).evaluate(button => { button.click(); button.click(); });
  await captured; await expect(input()).toBeDisabled(); await expect(dialog().getByRole('button', { name: '返回核对', exact: true })).toBeDisabled();
  expect(requests).toBe(1); release(); await expect(dialog().getByText('结果待确认，重试将使用本笔原始信息。', { exact: true })).toBeVisible();
  await page.unroute(payments(uncertain.id), lostResponse); expect((await detail(uncertain.id)).paidAmount).toBe('80.00');
  await shot('uncertain'); pass('快速双击只发一笔；服务端已提交但响应丢失时保留原请求及锁定金额');
  await dialog().getByRole('button', { name: '返回核对', exact: true }).focus(); await page.keyboard.press('Escape'); await expect(dialog()).toHaveCount(0);
  await page.getByRole('button', { name: '核对付款结果', exact: true }).click(); await expect(input()).toHaveValue('80.00'); await expect(input()).toBeDisabled();
  await page.keyboard.press('Escape'); await page.reload(); await page.getByRole('button', { name: '核对付款结果', exact: true }).click(); await expect(input()).toHaveValue('80.00');
  await page.close(); page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message));
  await login(); await page.goto(`${base}/payables/${uncertain.id}`); await page.getByRole('button', { name: '核对付款结果', exact: true }).click(); await expect(input()).toHaveValue('80.00'); await expect(input()).toBeDisabled();
  pass('关闭整个标签页并重新登录后恢复同一笔待确认付款');
  await page.keyboard.press('Escape'); await login('admin'); await page.goto(`${base}/payables/${uncertain.id}`);
  await expect(page.getByRole('heading', { name: '应付详情', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '核对付款结果', exact: true })).toHaveCount(0); await expect(page.getByRole('button', { name: '登记付款', exact: true })).toHaveCount(0); await shot('admin-readonly');
  await login(); await page.goto(`${base}/payables/${conflict.id}`); await page.getByRole('button', { name: '登记付款', exact: true }).click(); await expect(input()).toBeEnabled(); await page.keyboard.press('Escape');
  await page.goto(`${base}/payables/${uncertain.id}`); await page.getByRole('button', { name: '核对付款结果', exact: true }).click();
  const retried = await submit(uncertain.id, '重试本笔登记'); expect(retried.status()).toBe(200); expect(retried.request().postDataJSON()).toEqual(sent);
  await expect(dialog()).toHaveCount(0); const afterRetry = await detail(uncertain.id); expect(afterRetry.payments).toHaveLength(1); expect(afterRetry.paidAmount).toBe('80.00');
  pass('待确认付款跨关闭、刷新及重新登录保留；用户和应付隔离，同编号重试200且只记一次');
  await open(uncertain.id, '120');
  let settledSent;
  const loseSettlement = async route => { settledSent = route.request().postDataJSON(); expect((await route.fetch()).status()).toBe(201); await route.abort('failed'); };
  await page.route(payments(uncertain.id), loseSettlement);
  await dialog().getByRole('button', { name: '确认登记', exact: true }).click(); await expect(dialog().getByText('结果待确认，重试将使用本笔原始信息。', { exact: true })).toBeVisible();
  await page.unroute(payments(uncertain.id), loseSettlement); await page.reload();
  expect((await detail(uncertain.id)).status).toBe('PAID'); await page.getByRole('button', { name: '核对付款结果', exact: true }).click();
  const settledRetry = await submit(uncertain.id, '重试本笔登记'); expect(settledRetry.status()).toBe(200); expect(settledRetry.request().postDataJSON()).toEqual(settledSent);
  await expect(dialog()).toHaveCount(0); await expect(page.getByRole('button', { name: '登记付款', exact: true })).toHaveCount(0);
  expect((await detail(uncertain.id)).payments).toHaveLength(2); pass('结清响应丢失后仍可从已付详情重试原请求，累计金额保持200');

  await open(conflict.id, '150'); await request('finance', 'POST', `/payables/${conflict.id}/payments`, { requestId: `${prefix}-external`, amount: '80.00' }, 201);
  expect((await submit(conflict.id)).status()).toBe(409); await expect(input()).toBeEnabled(); await expect(input()).toHaveValue('150');
  await expect(dialog()).toContainText('120.00'); await expect(page.getByRole('button', { name: '确认登记', exact: true })).toBeEnabled(); await shot('overpayment');
  await input().fill('120'); expect((await submit(conflict.id)).status()).toBe(201); await expect(dialog()).toHaveCount(0); expect((await detail(conflict.id)).remainingAmount).toBe('0.00');
  pass('真实并发付款使本次超额409，刷新余额保留金额，核对修改后可结清');

  await open(refreshFailure.id, '10');
  const failedDetail = route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ code: 'QA_READ_FAILURE', message: '验收模拟：余额暂时无法刷新' }) });
  await page.route(`**/api/payables/${refreshFailure.id}`, failedDetail);
  expect((await submit(refreshFailure.id)).status()).toBe(201); await expect(dialog()).toHaveCount(0);
  await expect(page.getByText('当前显示上次加载的应付；请刷新余额后再登记新付款。', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '登记付款', exact: true })).toBeDisabled(); await shot('paid-refresh-failure');
  await page.unroute(`**/api/payables/${refreshFailure.id}`, failedDetail); await page.getByRole('button', { name: '重试刷新', exact: true }).click(); await expect(page.getByRole('button', { name: '登记付款', exact: true })).toBeEnabled();
  pass('付款已成功但余额刷新失败时明确提示并暂停新登记，刷新后恢复');

  const multi = await payable();
  await open(multi.id, '80');
  const tab = await context.newPage(); tab.setDefaultTimeout(15000); tab.on('pageerror', error => errors.push(error.message));
  await tab.goto(`${base}/login`); await tab.evaluate(token => sessionStorage.setItem('erp.access-token', token), tokens.finance);
  await tab.goto(`${base}/payables/${multi.id}`); await tab.getByRole('button', { name: '登记付款', exact: true }).click(); await tab.getByLabel('本次付款金额', { exact: true }).fill('80');
  let multiRelease, multiCaptured, winnerPage, multiCount = 0;
  const multiGate = new Promise(resolve => { multiRelease = resolve; }); const multiReady = new Promise(resolve => { multiCaptured = resolve; });
  const hold = async route => { multiCount++; winnerPage = route.request().frame().page(); const result = await route.fetch(); expect(result.status()).toBe(201); multiCaptured(); await multiGate; await route.fulfill({ response: result }); };
  await context.route(payments(multi.id), hold);
  const firstButton = await dialog().getByRole('button', { name: '确认登记', exact: true }).elementHandle();
  const secondButton = await tab.getByRole('dialog').getByRole('button', { name: '确认登记', exact: true }).elementHandle();
  await Promise.all([firstButton.evaluate(button => button.click()), secondButton.evaluate(button => button.click())]);
  await multiReady; const losingPage = winnerPage === page ? tab : page;
  await expect(losingPage.getByText('另一页面正在处理此应付，请等待完成后刷新并核对。', { exact: true })).toBeVisible();
  expect(multiCount).toBe(1); multiRelease(); await expect(winnerPage.getByRole('dialog')).toHaveCount(0);
  await expect(losingPage.locator('.payable-balances')).toContainText('80.00');
  expect((await detail(multi.id)).payments).toHaveLength(1); expect((await detail(multi.id)).remainingAmount).toBe('120.00');
  await context.unroute(payments(multi.id), hold); await tab.close();
  pass('两个标签页同时确认不排队生成新付款，仅一次80元记账；另一页同步待确认记录和最新余额');

  const pageRows = []; for (let i = 0; i < 21; i++) pageRows.push(await payable(pagingSupplier));
  await page.goto(`${base}/payables?q=${encodeURIComponent(pagingSupplier.name)}`); await expect(page.getByText('共', { exact: false }).filter({ hasText: '21' })).toBeVisible();
  await page.locator('.ant-pagination-item-2').click(); await expect(page.locator('tbody tr.ant-table-row')).toHaveCount(1);
  await page.getByRole('link', { name: '查看', exact: true }).click(); await expect(page.getByRole('heading', { name: '应付详情', exact: true })).toBeVisible();
  await page.getByRole('link', { name: pageRows[0].purchaseOrderNo, exact: true }).click(); await expect(page.getByRole('heading', { name: pageRows[0].purchaseOrderNo, exact: true })).toBeVisible();
  await page.getByRole('button', { name: '返回列表', exact: true }).click(); await expect(page.getByRole('heading', { name: '应付详情', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '返回列表', exact: true }).click(); await expect(page.locator('.ant-pagination-item-active')).toHaveText('2'); await expect(page.getByLabel('供应商 / 采购单号', { exact: true })).toHaveValue(pagingSupplier.name); await shot('page2');
  pass('中文21笔应付20+1分页；采购来源返回应付、再返回列表均保留上下文');

  let listRelease; const listGate = new Promise(resolve => { listRelease = resolve; });
  const delay = async route => { await listGate; await route.continue(); };
  await page.route('**/api/payables?*', delay); await page.getByRole('button', { name: '刷新', exact: true }).click(); await expect(page.locator('.ant-spin-spinning')).toBeVisible(); await shot('loading'); listRelease(); await expect(page.locator('.ant-spin-spinning')).toHaveCount(0); await page.unroute('**/api/payables?*', delay);
  const failedList = route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ code: 'QA_LIST_FAILURE', message: '验收模拟：应付列表暂不可用' }) });
  await page.route('**/api/payables?*', failedList); await page.getByRole('button', { name: '刷新', exact: true }).click(); await expect(page.getByText('以下为上次加载的结果，本次查询尚未成功。', { exact: true })).toBeVisible(); await expect(page.locator('tbody tr.ant-table-row')).toHaveCount(1); await shot('partial');
  await page.reload(); await expect(page.getByText('列表加载失败，请重试。', { exact: true })).toBeVisible(); await shot('initial-error'); await page.unroute('**/api/payables?*', failedList); await page.getByRole('button', { name: '重试', exact: true }).click(); await expect(page.locator('tbody tr.ant-table-row')).toHaveCount(1);
  pass('应付列表加载、首次失败及刷新失败保留旧数据和恢复可用');
  await page.getByLabel('供应商 / 采购单号', { exact: true }).fill(`${prefix}-NONE`); await expect(page.getByText('没有匹配的应付', { exact: true })).toBeVisible(); await shot('empty');
  await page.getByRole('button', { name: '重置筛选', exact: true }).click(); await expect(page.getByLabel('供应商 / 采购单号', { exact: true })).toHaveValue(''); await expect(page.locator('.ant-pagination-item-active')).toHaveText('1');
  await expect(page.getByRole('button', { name: '查询', exact: true })).toHaveCount(0); pass('应付空列表可重置，恢复未结清和第一页，筛选无查询按钮');
  await login('warehouse'); await page.goto(`${base}/payables/${uncertain.id}`); await expect(page.getByText('没有访问权限', { exact: true })).toBeVisible(); await shot('permission');
  pass('管理员只读、财务可登记、仓库直接访问应付被拒绝');
  expect(errors).toEqual([]); pass('付款边界流程没有未处理浏览器异常');
  fs.writeFileSync(path.join(out, 'ui-edge-results.json'), JSON.stringify({ status: 'passed', checks, errors, prefix, fixtureIds, timestamp: new Date().toISOString() }, null, 2));
} catch (error) { await shot('failure'); fs.writeFileSync(path.join(out, 'ui-edge-results.json'), JSON.stringify({ status: 'failed', checks, errors, failure: error.message, prefix, fixtureIds, timestamp: new Date().toISOString() }, null, 2)); throw error; }
finally { await browser.close(); }

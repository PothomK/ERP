import { chromium, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const env = Object.fromEntries(fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/).filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const base = process.env.ERP_TEST_URL || `http://127.0.0.1:${env.ERP_WEB_PORT || '18080'}`;
const out = path.join(root, 'docs/verification/stage3-artifacts'); fs.mkdirSync(out, { recursive: true });
const prefix = `P3UI-${Date.now()}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
page.setDefaultTimeout(15000);
const checks = [], errors = [], tokens = {};
page.on('pageerror', error => errors.push(error.message));
const pass = text => { checks.push(text); console.log(`PASS ${text}`); };
const shot = name => page.screenshot({ path: path.join(out, `${name}.png`), fullPage: true });
const settle = () => expect(page.locator('.ant-spin-spinning')).toHaveCount(0);
const rows = () => page.locator('.ant-table-tbody > tr[data-row-key]');
async function api(role, method, route, data, expected = 200) {
  const response = await page.request.fetch(`${base}/api${route}`, { method, headers: tokens[role] ? { Authorization: `Bearer ${tokens[role]}` } : {}, ...(data === undefined ? {} : { data }) });
  expect(response.status()).toBe(expected); return response.json();
}
async function login(role) {
  if (await page.getByRole('button', { name: '退出登录', exact: true }).isVisible()) await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await page.goto(`${base}/login`);
  await page.getByLabel('账号', { exact: true }).fill(role);
  await page.getByLabel('密码', { exact: true }).fill(env.ERP_DEMO_PASSWORD);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('button', { name: '退出登录', exact: true })).toBeVisible();
}
async function remote(label, value) {
  await page.getByLabel(label, { exact: true }).fill(value);
  await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content').filter({ hasText: value }).first().click();
}
async function searchSales(value) {
  const response = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname === '/api/sales-orders' && new URL(r.url()).searchParams.get('q') === value);
  await page.getByLabel('单号 / 客户', { exact: true }).fill(value);
  expect((await response).status()).toBe(200); await settle();
}
const line = (sku, quantity, unitPrice = '30.00') => ({ skuId: sku.id, quantity, unitPrice });
async function stockIn(supplier, lines) {
  let order = await api('purchase', 'POST', '/purchase-orders', { supplierId: supplier.id, lines }, 201);
  order = await api('purchase', 'POST', `/purchase-orders/${order.id}/approve`, { version: order.version });
  return api('warehouse', 'POST', `/purchase-orders/${order.id}/receive`);
}
const stock = async sku => (await api('warehouse', 'GET', `/inventory?q=${sku.code}`)).items[0].stockQuantity;

try {
  for (const role of ['admin', 'purchase', 'sales', 'warehouse']) tokens[role] = (await api('', 'POST', '/auth/login', { username: role, password: env.ERP_DEMO_PASSWORD })).token;
  const sku = await api('admin', 'POST', '/skus', { code: `${prefix}-SKU`, name: `${prefix}销售演示周转箱`, unit: '件', enabled: true }, 201);
  const supplier = await api('admin', 'POST', '/partners', { code: `${prefix}-SUP`, name: `${prefix}供应商`, type: 'SUPPLIER', enabled: true }, 201);
  const customer = await api('admin', 'POST', '/partners', { code: `${prefix}-CUS`, name: `${prefix}两用客户`, type: 'BOTH', enabled: true }, 201);
  const receipt = await stockIn(supplier, [line(sku, 10, '20.00')]);
  expect(await stock(sku)).toBe(10);
  await login('sales'); await expect(page).toHaveURL(/\/sales-orders$/); await settle();
  await expect(page.getByRole('button', { name: '查询', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '新建销售单', exact: true }).first().click();
  await remote('客户', customer.name); await remote('第1行商品', sku.name);
  await page.getByLabel('第1行数量', { exact: true }).fill('3');
  await page.getByLabel('第1行单价', { exact: true }).fill('30.00');
  const createdResponse = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/sales-orders');
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  const createdHttp = await createdResponse; expect(createdHttp.status()).toBe(201); const order = await createdHttp.json();
  expect(order.totalAmount).toBe('90.00');
  await expect(page.getByRole('heading', { name: order.orderNo, exact: true })).toBeVisible();
  await shot('sales-draft-1280');
  pass('销售账号默认销售列表，界面中文搜索两用客户和商品、保存3×30草稿');
  await page.getByRole('button', { name: '审核', exact: true }).click();
  const approval = page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes(`/sales-orders/${order.id}/approve`));
  await page.getByRole('dialog').getByRole('button', { name: '确认审核', exact: true }).click();
  expect((await approval).status()).toBe(200);
  await expect(page.getByRole('button', { name: '审核', exact: true })).toHaveCount(0);
  expect(await stock(sku)).toBe(10);
  pass('从界面审核，销售无确认出库按钮，审核后库存仍为10');
  await expect(page.getByRole('button', { name: '确认出库', exact: true })).toHaveCount(0);
  await login('warehouse'); await expect(page).toHaveURL(/\/receipts(?:\?|$)/);
  await page.getByRole('menuitem', { name: '出库', exact: true }).click();
  await expect(page).toHaveURL(/\/shipments$/); await settle();
  const waiting = await api('warehouse', 'GET', '/sales-orders?status=APPROVED');
  expect(waiting.items.every(item => item.status === 'APPROVED')).toBe(true);
  await searchSales(order.orderNo);
  await page.getByRole('link', { name: order.orderNo, exact: true }).click();
  await expect(page.getByRole('heading', { name: order.orderNo, exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 768 });
  const collapse = page.getByRole('button', { name: '折叠侧栏' }); if (await collapse.isVisible()) await collapse.click();
  const trigger = page.getByRole('button', { name: '确认出库', exact: true });
  await trigger.focus(); await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(order.orderNo); await expect(dialog).toContainText('-3');
  await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))).toBe(true);
  await shot('ship-confirm-1024');
  await page.keyboard.press('Escape'); await expect(dialog).not.toBeVisible(); await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  pass('仓库待出库默认已审核；1024折叠侧栏键盘确认框显示-3，关闭后归还焦点');
  await trigger.click();
  const shippedResponse = page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes(`/sales-orders/${order.id}/ship`));
  await dialog.getByRole('button', { name: '确认出库', exact: true }).click();
  const shippedHttp = await shippedResponse; expect(shippedHttp.status()).toBe(200); const shipment = await shippedHttp.json();
  await expect(page.getByText(shipment.shipmentNo, { exact: true })).toBeVisible();
  await shot('sales-shipped-1024');
  await page.getByRole('button', { name: '查看出库单', exact: true }).click();
  await expect(page.getByRole('heading', { name: shipment.shipmentNo, exact: true })).toBeVisible();
  await page.getByRole('link', { name: '该商品流水', exact: true }).click(); await settle();
  await expect(page.getByRole('link', { name: shipment.shipmentNo, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: receipt.receiptNo, exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 }); await shot('mixed-movements-1280');
  await page.getByRole('link', { name: receipt.receiptNo, exact: true }).click();
  await expect(page.getByRole('heading', { name: receipt.receiptNo, exact: true })).toBeVisible();
  await page.goBack();
  await page.getByRole('link', { name: shipment.shipmentNo, exact: true }).click();
  await expect(page.getByRole('heading', { name: shipment.shipmentNo, exact: true })).toBeVisible();
  expect(await stock(sku)).toBe(7);
  pass('正常界面出库后库存10→7，入库+10与出库-3各自追溯到对应单据');
  const oldReceipt = await api('warehouse', 'GET', '/stock-receipts/1');
  await page.goto(`${base}/stock-movements?skuId=${oldReceipt.lines[0].skuId}&type=IN`); await settle();
  await page.getByRole('link', { name: oldReceipt.receiptNo, exact: true }).click();
  await expect(page.getByRole('heading', { name: oldReceipt.receiptNo, exact: true })).toBeVisible();
  pass('V2升级前已有入库流水仍可从来源链接打开原收货单');

  // A separate pair of SKUs keeps the normal demonstration at a final balance of 7.
  const stocked = await api('admin', 'POST', '/skus', { code: `${prefix}-READY`, name: `${prefix}先扣减商品`, unit: '件', enabled: true }, 201);
  const empty = await api('admin', 'POST', '/skus', { code: `${prefix}-EMPTY`, name: `${prefix}缺货商品`, unit: '件', enabled: true }, 201);
  await stockIn(supplier, [line(stocked, 5, '20.00')]);
  let shortage = await api('sales', 'POST', '/sales-orders', { customerId: customer.id, lines: [line(stocked, 2), line(empty, 1)] }, 201);
  shortage = await api('sales', 'POST', `/sales-orders/${shortage.id}/approve`, { version: shortage.version });
  await page.getByRole('menuitem', { name: '出库', exact: true }).click(); await settle();
  await searchSales(shortage.orderNo); await page.getByRole('link', { name: shortage.orderNo, exact: true }).click();
  await page.getByRole('button', { name: '确认出库', exact: true }).click();
  let confirmation = page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes(`/sales-orders/${shortage.id}/ship`));
  await dialog.getByRole('button', { name: '确认出库', exact: true }).click();
  expect((await confirmation).status()).toBe(409);
  await expect(dialog.locator('.action-error')).toContainText(empty.code);
  await expect(dialog.locator('.action-error')).toContainText('整单库存均未扣减');
  expect(await stock(stocked)).toBe(5); expect(await stock(empty)).toBe(0);
  expect((await api('warehouse', 'GET', `/sales-orders/${shortage.id}`)).status).toBe('APPROVED');
  await shot('shortage-1280');
  await stockIn(supplier, [line(empty, 1, '20.00')]);
  confirmation = page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes(`/sales-orders/${shortage.id}/ship`));
  await dialog.getByRole('button', { name: '确认出库', exact: true }).click();
  const recoveredHttp = await confirmation; expect(recoveredHttp.status()).toBe(200); const recovered = await recoveredHttp.json();
  await expect(page.getByText(recovered.shipmentNo, { exact: true })).toBeVisible();
  expect(await stock(stocked)).toBe(3); expect(await stock(empty)).toBe(0);
  pass('页面缺货指出SKU且整单回滚，正常采购补货后原确认框重试成功');

  const paging = await api('admin', 'POST', '/partners', { code: `${prefix}-PAGE`, name: `${prefix}中文分页客户`, type: 'CUSTOMER', enabled: true }, 201);
  for (let index = 0; index < 21; index++) await api('sales', 'POST', '/sales-orders', { customerId: paging.id, lines: [line(sku, 1)] }, 201);
  await login('sales'); await settle(); await searchSales(paging.name);
  await expect(rows()).toHaveCount(20);
  await page.locator('.ant-pagination-item-2').click(); await expect(rows()).toHaveCount(1);
  const before = page.url();
  await rows().getByRole('link').first().click(); await page.getByRole('button', { name: '返回列表', exact: true }).click();
  await expect(page).toHaveURL(before); await expect(rows()).toHaveCount(1);
  await shot('sales-page2-1280');
  await page.getByRole('button', { name: '重置', exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('page') || '1').toBe('1');
  await expect(page.getByLabel('单号 / 客户', { exact: true })).toHaveValue('');
  pass('21张销售单中文自动筛选，第二页详情返回保持上下文，重置回第一页');
  await page.goto(`${base}/stock-movements`);
  await expect(page.getByText('没有访问权限', { exact: true })).toBeVisible();
  await shot('sales-permission');
  expect(errors).toEqual([]); pass('销售不可越权访问流水，销售和仓库操作无未处理浏览器异常');
  fs.writeFileSync(path.join(out, 'ui-results.json'), JSON.stringify({ status: 'passed', checks, errors, prefix, salesOrderId: order.id, shipmentId: shipment.id, receiptId: receipt.id, skuId: sku.id, finalQuantity: await stock(sku), shortageOrderId: shortage.id, timestamp: new Date().toISOString() }, null, 2));
} catch (error) { await shot('failure'); throw error; }
finally { await browser.close(); }

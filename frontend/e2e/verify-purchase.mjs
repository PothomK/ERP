import { chromium, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const env = Object.fromEntries(fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/).filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const base = process.env.ERP_TEST_URL || `http://127.0.0.1:${env.ERP_WEB_PORT || '18080'}`;
const out = path.join(root, 'docs/verification/stage2-artifacts');
fs.mkdirSync(out, { recursive: true });
const prefix = `P2UI-${Date.now()}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
page.setDefaultTimeout(15000);
const checks = []; const errors = [];
page.on('pageerror', e => errors.push(e.message));
const pass = text => { checks.push(text); console.log(`PASS ${text}`); };
const shot = name => page.screenshot({ path: path.join(out, `${name}.png`), fullPage: true });
const tokens = {};
async function request(role, method, route, data, expected = 200) {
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
async function selectRemote(label, code) {
  const control = page.getByLabel(label, { exact: true });
  await control.fill(code);
  const options = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content');
  await options.filter({ hasText: code }).first().click();
}
async function settle() { await expect(page.locator('.ant-spin-spinning')).toHaveCount(0); }

try {
  for (const role of ['admin', 'purchase', 'warehouse']) tokens[role] = (await request('', 'POST', '/auth/login', { username: role, password: env.ERP_DEMO_PASSWORD })).token;
  const sku = await request('admin', 'POST', '/skus', { code: `${prefix}-SKU`, name: `${prefix}采购界面验收周转箱`, unit: '件', enabled: true }, 201);
  const supplier = await request('admin', 'POST', '/partners', { code: `${prefix}-SUP`, name: `${prefix}供应商`, type: 'BOTH', contactName: '', phone: '', enabled: true }, 201);
  await login('purchase');
  await expect(page).toHaveURL(/\/purchase-orders$/); await settle();
  await page.getByRole('button', { name: '新建采购单', exact: true }).first().click();
  await selectRemote('供应商', supplier.name);
  await selectRemote('第1行商品', sku.name);
  await page.getByLabel('第1行数量', { exact: true }).fill('10');
  await page.getByLabel('第1行单价', { exact: true }).fill('20.00');
  const createResponse = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/purchase-orders');
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  const created = await (await createResponse).json();
  expect(created.totalAmount).toBe('200.00');
  await expect(page.getByRole('heading', { name: created.orderNo })).toBeVisible();
  await expect(page.getByText('200.00', { exact: false }).first()).toBeVisible();
  await shot('purchase-draft-1280');
  pass('采购员按中文名称搜索启用商品和两用供应商，保存10×20草稿，服务端总额200.00');

  const approval = page.waitForResponse(r => r.url().includes(`/purchase-orders/${created.id}/approve`));
  await page.getByRole('button', { name: '审核', exact: true }).click();
  const approveDialog = page.getByRole('dialog');
  await expect(approveDialog).toBeVisible();
  await approveDialog.getByRole('button', { name: /确认审核/ }).click();
  expect((await approval).status()).toBe(200); await settle();
  await expect(page.getByRole('button', { name: '审核', exact: true })).toHaveCount(0);
  pass('界面审核改变状态并收起草稿操作');
  await login('warehouse');
  await expect(page).toHaveURL(/\/receipts(?:\?|$)/);
  await page.getByRole('link', { name: created.orderNo, exact: true }).click();
  await expect(page.getByRole('heading', { name: created.orderNo })).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 768 });
  const collapse = page.getByRole('button', { name: '折叠侧栏' });
  if (await collapse.isVisible()) await collapse.click();
  const receive = page.getByRole('button', { name: '确认收货', exact: true });
  await receive.focus(); await page.keyboard.press('Enter');
  const confirmation = page.getByRole('dialog');
  await expect(confirmation).toContainText(created.orderNo);
  await expect(confirmation).toContainText('10');
  await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))).toBe(true);
  await shot('receive-confirm-1024');
  await page.keyboard.press('Escape'); await expect(confirmation).not.toBeVisible(); await expect(receive).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  pass('仓库默认待收货入口；1024宽键盘打开/关闭确认框，单号数量清晰、焦点恢复');
  await receive.click();
  const receiptResponse = page.waitForResponse(r => r.url().includes(`/purchase-orders/${created.id}/receive`) && r.request().method() === 'POST');
  await confirmation.getByRole('button', { name: '确认收货', exact: true }).click();
  const receipt = await (await receiptResponse).json();
  await expect(page.getByText(receipt.receiptNo, { exact: true })).toBeVisible();
  await shot('purchase-received-1024');
  pass('仓库从正常详情确认收货，关联收货单出现在已收货详情');
  await page.getByRole('button', { name: '查看收货单', exact: true }).click();
  await expect(page.getByRole('heading', { name: receipt.receiptNo })).toBeVisible();
  await expect(page.getByText(sku.code, { exact: true })).toBeVisible();
  await page.goto(`${base}/stock-movements?skuId=${sku.id}&q=${encodeURIComponent(sku.name)}`); await settle();
  await expect(page.getByRole('link', { name: receipt.receiptNo, exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 }); await shot('movements-1280');
  await page.getByRole('link', { name: receipt.receiptNo, exact: true }).click();
  await expect(page.getByRole('heading', { name: receipt.receiptNo })).toBeVisible();
  const stock = await request('warehouse', 'GET', `/inventory?q=${sku.code}`); expect(stock.items[0].stockQuantity).toBe(10);
  pass('库存实际变为10，流水可从来源单号追溯收货明细');

  // Isolate list pagination from other test or user data with a separate supplier.
  const paging = await request('admin', 'POST', '/partners', { code: `${prefix}-PAGE`, name: `${prefix}分页供应商`, type: 'SUPPLIER', enabled: true }, 201);
  for (let i = 0; i < 21; i++) await request('purchase', 'POST', '/purchase-orders', { supplierId: paging.id, lines: [{ skuId: sku.id, quantity: 1, unitPrice: '1.00' }] }, 201);
  await login('purchase');
  const filtered = page.waitForResponse(r => r.url().includes('/api/purchase-orders?') && new URL(r.url()).searchParams.get('q') === paging.name);
  await page.getByLabel('单号 / 供应商', { exact: true }).fill(paging.name);
  const filteredResponse = await filtered;
  expect(filteredResponse.status()).toBe(200);
  expect((await filteredResponse.json()).total).toBe(21);
  await settle();
  await expect(page.locator('.ant-table-tbody > tr[data-row-key]')).toHaveCount(20);
  await page.locator('.ant-pagination-item-2').click();
  await expect(page.locator('.ant-table-tbody > tr[data-row-key]')).toHaveCount(1);
  const before = page.url();
  await page.locator('.ant-table-tbody > tr[data-row-key]').getByRole('link').first().click();
  await page.getByRole('button', { name: '返回列表', exact: true }).click();
  await expect(page).toHaveURL(before);
  await expect(page.locator('.ant-table-tbody > tr[data-row-key]')).toHaveCount(1);
  await shot('purchase-page2-1280');
  await page.getByRole('button', { name: '重置', exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('page') || '1').toBe('1');
  pass('21张采购单第二页进详情后返回恢复供应商筛选与页码，重置回第一页');
  await page.goto(`${base}/stock-movements`);
  await expect(page.getByText('没有访问权限', { exact: true })).toBeVisible();
  await shot('purchase-permission');
  pass('采购不可越权访问库存流水');
  expect(errors).toEqual([]);
  pass('采购/仓库交互无未处理浏览器异常');
  fs.writeFileSync(path.join(out, 'ui-results.json'), JSON.stringify({ checks, errors, prefix, purchaseOrderId: created.id, receiptId: receipt.id, timestamp: new Date().toISOString() }, null, 2));
} catch (error) { await shot('failure'); throw error; }
finally { await browser.close(); }

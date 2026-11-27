import { chromium, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { base, env, root, createClient } from '../../scripts/lib/erp-client.mjs';
import { seedDemo } from '../../scripts/seed-demo.mjs';

const { api, login: loginApi } = createClient();
const prefix = `RELEASE-${Date.now()}`, checks = [], errors = [];
const out = path.join(root, 'docs/verification/stage4-artifacts'); fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message));
const pass = text => { checks.push(text); console.log(`PASS ${text}`); };
const shot = name => page.screenshot({ path: path.join(out, `${name}.png`), fullPage: true });
const settle = () => expect(page.locator('.ant-spin-spinning')).toHaveCount(0);
const postResponse = route => page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === `/api${route}`);
async function login(role) {
  if (await page.getByRole('button', { name: '退出登录', exact: true }).isVisible()) await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await page.goto(`${base}/login`);
  await page.getByLabel('账号', { exact: true }).fill(role);
  await page.getByLabel('密码', { exact: true }).fill(env.ERP_DEMO_PASSWORD);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('button', { name: '退出登录', exact: true })).toBeVisible();
  await settle();
}
async function remote(label, value) {
  await page.getByLabel(label, { exact: true }).fill(value);
  await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content').filter({ hasText: value }).first().click();
}
async function createOrder(kind, partner, sku, quantity, unitPrice) {
  const isPurchase = kind === 'purchase', title = isPurchase ? '采购' : '销售';
  await page.getByRole('button', { name: `新建${title}单`, exact: true }).first().click();
  await remote(isPurchase ? '供应商' : '客户', partner.name); await remote('第1行商品', sku.name);
  await page.getByLabel('第1行数量', { exact: true }).fill(String(quantity));
  await page.getByLabel('第1行单价', { exact: true }).fill(unitPrice);
  const pending = postResponse(`/${kind}-orders`);
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  const response = await pending; expect(response.status()).toBe(201); const order = await response.json();
  await expect(page.getByRole('heading', { name: order.orderNo, exact: true })).toBeVisible();
  await page.getByRole('button', { name: '审核', exact: true }).click();
  const approved = postResponse(`/${kind}-orders/${order.id}/approve`);
  await page.getByRole('dialog').getByRole('button', { name: '确认审核', exact: true }).click();
  expect((await approved).status()).toBe(200); await expect(page.getByRole('button', { name: '审核', exact: true })).toHaveCount(0);
  return order;
}
async function confirmWarehouse(order, kind) {
  const purchase = kind === 'purchase', verb = purchase ? '收货' : '出库';
  if (!purchase) await page.getByRole('menuitem', { name: '出库', exact: true }).click();
  await page.getByLabel(purchase ? '单号 / 供应商' : '单号 / 客户', { exact: true }).fill(order.orderNo);
  await page.getByRole('link', { name: order.orderNo, exact: true }).click();
  await page.getByRole('button', { name: `确认${verb}`, exact: true }).click();
  const pending = postResponse(`/${kind}-orders/${order.id}/${purchase ? 'receive' : 'ship'}`);
  await page.getByRole('dialog').getByRole('button', { name: `确认${verb}`, exact: true }).click();
  const response = await pending; expect(response.status()).toBe(200); const result = await response.json();
  await expect(page.getByText(result.receiptNo || result.shipmentNo, { exact: true })).toBeVisible();
  return result;
}
try {
  await loginApi();
  const before = {
    purchases: (await api('admin', 'GET', '/purchase-orders')).total,
    sales: (await api('admin', 'GET', '/sales-orders')).total,
    payables: (await api('finance', 'GET', '/payables?status=ALL')).total,
    skus: (await api('admin', 'GET', '/skus')).total,
    movements: (await api('warehouse', 'GET', '/stock-movements')).total,
  };
  if (process.env.ERP_REQUIRE_EMPTY === 'true') {
    expect(Object.values(before).every(value => value === 0)).toBe(true);
    pass('全新Compose无商品、采购、销售、应付和库存流水，V1–V4接口就绪');
  }
  const { sku, supplier, customer } = await seedDemo(api, prefix);
  const stock = async () => (await api('warehouse', 'GET', `/inventory?q=${sku.code}`)).items[0].stockQuantity;
  expect(await stock()).toBe(0);
  await login('purchase'); await expect(page).toHaveURL(/\/purchase-orders$/);
  const purchase = await createOrder('purchase', supplier, sku, 10, '20.00'); expect(purchase.totalAmount).toBe('200.00');
  await shot('release-purchase-approved-1280');
  pass('采购员正常页面选择中文供应商及商品，录入10×20并审核');
  await login('warehouse'); await expect(page).toHaveURL(/\/receipts$/);
  const receipt = await confirmWarehouse(purchase, 'purchase'); expect(await stock()).toBe(10);
  const payable = (await api('finance', 'GET', `/payables?purchaseOrderId=${purchase.id}`)).items[0];
  expect(payable.totalAmount).toBe('200.00'); expect(payable.status).toBe('UNPAID');
  pass('仓库正常页面收货，库存0→10，同时生成200元未付应付');
  await login('sales'); await expect(page).toHaveURL(/\/sales-orders$/);
  const sale = await createOrder('sales', customer, sku, 3, '30.00'); expect(sale.totalAmount).toBe('90.00');
  expect(await stock()).toBe(10);
  await login('warehouse');
  const shipment = await confirmWarehouse(sale, 'sales'); expect(await stock()).toBe(7);
  pass('销售页面录入3×30审核，仓库页面出库后余额10→7');
  await page.goto(`${base}/stock-movements?skuId=${sku.id}`); await settle();
  for (const sourceNo of [receipt.receiptNo, shipment.shipmentNo]) {
    await page.getByRole('link', { name: sourceNo, exact: true }).click();
    await expect(page.getByRole('heading', { name: sourceNo, exact: true })).toBeVisible();
    await page.getByRole('button', { name: '返回来源', exact: true }).click(); await settle();
  }
  await shot('release-movements-1280');
  pass('同一商品+10入库与-3出库流水各自追溯正确来源');
  await login('finance'); await expect(page).toHaveURL(/\/payables$/);
  await expect(page.getByRole('button', { name: '查询', exact: true })).toHaveCount(0);
  await page.getByLabel('供应商 / 采购单号', { exact: true }).fill(supplier.name);
  const row = page.locator('.ant-table-tbody > tr[data-row-key]').filter({ hasText: supplier.name });
  await expect(row).toHaveCount(1); await shot('payables-unpaid-1280');
  // The dedicated view action opens the payable, while the purchase number remains a source link.
  await row.getByRole('link', { name: '查看', exact: true }).click();
  await expect(page.getByRole('button', { name: '登记付款', exact: true })).toBeVisible();
  const payableUrl = page.url();
  await page.getByRole('link', { name: purchase.orderNo, exact: true }).click();
  await expect(page.getByRole('heading', { name: purchase.orderNo, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '确认收货', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '返回列表', exact: true }).click(); await expect(page).toHaveURL(payableUrl);
  pass('财务默认未结清、中文条件自动筛选，详情可读来源采购并返回原应付');
  await page.setViewportSize({ width: 1024, height: 768 });
  const collapse = page.getByRole('button', { name: '折叠侧栏' }); if (await collapse.isVisible()) await collapse.click();
  const trigger = page.getByRole('button', { name: '登记付款', exact: true });
  await trigger.focus(); await page.keyboard.press('Enter'); const dialog = page.getByRole('dialog');
  await page.getByLabel('本次付款金额', { exact: true }).fill('80.00');
  await expect(dialog).toContainText('200.00'); await expect(dialog).toContainText(purchase.orderNo);
  await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))).toBe(true);
  await shot('payment-confirm-1024');
  await page.keyboard.press('Escape'); await expect(dialog).not.toBeVisible(); await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  pass('1024宽付款确认显示当前余额和本次金额，键盘关闭后焦点回到登记按钮');
  const paymentIds = [];
  for (const [amount, expectedStatus, remaining] of [['80.00', 'PARTIAL', '120.00'], ['120.00', 'PAID', '0.00']]) {
    await trigger.click(); await page.getByLabel('本次付款金额', { exact: true }).fill(amount);
    const pending = postResponse(`/payables/${payable.id}/payments`);
    await dialog.getByRole('button', { name: '确认登记', exact: true }).click();
    const response = await pending; expect(response.status()).toBe(201); paymentIds.push((await response.json()).id);
    await expect(dialog).not.toBeVisible(); await settle();
    const current = await api('finance', 'GET', `/payables/${payable.id}`);
    expect(current.status).toBe(expectedStatus); expect(current.remainingAmount).toBe(remaining);
    await expect(page.getByText(expectedStatus === 'PARTIAL' ? '部分付款' : '已付', { exact: true }).first()).toBeVisible();
    await shot(expectedStatus === 'PARTIAL' ? 'payment-partial-1024' : 'payment-paid-1024');
  }
  await expect(trigger).toHaveCount(0);
  const final = await api('finance', 'GET', `/payables/${payable.id}`);
  expect(final.payments.length).toBe(2); expect(final.paidAmount).toBe('200.00'); expect(await stock()).toBe(7);
  pass('财务页面登记80元后剩120元，再登记120元结清；付款明细2条、库存仍为7');
  await page.getByRole('button', { name: '返回列表', exact: true }).click(); await settle();
  await expect(page.locator('.ant-table-tbody > tr[data-row-key]')).toHaveCount(0);
  await page.locator('.filter-bar .ant-select-selector').click();
  await page.getByTitle('已付', { exact: true }).click();
  await expect(page.locator('.ant-table-tbody > tr[data-row-key]')).toHaveCount(1);
  await page.setViewportSize({ width: 1280, height: 900 }); await shot('payables-paid-1280');
  await page.getByRole('button', { name: '重置', exact: true }).click(); await settle();
  await expect(page.locator('.ant-table-tbody > tr[data-row-key]')).toHaveCount(0);
  await expect(page.getByLabel('供应商 / 采购单号', { exact: true })).toHaveValue('');
  expect(errors).toEqual([]); pass('结清项从默认列表移除，选择已付立即显示，重置回未结清且无浏览器异常');
  fs.writeFileSync(path.join(out, 'release-results.json'), JSON.stringify({ status: 'passed', checks, errors, prefix, base, emptyStart: process.env.ERP_REQUIRE_EMPTY === 'true', before, skuId: sku.id, purchaseOrderId: purchase.id, salesOrderId: sale.id, receiptId: receipt.id, shipmentId: shipment.id, payableId: payable.id, paymentIds, finalStock: await stock(), finalPayable: { total: final.totalAmount, paid: final.paidAmount, remaining: final.remainingAmount, status: final.status }, timestamp: new Date().toISOString() }, null, 2));
} catch (error) { await shot('release-failure'); throw error; }
finally { await browser.close(); }

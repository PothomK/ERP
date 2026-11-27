// Runs against the real API. Retains 21 SKUs and 3 partners with a unique UIR prefix.
// Requires the existing Chrome installation; never downloads a browser.
import { chromium, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const env = Object.fromEntries(fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/)
  .filter(line => /^\s*[A-Za-z_][A-Za-z0-9_]*\s*=/.test(line))
  .map(line => {
    const separator = line.indexOf('=');
    return [line.slice(0, separator).trim(), line.slice(separator + 1).trim().replace(/^(['"])(.*)\1$/, '$2')];
  }));
const password = process.env.ERP_DEMO_PASSWORD || env.ERP_DEMO_PASSWORD;
if (!password) throw new Error('请在环境或项目 .env 中配置 ERP_DEMO_PASSWORD。');
const baseURL = process.env.ERP_TEST_URL || `http://localhost:${env.ERP_WEB_PORT || '18080'}`;
const out = path.join(root, 'docs/verification/artifacts');
fs.mkdirSync(out, { recursive: true });
const prefix = `UIR-${Date.now()}`;
const supplierCode = `${prefix}-SUP`;
const customerCode = `${prefix}-CUS`;
const bothCode = `${prefix}-BOTH`;
const checks = [];
const errors = [];
const pass = name => { checks.push(name); console.log(`PASS ${name}`); };
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
const page = await context.newPage();
page.setDefaultTimeout(15_000);
page.on('pageerror', error => errors.push(error.message));
const snap = name => page.screenshot({ path: path.join(out, `${name}.png`), fullPage: true });
const rowFor = code => page.getByRole('row').filter({ hasText: code });
const dataRows = () => page.locator('.ant-table-tbody > tr[data-row-key]');
const drawer = () => page.getByRole('dialog');

async function loaded() {
  await expect(page.locator('.ant-spin-spinning')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '刷新', exact: true })).toBeVisible();
  await expect(page.locator('.list-alert')).toHaveCount(0);
}
async function login(username, expectedPath) {
  if (await page.getByRole('button', { name: '退出登录', exact: true }).isVisible()) {
    await page.getByRole('button', { name: '退出登录', exact: true }).click();
  }
  await page.goto(`${baseURL}/login`);
  await page.getByLabel('账号', { exact: true }).fill(username);
  await page.getByLabel('密码', { exact: true }).fill(password);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('button', { name: '退出登录', exact: true })).toBeVisible();
  await expect.poll(() => new URL(page.url()).pathname).toBe(expectedPath);
}
async function menu(title, expectedPath) {
  await page.getByRole('menuitem').filter({ hasText: new RegExp(`^${title}$`) }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe(expectedPath);
  await loaded();
}
async function search(endpoint, value = prefix) {
  const response = page.waitForResponse(r => new URL(r.url()).pathname === `/api/${endpoint}` && new URL(r.url()).searchParams.get('q') === value && r.request().method() === 'GET');
  await page.getByLabel('编码 / 名称', { exact: true }).fill(value);
  expect((await response).status()).toBe(200);
  await loaded();
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe(value);
}
async function select(label, option) {
  const control = page.getByLabel(label, { exact: true });
  await control.focus();
  await control.press('ArrowDown');
  await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
    .getByText(option, { exact: true }).click();
}
async function pageTwo() {
  const response = page.waitForResponse(r => r.url().includes('/api/skus?') && new URL(r.url()).searchParams.get('page') === '2');
  await page.locator('.ant-pagination-item-2').click();
  expect((await response).status()).toBe(200);
  await loaded();
  await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBe('2');
  await expect(dataRows()).toHaveCount(1);
}
async function assertReadOnly() {
  await expect(page.getByText('只读', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^新增/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '编辑', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '停用', exact: true })).toHaveCount(0);
}

try {
  // Set up enough real records to exercise pagination independently of existing data.
  const auth = await context.request.post(`${baseURL}/api/auth/login`, { data: { username: 'admin', password } });
  expect(auth.status()).toBe(200);
  const adminToken = (await auth.json()).token;
  const headers = { Authorization: `Bearer ${adminToken}` };
  for (let index = 1; index <= 21; index++) {
    const response = await context.request.post(`${baseURL}/api/skus`, {
      headers, data: { code: `${prefix}-${String(index).padStart(2, '0')}`, name: `分页验收商品 ${index}`, unit: '件', enabled: true },
    });
    expect(response.status()).toBe(201);
  }
  for (const [code, type] of [[supplierCode, 'SUPPLIER'], [customerCode, 'CUSTOMER']]) {
    const response = await context.request.post(`${baseURL}/api/partners`, {
      headers, data: { code, name: `角色验收单位 ${type}`, type, contactName: '验收联系人', phone: '13800000000', enabled: true },
    });
    expect(response.status()).toBe(201);
  }
  pass('使用真实API预置21条商品及供应商、客户，保留独立测试前缀');

  await login('admin', '/products'); await loaded();
  await search('skus');
  await expect(dataRows()).toHaveCount(20);
  await pageTwo();
  const enabledResponse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/skus' && new URL(r.url()).searchParams.get('enabled') === 'true' && new URL(r.url()).searchParams.get('page') === '1');
  await select('状态', '启用');
  expect((await enabledResponse).status()).toBe(200); await loaded();
  await expect.poll(() => new URL(page.url()).searchParams.get('page')).toBe('1');
  await expect.poll(() => new URL(page.url()).searchParams.get('enabled')).toBe('true');
  await expect(dataRows()).toHaveCount(20);
  pass('21条商品正确分页；修改筛选后回到第一页');

  await pageTwo();
  const lastPageCode = `${prefix}-01`;
  await rowFor(lastPageCode).getByRole('button', { name: '编辑', exact: true }).click();
  await drawer().getByLabel('商品名称', { exact: true }).fill('分页验收商品（已修改）');
  await drawer().getByRole('button', { name: '保存', exact: true }).click();
  await expect(drawer()).not.toBeVisible();
  await expect(rowFor(lastPageCode)).toContainText('分页验收商品（已修改）');
  expect(new URL(page.url()).searchParams.get('page')).toBe('2');
  expect(new URL(page.url()).searchParams.get('q')).toBe(prefix);
  await expect(dataRows()).toHaveCount(1);
  await snap('roles-pagination-admin-1280');
  pass('第二页编辑抽屉保存后保留筛选、页码与更新结果');

  await menu('往来单位', '/partners');
  await page.goBack(); await loaded();
  expect(new URL(page.url()).pathname).toBe('/products');
  expect(new URL(page.url()).searchParams.get('page')).toBe('2');
  expect(new URL(page.url()).searchParams.get('q')).toBe(prefix);
  expect(new URL(page.url()).searchParams.get('enabled')).toBe('true');
  await expect(page.getByLabel('编码 / 名称', { exact: true })).toHaveValue(prefix);
  await expect(rowFor(lastPageCode)).toContainText('分页验收商品（已修改）');
  await expect(dataRows()).toHaveCount(1);
  pass('跨页面导航后浏览器返回恢复URL筛选与第二页');

  await menu('往来单位', '/partners');
  await page.getByRole('button', { name: '新增往来单位', exact: true }).first().click();
  await drawer().getByLabel('单位编码', { exact: true }).fill(bothCode);
  await drawer().getByLabel('单位名称', { exact: true }).fill('界面验收供应商及客户');
  await select('单位类型', '供应商及客户');
  await drawer().getByLabel('联系人', { exact: true }).fill('界面验收联系人');
  await drawer().getByLabel('联系电话', { exact: true }).fill('13900000000');
  await drawer().getByRole('button', { name: '保存', exact: true }).click();
  await expect(drawer()).not.toBeVisible();
  await search('partners');
  await expect(dataRows()).toHaveCount(3);
  await expect(rowFor(bothCode)).toContainText('供应商及客户');
  await rowFor(bothCode).getByRole('button', { name: '编辑', exact: true }).click();
  await drawer().getByLabel('单位名称', { exact: true }).fill('界面验收往来单位（已修改）');
  await drawer().getByLabel('联系电话', { exact: true }).fill('13700000000');
  await drawer().getByRole('button', { name: '保存', exact: true }).click();
  await expect(drawer()).not.toBeVisible();
  await expect(rowFor(bothCode)).toContainText('界面验收往来单位（已修改）');
  await expect(rowFor(bothCode)).toContainText('13700000000');
  await snap('roles-partner-admin-1280');
  pass('往来单位通过界面新增、编辑，并从真实API刷新结果');

  await login('purchase', '/purchase-orders');
  await menu('商品', '/products'); await search('skus');
  await assertReadOnly();
  await expect(page.getByRole('columnheader', { name: '库存数量', exact: true })).toHaveCount(0);
  await expect(page.locator('.quantity')).toHaveCount(0);
  await snap('roles-purchase-products-1280');
  pass('采购商品页只读，表头与数据均不展示库存');
  await menu('往来单位', '/partners'); await search('partners');
  await assertReadOnly(); await expect(dataRows()).toHaveCount(2);
  await expect(rowFor(supplierCode)).toBeVisible();
  await expect(rowFor(bothCode)).toBeVisible();
  await expect(rowFor(customerCode)).toHaveCount(0);
  await page.goto(`${baseURL}/inventory`);
  await expect(page.getByText('没有访问权限', { exact: true })).toBeVisible();
  pass('采购仅见供应商及两者兼有单位，直接库存路由被拒绝');

  await login('sales', '/sales-orders');
  await menu('商品', '/products'); await search('skus');
  await assertReadOnly();
  await expect(page.getByRole('columnheader', { name: '库存数量', exact: true })).toBeVisible();
  await expect(page.locator('.quantity')).toHaveCount(20);
  await expect(page.locator('.quantity').first()).toHaveText('0');
  await snap('roles-sales-products-1280');
  pass('销售商品页只读，并展示其获准读取的库存');
  await menu('往来单位', '/partners'); await search('partners');
  await assertReadOnly(); await expect(dataRows()).toHaveCount(2);
  await expect(rowFor(customerCode)).toBeVisible();
  await expect(rowFor(bothCode)).toBeVisible();
  await expect(rowFor(supplierCode)).toHaveCount(0);
  await menu('库存余额', '/inventory'); await search('inventory');
  await assertReadOnly(); await expect(dataRows()).toHaveCount(20);
  pass('销售仅见客户及两者兼有单位，库存余额页可用且只读');

  expect(errors).toEqual([]);
  pass('上述角色与资料交互没有浏览器未处理异常');
  fs.writeFileSync(path.join(out, 'ui-roles-results.json'), JSON.stringify({
    checks, errors, dataPrefix: prefix, retainedData: { skus: 21, partners: 3 }, timestamp: new Date().toISOString(),
  }, null, 2));
  console.log(`保留验收数据前缀：${prefix}；21条商品、3条往来单位。`);
} catch (error) {
  await snap('roles-failure');
  throw error;
} finally {
  await browser.close();
}

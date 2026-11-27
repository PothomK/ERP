import { chromium, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const env = Object.fromEntries(fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/).filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const baseURL = process.env.ERP_TEST_URL || `http://localhost:${env.ERP_WEB_PORT || '18080'}`;
const out = path.join(root, 'docs/verification/artifacts');
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const checks = [];
const pass = name => { checks.push(name); console.log(`PASS ${name}`); };
const snap = name => page.screenshot({ path: path.join(out, `${name}.png`), fullPage: true });
async function login(username) {
  await page.goto(`${baseURL}/login`);
  await page.getByLabel('账号', { exact: true }).fill(username);
  await page.getByLabel('密码', { exact: true }).fill(env.ERP_DEMO_PASSWORD);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('button', { name: '退出登录' })).toBeVisible();
}
async function loaded() {
  await expect(page.locator('.ant-spin-spinning')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '刷新', exact: true })).toBeVisible();
}
async function search(q) {
  const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/skus' && new URL(r.url()).searchParams.get('q') === q && r.request().method() === 'GET');
  await page.getByLabel('编码 / 名称').fill(q);
  expect((await response).status()).toBe(200); await loaded();
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe(q);
}

try {
  await page.goto(baseURL);
  await page.getByLabel('账号', { exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('incorrect-password');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('密码');
  pass('登录错误显示可读提示');
  await login('admin'); await loaded();
  await expect(page).toHaveURL(/\/products$/);
  const code = `UI-${Date.now()}`;
  await page.getByRole('button', { name: '新增商品', exact: true }).first().click();
  const drawer = page.getByRole('dialog');
  await drawer.getByLabel('SKU 编码').fill(code);
  await drawer.getByLabel('商品名称').fill('键盘验收用商品：加厚防静电周转箱 600 × 400');
  await drawer.getByLabel('计量单位').fill('件');
  await drawer.getByRole('button', { name: '保存', exact: true }).click();
  await expect(drawer).not.toBeVisible();
  await search(code);
  const row = page.getByRole('row').filter({ hasText: code });
  await expect(row).toContainText('加厚防静电');
  await expect(row.locator('.quantity')).toHaveText('0');
  pass('真实API新增商品，初始库存0并刷新列表');
  await snap('products-1280');

  await page.getByRole('button', { name: '新增商品', exact: true }).first().click();
  await drawer.getByLabel('SKU 编码').fill(code);
  await drawer.getByLabel('商品名称').fill('重复编码时保留此输入');
  await drawer.getByLabel('计量单位').fill('箱');
  await drawer.getByRole('button', { name: '保存', exact: true }).click();
  await expect(drawer.getByRole('alert').first()).toContainText('编码已存在');
  await expect(drawer.getByLabel('商品名称')).toHaveValue('重复编码时保留此输入');
  await snap('duplicate-error');
  await drawer.getByRole('button', { name: '取消', exact: true }).click();
  await expect(drawer).not.toBeVisible();
  pass('重复编码409展示字段错误且保留表单');

  await page.setViewportSize({ width: 1024, height: 768 });
  const collapse = page.getByRole('button', { name: '折叠侧栏' });
  if (await collapse.isVisible()) await collapse.click();
  const disable = row.getByRole('button', { name: '停用', exact: true });
  await disable.focus(); await page.keyboard.press('Enter');
  const modal = page.getByRole('dialog');
  await expect(modal).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(modal).not.toBeVisible();
  await expect(disable).toBeFocused();
  const widthCheck = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
  expect(widthCheck.scroll).toBeLessThanOrEqual(widthCheck.width);
  await expect(page.getByRole('button', { name: '新增商品', exact: true }).first()).toBeInViewport();
  await snap('products-1024');
  pass('1024宽侧栏折叠、页面无水平溢出、键盘确认框ESC关闭并归还焦点');
  await disable.click();
  await page.getByRole('button', { name: '确认停用', exact: true }).click();
  await expect(row.getByText('停用', { exact: true })).toBeVisible();
  pass('确认停用保存到数据库');

  await page.setViewportSize({ width: 1280, height: 900 });
  const failure = route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ code: 'QA_FAILURE', message: '验收模拟：服务暂时不可用' }) });
  await page.route('**/api/skus?*', failure);
  await page.getByRole('button', { name: '刷新', exact: true }).click();
  await expect(page.getByText('以下为上次加载的结果，本次筛选或刷新尚未成功。')).toBeVisible();
  await expect(row).toBeVisible();
  await snap('partial-error');
  pass('刷新失败保留旧数据并明确标注未更新');
  await page.reload();
  await expect(page.getByText('列表尚未加载，请重试。')).toBeVisible();
  await snap('initial-error');
  await page.unroute('**/api/skus?*', failure);
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await expect(row).toBeVisible();
  pass('首次加载失败提供重试且可恢复');

  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const delayed = async route => { await pending; await route.continue(); };
  await page.route('**/api/skus?*', delayed);
  await page.getByRole('button', { name: '刷新', exact: true }).click();
  await expect(page.locator('.ant-spin-spinning')).toBeVisible();
  await snap('loading'); release();
  await loaded(); await page.unroute('**/api/skus?*', delayed);
  pass('请求进行中展示进度');
  await search(`NO-MATCH-${code}`);
  await expect(page.getByText('没有匹配的资料')).toBeVisible();
  await snap('empty');
  await page.getByRole('button', { name: '重置筛选', exact: true }).click();
  await expect(page.getByText('没有匹配的资料')).not.toBeVisible();
  pass('无匹配结果与重置筛选可用');

  await page.getByRole('button', { name: '退出登录' }).click();
  await login('warehouse');
  await expect(page).toHaveURL(/\/receipts$/);
  await expect(page.getByRole('navigation', { name: '主导航' })).not.toContainText('供应商应付');
  await page.goto(`${baseURL}/payables`);
  await expect(page.getByText('没有访问权限', { exact: true })).toBeVisible();
  await snap('permission');
  await page.goto(`${baseURL}/inventory`); await loaded();
  await expect(page.getByText('只读', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '新增商品', exact: true })).toHaveCount(0);
  pass('仓库默认收货页、无财务菜单、直接财务路由拒绝、库存只读');
  await page.evaluate(() => sessionStorage.setItem('erp.access-token', 'invalid-token'));
  await page.reload();
  await expect(page.getByText('登录已失效，请重新登录。', { exact: true })).toBeVisible();
  pass('失效令牌自动回到登录并提示');
  expect(errors).toEqual([]);
  pass('无浏览器未处理异常');
  fs.writeFileSync(path.join(out, 'ui-results.json'), JSON.stringify({ checks, errors, timestamp: new Date().toISOString() }, null, 2));
} catch (error) {
  await snap('failure');
  throw error;
} finally { await browser.close(); }

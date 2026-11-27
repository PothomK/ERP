import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, expect } from '@playwright/test';
import { base, env, root } from '../../scripts/lib/erp-client.mjs';
import { verifyDemo } from '../../scripts/verify-demo.mjs';

// For a fresh standard demo only: browse existing data without creating or confirming documents.
await verifyDemo();
const output = path.join(root, '.cache/demo-browser');
fs.mkdirSync(output, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [], checks = [];
try {
  for (const [role, defaultPath, title, count] of [
    ['admin', '/products', '商品', 3],
    ['purchase', '/purchase-orders', '采购单', 5],
    ['sales', '/sales-orders', '销售单', 3],
    ['warehouse', '/receipts', '收货', 1],
    ['finance', '/payables', '供应商应付', 2],
  ]) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', error => errors.push(`${role}: ${error.message}`));
    page.on('response', response => {
      if (new URL(response.url()).pathname.startsWith('/api/') && response.status() >= 400) {
        errors.push(`${role}: ${response.request().method()} ${new URL(response.url()).pathname} ${response.status()}`);
      }
    });
    await page.route('**/api/**', async route => {
      const request = route.request();
      if (request.method() === 'GET' || (request.method() === 'POST' && new URL(request.url()).pathname === '/api/auth/login')) {
        await route.continue();
      } else {
        errors.push(`${role}: blocked unexpected write ${request.method()} ${new URL(request.url()).pathname}`);
        await route.abort();
      }
    });
    try {
      await page.goto(`${base}/login`);
      await page.getByLabel('账号', { exact: true }).fill(role);
      await page.getByLabel('密码', { exact: true }).fill(env.ERP_DEMO_PASSWORD);
      await page.getByRole('button', { name: '登录', exact: true }).click();
      await expect(page).toHaveURL(url => url.pathname === defaultPath);
      await expect(page.getByRole('button', { name: '退出登录', exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
      await expect(page.locator('.table-toolbar strong')).toHaveText(String(count));
      await expect(page.locator('.ant-table-tbody > tr[data-row-key]')).toHaveCount(count);
      await expect(page.locator('.ant-spin-spinning')).toHaveCount(0);
      await expect(page.locator('.list-alert')).toHaveCount(0);
      if (role === 'admin') {
        for (const code of ['DEMO-BOX', 'DEMO-TAPE', 'DEMO-BAG']) await expect(page.getByText(code, { exact: true })).toBeVisible();
      }
      if (role === 'finance') {
        await expect(page.locator('.ant-table-tbody').getByText('未付', { exact: true })).toBeVisible();
        await expect(page.locator('.ant-table-tbody').getByText('部分付款', { exact: true })).toBeVisible();
      }
      await page.screenshot({ path: path.join(output, `${role}.png`), fullPage: true });
      if (role === 'warehouse') {
        await page.getByRole('menuitem', { name: '出库', exact: true }).click();
        await expect(page.getByRole('heading', { name: '出库', exact: true })).toBeVisible();
        await expect(page.locator('.table-toolbar strong')).toHaveText('1');
        await expect(page.locator('.ant-table-tbody > tr[data-row-key]')).toHaveCount(1);
        await page.screenshot({ path: path.join(output, 'warehouse-shipments.png'), fullPage: true });
      }
      checks.push(`${role}: login, default page, ${count} records`);
      console.log(`PASS ${checks.at(-1)}`);
    } finally {
      await context.close();
    }
  }
  assert.deepEqual(errors, [], 'Demo pages must not produce JavaScript/API errors or business writes.');
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ status: 'passed', checks }, null, 2) + '\n');
  console.log(`PASS All five demo pages; no business data modified. Screenshots: ${output}`);
} finally {
  await browser.close();
}

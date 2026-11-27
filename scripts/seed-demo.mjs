import { pathToFileURL } from 'node:url';
import { createClient } from './lib/erp-client.mjs';

// Explicit development seed: creates master data through normal authorized APIs.
// It does not edit stock, orders, payment balances, or existing master data.
export async function seedDemo(api, prefix = 'DEMO') {
  async function ensure(route, input) {
    const page = await api('admin', 'GET', `${route}?q=${encodeURIComponent(input.code)}&size=100`);
    const existing = page.items.find(item => item.code === input.code);
    if (existing) {
      if (!existing.enabled || (input.type && existing.type !== input.type)) throw new Error(`${input.code} 已存在但状态或类型不符合演示，请核对资料或使用独立前缀。`);
      return existing;
    }
    return api('admin', 'POST', route, input, 201);
  }
  return {
    sku: await ensure('/skus', { code: `${prefix}-BOX`, name: `${prefix}标准周转箱`, unit: '件', enabled: true }),
    supplier: await ensure('/partners', { code: `${prefix}-SUP`, name: `${prefix}演示供应商`, type: 'SUPPLIER', enabled: true }),
    customer: await ensure('/partners', { code: `${prefix}-CUS`, name: `${prefix}演示客户`, type: 'CUSTOMER', enabled: true }),
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { api, login } = createClient(); await login(['admin']);
  const fixtures = await seedDemo(api, process.env.ERP_DEMO_PREFIX || 'DEMO');
  console.log(JSON.stringify({ status: 'ready', skuId: fixtures.sku.id, supplierId: fixtures.supplier.id, customerId: fixtures.customer.id, message: '基础演示资料已就绪，库存通过采购收货生成。' }, null, 2));
}

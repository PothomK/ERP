import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, env, base, createClient } from './lib/erp-client.mjs';

// Read-only checks for a fresh standard demo database. User edits intentionally fail this baseline.
// The normalized snapshot omits generated identifiers, document numbers, timestamps and credentials.
export async function verifyDemo() {
  assert.ok(env.ERP_DEMO_PASSWORD === 'ErpDemo@2026!', 'Use the standard demo credentials for this baseline check.');
  const { api, login } = createClient();
  const get = (role, route, expected = 200) => api(role, 'GET', route, undefined, expected);
  const pass = message => console.log(`PASS ${message}`);
  const sorted = items => [...items].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'en'));
  const money = value => {
    assert.match(value, /^\d+\.\d{2}$/, 'Money must be a decimal string with two fractional digits.');
    return BigInt(value.replace('.', ''));
  };
  async function list(role, route, total) {
    const page = await get(role, `${route}${route.includes('?') ? '&' : '?'}page=1&size=100`);
    assert.equal(page.total, total, `${role} ${route}: unexpected total; this check requires an untouched standard demo.`);
    assert.equal(page.items.length, total, `${route}: incomplete list`);
    return page.items;
  }

  assert.equal((await get('', '/health')).status, 'UP');
  await login();
  const users = {};
  for (const role of ['admin', 'purchase', 'sales', 'warehouse', 'finance']) {
    users[role] = await get(role, '/auth/me');
    assert.equal(users[role].username, role);
    assert.equal(users[role].role, role.toUpperCase());
  }
  pass('service readiness and all five demo logins');

  const skus = await list('admin', '/skus', 3);
  const skuById = new Map(skus.map(sku => [sku.id, sku]));
  const skuView = ({ code, name, unit, enabled, stockQuantity }) => ({ code, name, unit, enabled, stockQuantity });
  assert.deepEqual(sorted(skus.map(skuView)), sorted([
    { code: 'DEMO-BOX', name: '标准周转箱', unit: '件', enabled: true, stockQuantity: 7 },
    { code: 'DEMO-TAPE', name: '封箱胶带', unit: '卷', enabled: true, stockQuantity: 20 },
    { code: 'DEMO-BAG', name: '包装袋', unit: '包', enabled: true, stockQuantity: 15 },
  ]));
  const partners = await list('admin', '/partners', 4);
  const partnerById = new Map(partners.map(partner => [partner.id, partner]));
  assert.deepEqual(sorted(partners.map(({ code, type, enabled }) => ({ code, type, enabled }))), sorted([
    { code: 'DEMO-SUP-1', type: 'SUPPLIER', enabled: true },
    { code: 'DEMO-SUP-2', type: 'SUPPLIER', enabled: true },
    { code: 'DEMO-CUS-1', type: 'CUSTOMER', enabled: true },
    { code: 'DEMO-CUS-2', type: 'CUSTOMER', enabled: true },
  ]));
  assert.deepEqual(sorted((await list('warehouse', '/inventory', 3)).map(skuView)), sorted(skus.map(skuView)));
  pass('three products, four partners, and stock quantities 7 / 20 / 15');

  const lineView = ({ skuCode, skuName, unit, quantity }) => ({ skuCode, skuName, unit, quantity });
  async function orders(kind, count) {
    const purchase = kind === 'purchase';
    const actor = users[purchase ? 'purchase' : 'sales'];
    const partnerField = purchase ? 'supplier' : 'customer';
    const finalStatus = purchase ? 'RECEIVED' : 'SHIPPED';
    const fulfillmentField = purchase ? 'receipt' : 'shipment';
    const details = [];
    for (const row of await list('admin', `/${kind}-orders`, count)) {
      const detail = await get('admin', `/${kind}-orders/${row.id}`);
      assert.equal(detail.id, row.id);
      assert.equal(detail.orderNo, row.orderNo);
      assert.equal(detail.lines.length, 1);
      assert.equal(detail.createdBy, actor.id);
      assert.equal(detail.createdByName, actor.displayName);
      const partner = partnerById.get(detail[`${partnerField}Id`]);
      assert.ok(partner, `${kind}: missing partner`);
      assert.equal(detail[`${partnerField}Code`], partner.code);
      assert.equal(detail[`${partnerField}Name`], partner.name);
      assert.equal(partner.type, purchase ? 'SUPPLIER' : 'CUSTOMER');
      let amount = 0n;
      for (const line of detail.lines) {
        const sku = skuById.get(line.skuId);
        assert.ok(sku, `${kind}: missing SKU`);
        assert.deepEqual([line.skuCode, line.skuName, line.unit], [sku.code, sku.name, sku.unit]);
        assert.equal(money(line.lineAmount), money(line.unitPrice) * BigInt(line.quantity));
        amount += money(line.lineAmount);
      }
      assert.equal(money(detail.totalAmount), amount);
      const actions = ['CREATED'];
      if (detail.status !== 'DRAFT') actions.push('APPROVED');
      if (detail.status === finalStatus) actions.push(finalStatus);
      assert.deepEqual(detail.events.map(event => event.action), actions);
      for (const event of detail.events) {
        const operator = event.action === finalStatus ? users.warehouse : actor;
        assert.equal(event.operatorId, operator.id);
        assert.equal(event.operatorName, operator.displayName);
      }
      const fulfillment = detail[fulfillmentField];
      if (detail.status === finalStatus) {
        assert.ok(fulfillment);
        const endpoint = purchase ? '/stock-receipts/' : '/stock-shipments/';
        assert.deepEqual(await get('warehouse', endpoint + fulfillment.id), fulfillment);
        assert.equal(fulfillment[`${kind}OrderId`], detail.id);
        assert.equal(fulfillment[`${kind}OrderNo`], detail.orderNo);
        assert.equal(fulfillment[purchase ? 'receivedBy' : 'shippedBy'], users.warehouse.id);
        assert.deepEqual(fulfillment.lines.map(lineView), detail.lines.map(lineView));
      } else {
        assert.equal(fulfillment, null);
      }
      details.push(detail);
    }
    return details;
  }
  const purchases = await orders('purchase', 5);
  const sales = await orders('sales', 3);
  const signature = order => `${order.lines[0].skuCode}/${order.status}/${order.lines[0].quantity}/${order.lines[0].unitPrice}/${order.totalAmount}`;
  assert.deepEqual(purchases.map(signature).sort(), [
    'DEMO-BOX/RECEIVED/10/20.00/200.00', 'DEMO-TAPE/RECEIVED/20/5.00/100.00',
    'DEMO-BAG/RECEIVED/15/3.00/45.00', 'DEMO-TAPE/APPROVED/10/5.00/50.00', 'DEMO-BAG/DRAFT/5/3.00/15.00',
  ].sort());
  assert.deepEqual(sales.map(signature).sort(), [
    'DEMO-BOX/SHIPPED/3/30.00/90.00', 'DEMO-TAPE/APPROVED/4/8.00/32.00', 'DEMO-BAG/DRAFT/2/5.00/10.00',
  ].sort());
  const purchaseById = new Map(purchases.map(order => [order.id, order]));
  const salesById = new Map(sales.map(order => [order.id, order]));
  pass('five purchase orders, three sales orders, three receipts and one shipment with matching details');

  const payables = [];
  const paymentRequests = new Set();
  for (const item of await list('finance', '/payables?status=ALL', 3)) {
    const detail = await get('finance', `/payables/${item.id}`);
    const order = purchaseById.get(detail.purchaseOrderId);
    assert.ok(order);
    assert.equal(order.status, 'RECEIVED');
    assert.equal(detail.purchaseOrderNo, order.orderNo);
    assert.equal(detail.totalAmount, order.totalAmount);
    assert.equal(detail.supplierId, order.supplierId);
    assert.equal(detail.supplierCode, order.supplierCode);
    assert.equal(detail.supplierName, order.supplierName);
    const paid = detail.payments.reduce((sum, payment) => {
      assert.equal(payment.payableId, detail.id);
      assert.equal(payment.registeredBy, users.finance.id);
      assert.equal(payment.registeredByName, users.finance.displayName);
      assert.ok(!paymentRequests.has(payment.requestId), 'Payment request identifiers must be unique.');
      paymentRequests.add(payment.requestId);
      return sum + money(payment.amount);
    }, 0n);
    assert.equal(money(detail.paidAmount), paid);
    assert.equal(money(detail.remainingAmount), money(detail.totalAmount) - paid);
    payables.push({ skuCode: order.lines[0].skuCode, status: detail.status, totalAmount: detail.totalAmount,
      paidAmount: detail.paidAmount, remainingAmount: detail.remainingAmount,
      payments: detail.payments.map(payment => ({ amount: payment.amount, registeredByName: payment.registeredByName })),
      purchase: signature(order), supplierCode: detail.supplierCode });
  }
  assert.deepEqual(sorted(payables.map(({ skuCode, status, totalAmount, paidAmount, remainingAmount, payments }) => ({
    skuCode, status, totalAmount, paidAmount, remainingAmount, payments: payments.map(payment => payment.amount).sort(),
  }))), sorted([
    { skuCode: 'DEMO-BOX', status: 'PAID', totalAmount: '200.00', paidAmount: '200.00', remainingAmount: '0.00', payments: ['120.00', '80.00'] },
    { skuCode: 'DEMO-TAPE', status: 'PARTIAL', totalAmount: '100.00', paidAmount: '40.00', remainingAmount: '60.00', payments: ['40.00'] },
    { skuCode: 'DEMO-BAG', status: 'UNPAID', totalAmount: '45.00', paidAmount: '0.00', remainingAmount: '45.00', payments: [] },
  ]));
  assert.equal(paymentRequests.size, 3);
  await list('finance', '/payables', 2);
  pass('unpaid, partially paid and settled payables; three payments with matching balances');

  const movements = await list('warehouse', '/stock-movements', 4);
  const normalizedMovements = [];
  for (const item of movements) {
    const incoming = item.type === 'IN';
    const order = incoming ? purchaseById.get(item.purchaseOrderId) : salesById.get(item.salesOrderId);
    assert.ok(order, 'Movement must reference a known order.');
    assert.equal(item[incoming ? 'purchaseOrderNo' : 'salesOrderNo'], order.orderNo);
    assert.equal(item[incoming ? 'salesOrderId' : 'purchaseOrderId'], null);
    const fulfillment = order[incoming ? 'receipt' : 'shipment'];
    assert.equal(item.sourceId, fulfillment.id);
    assert.equal(item.sourceNo, fulfillment[incoming ? 'receiptNo' : 'shipmentNo']);
    assert.equal(item.operatorId, users.warehouse.id);
    assert.equal(item.skuId, order.lines[0].skuId);
    assert.equal(item.quantity, (incoming ? 1 : -1) * order.lines[0].quantity);
    normalizedMovements.push({ skuCode: item.skuCode, type: item.type, quantity: item.quantity,
      source: signature(order), operatorName: item.operatorName });
  }
  for (const sku of skus) assert.equal(movements.filter(item => item.skuId === sku.id).reduce((sum, item) => sum + item.quantity, 0), sku.stockQuantity);
  pass('four inventory movements trace to their documents and reconcile to every stock balance');

  await get('', '/skus', 401);
  for (const role of ['purchase', 'sales', 'warehouse']) await get(role, '/payables', 403);
  await get('finance', '/skus', 403);
  await get('purchase', '/inventory', 403);
  await list('warehouse', '/purchase-orders?status=APPROVED', 1);
  await list('warehouse', '/sales-orders?status=APPROVED', 1);
  await list('finance', '/purchase-orders', 3);
  await list('purchase', '/partners', 2);
  await list('sales', '/partners', 2);
  assert.ok((await list('purchase', '/skus', 3)).every(sku => sku.stockQuantity === null));
  pass('role visibility, pending work lists and unauthenticated access restrictions');

  const orderView = (order, kind) => ({
    key: signature(order), partnerCode: order[kind === 'purchase' ? 'supplierCode' : 'customerCode'],
    createdByName: order.createdByName,
    lines: order.lines.map(line => ({ ...lineView(line), unitPrice: line.unitPrice, lineAmount: line.lineAmount })),
    events: order.events.map(({ action, operatorName }) => ({ action, operatorName })),
    fulfilled: Boolean(order[kind === 'purchase' ? 'receipt' : 'shipment']),
  });
  const snapshot = {
    users: Object.values(users).map(({ username, role, displayName }) => ({ username, role, displayName })),
    products: sorted(skus.map(skuView)),
    partners: sorted(partners.map(({ code, name, type, contactName, phone, enabled }) => ({ code, name, type, contactName, phone, enabled }))),
    purchases: sorted(purchases.map(order => orderView(order, 'purchase'))),
    sales: sorted(sales.map(order => orderView(order, 'sales'))),
    payables: sorted(payables.map(payable => ({ ...payable, payments: sorted(payable.payments) }))),
    movements: sorted(normalizedMovements),
  };
  const output = path.resolve(process.env.ERP_DEMO_SNAPSHOT || path.join(root, '.cache/demo-snapshot.json'));
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(snapshot, null, 2) + '\n');
  console.log(`PASS Standard demo at ${base}; no business data modified. Snapshot: ${output}`);
  return snapshot;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await verifyDemo();

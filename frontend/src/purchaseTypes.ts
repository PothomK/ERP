export type PurchaseStatus = 'DRAFT' | 'APPROVED' | 'RECEIVED' | 'CANCELLED';
export const statusNames: Record<PurchaseStatus, string> = { DRAFT: '草稿', APPROVED: '已审核', RECEIVED: '已收货', CANCELLED: '已取消' };
export const statusColors = { DRAFT: 'default', APPROVED: 'blue', RECEIVED: 'success', CANCELLED: 'default' };
export interface PurchaseLine { id: number; skuId: number; skuCode: string; skuName: string; unit: string; quantity: number; unitPrice: string; lineAmount: string }
export interface ReceiptLine { skuId: number; skuCode: string; skuName: string; unit: string; quantity: number }
export interface Receipt { id: number; receiptNo: string; purchaseOrderId: number; purchaseOrderNo: string; receivedBy: number; receivedByName: string; receivedAt: string; lines: ReceiptLine[] }
export interface PurchaseOrder { id: number; orderNo: string; supplierId: number; supplierCode: string; supplierName: string; status: PurchaseStatus; totalAmount: string; version: number; createdBy: number; createdByName: string; createdAt: string; updatedAt: string; approvedAt: string | null; receivedAt: string | null; cancelledAt: string | null }
export interface PurchaseDetail extends PurchaseOrder { lines: PurchaseLine[]; receipt: Receipt | null; events: { id: number; action: string; operatorId: number; operatorName: string; createdAt: string }[] }
export interface Movement { id: number; skuId: number; skuCode: string; skuName: string; unit: string; quantity: number; type: 'IN' | 'OUT'; sourceId: number; sourceNo: string; purchaseOrderId: number | null; purchaseOrderNo: string | null; salesOrderId: number | null; salesOrderNo: string | null; operatorId: number; operatorName: string; createdAt: string }
export const dateTime = (value?: string | null) => value ? value.replace('T', ' ').slice(0, 19) : '—';
export function money(value?: string | null) {
  if (!value || !/^\d+(\.\d{1,2})?$/.test(value)) return '—';
  const [whole, fraction = ''] = value.split('.');
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction.padEnd(2, '0')}`;
}
export const safePage = (value: string | null) => value && /^\d+$/.test(value) ? Math.min(Math.max(Number(value), 1), 1000000) : 1;
export function safeReturn(value: string | null, fallback: string) {
  return value && /^\/(purchase-orders|receipts|stock-movements|stock-receipts|sales-orders|shipments|stock-shipments|payables)(\/\d+)?(\?[^#]*)?$/.test(value) ? value : fallback;
}
export function withReturn(path: string, returnTo: string) { return `${path}?returnTo=${encodeURIComponent(returnTo)}`; }
export function lineCents(quantity: number | undefined, price: string | undefined): bigint | null {
  if (!quantity || !Number.isInteger(quantity) || quantity < 1 || quantity > 2147483647 || !price || !/^\d{1,16}(\.\d{1,2})?$/.test(price)) return null;
  const [whole, fraction = ''] = price.split('.');
  return BigInt(quantity) * (BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')));
}
export const centsText = (value: bigint) => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;

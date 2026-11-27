export { dateTime, money, safePage, safeReturn, withReturn, centsText } from './purchaseTypes';
export type PayableStatus = 'UNPAID' | 'PARTIAL' | 'PAID';
export const payableStatusNames = { UNPAID: '未付', PARTIAL: '部分付款', PAID: '已付' };
export const payableStatusColors = { UNPAID: 'default', PARTIAL: 'blue', PAID: 'success' };
export interface Payable { id: number; purchaseOrderId: number; purchaseOrderNo: string; supplierId: number; supplierCode: string; supplierName: string; totalAmount: string; paidAmount: string; remainingAmount: string; status: PayableStatus; createdAt: string }
export interface Payment { id: number; payableId: number; requestId: string; amount: string; registeredBy: number; registeredByName: string; registeredAt: string }
export interface PayableDetail extends Payable { payments: Payment[] }
export function amountCents(value: string): bigint | null {
  if (!/^\d{1,16}(\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

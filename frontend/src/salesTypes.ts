export { dateTime, money, safePage, safeReturn, withReturn, lineCents, centsText } from './purchaseTypes';
export type { PurchaseLine as SalesLine, ReceiptLine as ShipmentLine } from './purchaseTypes';
import type { PurchaseLine, ReceiptLine } from './purchaseTypes';

export type SalesStatus = 'DRAFT' | 'APPROVED' | 'SHIPPED' | 'CANCELLED';
export const statusNames: Record<SalesStatus, string> = { DRAFT: '草稿', APPROVED: '已审核', SHIPPED: '已出库', CANCELLED: '已取消' };
export const statusColors = { DRAFT: 'default', APPROVED: 'blue', SHIPPED: 'success', CANCELLED: 'default' };
export interface Shipment { id: number; shipmentNo: string; salesOrderId: number; salesOrderNo: string; shippedBy: number; shippedByName: string; shippedAt: string; lines: ReceiptLine[] }
export interface SalesOrder { id: number; orderNo: string; customerId: number; customerCode: string; customerName: string; status: SalesStatus; totalAmount: string; version: number; createdBy: number; createdByName: string; createdAt: string; updatedAt: string; approvedAt: string | null; shippedAt: string | null; cancelledAt: string | null }
export interface SalesDetail extends SalesOrder { lines: PurchaseLine[]; shipment: Shipment | null; events: { id: number; action: string; operatorId: number; operatorName: string; createdAt: string }[] }

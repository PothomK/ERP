export type Role = 'ADMIN' | 'PURCHASE' | 'SALES' | 'WAREHOUSE' | 'FINANCE';
export interface User { id: number; username: string; displayName: string; role: Role }
export interface Page<T> { items: T[]; total: number; page: number; size: number }
export interface Sku { id: number; code: string; name: string; unit: string; enabled: boolean; stockQuantity: number | null; createdAt: string; updatedAt: string }
export type PartnerType = 'SUPPLIER' | 'CUSTOMER' | 'BOTH';
export interface Partner { id: number; code: string; name: string; type: PartnerType; contactName: string; phone: string; enabled: boolean; createdAt: string; updatedAt: string }
export const roleLabels: Record<Role, string> = { ADMIN: '管理员', PURCHASE: '采购', SALES: '销售', WAREHOUSE: '仓库', FINANCE: '财务' };
export const defaultPaths: Record<Role, string> = { ADMIN: '/products', PURCHASE: '/purchase-orders', SALES: '/sales-orders', WAREHOUSE: '/receipts', FINANCE: '/payables' };
export const partnerLabels: Record<PartnerType, string> = { SUPPLIER: '供应商', CUSTOMER: '客户', BOTH: '供应商及客户' };

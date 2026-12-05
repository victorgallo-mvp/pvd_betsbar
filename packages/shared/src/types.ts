// Enums as const objects for use in both runtime (Zod) and types

export const TableStatus = {
  FREE: 'free',
  OPEN: 'open',
  AWAITING_PAYMENT: 'awaiting_payment',
} as const
export type TableStatus = (typeof TableStatus)[keyof typeof TableStatus]

export const SaleType = {
  TABLE: 'table',
  COUNTER: 'counter',
  DELIVERY: 'delivery',
} as const
export type SaleType = (typeof SaleType)[keyof typeof SaleType]

export const SaleStatus = {
  OPEN: 'open',
  AWAITING_PAYMENT: 'awaiting_payment',
  PAID: 'paid',
  CANCELLED: 'cancelled',
} as const
export type SaleStatus = (typeof SaleStatus)[keyof typeof SaleStatus]

export const PaymentMethod = {
  CASH: 'cash',
  DEBIT: 'debit',
  CREDIT: 'credit',
  PIX: 'pix',
  VOUCHER: 'voucher',
  CONTA_RECEITA: 'conta_receita',
} as const
export type PaymentMethod = (typeof PaymentMethod)[keyof typeof PaymentMethod]

export const PrintJobType = {
  KITCHEN: 'kitchen',
  RECEIPT: 'receipt',
  FICHE: 'fiche',
} as const
export type PrintJobType = (typeof PrintJobType)[keyof typeof PrintJobType]

export const PrintJobStatus = {
  PENDING: 'pending',
  PRINTED: 'printed',
  SKIPPED: 'skipped',
} as const
export type PrintJobStatus = (typeof PrintJobStatus)[keyof typeof PrintJobStatus]

export const UserRole = {
  ADMIN: 'admin',
  OPERATOR: 'operator',
  WAITER: 'waiter',
} as const
export type UserRole = (typeof UserRole)[keyof typeof UserRole]

// DTO types returned by API

export interface UserDTO {
  id: string
  name: string
  role: UserRole
  active: boolean
}

export interface CategoryDTO {
  id: string
  name: string
  color: string
  icon: string
  displayOrder: number
  active: boolean
}

export interface ProductDTO {
  id: string
  categoryId: string
  name: string
  price: number
  cost: number | null
  isFavorite: boolean
  sendToKitchen: boolean
  sendToCounter: boolean
  active: boolean
}

export interface TableDTO {
  id: string
  number: number
  status: TableStatus
  openedAt: string | null
  peopleCount: number | null
  customerName: string | null
}

export interface SaleItemDTO {
  id: string
  productId: string
  productName: string
  qty: number
  unitPrice: number
  unitCost: number | null
  subtotal: number
  sentToProduction: boolean
  sentAt: string | null
  cancelled: boolean
  cancelledAt: string | null
  cancelReason: CancelReason | null
  sendToKitchen: boolean
  sendToCounter: boolean
  notes: string | null
  guestId: string | null
  addedById: string | null
  addedByName: string | null
  createdAt: string
}

// Motivo do cancelamento de item (análise: ficha errada ≠ desistência ≠ erro de cozinha)
export type CancelReason = 'wrong_ficha' | 'customer' | 'kitchen' | 'other'
export const CANCEL_REASON_LABEL: Record<CancelReason, string> = {
  wrong_ficha: 'Ficha / mesa errada',
  customer: 'Cliente desistiu',
  kitchen: 'Erro de cozinha / produto em falta',
  other: 'Outro',
}

// Pessoa dentro da mesa (divisão por pessoa)
export interface SaleGuestDTO {
  id: string
  name: string
  position: number
}

export interface SaleDTO {
  id: string
  type: SaleType
  tableId: string | null
  tableNumber: number | null
  peopleCount: number | null
  openedAt: string
  closedAt: string | null
  operatorId: string
  operatorName: string
  status: SaleStatus
  subtotal: number
  discount: number
  surcharge: number
  total: number
  perPersonAmount: number | null
  customerName: string | null
  customerAddress: string | null
  // Tempos da mesa (derivados): primeiro/último item lançado e pedido de conta
  firstItemAt: string | null
  lastItemAt: string | null
  billRequestedAt: string | null
  items: SaleItemDTO[]
  payments: PaymentDTO[]
  guests: SaleGuestDTO[]
}

export interface PaymentDTO {
  id: string
  method: PaymentMethod
  amount: number
  paidAt: string
  guestId: string | null
}

// WebSocket event shapes

export interface WsTableUpdate {
  event: 'table_update'
  table: TableDTO
}

export interface WsSaleUpdate {
  event: 'sale_update'
  sale: Pick<SaleDTO, 'id' | 'status' | 'total'>
}

export type WsMessage = WsTableUpdate | WsSaleUpdate

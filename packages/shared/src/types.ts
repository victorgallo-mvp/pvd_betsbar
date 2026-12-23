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
  // Submesas: quantas fichas ativas há neste número (ausente/1 = comportamento antigo)
  salesCount?: number
}

export interface SaleItemDTO {
  id: string
  productId: string
  productName: string
  qty: number
  unitPrice: number
  unitCost: number | null
  // Cupom aplicado: preço cheio e código (unitPrice já é o preço com desconto)
  listPrice?: number | null
  couponCode?: string | null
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
  // CRM: cliente cadastrado ligado a esta pessoa (opcional)
  customerId?: string | null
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
  // CRM: cliente cadastrado vinculado (nulo = sem vínculo)
  customerId?: string | null
  customerPhone?: string | null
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

export interface WsWaiterAlert {
  event: 'waiter_alert'
  alert: WaiterAlertDTO
}

export type WsMessage = WsTableUpdate | WsSaleUpdate | WsWaiterAlert

// ─── CRM / cupons / estoque / alertas (Bets) ─────────────────

export interface CustomerDTO {
  id: string
  name: string
  phone: string          // só dígitos com DDI
  phoneFormatted: string
  nickname: string | null
  notes: string | null
  birthday: string | null
  consentPromo: boolean
  consentAt: string | null
  active: boolean
  createdAt: string
  // Agregados (quando listados)
  visits: number
  totalSpent: number
  lastVisitAt: string | null
  avgIntervalDays: number | null
  daysSinceLast: number | null
  topItems?: { productId: string; name: string; qty: number; total: number }[]
}

export type PromoType = 'percent' | 'amount' | 'cost_price' | 'fixed_price'
export const PROMO_TYPE_LABEL: Record<PromoType, string> = {
  percent: 'Desconto em %',
  amount: 'Desconto em R$',
  cost_price: 'Preço de custo',
  fixed_price: 'Preço fixo',
}
export type PromoTrigger = 'manual' | 'signup' | 'winback'
export const PROMO_TRIGGER_LABEL: Record<PromoTrigger, string> = {
  manual: 'Gerado manualmente',
  signup: 'No primeiro cadastro',
  winback: 'Cliente sumido (automático)',
}

export interface PromoRuleDTO {
  id: string
  name: string
  type: PromoType
  value: number | null
  productId: string | null
  productName: string | null
  categoryId: string | null
  categoryName: string | null
  trigger: PromoTrigger
  validDays: number
  maxUses: number
  messageTemplate: string | null
  active: boolean
  createdAt: string
  couponsIssued: number
  couponsUsed: number
}

export type CouponStatus = 'active' | 'used' | 'expired' | 'cancelled'
export interface CouponDTO {
  id: string
  code: string
  ruleId: string
  ruleName: string
  type: PromoType
  value: number | null
  customerId: string | null
  customerName: string | null
  origin: string
  status: CouponStatus
  uses: number
  maxUses: number
  expiresAt: string | null
  usedAt: string | null
  usedSaleId: string | null
  createdAt: string
}

// Prévia de um cupom para a comanda: o que ele faz e se vale aqui
export interface CouponPreviewDTO {
  valid: boolean
  reason: string | null
  code: string
  ruleName: string
  type: PromoType
  value: number | null
  // Produto fixo do cupom (se a regra for de produto)
  productId: string | null
  productName: string | null
  categoryId: string | null
  categoryName: string | null
  customerName: string | null
  expiresAt: string | null
}

export type AlertStatus = 'pending' | 'offered' | 'declined' | 'dismissed' | 'converted'
export interface WaiterAlertDTO {
  id: string
  saleId: string
  tableNumber: number | null
  customerName: string | null
  type: string
  message: string
  suggestedProductId: string | null
  suggestedProductName: string | null
  operatorId: string | null
  status: AlertStatus
  createdAt: string
  respondedAt: string | null
}

export interface CustomerMessageDTO {
  id: string
  customerId: string
  customerName: string
  phone: string
  campaign: string
  body: string
  couponCode: string | null
  status: 'pending' | 'sent' | 'failed' | 'skipped'
  scheduledAt: string
  sentAt: string | null
  sentBy: string | null
  error: string | null
  waLink: string
}

export interface StockLotDTO {
  id: string
  productId: string
  qty: number
  initialQty: number
  unitCost: number | null
  expiresAt: string | null
  receivedAt: string
  note: string | null
}

export interface StockMovementDTO {
  id: string
  productId: string
  lotId: string | null
  type: 'in' | 'sale' | 'cancel' | 'adjust' | 'loss'
  qty: number
  saleItemId: string | null
  note: string | null
  createdAt: string
}

export interface StockProductDTO {
  id: string
  name: string
  categoryName: string
  price: number
  cost: number | null
  trackStock: boolean
  stockQty: number
  stockUnit: string
  minStock: number | null
  // Derivados
  avgDailyUse: number      // média dos últimos 14 dias (unidades/dia)
  daysLeft: number | null  // estoque / média; nulo sem consumo
  lots: StockLotDTO[]
}

export type StockAlertKind = 'out' | 'below_min' | 'running_out' | 'expiring' | 'expired'
export interface StockAlertDTO {
  kind: StockAlertKind
  productId: string
  productName: string
  message: string
  severity: 'high' | 'medium' | 'low'
  lotId?: string
  daysLeft?: number
}

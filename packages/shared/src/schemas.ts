import { z } from 'zod'
import { PaymentMethod, SaleType, TableStatus, UserRole } from './types.js'

// Auth
// PIN: exatamente 6 dígitos (vale para login, criação e troca)
export const PIN_LENGTH = 6
export const PinSchema = z.string().regex(/^\d{6}$/, 'PIN deve ter 6 dígitos')
export const LoginSchema = z.object({
  pin: PinSchema,
})
export type LoginInput = z.infer<typeof LoginSchema>

// Tables
export const TableStatusSchema = z.enum([
  TableStatus.FREE,
  TableStatus.OPEN,
  TableStatus.AWAITING_PAYMENT,
])

// Sales
export const GuestNameSchema = z.string().trim().min(1, 'Nome obrigatório').max(40)
// Pessoa da mesa: só o nome, ou nome + cliente cadastrado (CRM)
export const GuestInputSchema = z.union([GuestNameSchema, z.object({ name: GuestNameSchema, customerId: z.string().nullable().optional() })])
export type GuestInput = z.infer<typeof GuestInputSchema>

export const OpenSaleSchema = z.object({
  type: z.enum([SaleType.TABLE, SaleType.COUNTER, SaleType.DELIVERY]),
  tableId: z.string().optional(),
  customerName: z.string().optional(),
  customerAddress: z.string().optional(),
  // Pessoas da mesa informadas já na abertura (opcional)
  guests: z.array(GuestInputSchema).max(20).optional(),
  // CRM: cliente cadastrado (opcional)
  customerId: z.string().nullable().optional(),
  // Submesas: abrir OUTRA ficha no mesmo número (só com FEATURE_SUBTABLES)
  newTab: z.boolean().optional(),
})
export type OpenSaleInput = z.infer<typeof OpenSaleSchema>

export const AddItemSchema = z.object({
  productId: z.string(),
  qty: z.number().int().positive(),
  // null/ausente = item da mesa (compartilhado)
  guestId: z.string().nullable().optional(),
  // Garçom que está lançando (aparelho); ausente = cai no cabeçalho X-Operator-Id
  operatorId: z.string().optional(),
  // Cupom de desconto aplicado a este item (Bets)
  couponCode: z.string().trim().min(4).max(16).optional(),
})
export type AddItemInput = z.infer<typeof AddItemSchema>

// Mover item para outra pessoa (null = volta para a mesa)
export const MoveItemSchema = z.object({
  guestId: z.string().nullable(),
})
export type MoveItemInput = z.infer<typeof MoveItemSchema>

export const AddGuestSchema = z.object({ name: GuestNameSchema, customerId: z.string().nullable().optional() })
export type AddGuestInput = z.infer<typeof AddGuestSchema>

export const RequestBillSchema = z.object({
  peopleCount: z.number().int().positive(),
  // Conta de uma pessoa só; ausente = mesa toda
  guestId: z.string().nullable().optional(),
})
export type RequestBillInput = z.infer<typeof RequestBillSchema>

export const CancelReasonSchema = z.enum(['wrong_ficha', 'customer', 'kitchen', 'other'])
export const CancelItemSchema = z.object({
  operatorId: z.string().optional(),
  reason: CancelReasonSchema.optional(),
})

export const RegisterPaymentSchema = z.object({
  method: z.enum([
    PaymentMethod.CASH,
    PaymentMethod.DEBIT,
    PaymentMethod.CREDIT,
    PaymentMethod.PIX,
    PaymentMethod.VOUCHER,
    PaymentMethod.CONTA_RECEITA,
  ]),
  amount: z.number().positive(),
  // Pagamento atribuído a uma pessoa da mesa (opcional)
  guestId: z.string().nullable().optional(),
})
export type RegisterPaymentInput = z.infer<typeof RegisterPaymentSchema>

// Cash session
export const OpenCashSessionSchema = z.object({
  openingFund: z.number().min(0),
})
export type OpenCashSessionInput = z.infer<typeof OpenCashSessionSchema>

export const WithdrawalSchema = z.object({
  amount: z.number().positive(),
  reason: z.string().min(1),
})
export type WithdrawalInput = z.infer<typeof WithdrawalSchema>

// User roles
export const UserRoleSchema = z.enum([UserRole.ADMIN, UserRole.OPERATOR, UserRole.WAITER])

// ─── CRM / cupons / estoque (Bets) ───────────────────────────
export const CustomerInputSchema = z.object({
  name: z.string().trim().min(2).max(80),
  phone: z.string().trim().min(10).max(20),
  nickname: z.string().trim().max(40).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  birthday: z.string().nullable().optional(), // YYYY-MM-DD
  consentPromo: z.boolean().optional(),
})
export type CustomerInput = z.infer<typeof CustomerInputSchema>

export const PromoRuleInputSchema = z.object({
  name: z.string().trim().min(2).max(80),
  type: z.enum(['percent', 'amount', 'cost_price', 'fixed_price']),
  value: z.number().min(0).nullable().optional(),
  productId: z.string().nullable().optional(),
  categoryId: z.string().nullable().optional(),
  trigger: z.enum(['manual', 'signup', 'winback']).optional(),
  validDays: z.number().int().min(1).max(365).optional(),
  maxUses: z.number().int().min(1).max(1000).optional(),
  messageTemplate: z.string().trim().max(600).nullable().optional(),
  active: z.boolean().optional(),
})
export type PromoRuleInput = z.infer<typeof PromoRuleInputSchema>

export const StockLotInputSchema = z.object({
  qty: z.number().positive(),
  unitCost: z.number().min(0).nullable().optional(),
  expiresAt: z.string().nullable().optional(), // YYYY-MM-DD
  note: z.string().trim().max(200).nullable().optional(),
  // Atualiza o custo do produto com o custo deste lote
  updateCost: z.boolean().optional(),
})
export const StockAdjustSchema = z.object({
  qty: z.number(), // novo saldo (ajuste) ou quantidade perdida (loss), conforme a rota
  note: z.string().trim().max(200).nullable().optional(),
})

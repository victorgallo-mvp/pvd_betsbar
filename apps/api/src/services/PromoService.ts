import type { Prisma } from '@prisma/client'
import type { CouponDTO, CouponPreviewDTO, PromoRuleDTO, PromoRuleInput, PromoType } from '@pdv/shared'
import { prisma } from '../lib/prisma.js'
import { Diag } from './DiagService.js'

export class PromoError extends Error {
  constructor(msg: string, public status = 400) { super(msg); this.name = 'PromoError' }
}

type RuleRow = Prisma.PromoRuleGetPayload<{ include: { coupons: { select: { status: true } } } }>
type CouponRow = Prisma.CouponGetPayload<{ include: { rule: true; customer: { select: { name: true } } } }>

// Sem 0/O/1/I para o garçom não confundir ao digitar
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
function randomCode(len = 6) {
  let s = ''
  for (let i = 0; i < len; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)]
  return s
}

async function ruleToDTO(r: RuleRow): Promise<PromoRuleDTO> {
  const [product, category] = await Promise.all([
    r.productId ? prisma.product.findUnique({ where: { id: r.productId }, select: { name: true } }) : null,
    r.categoryId ? prisma.category.findUnique({ where: { id: r.categoryId }, select: { name: true } }) : null,
  ])
  return {
    id: r.id, name: r.name, type: r.type as PromoType, value: r.value == null ? null : Number(r.value),
    productId: r.productId, productName: product?.name ?? null, categoryId: r.categoryId, categoryName: category?.name ?? null,
    trigger: r.trigger as PromoRuleDTO['trigger'], validDays: r.validDays, maxUses: r.maxUses, messageTemplate: r.messageTemplate,
    active: r.active, createdAt: r.createdAt.toISOString(),
    couponsIssued: r.coupons.length, couponsUsed: r.coupons.filter((c) => c.status === 'used').length,
  }
}

function couponToDTO(c: CouponRow): CouponDTO {
  return {
    id: c.id, code: c.code, ruleId: c.ruleId, ruleName: c.rule.name, type: c.rule.type as PromoType,
    value: c.rule.value == null ? null : Number(c.rule.value), customerId: c.customerId, customerName: c.customer?.name ?? null,
    origin: c.origin, status: c.status as CouponDTO['status'], uses: c.uses, maxUses: c.rule.maxUses,
    expiresAt: c.expiresAt?.toISOString() ?? null, usedAt: c.usedAt?.toISOString() ?? null, usedSaleId: c.usedSaleId, createdAt: c.createdAt.toISOString(),
  }
}

// Preço unitário com a regra aplicada. Lança erro se a regra não serve para o produto.
export function discountedPrice(rule: { type: string; value: Prisma.Decimal | null }, product: { price: Prisma.Decimal; cost: Prisma.Decimal | null; name: string }): number {
  const price = Number(product.price)
  const v = rule.value == null ? null : Number(rule.value)
  switch (rule.type) {
    case 'percent': return Math.max(0, Math.round(price * (1 - (v ?? 0) / 100) * 100) / 100)
    case 'amount': return Math.max(0, Math.round((price - (v ?? 0)) * 100) / 100)
    case 'fixed_price': return Math.max(0, v ?? price)
    case 'cost_price':
      if (product.cost == null) throw new PromoError(`"${product.name}" não tem custo cadastrado; cupom de preço de custo não se aplica`)
      return Number(product.cost)
    default: throw new PromoError('Tipo de promoção desconhecido')
  }
}

const couponInclude = { rule: true, customer: { select: { name: true } } } as const

export const PromoService = {
  // ── Regras ──
  async listRules() {
    const rows = await prisma.promoRule.findMany({ include: { coupons: { select: { status: true } } }, orderBy: [{ active: 'desc' }, { createdAt: 'desc' }] })
    return Promise.all(rows.map(ruleToDTO))
  },

  async createRule(input: PromoRuleInput) {
    if (input.type !== 'cost_price' && input.value == null) throw new PromoError('Informe o valor da promoção')
    if (input.type === 'percent' && (input.value ?? 0) > 100) throw new PromoError('Percentual acima de 100')
    if (input.productId && input.categoryId) throw new PromoError('Escolha produto OU categoria, não os dois')
    const r = await prisma.promoRule.create({
      data: {
        name: input.name, type: input.type, value: input.type === 'cost_price' ? null : input.value,
        productId: input.productId || null, categoryId: input.categoryId || null,
        trigger: input.trigger ?? 'manual', validDays: input.validDays ?? 30, maxUses: input.maxUses ?? 1,
        messageTemplate: input.messageTemplate || null, active: input.active ?? true,
      },
      include: { coupons: { select: { status: true } } },
    })
    Diag.log({ type: 'promo.rule_created', data: { ruleId: r.id, type: r.type, trigger: r.trigger } })
    return ruleToDTO(r)
  },

  async updateRule(id: string, input: Partial<PromoRuleInput>) {
    const r = await prisma.promoRule.update({
      where: { id },
      data: {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.type !== undefined && { type: input.type }),
        ...(input.value !== undefined && { value: input.value }),
        ...(input.productId !== undefined && { productId: input.productId || null }),
        ...(input.categoryId !== undefined && { categoryId: input.categoryId || null }),
        ...(input.trigger !== undefined && { trigger: input.trigger }),
        ...(input.validDays !== undefined && { validDays: input.validDays }),
        ...(input.maxUses !== undefined && { maxUses: input.maxUses }),
        ...(input.messageTemplate !== undefined && { messageTemplate: input.messageTemplate || null }),
        ...(input.active !== undefined && { active: input.active }),
      },
      include: { coupons: { select: { status: true } } },
    })
    return ruleToDTO(r)
  },

  // ── Cupons ──
  async listCoupons(filter: { status?: string; customerId?: string; ruleId?: string; limit?: number } = {}) {
    const rows = await prisma.coupon.findMany({
      where: { ...(filter.status && { status: filter.status }), ...(filter.customerId && { customerId: filter.customerId }), ...(filter.ruleId && { ruleId: filter.ruleId }) },
      include: couponInclude, orderBy: { createdAt: 'desc' }, take: Math.min(filter.limit ?? 200, 1000),
    })
    return rows.map(couponToDTO)
  },

  // Gera cupons de uma regra. customerId = cupom nominal (só aquele cliente usa).
  async generate(ruleId: string, count = 1, opts: { customerId?: string | null; origin?: string } = {}) {
    const rule = await prisma.promoRule.findUnique({ where: { id: ruleId } })
    if (!rule) throw new PromoError('Regra não encontrada', 404)
    if (!rule.active) throw new PromoError('Regra inativa')
    const expiresAt = new Date(Date.now() + rule.validDays * 86400e3)
    const out: CouponDTO[] = []
    for (let i = 0; i < Math.min(count, 200); i++) {
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          const c = await prisma.coupon.create({
            data: { code: randomCode(), ruleId, customerId: opts.customerId ?? null, origin: opts.origin ?? 'manual', expiresAt },
            include: couponInclude,
          })
          out.push(couponToDTO(c)); break
        } catch (e) {
          if (attempt === 4) throw e // colisão de código 5 vezes seguidas: improvável
        }
      }
    }
    Diag.log({ type: 'promo.coupons_generated', data: { ruleId, count: out.length, customerId: opts.customerId ?? null, origin: opts.origin ?? 'manual' } })
    return out
  },

  // Cupom automático por gatilho (signup / winback); null se não há regra ativa para o gatilho
  async issueForTrigger(trigger: 'signup' | 'winback', customerId: string) {
    const rule = await prisma.promoRule.findFirst({ where: { trigger, active: true }, orderBy: { createdAt: 'desc' } })
    if (!rule) return null
    const [c] = await PromoService.generate(rule.id, 1, { customerId, origin: trigger })
    return c ?? null
  },

  async cancelCoupon(id: string) {
    const c = await prisma.coupon.update({ where: { id }, data: { status: 'cancelled' }, include: couponInclude })
    return couponToDTO(c)
  },

  // Validação sem aplicar: o que o cupom faz e se serve para esta ficha/produto
  async preview(code: string, ctx: { saleId?: string | null; productId?: string | null } = {}): Promise<CouponPreviewDTO> {
    const c = await prisma.coupon.findUnique({ where: { code: code.trim().toUpperCase() }, include: { rule: true, customer: { select: { name: true } } } })
    const base = (reason: string | null, extra: Partial<CouponPreviewDTO> = {}): CouponPreviewDTO => ({
      valid: reason === null, reason, code: code.trim().toUpperCase(), ruleName: c?.rule.name ?? '', type: (c?.rule.type ?? 'percent') as PromoType,
      value: c?.rule.value == null ? null : Number(c.rule.value), productId: c?.rule.productId ?? null, productName: null,
      categoryId: c?.rule.categoryId ?? null, categoryName: null, customerName: c?.customer?.name ?? null, expiresAt: c?.expiresAt?.toISOString() ?? null, ...extra,
    })
    if (!c) return base('Cupom não existe')
    const [product, category] = await Promise.all([
      c.rule.productId ? prisma.product.findUnique({ where: { id: c.rule.productId }, select: { name: true } }) : null,
      c.rule.categoryId ? prisma.category.findUnique({ where: { id: c.rule.categoryId }, select: { name: true } }) : null,
    ])
    const names = { productName: product?.name ?? null, categoryName: category?.name ?? null }
    const reason = await PromoService.checkCoupon(c, ctx)
    return base(reason, names)
  },

  // Motivo de recusa (null = válido). Checa estado, validade, cliente e produto.
  async checkCoupon(c: Prisma.CouponGetPayload<{ include: { rule: true } }>, ctx: { saleId?: string | null; productId?: string | null }): Promise<string | null> {
    if (!c.rule.active) return 'Promoção encerrada'
    if (c.status === 'used' || c.uses >= c.rule.maxUses) return 'Cupom já utilizado'
    if (c.status === 'cancelled') return 'Cupom cancelado'
    if (c.status === 'expired' || (c.expiresAt && c.expiresAt < new Date())) return 'Cupom vencido'
    if (ctx.saleId && c.customerId) {
      const sale = await prisma.sale.findUnique({ where: { id: ctx.saleId }, select: { customerId: true } })
      if (sale?.customerId && sale.customerId !== c.customerId) return 'Cupom é de outro cliente'
    }
    if (ctx.productId) {
      const p = await prisma.product.findUnique({ where: { id: ctx.productId }, select: { categoryId: true, cost: true, name: true } })
      if (!p) return 'Produto não encontrado'
      if (c.rule.productId && c.rule.productId !== ctx.productId) return 'Cupom vale só para outro produto'
      if (c.rule.categoryId && c.rule.categoryId !== p.categoryId) return 'Cupom vale só para outra categoria'
      if (c.rule.type === 'cost_price' && p.cost == null) return `"${p.name}" não tem custo cadastrado`
    }
    return null
  },

  // Aplica dentro de uma transação: devolve preços e marca uso. Quem chama grava o item.
  async apply(tx: Prisma.TransactionClient, code: string, saleId: string, product: { id: string; price: Prisma.Decimal; cost: Prisma.Decimal | null; name: string; categoryId: string }) {
    const c = await tx.coupon.findUnique({ where: { code: code.trim().toUpperCase() }, include: { rule: true } })
    if (!c) throw new PromoError('Cupom não existe')
    const reason = await PromoService.checkCoupon(c, { saleId, productId: product.id })
    if (reason) throw new PromoError(reason)
    const unitPrice = discountedPrice(c.rule, product)
    const uses = c.uses + 1
    await tx.coupon.update({
      where: { id: c.id },
      data: { uses, ...(uses >= c.rule.maxUses && { status: 'used', usedAt: new Date(), usedSaleId: saleId }) },
    })
    // Cupom nominal numa ficha sem cliente: o cliente está na mesa, vincula
    if (c.customerId) {
      const sale = await tx.sale.findUnique({ where: { id: saleId }, select: { customerId: true } })
      if (sale && !sale.customerId) await tx.sale.update({ where: { id: saleId }, data: { customerId: c.customerId } })
    }
    return { couponId: c.id, code: c.code, unitPrice, listPrice: Number(product.price), ruleName: c.rule.name, customerId: c.customerId }
  },

  // Vence cupons passados da validade (roda no agendador)
  async expireStale() {
    const r = await prisma.coupon.updateMany({ where: { status: 'active', expiresAt: { lt: new Date() } }, data: { status: 'expired' } })
    return r.count
  },
}

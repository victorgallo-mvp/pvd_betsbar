import type { Prisma } from '@prisma/client'
import type { CustomerDTO, CustomerInput } from '@pdv/shared'
import { prisma } from '../lib/prisma.js'
import { normalizePhone, formatPhone } from '../lib/phone.js'
import { Diag } from './DiagService.js'

export class CustomerError extends Error {
  constructor(msg: string, public status = 400) { super(msg); this.name = 'CustomerError' }
}

type CustomerRow = Prisma.CustomerGetPayload<Record<string, never>>

const DAY = 86400e3

// Visitas = fichas pagas em dias distintos (duas fichas na mesma noite contam 1 visita)
function visitStats(sales: { closedAt: Date | null; total: Prisma.Decimal }[]) {
  const days = [...new Set(sales.filter((s) => s.closedAt).map((s) => new Date(s.closedAt!.getTime() - 3 * 3600e3).toISOString().slice(0, 10)))].sort()
  const totalSpent = sales.reduce((a, s) => a + Number(s.total), 0)
  const last = sales.reduce<Date | null>((m, s) => (s.closedAt && (!m || s.closedAt > m) ? s.closedAt : m), null)
  let avg: number | null = null
  if (days.length >= 2) {
    const ts = days.map((d) => new Date(d + 'T12:00:00Z').getTime())
    avg = Math.round(((ts[ts.length - 1]! - ts[0]!) / DAY) / (ts.length - 1))
  }
  return {
    visits: days.length,
    totalSpent: Math.round(totalSpent * 100) / 100,
    lastVisitAt: last?.toISOString() ?? null,
    avgIntervalDays: avg,
    daysSinceLast: last ? Math.floor((Date.now() - last.getTime()) / DAY) : null,
  }
}

// Visitas = fichas em que a pessoa é o cliente da ficha OU pessoa da mesa. Como pessoa da
// mesa, o gasto dela é só o dos itens lançados para ela (não a mesa inteira).
type GuestVisit = { sale: { id: string; closedAt: Date | null }; items: { qty: number; unitPrice: Prisma.Decimal }[] }
function mergeVisits(sales: { id?: string; closedAt: Date | null; total: Prisma.Decimal }[], guests: GuestVisit[]) {
  const seen = new Set(sales.map((s) => s.id).filter(Boolean) as string[])
  const extra = guests.filter((g) => !seen.has(g.sale.id)).map((g) => ({
    closedAt: g.sale.closedAt, total: g.items.reduce((a, i) => a + i.qty * Number(i.unitPrice), 0) as unknown as Prisma.Decimal,
  }))
  return [...sales, ...extra]
}

function toDTO(c: CustomerRow, sales: { closedAt: Date | null; total: Prisma.Decimal }[]): CustomerDTO {
  return {
    id: c.id,
    name: c.name,
    phone: c.phone,
    phoneFormatted: formatPhone(c.phone),
    nickname: c.nickname,
    notes: c.notes,
    birthday: c.birthday?.toISOString().slice(0, 10) ?? null,
    consentPromo: c.consentPromo,
    consentAt: c.consentAt?.toISOString() ?? null,
    active: c.active,
    createdAt: c.createdAt.toISOString(),
    ...visitStats(sales),
  }
}

export const CustomerService = {
  async list(q?: string, opts: { limit?: number; includeInactive?: boolean } = {}) {
    const term = (q ?? '').trim()
    const digits = term.replace(/\D/g, '')
    const where: Prisma.CustomerWhereInput = {
      ...(opts.includeInactive ? {} : { active: true }),
      ...(term
        ? {
            OR: [
              { name: { contains: term, mode: 'insensitive' } },
              { nickname: { contains: term, mode: 'insensitive' } },
              ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : []),
            ],
          }
        : {}),
    }
    const rows = await prisma.customer.findMany({
      where,
      include: { sales: { where: { status: 'paid' }, select: { closedAt: true, total: true } }, guests: { where: { sale: { status: 'paid' } }, include: { sale: { select: { id: true, closedAt: true } }, items: { where: { cancelled: false }, select: { qty: true, unitPrice: true } } } } },
      orderBy: { name: 'asc' },
      take: Math.min(opts.limit ?? 200, 500),
    })
    return rows.map((c) => toDTO(c, mergeVisits(c.sales, c.guests)))
  },

  async get(id: string): Promise<CustomerDTO & { recentSales: unknown[] }> {
    const c = await prisma.customer.findUnique({
      where: { id },
      include: {
        sales: {
          where: { status: 'paid' },
          include: { items: { where: { cancelled: false }, include: { product: true } }, table: true },
          orderBy: { closedAt: 'desc' },
        },
        guests: {
          where: { sale: { status: 'paid' } },
          include: { sale: { include: { table: true } }, items: { where: { cancelled: false }, include: { product: true } } },
        },
      },
    })
    if (!c) throw new CustomerError('Cliente não encontrado', 404)
    const top: Record<string, { productId: string; name: string; qty: number; total: number }> = {}
    const bump = (items: { productId: string; qty: number; unitPrice: Prisma.Decimal; product: { name: string } }[]) => {
      for (const i of items) {
        const t = (top[i.productId] ??= { productId: i.productId, name: i.product.name, qty: 0, total: 0 })
        t.qty += i.qty; t.total += i.qty * Number(i.unitPrice)
      }
    }
    const ownIds = new Set(c.sales.map((s) => s.id))
    for (const s of c.sales) bump(s.items)
    for (const g of c.guests) if (!ownIds.has(g.sale.id)) bump(g.items)
    const topItems = Object.values(top).sort((a, b) => b.qty - a.qty || b.total - a.total).slice(0, 8)
    const own = c.sales.map((s) => ({
      id: s.id, tableNumber: s.table?.number ?? null, openedAt: s.openedAt.toISOString(), closedAt: s.closedAt?.toISOString() ?? null,
      total: Number(s.total), asGuest: false, items: s.items.map((i) => ({ name: i.product.name, qty: i.qty, unitPrice: Number(i.unitPrice) })),
    }))
    const asGuest = c.guests.filter((g) => !ownIds.has(g.sale.id)).map((g) => ({
      id: g.sale.id, tableNumber: g.sale.table?.number ?? null, openedAt: g.sale.openedAt.toISOString(), closedAt: g.sale.closedAt?.toISOString() ?? null,
      total: g.items.reduce((a, i) => a + i.qty * Number(i.unitPrice), 0), asGuest: true, items: g.items.map((i) => ({ name: i.product.name, qty: i.qty, unitPrice: Number(i.unitPrice) })),
    }))
    const recentSales = [...own, ...asGuest].sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? '')).slice(0, 30)
    return {
      ...toDTO(c, mergeVisits(c.sales, c.guests)),
      topItems,
      recentSales,
    }
  },

  async create(input: CustomerInput) {
    const phone = normalizePhone(input.phone)
    if (!phone) throw new CustomerError('Telefone inválido: use DDD + número')
    const dup = await prisma.customer.findUnique({ where: { phone } })
    if (dup) throw new CustomerError(`Telefone já cadastrado para ${dup.name}`, 409)
    const c = await prisma.customer.create({
      data: {
        name: input.name.trim(),
        phone,
        nickname: input.nickname?.trim() || null,
        notes: input.notes?.trim() || null,
        birthday: input.birthday ? new Date(input.birthday + 'T12:00:00Z') : null,
        consentPromo: input.consentPromo ?? false,
        consentAt: input.consentPromo ? new Date() : null,
      },
    })
    Diag.log({ type: 'crm.customer_created', data: { customerId: c.id, consentPromo: c.consentPromo } })
    return toDTO(c, [])
  },

  async update(id: string, input: Partial<CustomerInput> & { active?: boolean }) {
    const before = await prisma.customer.findUnique({ where: { id } })
    if (!before) throw new CustomerError('Cliente não encontrado', 404)
    let phone: string | undefined
    if (input.phone !== undefined) {
      const p = normalizePhone(input.phone)
      if (!p) throw new CustomerError('Telefone inválido: use DDD + número')
      const dup = await prisma.customer.findFirst({ where: { phone: p, NOT: { id } } })
      if (dup) throw new CustomerError(`Telefone já cadastrado para ${dup.name}`, 409)
      phone = p
    }
    const consentChanged = input.consentPromo !== undefined && input.consentPromo !== before.consentPromo
    const c = await prisma.customer.update({
      where: { id },
      data: {
        ...(input.name !== undefined && { name: input.name.trim() }),
        ...(phone && { phone }),
        ...(input.nickname !== undefined && { nickname: input.nickname?.trim() || null }),
        ...(input.notes !== undefined && { notes: input.notes?.trim() || null }),
        ...(input.birthday !== undefined && { birthday: input.birthday ? new Date(input.birthday + 'T12:00:00Z') : null }),
        ...(input.consentPromo !== undefined && { consentPromo: input.consentPromo }),
        ...(consentChanged && { consentAt: input.consentPromo ? new Date() : null }),
        ...(input.active !== undefined && { active: input.active }),
      },
      include: { sales: { where: { status: 'paid' }, select: { id: true, closedAt: true, total: true } }, guests: { where: { sale: { status: 'paid' } }, include: { sale: { select: { id: true, closedAt: true } }, items: { where: { cancelled: false }, select: { qty: true, unitPrice: true } } } } },
    })
    return toDTO(c, mergeVisits(c.sales, c.guests))
  },

  // LGPD: apagar = anonimizar. As vendas ficam (são registro fiscal/operacional), sem nome nem telefone.
  async remove(id: string) {
    const c = await prisma.customer.findUnique({ where: { id } })
    if (!c) throw new CustomerError('Cliente não encontrado', 404)
    await prisma.$transaction([
      prisma.customerMessage.deleteMany({ where: { customerId: id, status: 'pending' } }),
      prisma.coupon.updateMany({ where: { customerId: id, status: 'active' }, data: { status: 'cancelled' } }),
      prisma.customer.update({ where: { id }, data: { name: 'Cliente removido', phone: `del_${id}`, nickname: null, notes: null, birthday: null, consentPromo: false, consentAt: null, active: false } }),
    ])
    Diag.log({ type: 'crm.customer_removed', data: { customerId: id } })
  },

  // Vincula (ou desvincula, customerId null) a ficha a um cliente
  async linkSale(saleId: string, customerId: string | null) {
    const sale = await prisma.sale.findUnique({ where: { id: saleId }, include: { table: true } })
    if (!sale) throw new CustomerError('Venda não encontrada', 404)
    if (customerId) {
      const c = await prisma.customer.findUnique({ where: { id: customerId } })
      if (!c || !c.active) throw new CustomerError('Cliente não encontrado', 404)
    }
    await prisma.sale.update({ where: { id: saleId }, data: { customerId } })
    Diag.log({ type: 'crm.sale_linked', saleId, tableNumber: sale.table?.number ?? null, data: { from: sale.customerId, to: customerId } })
  },

  // Nomes digitados na abertura que batem com clientes cadastrados (sugestão na tela de mesas)
  async suggest(q: string, limit = 5) {
    return CustomerService.list(q, { limit })
  },
}

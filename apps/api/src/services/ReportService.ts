import { prisma } from '../lib/prisma.js'


const DOW_PT = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab']
// Dia operacional em BRT: fechamentos antes de `cutoffHours` contam no dia anterior
function opDay(d: Date, cutoffHours: number) {
  const shifted = new Date(d.getTime() - (3 + cutoffHours) * 3600e3)
  return shifted.toISOString().slice(0, 10)
}

export const ReportService = {
  // Série por dia operacional: GET /reports/daily?from&to[&cutoff=6]
  async getDaily(from: Date, to: Date, cutoffHours = 6) {
    const gte = new Date(from.getTime() + cutoffHours * 3600e3)
    const lte = new Date(to.getTime() + cutoffHours * 3600e3)
    const sales = await prisma.sale.findMany({
      where: { status: 'paid', closedAt: { gte, lte } },
      include: { items: true, payments: true, guests: { select: { id: true } } },
    })
    type Row = { date: string; weekday: string; sales: number; tables: number; counter: number; revenue: number; items: number; cancelledItems: number; cancelledValue: number; avgTicket: number; people: number; guests: number; byMethod: Record<string, number>; firstOpenedAt: string | null; lastClosedAt: string | null }
    const days: Record<string, Row> = {}
    for (const s of sales) {
      const k = opDay(s.closedAt!, cutoffHours)
      const r = (days[k] ??= { date: k, weekday: DOW_PT[new Date(k + 'T12:00:00Z').getUTCDay()]!, sales: 0, tables: 0, counter: 0, revenue: 0, items: 0, cancelledItems: 0, cancelledValue: 0, avgTicket: 0, people: 0, guests: 0, byMethod: {}, firstOpenedAt: null, lastClosedAt: null })
      r.sales++
      if (s.type === 'table') r.tables++; else r.counter++
      r.revenue += Number(s.total)
      r.people += s.peopleCount ?? 1
      r.guests += s.guests.length
      for (const i of s.items) { if (i.cancelled) { r.cancelledItems += i.qty; r.cancelledValue += Number(i.unitPrice) * i.qty } else r.items += i.qty }
      for (const p of s.payments) r.byMethod[p.method] = (r.byMethod[p.method] ?? 0) + Number(p.amount)
      const o = s.openedAt.toISOString(), c = s.closedAt!.toISOString()
      if (!r.firstOpenedAt || o < r.firstOpenedAt) r.firstOpenedAt = o
      if (!r.lastClosedAt || c > r.lastClosedAt) r.lastClosedAt = c
    }
    return Object.values(days).sort((a, b) => a.date.localeCompare(b.date)).map((r) => ({ ...r, avgTicket: r.sales ? r.revenue / r.sales : 0, cutoffHours }))
  },

  async getSummary(from: Date, to: Date) {
    const sales = await prisma.sale.findMany({
      where: { status: 'paid', closedAt: { gte: from, lte: to } },
      include: { payments: true },
    })

    const total = sales.reduce((s, sale) => s + Number(sale.total), 0)
    const count = sales.length
    const avgTicket = count > 0 ? total / count : 0

    const byType = sales.reduce(
      (acc, sale) => {
        const t = sale.type
        if (!acc[t]) acc[t] = { type: t, count: 0, total: 0 }
        acc[t]!.count++
        acc[t]!.total += Number(sale.total)
        return acc
      },
      {} as Record<string, { type: string; count: number; total: number }>,
    )

    return { count, total, avgTicket, byType: Object.values(byType) }
  },

  async getByPaymentMethod(from: Date, to: Date) {
    const payments = await prisma.payment.findMany({
      where: { sale: { status: 'paid', closedAt: { gte: from, lte: to } } },
    })

    const grouped: Record<string, { method: string; count: number; total: number }> = {}
    for (const p of payments) {
      if (!grouped[p.method]) grouped[p.method] = { method: p.method, count: 0, total: 0 }
      grouped[p.method]!.count++
      grouped[p.method]!.total += Number(p.amount)
    }

    const rows = Object.values(grouped).sort((a, b) => b.total - a.total)
    const grandTotal = rows.reduce((s, r) => s + r.total, 0)
    return rows.map((r) => ({ ...r, pct: grandTotal > 0 ? r.total / grandTotal : 0 }))
  },

  async getByProduct(from: Date, to: Date) {
    const items = await prisma.saleItem.findMany({
      where: {
        cancelled: false,
        sale: { status: 'paid', closedAt: { gte: from, lte: to } },
      },
      include: { product: { select: { name: true, cost: true } } },
    })

    // Custo: usa o snapshot do item; itens antigos sem snapshot caem no custo atual do produto.
    // costKnown = toda a quantidade tem custo (snapshot ou atual); senão margem é parcial/indisponível.
    const grouped: Record<string, { productId: string; name: string; qty: number; revenue: number; cost: number; qtyWithCost: number }> = {}
    for (const item of items) {
      if (!grouped[item.productId]) {
        grouped[item.productId] = { productId: item.productId, name: item.product.name, qty: 0, revenue: 0, cost: 0, qtyWithCost: 0 }
      }
      const g = grouped[item.productId]!
      g.qty += item.qty
      g.revenue += Number(item.unitPrice) * item.qty
      const unitCost = item.unitCost ?? item.product.cost
      if (unitCost != null) { g.cost += Number(unitCost) * item.qty; g.qtyWithCost += item.qty }
    }

    const rows = Object.values(grouped).sort((a, b) => b.revenue - a.revenue)
    const grandTotal = rows.reduce((s, r) => s + r.revenue, 0)
    return rows.map(({ qtyWithCost, ...r }) => {
      const costKnown = qtyWithCost === r.qty && r.qty > 0
      const margin = costKnown ? r.revenue - r.cost : null
      return { ...r, pct: grandTotal > 0 ? r.revenue / grandTotal : 0, cost: costKnown ? r.cost : null, margin, marginPct: margin != null && r.revenue > 0 ? margin / r.revenue : null, costKnown }
    })
  },

  async getByOperator(from: Date, to: Date) {
    const sales = await prisma.sale.findMany({
      where: { status: 'paid', closedAt: { gte: from, lte: to } },
      include: { operator: { select: { name: true } } },
    })

    const grouped: Record<string, { operatorId: string; name: string; count: number; total: number }> = {}
    for (const sale of sales) {
      if (!grouped[sale.operatorId]) {
        grouped[sale.operatorId] = { operatorId: sale.operatorId, name: sale.operator.name, count: 0, total: 0 }
      }
      grouped[sale.operatorId]!.count++
      grouped[sale.operatorId]!.total += Number(sale.total)
    }

    return Object.values(grouped).sort((a, b) => b.total - a.total)
  },

  // Lançamentos por garçom: cada item conta para quem o lançou (addedById).
  // Itens antigos sem o campo caem em quem abriu a mesa (fallback), contados à parte.
  async getByWaiter(from: Date, to: Date) {
    const sales = await prisma.sale.findMany({
      where: { status: 'paid', closedAt: { gte: from, lte: to } },
      include: {
        operator: { select: { name: true } },
        items: { include: { addedBy: { select: { name: true } } } },
      },
    })
    type Row = { operatorId: string; name: string; items: number; total: number; cancelledItems: number; cancelledTotal: number; tablesOpened: number; fallbackItems: number }
    const rows: Record<string, Row> = {}
    const get = (id: string, name: string) => (rows[id] ??= { operatorId: id, name, items: 0, total: 0, cancelledItems: 0, cancelledTotal: 0, tablesOpened: 0, fallbackItems: 0 })
    for (const sale of sales) {
      get(sale.operatorId, sale.operator.name).tablesOpened++
      for (const it of sale.items) {
        const id = it.addedById ?? sale.operatorId
        const r = get(id, it.addedBy?.name ?? sale.operator.name)
        const val = Number(it.unitPrice) * it.qty
        if (!it.addedById) r.fallbackItems += it.qty
        if (it.cancelled) { r.cancelledItems += it.qty; r.cancelledTotal += val; continue }
        r.items += it.qty
        r.total += val
      }
    }
    return Object.values(rows).sort((a, b) => b.total - a.total)
  },

  // Preenche addedById dos itens antigos a partir do diário (sale.item_added traz
  // itemId e o operador do aparelho). Idempotente: só mexe em itens sem o campo.
  async backfillAddedBy() {
    const events = await prisma.diagEvent.findMany({
      where: { type: 'sale.item_added', operatorId: { not: null } },
      select: { operatorId: true, data: true },
      orderBy: { createdAt: 'asc' },
    })
    const byItem = new Map<string, string>()
    for (const e of events) {
      try {
        const itemId = (JSON.parse(e.data ?? '{}') as { itemId?: string }).itemId
        if (itemId && !byItem.has(itemId)) byItem.set(itemId, e.operatorId!)
      } catch { /* ignora evento malformado */ }
    }
    const users = new Set((await prisma.user.findMany({ select: { id: true } })).map((u) => u.id))
    let updated = 0
    for (const [itemId, operatorId] of byItem) {
      if (!users.has(operatorId)) continue
      const r = await prisma.saleItem.updateMany({ where: { id: itemId, addedById: null }, data: { addedById: operatorId } })
      updated += r.count
    }
    return { events: events.length, itemsInDiary: byItem.size, updated }
  },
}

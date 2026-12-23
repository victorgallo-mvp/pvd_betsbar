import type { Prisma } from '@prisma/client'
import type { StockAlertDTO, StockLotDTO, StockMovementDTO, StockProductDTO } from '@pdv/shared'
import { prisma } from '../lib/prisma.js'
import { featureOn } from '../lib/features.js'
import { Diag } from './DiagService.js'

export class StockError extends Error {
  constructor(msg: string, public status = 400) { super(msg); this.name = 'StockError' }
}

const DAY = 86400e3
const n = (d: Prisma.Decimal | number | null | undefined) => (d == null ? null : Number(d))

const lotToDTO = (l: Prisma.StockLotGetPayload<Record<string, never>>): StockLotDTO => ({
  id: l.id, productId: l.productId, qty: Number(l.qty), initialQty: Number(l.initialQty), unitCost: n(l.unitCost),
  expiresAt: l.expiresAt?.toISOString().slice(0, 10) ?? null, receivedAt: l.receivedAt.toISOString(), note: l.note,
})
const movToDTO = (m: Prisma.StockMovementGetPayload<Record<string, never>>): StockMovementDTO => ({
  id: m.id, productId: m.productId, lotId: m.lotId, type: m.type as StockMovementDTO['type'], qty: Number(m.qty),
  saleItemId: m.saleItemId, note: m.note, createdAt: m.createdAt.toISOString(),
})

// Consumo médio diário dos últimos 14 dias (movimentos de venda, líquidos de cancelamento)
async function avgDailyUse(productIds: string[]): Promise<Record<string, number>> {
  if (!productIds.length) return {}
  const since = new Date(Date.now() - 14 * DAY)
  const rows = await prisma.stockMovement.groupBy({
    by: ['productId'], where: { productId: { in: productIds }, type: { in: ['sale', 'cancel'] }, createdAt: { gte: since } }, _sum: { qty: true },
  })
  const out: Record<string, number> = {}
  for (const r of rows) out[r.productId] = Math.max(0, -Number(r._sum.qty ?? 0)) / 14
  return out
}

export const StockService = {
  async listProducts(onlyTracked = true): Promise<StockProductDTO[]> {
    const rows = await prisma.product.findMany({
      where: { active: true, ...(onlyTracked && { trackStock: true }) },
      include: { category: { select: { name: true } }, stockLots: { where: { qty: { gt: 0 } }, orderBy: [{ expiresAt: 'asc' }, { receivedAt: 'asc' }] } },
      orderBy: { name: 'asc' },
    })
    const avg = await avgDailyUse(rows.map((p) => p.id))
    return rows.map((p) => {
      const a = avg[p.id] ?? 0
      return {
        id: p.id, name: p.name, categoryName: p.category.name, price: Number(p.price), cost: n(p.cost), trackStock: p.trackStock,
        stockQty: Number(p.stockQty), stockUnit: p.stockUnit, minStock: n(p.minStock),
        avgDailyUse: Math.round(a * 100) / 100, daysLeft: a > 0 ? Math.floor(Number(p.stockQty) / a) : null,
        lots: p.stockLots.map(lotToDTO),
      }
    })
  },

  async setTracking(productId: string, input: { trackStock?: boolean; stockUnit?: string; minStock?: number | null }) {
    await prisma.product.update({
      where: { id: productId },
      data: {
        ...(input.trackStock !== undefined && { trackStock: input.trackStock }),
        ...(input.stockUnit !== undefined && { stockUnit: input.stockUnit || 'un' }),
        ...(input.minStock !== undefined && { minStock: input.minStock }),
      },
    })
  },

  // Entrada (compra): cria lote, movimento e soma no saldo
  async addLot(productId: string, input: { qty: number; unitCost?: number | null; expiresAt?: string | null; note?: string | null; updateCost?: boolean }, userId?: string | null) {
    const product = await prisma.product.findUnique({ where: { id: productId } })
    if (!product) throw new StockError('Produto não encontrado', 404)
    const expiresAt = input.expiresAt ? new Date(input.expiresAt + 'T12:00:00Z') : null
    const lot = await prisma.$transaction(async (tx) => {
      const l = await tx.stockLot.create({ data: { productId, qty: input.qty, initialQty: input.qty, unitCost: input.unitCost ?? null, expiresAt, note: input.note ?? null } })
      await tx.stockMovement.create({ data: { productId, lotId: l.id, type: 'in', qty: input.qty, userId: userId ?? null, note: input.note ?? null } })
      await tx.product.update({
        where: { id: productId },
        data: { trackStock: true, stockQty: { increment: input.qty }, ...(input.updateCost && input.unitCost != null && { cost: input.unitCost }) },
      })
      if (input.updateCost && input.unitCost != null && Number(product.cost ?? -1) !== input.unitCost) {
        await tx.productChange.create({ data: { productId, productName: product.name, field: 'cost', oldValue: product.cost == null ? null : String(product.cost), newValue: String(input.unitCost) } })
      }
      return l
    })
    Diag.log({ type: 'stock.in', data: { productId, qty: input.qty, lotId: lot.id, unitCost: input.unitCost ?? null, expiresAt: input.expiresAt ?? null } })
    return lotToDTO(lot)
  },

  // Ajuste de contagem: define o saldo e registra a diferença
  async adjust(productId: string, newQty: number, note?: string | null, userId?: string | null) {
    const product = await prisma.product.findUnique({ where: { id: productId } })
    if (!product) throw new StockError('Produto não encontrado', 404)
    const diff = Math.round((newQty - Number(product.stockQty)) * 1000) / 1000
    await prisma.$transaction([
      prisma.stockMovement.create({ data: { productId, type: 'adjust', qty: diff, userId: userId ?? null, note: note ?? `contagem: ${Number(product.stockQty)} → ${newQty}` } }),
      prisma.product.update({ where: { id: productId }, data: { stockQty: newQty, trackStock: true } }),
    ])
    Diag.log({ type: 'stock.adjust', data: { productId, from: Number(product.stockQty), to: newQty } })
  },

  // Perda / quebra / vencido descartado
  async loss(productId: string, qty: number, note?: string | null, userId?: string | null, lotId?: string | null) {
    if (qty <= 0) throw new StockError('Quantidade inválida')
    await prisma.$transaction(async (tx) => {
      await tx.stockMovement.create({ data: { productId, lotId: lotId ?? null, type: 'loss', qty: -qty, userId: userId ?? null, note: note ?? null } })
      await tx.product.update({ where: { id: productId }, data: { stockQty: { decrement: qty } } })
      if (lotId) await tx.stockLot.update({ where: { id: lotId }, data: { qty: { decrement: qty } } })
    })
    Diag.log({ type: 'stock.loss', data: { productId, qty, lotId: lotId ?? null } })
  },

  async movements(productId: string, limit = 100) {
    const rows = await prisma.stockMovement.findMany({ where: { productId }, orderBy: { createdAt: 'desc' }, take: limit })
    return rows.map(movToDTO)
  },

  // Baixa por venda, chamada quando os itens são LANÇADOS (enviados à produção).
  // FIFO por validade (vence antes sai antes), depois por chegada. Nunca lança erro.
  async consumeSentItems(saleItemIds: string[]) {
    if (!featureOn('crm') || !saleItemIds.length) return
    try {
      const items = await prisma.saleItem.findMany({ where: { id: { in: saleItemIds } }, include: { product: true } })
      for (const it of items) {
        if (!it.product.trackStock) continue
        const already = await prisma.stockMovement.findFirst({ where: { saleItemId: it.id, type: 'sale' } })
        if (already) continue
        await prisma.$transaction(async (tx) => {
          let remaining = it.qty
          const lots = await tx.stockLot.findMany({ where: { productId: it.productId, qty: { gt: 0 } }, orderBy: [{ expiresAt: { sort: 'asc', nulls: 'last' } }, { receivedAt: 'asc' }] })
          for (const lot of lots) {
            if (remaining <= 0) break
            const take = Math.min(remaining, Number(lot.qty))
            await tx.stockLot.update({ where: { id: lot.id }, data: { qty: { decrement: take } } })
            await tx.stockMovement.create({ data: { productId: it.productId, lotId: lot.id, type: 'sale', qty: -take, saleItemId: it.id } })
            remaining -= take
          }
          // Sem lote suficiente: baixa mesmo assim (saldo pode ficar negativo = sinal de contagem errada)
          if (remaining > 0) await tx.stockMovement.create({ data: { productId: it.productId, type: 'sale', qty: -remaining, saleItemId: it.id, note: 'sem lote' } })
          await tx.product.update({ where: { id: it.productId }, data: { stockQty: { decrement: it.qty } } })
        })
      }
    } catch (err) {
      console.error('[Stock] baixa por venda falhou:', (err as Error).message)
      Diag.log({ type: 'stock.consume_failed', data: { error: (err as Error).message, saleItemIds } })
    }
  },

  // Cancelamento de item já lançado devolve ao estoque, salvo erro de cozinha (produto perdido)
  async returnCancelledItem(saleItemId: string, reason: string | null | undefined) {
    if (!featureOn('crm')) return
    try {
      const it = await prisma.saleItem.findUnique({ where: { id: saleItemId }, include: { product: true } })
      if (!it || !it.product.trackStock || !it.sentToProduction) return
      const sold = await prisma.stockMovement.findMany({ where: { saleItemId, type: 'sale' } })
      if (!sold.length) return
      if (reason === 'kitchen') {
        await prisma.stockMovement.create({ data: { productId: it.productId, type: 'loss', qty: 0, saleItemId, note: 'cancelado por erro de cozinha (não volta ao estoque)' } })
        return
      }
      await prisma.$transaction(async (tx) => {
        for (const m of sold) {
          const back = -Number(m.qty)
          await tx.stockMovement.create({ data: { productId: it.productId, lotId: m.lotId, type: 'cancel', qty: back, saleItemId } })
          if (m.lotId) await tx.stockLot.update({ where: { id: m.lotId }, data: { qty: { increment: back } } })
        }
        await tx.product.update({ where: { id: it.productId }, data: { stockQty: { increment: it.qty } } })
      })
    } catch (err) {
      console.error('[Stock] estorno falhou:', (err as Error).message)
    }
  },

  // Avisos: sem estoque, abaixo do mínimo, acabando (<7 dias pelo ritmo atual), lote vencendo/vencido
  async alerts(): Promise<StockAlertDTO[]> {
    const products = await StockService.listProducts(true)
    const out: StockAlertDTO[] = []
    const today = Date.now()
    for (const p of products) {
      if (p.stockQty <= 0) out.push({ kind: 'out', productId: p.id, productName: p.name, severity: 'high', message: `${p.name}: sem estoque` })
      else if (p.minStock != null && p.stockQty <= p.minStock) out.push({ kind: 'below_min', productId: p.id, productName: p.name, severity: 'medium', message: `${p.name}: ${p.stockQty} ${p.stockUnit}, abaixo do mínimo (${p.minStock})` })
      else if (p.daysLeft != null && p.daysLeft < 7) out.push({ kind: 'running_out', productId: p.id, productName: p.name, severity: p.daysLeft <= 2 ? 'high' : 'medium', daysLeft: p.daysLeft, message: `${p.name}: acaba em ~${p.daysLeft} dia${p.daysLeft === 1 ? '' : 's'} no ritmo atual (${p.avgDailyUse}/dia)` })
      for (const l of p.lots) {
        if (!l.expiresAt) continue
        const days = Math.ceil((new Date(l.expiresAt + 'T12:00:00Z').getTime() - today) / DAY)
        if (days < 0) out.push({ kind: 'expired', productId: p.id, productName: p.name, lotId: l.id, severity: 'high', daysLeft: days, message: `${p.name}: lote de ${l.qty} ${p.stockUnit} VENCIDO há ${-days} dia${days === -1 ? '' : 's'}` })
        else if (days <= 7) out.push({ kind: 'expiring', productId: p.id, productName: p.name, lotId: l.id, severity: days <= 2 ? 'high' : 'low', daysLeft: days, message: `${p.name}: lote de ${l.qty} ${p.stockUnit} vence em ${days} dia${days === 1 ? '' : 's'}` })
      }
    }
    const rank = { high: 0, medium: 1, low: 2 }
    return out.sort((a, b) => rank[a.severity] - rank[b.severity])
  },
}

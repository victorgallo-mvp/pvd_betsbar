import type { Prisma } from '@prisma/client'
import type { WaiterAlertDTO } from '@pdv/shared'
import { prisma } from '../lib/prisma.js'
import { broadcast } from '../ws/broadcast.js'
import { featureOn } from '../lib/features.js'
import { getSetting, setSetting } from '../lib/settings.js'
import { Diag } from './DiagService.js'

export interface UpsellSettings {
  enabled: boolean
  minutes: number        // mesa aberta há pelo menos X min
  minDrinks: number      // unidades de bebida (itens que não vão à cozinha)
  productId: string | null // item sugerido
  template: string       // {mesa} {nome} {min} {produto}
}
export const UPSELL_DEFAULTS: UpsellSettings = {
  enabled: true, minutes: 30, minDrinks: 2, productId: null,
  template: 'Mesa {mesa}{nome} está há {min} min só na bebida. Sugira: {produto}',
}
const SETTING_KEY = 'alerts.upsell'

type AlertRow = Prisma.WaiterAlertGetPayload<{ include: { sale: { select: { customerName: true } } } }>

async function toDTO(a: AlertRow): Promise<WaiterAlertDTO> {
  const prod = a.suggestedProductId ? await prisma.product.findUnique({ where: { id: a.suggestedProductId }, select: { name: true } }) : null
  return {
    id: a.id, saleId: a.saleId, tableNumber: a.tableNumber, customerName: a.sale.customerName, type: a.type, message: a.message,
    suggestedProductId: a.suggestedProductId, suggestedProductName: prod?.name ?? null, operatorId: a.operatorId,
    status: a.status as WaiterAlertDTO['status'], createdAt: a.createdAt.toISOString(), respondedAt: a.respondedAt?.toISOString() ?? null,
  }
}

const include = { sale: { select: { customerName: true } } } as const

export const AlertService = {
  getSettings: () => getSetting<UpsellSettings>(SETTING_KEY, UPSELL_DEFAULTS),
  setSettings: (patch: Partial<UpsellSettings>) => setSetting<UpsellSettings>(SETTING_KEY, { ...UPSELL_DEFAULTS, ...patch } as UpsellSettings),

  // Roda a cada minuto. Mesa aberta há >= X min, com bebidas e sem nada de cozinha, sem alerta anterior.
  async tick() {
    if (!featureOn('crm')) return 0
    const cfg = await AlertService.getSettings()
    if (!cfg.enabled) return 0
    const cutoff = new Date(Date.now() - cfg.minutes * 60e3)
    const sales = await prisma.sale.findMany({
      where: { type: 'table', status: { in: ['open', 'awaiting_payment'] }, openedAt: { lt: cutoff }, alerts: { none: {} } },
      include: { items: { where: { cancelled: false }, include: { product: { select: { sendToKitchen: true } } } }, table: true },
    })
    const product = cfg.productId ? await prisma.product.findUnique({ where: { id: cfg.productId }, select: { name: true, active: true } }) : null
    const productName = product?.active ? product.name : 'uma porção'
    let created = 0
    for (const s of sales) {
      const kitchen = s.items.filter((i) => i.product.sendToKitchen).length
      const drinks = s.items.filter((i) => !i.product.sendToKitchen).reduce((a, i) => a + i.qty, 0)
      if (kitchen > 0 || drinks < cfg.minDrinks) continue
      const min = Math.round((Date.now() - s.openedAt.getTime()) / 60e3)
      const lastAdder = [...s.items].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]?.addedById ?? null
      const message = cfg.template
        .replace('{mesa}', String(s.table?.number ?? '-')).replace('{nome}', s.customerName ? ` (${s.customerName})` : '')
        .replace('{min}', String(min)).replace('{produto}', productName)
      const a = await prisma.waiterAlert.create({
        data: { saleId: s.id, tableNumber: s.table?.number ?? null, type: 'upsell_food', message, suggestedProductId: product?.active ? cfg.productId : null, operatorId: lastAdder ?? s.operatorId },
        include,
      })
      const dto = await toDTO(a)
      broadcast({ event: 'waiter_alert', alert: dto })
      Diag.log({ type: 'alert.upsell_created', saleId: s.id, tableNumber: s.table?.number ?? null, data: { alertId: a.id, minutes: min, drinks, operatorId: a.operatorId } })
      created++
    }
    return created
  },

  async pending(operatorId?: string | null) {
    const rows = await prisma.waiterAlert.findMany({
      where: { status: { in: ['pending', 'offered'] }, sale: { status: { in: ['open', 'awaiting_payment'] } }, ...(operatorId ? { OR: [{ operatorId }, { operatorId: null }] } : {}) },
      include, orderBy: { createdAt: 'desc' }, take: 50,
    })
    return Promise.all(rows.map(toDTO))
  },

  async respond(id: string, status: 'offered' | 'declined' | 'dismissed', userId?: string | null) {
    const a = await prisma.waiterAlert.update({ where: { id }, data: { status, respondedAt: new Date(), respondedById: userId ?? null }, include })
    Diag.log({ type: 'alert.responded', saleId: a.saleId, tableNumber: a.tableNumber, data: { alertId: id, status, userId: userId ?? null } })
    return toDTO(a)
  },

  // Chamado quando entra item de cozinha numa ficha com alerta em aberto: conversão
  async markConverted(saleId: string) {
    if (!featureOn('crm')) return
    try {
      const r = await prisma.waiterAlert.updateMany({ where: { saleId, status: { in: ['pending', 'offered'] } }, data: { status: 'converted', convertedAt: new Date() } })
      if (r.count) Diag.log({ type: 'alert.converted', saleId, data: { count: r.count } })
    } catch { /* nunca atrapalha o lançamento */ }
  },

  // Histórico para medir conversão: alertas por status nos últimos N dias
  async stats(days = 30) {
    const since = new Date(Date.now() - days * 86400e3)
    const rows = await prisma.waiterAlert.groupBy({ by: ['status'], where: { createdAt: { gte: since } }, _count: { _all: true } })
    const out: Record<string, number> = { pending: 0, offered: 0, declined: 0, dismissed: 0, converted: 0 }
    for (const r of rows) out[r.status] = r._count._all
    const total = Object.values(out).reduce((a, b) => a + b, 0)
    return { days, total, ...out, conversionRate: total ? Math.round((100 * out.converted!) / total) : 0 }
  },
}

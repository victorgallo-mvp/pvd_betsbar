import type { Prisma } from '@prisma/client'
import type { CustomerMessageDTO } from '@pdv/shared'
import { prisma } from '../lib/prisma.js'
import { featureOn } from '../lib/features.js'
import { getSetting, setSetting } from '../lib/settings.js'
import { PromoService } from './PromoService.js'
import { Diag } from './DiagService.js'

export class CrmError extends Error {
  constructor(msg: string, public status = 400) { super(msg); this.name = 'CrmError' }
}

export interface WinbackSettings {
  enabled: boolean
  // Dispara quando dias sem vir >= max(minDays, factor × intervalo médio do cliente)
  factor: number
  minDays: number
  // Cliente com uma visita só: dispara após X dias
  singleVisitDays: number
  // Não repete mensagem para o mesmo cliente antes de X dias
  cooldownDays: number
  template: string // {nome} {item} {cupom} {validade} {dias}
}
export const WINBACK_DEFAULTS: WinbackSettings = {
  enabled: true, factor: 2, minDays: 14, singleVisitDays: 30, cooldownDays: 30,
  template: 'Oi {nome}! Faz {dias} dias que você não aparece no Bet\'s. Que tal um {item} por nossa conta? Mostre o código {cupom} ao garçom (vale até {validade}).',
}
const SETTING_KEY = 'crm.winback'
const DAY = 86400e3

type MsgRow = Prisma.CustomerMessageGetPayload<{ include: { customer: { select: { name: true; phone: true } }; coupon: { select: { code: true } } } }>
const include = { customer: { select: { name: true, phone: true } }, coupon: { select: { code: true } } } as const

function toDTO(m: MsgRow): CustomerMessageDTO {
  return {
    id: m.id, customerId: m.customerId, customerName: m.customer.name, phone: m.customer.phone, campaign: m.campaign, body: m.body,
    couponCode: m.coupon?.code ?? null, status: m.status as CustomerMessageDTO['status'], scheduledAt: m.scheduledAt.toISOString(),
    sentAt: m.sentAt?.toISOString() ?? null, sentBy: m.sentBy, error: m.error,
    waLink: `https://wa.me/${m.customer.phone}?text=${encodeURIComponent(m.body)}`,
  }
}

const fmtDate = (d: Date | null | undefined) => (d ? d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '')

function fill(template: string, vars: Record<string, string>) {
  return Object.entries(vars).reduce((s, [k, v]) => s.split(`{${k}}`).join(v), template)
}

// Item campeão do cliente (mais pedido). null se nunca pediu nada.
async function topItemName(customerId: string): Promise<string | null> {
  const rows = await prisma.saleItem.groupBy({
    by: ['productId'], where: { cancelled: false, sale: { customerId, status: 'paid' } }, _sum: { qty: true }, orderBy: { _sum: { qty: 'desc' } }, take: 1,
  })
  const pid = rows[0]?.productId
  if (!pid) return null
  const p = await prisma.product.findUnique({ where: { id: pid }, select: { name: true } })
  return p?.name ?? null
}

// Envio: webhook configurado (WHATSAPP_WEBHOOK_URL recebe {phone, body, messageId}) ou manual pelo painel
async function deliver(phone: string, body: string, messageId: string): Promise<{ ok: boolean; error?: string; mode: 'webhook' | 'manual' }> {
  const url = process.env.WHATSAPP_WEBHOOK_URL
  if (!url) return { ok: true, mode: 'manual' }
  try {
    const res = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(process.env.WHATSAPP_WEBHOOK_TOKEN ? { Authorization: `Bearer ${process.env.WHATSAPP_WEBHOOK_TOKEN}` } : {}) },
      body: JSON.stringify({ phone, body, messageId }), signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) return { ok: false, error: `webhook ${res.status}`, mode: 'webhook' }
    return { ok: true, mode: 'webhook' }
  } catch (err) {
    return { ok: false, error: (err as Error).message, mode: 'webhook' }
  }
}

export const CrmService = {
  getSettings: () => getSetting<WinbackSettings>(SETTING_KEY, WINBACK_DEFAULTS),
  setSettings: (patch: Partial<WinbackSettings>) => setSetting<WinbackSettings>(SETTING_KEY, { ...WINBACK_DEFAULTS, ...patch } as WinbackSettings),
  hasWebhook: () => !!process.env.WHATSAPP_WEBHOOK_URL,

  async listMessages(filter: { status?: string; customerId?: string; limit?: number } = {}) {
    const rows = await prisma.customerMessage.findMany({
      where: { ...(filter.status && { status: filter.status }), ...(filter.customerId && { customerId: filter.customerId }) },
      include, orderBy: [{ status: 'asc' }, { scheduledAt: 'desc' }], take: Math.min(filter.limit ?? 200, 1000),
    })
    return rows.map(toDTO)
  },

  // Mensagem avulsa pelo painel (com ou sem cupom de uma regra)
  async createManual(customerId: string, body: string, ruleId?: string | null, campaign = 'manual') {
    const c = await prisma.customer.findUnique({ where: { id: customerId } })
    if (!c || !c.active) throw new CrmError('Cliente não encontrado', 404)
    let couponId: string | null = null
    let text = body
    if (ruleId) {
      const [cp] = await PromoService.generate(ruleId, 1, { customerId, origin: 'manual' })
      if (cp) { couponId = cp.id; text = fill(text, { cupom: cp.code, validade: fmtDate(cp.expiresAt ? new Date(cp.expiresAt) : null) }) }
    }
    text = fill(text, { nome: c.name.split(' ')[0]!, item: (await topItemName(customerId)) ?? 'uma porção' })
    const m = await prisma.customerMessage.create({ data: { customerId, campaign, body: text, couponId }, include })
    return toDTO(m)
  },

  // Boas-vindas no cadastro: cupom da regra 'signup' + mensagem pendente (o caixa manda na hora)
  async welcome(customerId: string) {
    if (!featureOn('crm')) return null
    const c = await prisma.customer.findUnique({ where: { id: customerId } })
    if (!c) return null
    const coupon = await PromoService.issueForTrigger('signup', customerId)
    if (!coupon) return null
    const rule = await prisma.promoRule.findUnique({ where: { id: coupon.ruleId } })
    const body = fill(rule?.messageTemplate || 'Bem-vindo(a) ao Bet\'s, {nome}! Seu cupom de boas-vindas é {cupom} (vale até {validade}). Mostre ao garçom na próxima visita.', {
      nome: c.name.split(' ')[0]!, cupom: coupon.code, validade: fmtDate(coupon.expiresAt ? new Date(coupon.expiresAt) : null), item: '', dias: '',
    })
    const m = await prisma.customerMessage.create({ data: { customerId, campaign: 'welcome', body, couponId: coupon.id }, include })
    return { coupon, message: toDTO(m) }
  },

  // Varredura diária: clientes sumidos pelo padrão deles → cupom winback + mensagem pendente
  async generateWinback(): Promise<{ created: number; checked: number }> {
    if (!featureOn('crm')) return { created: 0, checked: 0 }
    const cfg = await CrmService.getSettings()
    if (!cfg.enabled) return { created: 0, checked: 0 }
    const customers = await prisma.customer.findMany({
      where: { active: true, consentPromo: true, sales: { some: { status: 'paid' } } },
      include: { sales: { where: { status: 'paid' }, select: { closedAt: true } }, messages: { where: { campaign: 'winback' }, orderBy: { createdAt: 'desc' }, take: 1 } },
    })
    const rule = await prisma.promoRule.findFirst({ where: { trigger: 'winback', active: true }, orderBy: { createdAt: 'desc' } })
    let created = 0
    for (const c of customers) {
      const days = [...new Set(c.sales.filter((s) => s.closedAt).map((s) => new Date(s.closedAt!.getTime() - 3 * 3600e3).toISOString().slice(0, 10)))].sort()
      if (!days.length) continue
      const last = new Date(days[days.length - 1]! + 'T12:00:00Z')
      const since = Math.floor((Date.now() - last.getTime()) / DAY)
      let threshold = cfg.singleVisitDays
      if (days.length >= 2) {
        const first = new Date(days[0]! + 'T12:00:00Z')
        const avg = ((last.getTime() - first.getTime()) / DAY) / (days.length - 1)
        threshold = Math.max(cfg.minDays, Math.round(avg * cfg.factor))
      }
      if (since < threshold) continue
      const lastMsg = c.messages[0]
      if (lastMsg && Date.now() - lastMsg.createdAt.getTime() < cfg.cooldownDays * DAY) continue
      let couponId: string | null = null, code = '', validade = ''
      if (rule) {
        const [cp] = await PromoService.generate(rule.id, 1, { customerId: c.id, origin: 'winback' })
        if (cp) { couponId = cp.id; code = cp.code; validade = fmtDate(cp.expiresAt ? new Date(cp.expiresAt) : null) }
      }
      const body = fill(rule?.messageTemplate || cfg.template, {
        nome: c.name.split(' ')[0]!, item: (await topItemName(c.id)) ?? 'uma porção', cupom: code || '—', validade, dias: String(since),
      })
      await prisma.customerMessage.create({ data: { customerId: c.id, campaign: 'winback', body, couponId } })
      Diag.log({ type: 'crm.winback_queued', data: { customerId: c.id, daysSince: since, threshold, visits: days.length, coupon: code || null } })
      created++
    }
    return { created, checked: customers.length }
  },

  // Envia uma mensagem pendente. Sem webhook: só marca como enviada (o painel abriu o WhatsApp).
  async send(id: string, by?: string | null) {
    const m = await prisma.customerMessage.findUnique({ where: { id }, include })
    if (!m) throw new CrmError('Mensagem não encontrada', 404)
    if (m.status === 'sent') return toDTO(m)
    const r = await deliver(m.customer.phone, m.body, m.id)
    const upd = await prisma.customerMessage.update({
      where: { id },
      data: r.ok ? { status: 'sent', sentAt: new Date(), sentBy: by ?? (r.mode === 'webhook' ? 'webhook' : null), error: null } : { status: 'failed', error: r.error ?? 'falha' },
      include,
    })
    Diag.log({ type: 'crm.message_sent', data: { messageId: id, campaign: m.campaign, mode: r.mode, ok: r.ok, error: r.error ?? null } })
    return toDTO(upd)
  },

  async skip(id: string) {
    const m = await prisma.customerMessage.update({ where: { id }, data: { status: 'skipped' }, include })
    return toDTO(m)
  },

  // Envio automático das pendentes quando há webhook (roda no agendador)
  async autoSendPending() {
    if (!featureOn('crm') || !CrmService.hasWebhook()) return 0
    const pend = await prisma.customerMessage.findMany({ where: { status: 'pending', scheduledAt: { lte: new Date() } }, take: 50, orderBy: { scheduledAt: 'asc' } })
    let n = 0
    for (const m of pend) { try { await CrmService.send(m.id, 'webhook'); n++ } catch { /* segue */ } }
    return n
  },

  // Segmentos prontos para o painel
  async segments() {
    const customers = await prisma.customer.findMany({
      where: { active: true },
      include: { sales: { where: { status: 'paid' }, select: { closedAt: true, total: true } } },
    })
    const cfg = await CrmService.getSettings()
    const seg = { total: customers.length, withConsent: 0, neverVisited: 0, inactive: 0, regulars: 0, newLast30: 0, topSpenders: [] as { id: string; name: string; totalSpent: number; visits: number }[] }
    const spend: { id: string; name: string; totalSpent: number; visits: number }[] = []
    for (const c of customers) {
      if (c.consentPromo) seg.withConsent++
      if (Date.now() - c.createdAt.getTime() < 30 * DAY) seg.newLast30++
      const days = [...new Set(c.sales.filter((s) => s.closedAt).map((s) => new Date(s.closedAt!.getTime() - 3 * 3600e3).toISOString().slice(0, 10)))].sort()
      if (!days.length) { seg.neverVisited++; continue }
      const last = new Date(days[days.length - 1]! + 'T12:00:00Z'); const since = (Date.now() - last.getTime()) / DAY
      let threshold = cfg.singleVisitDays
      if (days.length >= 2) { const avg = ((last.getTime() - new Date(days[0]! + 'T12:00:00Z').getTime()) / DAY) / (days.length - 1); threshold = Math.max(cfg.minDays, avg * cfg.factor); if (avg <= 10 && days.length >= 4) seg.regulars++ }
      if (since >= threshold) seg.inactive++
      spend.push({ id: c.id, name: c.name, totalSpent: c.sales.reduce((a, s) => a + Number(s.total), 0), visits: days.length })
    }
    seg.topSpenders = spend.sort((a, b) => b.totalSpent - a.totalSpent).slice(0, 10)
    return seg
  },
}

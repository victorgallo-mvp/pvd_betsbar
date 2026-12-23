import type { FastifyPluginAsync } from 'fastify'
import { PromoRuleInputSchema } from '@pdv/shared'
import { PromoService, PromoError } from '../services/PromoService.js'
import { requireFeature } from '../lib/features.js'

const fail = (reply: { status: (n: number) => { send: (b: unknown) => unknown } }, err: unknown) => {
  const e = err as PromoError
  return reply.status(e.status ?? 400).send({ error: e.message })
}

export const promosRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', requireFeature('crm'))

  // ── Regras ──
  app.get('/rules', async () => PromoService.listRules())
  app.post('/rules', async (request, reply) => {
    const parsed = PromoRuleInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() })
    try { return reply.status(201).send(await PromoService.createRule(parsed.data)) } catch (err) { return fail(reply, err) }
  })
  app.patch('/rules/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const parsed = PromoRuleInputSchema.partial().safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() })
    try { return await PromoService.updateRule(id, parsed.data) } catch (err) { return fail(reply, err) }
  })

  // ── Cupons ──
  app.get('/coupons', async (request) => {
    const q = request.query as { status?: string; customerId?: string; ruleId?: string; limit?: string }
    return PromoService.listCoupons({ status: q.status, customerId: q.customerId, ruleId: q.ruleId, limit: Number(q.limit) || 200 })
  })
  // POST /promos/rules/:id/coupons { count, customerId? } — gera códigos
  app.post('/rules/:id/coupons', async (request, reply) => {
    const { id } = request.params as { id: string }
    const body = (request.body ?? {}) as { count?: number; customerId?: string | null }
    try { return reply.status(201).send(await PromoService.generate(id, Math.max(1, Math.min(200, Number(body.count) || 1)), { customerId: body.customerId ?? null })) } catch (err) { return fail(reply, err) }
  })
  app.delete('/coupons/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    try { return await PromoService.cancelCoupon(id) } catch (err) { return fail(reply, err) }
  })
  // GET /promos/coupons/:code/preview?saleId=&productId= — a comanda consulta antes de aplicar
  app.get('/coupons/:code/preview', async (request) => {
    const { code } = request.params as { code: string }
    const q = request.query as { saleId?: string; productId?: string }
    return PromoService.preview(code, { saleId: q.saleId ?? null, productId: q.productId ?? null })
  })
}

import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { StockLotInputSchema, StockAdjustSchema } from '@pdv/shared'
import { StockService, StockError } from '../services/StockService.js'
import { requireFeature } from '../lib/features.js'
import { ctx } from '../lib/reqContext.js'

const fail = (reply: { status: (n: number) => { send: (b: unknown) => unknown } }, err: unknown) => {
  const e = err as StockError
  return reply.status(e.status ?? 400).send({ error: e.message })
}

export const stockRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', requireFeature('crm'))

  // GET /stock/products?all=1 — produtos com estoque (ou todos), saldo, lotes, ritmo de consumo
  app.get('/products', async (request) => {
    const q = request.query as { all?: string }
    return StockService.listProducts(q.all !== '1')
  })
  app.get('/alerts', async () => StockService.alerts())

  // PATCH /stock/products/:id { trackStock, stockUnit, minStock }
  app.patch('/products/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const body = request.body as { trackStock?: boolean; stockUnit?: string; minStock?: number | null }
    try { await StockService.setTracking(id, body); return { ok: true } } catch (err) { return fail(reply, err) }
  })
  // POST /stock/products/:id/lots — entrada (compra)
  app.post('/products/:id/lots', async (request, reply) => {
    const { id } = request.params as { id: string }
    const parsed = StockLotInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() })
    try { return reply.status(201).send(await StockService.addLot(id, parsed.data, ctx()?.operatorId ?? null)) } catch (err) { return fail(reply, err) }
  })
  // POST /stock/products/:id/adjust { qty: novo saldo }
  app.post('/products/:id/adjust', async (request, reply) => {
    const { id } = request.params as { id: string }
    const parsed = StockAdjustSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() })
    try { await StockService.adjust(id, parsed.data.qty, parsed.data.note ?? null, ctx()?.operatorId ?? null); return { ok: true } } catch (err) { return fail(reply, err) }
  })
  // POST /stock/products/:id/loss { qty, note, lotId? }
  app.post('/products/:id/loss', async (request, reply) => {
    const { id } = request.params as { id: string }
    const parsed = StockAdjustSchema.extend({ lotId: z.string().nullable().optional() }).safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() })
    try { await StockService.loss(id, parsed.data.qty, parsed.data.note ?? null, ctx()?.operatorId ?? null, parsed.data.lotId ?? null); return { ok: true } } catch (err) { return fail(reply, err) }
  })
  app.get('/products/:id/movements', async (request) => {
    const { id } = request.params as { id: string }
    return StockService.movements(id)
  })
}

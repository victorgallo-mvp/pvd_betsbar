import type { FastifyPluginAsync } from 'fastify'
import { CustomerInputSchema } from '@pdv/shared'
import { CustomerService, CustomerError } from '../services/CustomerService.js'
import { CrmService } from '../services/CrmService.js'
import { PromoService } from '../services/PromoService.js'
import { requireFeature } from '../lib/features.js'

const fail = (reply: { status: (n: number) => { send: (b: unknown) => unknown } }, err: unknown) => {
  const e = err as CustomerError
  return reply.status(e.status ?? 400).send({ error: e.message })
}

export const customersRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', requireFeature('crm'))

  // GET /customers?q=&limit= — busca por nome/apelido/telefone, com visitas e gasto
  app.get('/', async (request) => {
    const q = request.query as { q?: string; limit?: string; all?: string }
    return CustomerService.list(q.q, { limit: Number(q.limit) || 100, includeInactive: q.all === '1' })
  })

  // POST /customers — cadastro; gera cupom de boas-vindas se houver regra 'signup'
  app.post('/', async (request, reply) => {
    const parsed = CustomerInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() })
    try {
      const customer = await CustomerService.create(parsed.data)
      const welcome = await CrmService.welcome(customer.id)
      return reply.status(201).send({ ...customer, welcome })
    } catch (err) { return fail(reply, err) }
  })

  app.get('/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    try {
      const c = await CustomerService.get(id)
      const [coupons, messages] = await Promise.all([PromoService.listCoupons({ customerId: id, limit: 50 }), CrmService.listMessages({ customerId: id, limit: 50 })])
      return { ...c, coupons, messages }
    } catch (err) { return fail(reply, err) }
  })

  app.patch('/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const parsed = CustomerInputSchema.partial().extend({ active: CustomerInputSchema.shape.consentPromo }).safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() })
    try { return await CustomerService.update(id, parsed.data) } catch (err) { return fail(reply, err) }
  })

  // DELETE /customers/:id — anonimiza (LGPD); vendas ficam sem nome/telefone
  app.delete('/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    try { await CustomerService.remove(id); return reply.status(204).send() } catch (err) { return fail(reply, err) }
  })

  // POST /customers/:id/messages — mensagem avulsa (opcional: cupom de uma regra)
  app.post('/:id/messages', async (request, reply) => {
    const { id } = request.params as { id: string }
    const body = request.body as { body?: string; ruleId?: string | null }
    if (!body?.body?.trim()) return reply.status(400).send({ error: 'Texto obrigatório' })
    try { return reply.status(201).send(await CrmService.createManual(id, body.body.trim(), body.ruleId ?? null)) } catch (err) { return fail(reply, err) }
  })
}

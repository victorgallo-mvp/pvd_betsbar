import type { FastifyPluginAsync } from 'fastify'
import { CrmService, CrmError } from '../services/CrmService.js'
import { requireFeature } from '../lib/features.js'
import { ctx } from '../lib/reqContext.js'

const fail = (reply: { status: (n: number) => { send: (b: unknown) => unknown } }, err: unknown) => {
  const e = err as CrmError
  return reply.status(e.status ?? 400).send({ error: e.message })
}

export const crmRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', requireFeature('crm'))

  app.get('/segments', async () => CrmService.segments())
  app.get('/messages', async (request) => {
    const q = request.query as { status?: string; limit?: string }
    return CrmService.listMessages({ status: q.status, limit: Number(q.limit) || 200 })
  })
  // POST /crm/messages/:id/send — envia (webhook) ou marca como enviada (manual via wa.me)
  app.post('/messages/:id/send', async (request, reply) => {
    const { id } = request.params as { id: string }
    try { return await CrmService.send(id, ctx()?.operatorId ?? null) } catch (err) { return fail(reply, err) }
  })
  app.post('/messages/:id/skip', async (request, reply) => {
    const { id } = request.params as { id: string }
    try { return await CrmService.skip(id) } catch (err) { return fail(reply, err) }
  })
  // POST /crm/winback/run — gera as mensagens de clientes sumidos agora (normalmente roda sozinho de manhã)
  app.post('/winback/run', async () => CrmService.generateWinback())
  app.get('/settings', async () => ({ winback: await CrmService.getSettings(), webhook: CrmService.hasWebhook() }))
  app.patch('/settings', async (request) => CrmService.setSettings(request.body as Record<string, unknown>))
}

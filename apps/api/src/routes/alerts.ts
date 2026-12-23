import type { FastifyPluginAsync } from 'fastify'
import { AlertService } from '../services/AlertService.js'
import { requireFeature } from '../lib/features.js'
import { ctx } from '../lib/reqContext.js'

export const alertsRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', requireFeature('crm'))

  // GET /alerts/pending?operatorId= — alertas abertos (do garçom ou sem dono)
  app.get('/pending', async (request) => {
    const q = request.query as { operatorId?: string }
    return AlertService.pending(q.operatorId ?? ctx()?.operatorId ?? null)
  })
  // PATCH /alerts/:id { status: offered|declined|dismissed }
  app.patch('/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const body = request.body as { status?: string; operatorId?: string }
    if (!body?.status || !['offered', 'declined', 'dismissed'].includes(body.status)) return reply.status(400).send({ error: 'status inválido' })
    return AlertService.respond(id, body.status as 'offered' | 'declined' | 'dismissed', body.operatorId ?? ctx()?.operatorId ?? null)
  })
  app.get('/stats', async (request) => {
    const q = request.query as { days?: string }
    return AlertService.stats(Number(q.days) || 30)
  })
  app.get('/settings', async () => AlertService.getSettings())
  app.patch('/settings', async (request) => AlertService.setSettings(request.body as Record<string, unknown>))
  // POST /alerts/run — força uma rodada (teste)
  app.post('/run', async () => ({ created: await AlertService.tick() }))
}

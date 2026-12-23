import type { FastifyReply, FastifyRequest } from 'fastify'
import { readConfig } from '../appConfig.js'

export type FeatureKey = 'crm' | 'subTables' | 'paymentV2'

export const featureOn = (key: FeatureKey) => readConfig().features[key] === true

// preHandler para rotas que só existem com a chave ligada (Bets). Com a chave
// desligada a rota responde 404, como se não existisse.
export const requireFeature = (key: FeatureKey) => async (_req: FastifyRequest, reply: FastifyReply) => {
  if (!featureOn(key)) return reply.status(404).send({ error: 'Recurso não habilitado' })
}

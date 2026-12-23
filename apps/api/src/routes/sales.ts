import type { FastifyPluginAsync } from 'fastify'
import { SaleService, SaleClosedError } from '../services/SaleService.js'
import { KitchenPrintService } from '../services/KitchenPrintService.js'
import { CustomerService, CustomerError } from '../services/CustomerService.js'
import { PromoError } from '../services/PromoService.js'
import { featureOn } from '../lib/features.js'
import {
  OpenSaleSchema,
  AddItemSchema,
  RequestBillSchema,
  RegisterPaymentSchema,
  MoveItemSchema,
  AddGuestSchema,
  CancelReasonSchema,
} from '@pdv/shared'

export const salesRoutes: FastifyPluginAsync = async (app) => {
  // GET /sales?date=YYYY-MM-DD — histórico de mesas pagas no dia (array, como sempre)
  // GET /sales?from=YYYY-MM-DD&to=YYYY-MM-DD[&type=table|all][&page=1][&pageSize=200] — período paginado
  app.get('/', async (request, reply) => {
    const q = request.query as { date?: string; from?: string; to?: string; type?: string; page?: string; pageSize?: string }
    if (q.from && q.to) return SaleService.listSalesRange(q.from, q.to, { type: q.type, page: Number(q.page) || 1, pageSize: Number(q.pageSize) || 200 })
    if (!q.date) return reply.status(400).send({ error: 'Parâmetro date (ou from e to) obrigatório' })
    return SaleService.listSalesByDate(q.date)
  })

  // POST /sales — open new sale
  app.post('/', async (request, reply) => {
    const parsed = OpenSaleSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() })

    const body = request.body as { operatorId?: string }
    const operatorId = body.operatorId as string
    if (!operatorId) return reply.status(400).send({ error: 'operatorId obrigatório' })

    const sale = await SaleService.openSale({ ...parsed.data, operatorId })
    return reply.status(201).send(sale)
  })

  // GET /sales/:id
  app.get('/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    try {
      return await SaleService.getSale(id)
    } catch {
      return reply.status(404).send({ error: 'Venda não encontrada' })
    }
  })

  // POST /sales/:id/items — add item to sale
  app.post('/:id/items', async (request, reply) => {
    const { id } = request.params as { id: string }
    const parsed = AddItemSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() })
    try {
      return await SaleService.addItem(id, parsed.data)
    } catch (err) {
      if (err instanceof SaleClosedError) return reply.status(409).send({ error: err.message })
      if (err instanceof PromoError) return reply.status(422).send({ error: err.message })
      return reply.status(400).send({ error: (err as Error).message })
    }
  })

  // PATCH /sales/:id/items/:itemId/coupon { couponCode } — cupom num item pendente (Bets)
  app.patch('/:id/items/:itemId/coupon', async (request, reply) => {
    if (!featureOn('crm')) return reply.status(404).send({ error: 'Recurso não habilitado' })
    const { id, itemId } = request.params as { id: string; itemId: string }
    const body = request.body as { couponCode?: string }
    if (!body?.couponCode) return reply.status(400).send({ error: 'couponCode obrigatório' })
    try {
      return await SaleService.applyCouponToItem(id, itemId, body.couponCode)
    } catch (err) {
      if (err instanceof PromoError) return reply.status(422).send({ error: err.message })
      return reply.status(400).send({ error: (err as Error).message })
    }
  })

  // PATCH /sales/:id/customer { customerId | null } — vincula cliente cadastrado à ficha (Bets)
  app.patch('/:id/customer', async (request, reply) => {
    if (!featureOn('crm')) return reply.status(404).send({ error: 'Recurso não habilitado' })
    const { id } = request.params as { id: string }
    const body = request.body as { customerId?: string | null }
    try {
      await CustomerService.linkSale(id, body?.customerId ?? null)
      return await SaleService.getSale(id)
    } catch (err) {
      const e = err as CustomerError
      return reply.status(e.status ?? 400).send({ error: e.message })
    }
  })

  // PATCH /sales/:id/items/:itemId — mover item para uma pessoa (guestId null = mesa)
  app.patch('/:id/items/:itemId', async (request, reply) => {
    const { id, itemId } = request.params as { id: string; itemId: string }
    const parsed = MoveItemSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() })
    try {
      return await SaleService.moveItem(id, itemId, parsed.data.guestId)
    } catch (err) {
      return reply.status(400).send({ error: (err as Error).message })
    }
  })

  // Pessoas da mesa (divisão por pessoa)
  app.post('/:id/guests', async (request, reply) => {
    const { id } = request.params as { id: string }
    const parsed = AddGuestSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() })
    try {
      return reply.status(201).send(await SaleService.addGuest(id, parsed.data.name, parsed.data.customerId))
    } catch (err) {
      return reply.status(400).send({ error: (err as Error).message })
    }
  })

  app.patch('/:id/guests/:guestId', async (request, reply) => {
    const { id, guestId } = request.params as { id: string; guestId: string }
    const parsed = AddGuestSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() })
    try {
      return await SaleService.renameGuest(id, guestId, parsed.data.name, parsed.data.customerId)
    } catch (err) {
      return reply.status(400).send({ error: (err as Error).message })
    }
  })

  app.delete('/:id/guests/:guestId', async (request, reply) => {
    const { id, guestId } = request.params as { id: string; guestId: string }
    try {
      return await SaleService.removeGuest(id, guestId)
    } catch (err) {
      return reply.status(400).send({ error: (err as Error).message })
    }
  })

  // DELETE /sales/:id/items/:itemId — remove 1 unit (pending items only)
  app.delete('/:id/items/:itemId', async (request, reply) => {
    const { id, itemId } = request.params as { id: string; itemId: string }
    try {
      return await SaleService.removeItem(id, itemId)
    } catch (err) {
      return reply.status(400).send({ error: (err as Error).message })
    }
  })

  // POST /sales/:id/conclude — print kitchen ticket + mark items as sent to production
  app.post('/:id/conclude', async (request) => {
    const { id } = request.params as { id: string }
    const kitchen = await KitchenPrintService.printOrder(id)
    const sale = await SaleService.recalcAndGet(id)
    return { ...sale, _kitchen: kitchen }
  })

  // POST /sales/:id/request-bill — pedir conta com divisão por pessoas
  app.post('/:id/request-bill', async (request, reply) => {
    const { id } = request.params as { id: string }
    const parsed = RequestBillSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() })
    try {
      return await SaleService.requestBill(id, parsed.data)
    } catch (err) {
      return reply.status(400).send({ error: (err as Error).message })
    }
  })

  // PATCH /sales/:id/items/:itemId/cancel — cancel a sent item + queue kitchen cancel notice
  app.patch('/:id/items/:itemId/cancel', async (request, reply) => {
    const { id, itemId } = request.params as { id: string; itemId: string }
    // Tolerante: motivo inválido ou ausente não impede o cancelamento nem derruba o operatorId
    const raw = (request.body ?? {}) as { operatorId?: unknown; reason?: unknown }
    const operatorId = typeof raw.operatorId === 'string' ? raw.operatorId : undefined
    const reasonParsed = CancelReasonSchema.safeParse(raw.reason)
    const reason = reasonParsed.success ? reasonParsed.data : undefined
    try {
      return await SaleService.cancelItem(id, itemId, operatorId, reason)
    } catch (err) {
      return reply.status(400).send({ error: (err as Error).message })
    }
  })

  // PATCH /sales/:id — update mutable fields (customerName, customerAddress)
  app.patch('/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const body = request.body as { customerName?: string; customerAddress?: string }
    try {
      return await SaleService.updateSale(id, body)
    } catch (err) {
      return reply.status(400).send({ error: (err as Error).message })
    }
  })

  // DELETE /sales/:id — cancel sale + free table
  app.delete('/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    try {
      await SaleService.cancelSale(id)
      return reply.status(204).send()
    } catch (err) {
      return reply.status(400).send({ error: (err as Error).message })
    }
  })

  // POST /sales/:id/payments — registrar pagamento
  app.post('/:id/payments', async (request, reply) => {
    const { id } = request.params as { id: string }
    const parsed = RegisterPaymentSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() })
    try {
      return await SaleService.registerPayment(id, parsed.data)
    } catch (err) {
      if (err instanceof SaleClosedError) return reply.status(409).send({ error: err.message })
      return reply.status(400).send({ error: (err as Error).message })
    }
  })
}

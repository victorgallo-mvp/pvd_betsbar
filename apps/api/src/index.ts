import Fastify from 'fastify'
import cors from '@fastify/cors'
import websocket from '@fastify/websocket'
import { authRoutes } from './routes/auth.js'
import { healthRoutes } from './routes/health.js'
import { tablesRoutes } from './routes/tables.js'
import { productsRoutes } from './routes/products.js'
import { salesRoutes } from './routes/sales.js'
import { printRoutes } from './routes/print.js'
import { cashRoutes } from './routes/cash.js'
import { adminRoutes } from './routes/admin.js'
import { reportsRoutes } from './routes/reports.js'
import { configRoutes } from './routes/config.js'
import { menuRoutes } from './routes/menu.js'
import { paymentsRoutes } from './routes/payments.js'
import { diagRoutes } from './routes/diag.js'
import { customersRoutes } from './routes/customers.js'
import { promosRoutes } from './routes/promos.js'
import { stockRoutes } from './routes/stock.js'
import { alertsRoutes } from './routes/alerts.js'
import { crmRoutes } from './routes/crm.js'
import { featureOn } from './lib/features.js'
import { AlertService } from './services/AlertService.js'
import { CrmService } from './services/CrmService.js'
import { PromoService } from './services/PromoService.js'
import { getSetting, setSetting } from './lib/settings.js'
import { reqContext } from './lib/reqContext.js'
import { Diag } from './services/DiagService.js'
import { clients } from './ws/broadcast.js'
import { KitchenPrintService } from './services/KitchenPrintService.js'

const app = Fastify({ logger: { level: 'info' } })

// maxAge: o front envia cabeçalhos de diagnóstico (X-Device-Id etc.), que forçam
// preflight em GET; o cache evita um OPTIONS por requisição no Wi-Fi do bar.
await app.register(cors, { origin: true, maxAge: 7200 })
await app.register(websocket)

// Contexto de diagnóstico por requisição (aparelho, operador, tela) — ver lib/reqContext.ts
const hdr = (req: { headers: Record<string, unknown> }, name: string) => {
  const v = req.headers[name]
  return typeof v === 'string' && v.length > 0 ? v.slice(0, 120) : undefined
}
app.addHook('onRequest', (request, _reply, done) => {
  reqContext.run(
    {
      reqId: request.id as string,
      deviceId: hdr(request, 'x-device-id'),
      operatorId: hdr(request, 'x-operator-id'),
      screenSaleId: hdr(request, 'x-screen-sale'),
      route: hdr(request, 'x-route'),
      ua: hdr(request, 'user-agent'),
      ip: request.ip,
    },
    done,
  )
})

// Registra toda requisição relevante como evento (exclui ruído: polling, ws, catálogo, diag)
const DIAG_SKIP = /^\/(print\/pending|ws|health|products|menu|config|diag|cash\/active)(\/|\?|$)/
app.addHook('onResponse', (request, reply, done) => {
  if (!DIAG_SKIP.test(request.url)) {
    const url = request.url
    const m = url.match(/^\/sales\/(cm[a-z0-9]+)/)
    const body = request.method === 'GET' ? undefined : (request.body as Record<string, unknown> | undefined)
    Diag.log({
      type: 'request',
      saleId: m?.[1] ?? null,
      data: {
        method: request.method,
        url,
        status: reply.statusCode,
        ms: Math.round(reply.elapsedTime),
        reqId: request.id,
        ua: hdr(request, 'user-agent')?.slice(0, 80) ?? null,
        ip: request.ip,
        body: body && Object.keys(body).length ? body : undefined,
      },
    })
  }
  done()
})

// WebSocket endpoint — tablets/POS subscribe here for real-time table status
await app.register(async (instance) => {
  instance.get('/ws', { websocket: true }, (socket) => {
    clients.add(socket)
    socket.on('close', () => clients.delete(socket))
    // Sem este listener, um ECONNRESET (tablet dormiu/perdeu Wi-Fi) derruba o processo inteiro
    socket.on('error', () => clients.delete(socket))
  })
})

await app.register(healthRoutes)
await app.register(authRoutes, { prefix: '/auth' })
await app.register(tablesRoutes, { prefix: '/tables' })
await app.register(productsRoutes, { prefix: '/products' })
await app.register(salesRoutes, { prefix: '/sales' })
await app.register(printRoutes, { prefix: '/print' })
await app.register(cashRoutes, { prefix: '/cash' })
await app.register(adminRoutes, { prefix: '/admin' })
await app.register(reportsRoutes, { prefix: '/reports' })
await app.register(configRoutes, { prefix: '/config' })
await app.register(menuRoutes, { prefix: '/menu' })
await app.register(paymentsRoutes, { prefix: '/payments' })
await app.register(diagRoutes, { prefix: '/diag' })
// CRM / cupons / estoque / alertas (Bets) — todas respondem 404 sem FEATURE_CRM=true
await app.register(customersRoutes, { prefix: '/customers' })
await app.register(promosRoutes, { prefix: '/promos' })
await app.register(stockRoutes, { prefix: '/stock' })
await app.register(alertsRoutes, { prefix: '/alerts' })
await app.register(crmRoutes, { prefix: '/crm' })

const port = Number(process.env.PORT ?? 3001)

try {
  await app.listen({ port, host: '0.0.0.0' })
  console.log(`🚀 API running on http://localhost:${port}`)
  setInterval(() => {
    KitchenPrintService.retryFailedJobs().catch(console.error)
  }, 30_000)

  if (featureOn('crm')) {
    console.log('[CRM] ligado: alertas ao garçom a cada 60 s, winback diário às 10h (BRT)')
    // Alerta "só bebida" — a cada minuto
    setInterval(() => { AlertService.tick().catch((e) => console.error('[Alert]', e)) }, 60_000)
    // Rotina diária: vence cupons, gera mensagens de clientes sumidos, envia pendentes se houver webhook
    const daily = async () => {
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
      const hour = Number(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hour12: false }))
      const st = await getSetting<{ lastRun: string | null }>('crm.daily', { lastRun: null })
      if (st.lastRun === today || hour < 10) return
      await PromoService.expireStale()
      const r = await CrmService.generateWinback()
      const sent = await CrmService.autoSendPending()
      await setSetting('crm.daily', { lastRun: today })
      console.log(`[CRM] rotina diária: ${r.created} mensagens winback (${r.checked} clientes), ${sent} enviadas por webhook`)
    }
    setInterval(() => { daily().catch((e) => console.error('[CRM daily]', e)) }, 10 * 60_000)
    daily().catch((e) => console.error('[CRM daily]', e))
  }
} catch (err) {
  app.log.error(err)
  process.exit(1)
}

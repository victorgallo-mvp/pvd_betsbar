import type { WsMessage } from '@pdv/shared'
import { useTables } from '../stores/useTables'
import { useAlerts } from '../stores/useAlerts'
import { track } from './diag'

// Conexão única por aparelho com o /ws do servidor, para o app inteiro.
//
// Antes era um hook por montagem da tela de mesas: ao desmontar, o close()
// disparava onclose, que agendava uma reconexão que ninguém cancelava. Cada
// visita à tela deixava um laço órfão (chegou a ~100 conexões paralelas por
// aparelho numa noite, a mesma atualização recebida 100 vezes).
//
// Regras desta versão:
// - uma conexão só, iniciada uma vez (startWs é idempotente);
// - recuo progressivo entre tentativas (3 s → 30 s), sem tentar com o
//   navegador offline ou a aba em segundo plano; reconecta na hora quando a
//   rede volta ou a aba fica visível;
// - keepalive: texto curto a cada 25 s enquanto a aba está visível, para o
//   proxy não derrubar a conexão por inatividade (caía aos ~61 s);
// - diário só em transição de estado (abriu / caiu), nunca por tentativa.

const RETRY_MIN_MS = 3000
const RETRY_MAX_MS = 30000
const KEEPALIVE_MS = 25000

let started = false
let ws: WebSocket | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null
let keepaliveTimer: ReturnType<typeof setInterval> | null = null
let retryMs = RETRY_MIN_MS
let failedAttempts = 0
let downSince: number | null = null
let wasOpen = false

function wsUrl(): string {
  const apiUrl = import.meta.env.VITE_API_URL as string | undefined
  return apiUrl
    ? apiUrl.replace(/^http/, 'ws') + '/ws'
    : `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ws`
}

const canConnect = () =>
  (typeof navigator === 'undefined' || navigator.onLine !== false) &&
  (typeof document === 'undefined' || document.visibilityState !== 'hidden')

function clearRetry() {
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null }
}

function scheduleRetry() {
  clearRetry()
  // Sem rede ou em segundo plano não adianta tentar: os eventos online /
  // visibilitychange chamam connect() assim que fizer sentido.
  if (!canConnect()) return
  retryTimer = setTimeout(connect, retryMs)
  retryMs = Math.min(retryMs * 2, RETRY_MAX_MS)
}

function stopKeepalive() {
  if (keepaliveTimer) { clearInterval(keepaliveTimer); keepaliveTimer = null }
}

function startKeepalive() {
  stopKeepalive()
  keepaliveTimer = setInterval(() => {
    if (ws?.readyState === WebSocket.OPEN && document.visibilityState === 'visible') {
      try { ws.send('ping') } catch { /* o onclose cuida */ }
    }
  }, KEEPALIVE_MS)
}

function connect() {
  clearRetry()
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return
  if (!canConnect()) return

  let socket: WebSocket
  try {
    socket = new WebSocket(wsUrl())
  } catch {
    failedAttempts++
    scheduleRetry()
    return
  }
  ws = socket
  const openedAt = Date.now()

  socket.onopen = () => {
    if (socket !== ws) return
    track('ws', { state: 'open', attempts: failedAttempts, downMs: downSince ? Date.now() - downSince : 0 })
    retryMs = RETRY_MIN_MS
    failedAttempts = 0
    downSince = null
    wasOpen = true
    startKeepalive()
  }

  socket.onmessage = (evt) => {
    try {
      const msg = JSON.parse(evt.data as string) as WsMessage
      if (msg.event === 'table_update') {
        useTables.getState().updateTable(msg.table)
        track('ws_table_update', { tableNumber: msg.table.number, status: msg.table.status })
      } else if (msg.event === 'waiter_alert') {
        useAlerts.getState().receive(msg.alert)
        track('ws_waiter_alert', { alertId: msg.alert.id, tableNumber: msg.alert.tableNumber })
      }
    } catch {
      // ignora mensagem malformada (inclusive eventual eco do keepalive)
    }
  }

  // onerror sempre vem seguido de onclose; o registro fica só no close.
  socket.onerror = () => {}

  socket.onclose = (evt) => {
    if (socket !== ws) return
    ws = null
    stopKeepalive()
    if (wasOpen) {
      // Transição aberto → caído: registra uma vez, com quanto tempo viveu
      track('ws', { state: 'down', code: evt.code, clean: evt.wasClean, aliveMs: Date.now() - openedAt })
      wasOpen = false
      downSince = Date.now()
    } else {
      failedAttempts++
      if (downSince === null) downSince = openedAt
    }
    scheduleRetry()
  }
}

// Chamado quando a rede volta ou a aba fica visível: zera o recuo e tenta já
function wake() {
  retryMs = RETRY_MIN_MS
  if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) connect()
}

export function startWs() {
  if (started || typeof window === 'undefined') return
  started = true
  window.addEventListener('online', wake)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake() })
  connect()
}
